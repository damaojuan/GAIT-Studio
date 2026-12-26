"""Offline tests with a temporary workspace. No inference service required."""

import hashlib
import json
import os
import tempfile
import time
from pathlib import Path
from threading import Event
from unittest import TestCase
from unittest.mock import Mock, patch
from uuid import uuid4

from fastapi.testclient import TestClient

from .app import deepseek
from .app.agent import Agent, infer, parse_action, summary
from .app.local_tools import Local
from .app.main import build_app
from .app.world_tools import invoke

BASE = "/api/v1/agent"
WRITE = {"action": "write", "path": "notes.md", "content": "confirmed change"}
ANSWER = {"action": "answer", "answer": "Finished"}
READ = {"action": "read", "path": "notes.md"}


class AgentTests(TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.root = Path(tmp)
        self.notes = self.root / "notes.md"
        self.notes.write_text("initial", encoding="utf8")
        self.enterContext(patch("backend.app.agent.models", return_value=["test"]))
        self.model = self.enterContext(patch("backend.app.agent.infer"))
        self.client = self.enterContext(
            TestClient(build_app("sqlite:///" + str(self.root / "data.db")))
        )
        self.service = self.client.app.state.agent
        self.service.policy.configured = False
        self.service.folders["project"] = self.root
        self.payload = {
            "space": "project",
            "message": "edit",
            "model": "test",
            "request_id": uuid4().hex,
        }

    def start(self):
        resp = self.client.post(BASE + "/turn", json=self.payload)
        self.assertEqual(resp.status_code, 200)
        self.key = resp.json()["id"]
        self.path = BASE + "/threads/" + self.key

    def wait(self, status):
        for _ in range(160):
            obj = self.client.get(self.path).json()
            if obj["status"] == status:
                return obj
            time.sleep(0.02)
        self.fail(str(obj))

    def test_preview_uses_only_the_dev_instruction_and_matching_translation(self):
        self.enterContext(
            patch("backend.app.world_tools.runtime_config", return_value={})
        )
        self.enterContext(patch("backend.app.world_tools.ROOT", self.root))
        self.enterContext(
            patch("backend.app.world_tools.importlib.util.find_spec", return_value=True)
        )
        self.enterContext(
            patch.dict(os.environ, APPWORLD_ROOT=str(self.root), GAIT_APPWORLD="1")
        )
        data = self.root / "data"
        (data / "datasets").mkdir(parents=True)
        (data / "datasets/dev.txt").write_text("first\nmissing\ninvalid\n../bad")
        for task in ("first", "other", "invalid"):
            (data / "tasks" / task).mkdir(parents=True)
        (data / "tasks/invalid/specs.json").write_text("{")
        specs = data / "tasks/first/specs.json"
        text = "List the songs."
        specs.write_text(
            json.dumps({"instruction": text, "supervisor": {"name": "private"}})
        )
        (data / "tasks/other/specs.json").write_text(specs.read_text())
        (self.root / "outputs").mkdir()
        (self.root / "outputs/appworld.zh.json").write_text(
            json.dumps({hashlib.sha256(text.encode()).hexdigest(): "列出歌曲。"})
        )

        def preview(task):
            return self.client.get(f"{BASE}/worlds/{task}/instruction")

        catalog = self.client.get(BASE + "/worlds").json()
        self.assertEqual(
            catalog,
            {"first": {"en": text, "zh": "列出歌曲。"}, "invalid": {}, "missing": {}},
        )
        self.assertEqual(preview("first").json(), catalog["first"])
        specs.write_text(json.dumps({"instruction": "List my albums."}))
        self.assertEqual(preview("first").json(), {"en": "List my albums."})
        self.assertEqual(preview("other").status_code, 404)
        self.assertEqual(preview("missing").json(), {})
        self.assertEqual(preview("invalid").json(), {})
        self.assertEqual(self.client.get(BASE + "/threads").json(), [])
        self.model.assert_not_called()

    def test_review_matches_complete_prompts_within_one_space(self):
        prompt = "same title " * 7

        def build(text, space="world:demo", model="local"):
            return {
                "id": uuid4().hex,
                "space": space,
                "workspace": "world",
                "label": "demo",
                "title": text[:58],
                "model": model,
                "status": "done",
                "updated": "2026-12-20",
                "events": [
                    {"type": "user", "text": text},
                    {"type": "tool", "state": "failed", "text": "opaque result"},
                    {"type": "answer", "text": "answer"},
                ],
            }

        original = build(prompt + "A")
        index = summary(original)
        self.assertEqual(index["issues"], 1)
        self.assertEqual(
            index["match"], summary(build(prompt + "A", model="other"))["match"]
        )
        self.assertNotEqual(index["match"], summary(build(prompt + "B"))["match"])
        self.assertNotEqual(
            index["match"], summary(build(prompt + "A", space="world:other"))["match"]
        )
        self.assertNotIn("opaque result", json.dumps(index))
        original["events"].append({"type": "user", "text": "follow-up"})
        self.assertIsNone(summary(original)["match"])

    def test_csv_preview_counts_all_rows_without_inference(self):
        report = self.root / "result.csv"
        report.write_text(
            '\ufeffname,code,amount\n"red, blue",01,1\n"two\nlines",01,2\n'
            + "green,02,2\n" * 8
            + "  ,03\n",
            encoding="utf8",
        )
        req = {"space": "project", "path": report.name, "column": 2}
        resp = self.client.post(BASE + "/csv-preview", json=req)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.headers["Cache-Control"], "no-store")
        out = resp.json()
        self.assertEqual(out["headers"], ["name", "code", "amount"])
        self.assertEqual(len(out["sample"]), 8)
        self.assertEqual(out["sample"][0][0], "red, blue")
        self.assertEqual(out["sample"][1][0].splitlines(), ["two", "lines"])
        self.assertEqual((out["rows"], out["blank"], out["distinct"]), (11, 1, 2))
        self.assertEqual(out["top"], [["2", 9], ["1", 1]])
        self.assertEqual(
            out["numeric"], {"minimum": "1", "maximum": "2", "mean": "1.9"}
        )
        req["column"] = 1
        ids = self.client.post(BASE + "/csv-preview", json=req).json()
        self.assertIsNone(ids["numeric"])
        self.assertEqual(ids["top"][0], ["02", 8])
        self.model.assert_not_called()
        self.assertEqual(self.client.get(BASE + "/threads").json(), [])

    def test_csv_preview_limits_and_security(self):
        endpoint = BASE + "/csv-preview"
        req = {"space": "project", "path": "table.csv", "column": 0}
        file = self.root / req["path"]
        file.write_text("name\n" + "\n".join(str(x) for x in range(120)))
        self.assertEqual(len(self.client.post(endpoint, json=req).json()["top"]), 60)
        for changes, status in [
            ({"space": "world:task"}, 404),
            ({"path": "../table.csv"}, 422),
            ({"path": "notes.md"}, 422),
            ({"path": ".hidden.csv"}, 422),
            ({"column": -1}, 422),
            ({"column": 1}, 422),
            ({"column": True}, 422),
        ]:
            self.assertEqual(
                self.client.post(endpoint, json=req | changes).status_code, status
            )
        self.assertEqual(
            self.client.post(
                endpoint, json=req, headers={"origin": "https://other.example"}
            ).status_code,
            403,
        )
        for content in [
            "",
            "access_token\nhidden",
            "name\nsk-" + "A" * 24,
            'name\n"bad',
            "name\nfirst,second",
        ]:
            file.write_text(content)
            response = self.client.post(endpoint, json=req)
            self.assertEqual(response.status_code, 422)
            self.assertEqual(response.json(), {"detail": "unsupported_csv"})
        self.model.assert_not_called()

    def test_confirm_reload_and_idempotent_submit(self):
        self.model.side_effect = [READ, WRITE, ANSWER]
        self.start()
        pending = self.wait("approval")["pending"]
        self.assertIn("+confirmed change", pending["diff"])
        self.assertEqual(self.notes.read_text(), "initial")
        self.assertEqual(
            self.client.post(BASE + "/turn", json=self.payload).json()["id"], self.key
        )
        self.assertEqual(
            self.client.post(self.path + "/approve", json={"seq": 1}).status_code, 409
        )
        approve = {"seq": pending["seq"]}
        self.assertEqual(
            self.client.post(self.path + "/approve", json=approve).status_code, 200
        )
        final = self.wait("done")
        self.assertEqual(self.notes.read_text(), "confirmed change")
        self.assertEqual(final["events"][-2]["state"], "valid")
        self.assertEqual(
            self.client.post(self.path + "/approve", json=approve).status_code, 409
        )
        persisted = Agent(self.service.engine).fetch(self.key)
        self.assertEqual(persisted["status"], "done")
        self.assertIsNone(persisted["pending"])

    def test_changed_target_invalidates_approval(self):
        self.model.side_effect = [READ, WRITE]
        self.start()
        p = self.wait("approval")["pending"]
        self.notes.write_text("external edit", encoding="utf8")
        self.client.post(self.path + "/approve", json={"seq": p["seq"]})
        self.wait("invalidated")
        self.assertEqual(self.notes.read_text(), "external edit")

    def test_reject_and_workspace_boundary(self):
        self.model.side_effect = [READ, WRITE]
        self.start()
        p = self.wait("approval")["pending"]
        self.client.post(self.path + "/reject", json={"seq": p["seq"]})
        self.assertEqual(self.wait("rejected")["events"][-2]["state"], "rejected")
        self.assertEqual(self.notes.read_text(), "initial")
        other = {
            **self.payload,
            "space": "world:demo",
            "request_id": "other-task",
            "thread": self.key,
        }
        self.assertEqual(self.client.post(BASE + "/turn", json=other).status_code, 409)

    def test_stop_before_tool(self):
        hold = Event()

        def decision(*_):
            hold.wait(3)
            return READ

        self.model.side_effect = decision
        self.start()
        self.client.post(self.path + "/stop", json={"seq": 0})
        hold.set()
        finished = self.wait("stopped")
        self.assertNotIn("tool", [e["type"] for e in finished["events"]])

    def test_paths_and_secrets(self):
        local = Local(self.root)
        for name in (
            "../file.py",
            "/tmp/file.md",
            "C:/Windows/x.md",
            ".env",
            ".git/config",
            "secret.txt",
            "key.pem",
            "x.zip",
            "outside\\nested.md",
        ):
            with self.assertRaises(ValueError):
                local.path(name)
        (self.root / "data.txt").write_text(json.dumps({"password": uuid4().hex}))
        with self.assertRaises(ValueError):
            local.read("data.txt")
        self.assertEqual(
            self.client.post(
                BASE + "/turn", json={**self.payload, "space": "../x"}
            ).status_code,
            422,
        )
        self.assertEqual(
            self.client.post(
                BASE + "/turn", json={**self.payload, "command": "date"}
            ).status_code,
            422,
        )

    def test_refine_corrects_only_unique_csv_column_and_links_steps(self):
        (self.root / "data.csv").write_text(
            "channel,amount\nweb,7\nstore,4", encoding="utf8"
        )
        self.model.side_effect = [
            {"action": "csv", "path": "data.csv", "query": "Channel"},
            ANSWER,
        ]
        self.service.policy.configured = True
        with patch.object(
            self.service.policy,
            "predict",
            return_value={
                "probabilities": {
                    "CONTINUE_MACRO": 0.1,
                    "PAUSE_AND_REFINE": 0.7,
                    "COMPRESS_AND_FINISH": 0.1,
                    "EXPAND_READ_VERIFY": 0.1,
                },
                "latency_ms": 5,
                "prompt_tokens": 412,
            },
        ):
            self.start()
            rows = self.wait("done")["events"]
        self.assertTrue(rows[1]["decision"]["refined"])
        self.assertEqual(rows[1]["state"], "failed")
        self.assertEqual(rows[2]["args"]["query"], "channel")
        self.assertEqual(rows[2]["parent_seq"], rows[1]["seq"])
        self.assertEqual(json.loads(rows[2]["text"])["rows"], 2)
        self.assertEqual(rows[2]["deps"], ["file:data.csv"])
        self.assertEqual(self.model.call_count, 2)

    def test_ambiguous_columns_require_clarification(self):
        (self.root / "data.csv").write_text(
            "channel,CHANNEL\nweb,store", encoding="utf8"
        )
        self.model.side_effect = [
            {"action": "csv", "path": "data.csv", "query": "Channel"},
            ANSWER,
        ]
        self.start()
        rows = self.wait("done")["events"]
        self.assertEqual(rows[1]["state"], "failed")
        self.assertNotIn("refined", rows[1]["decision"])
        self.assertEqual(rows[2]["type"], "answer")

    def test_policy_mask_and_guided_read(self):
        self.notes.write_text("row\n" * 141 + "last", encoding="utf8")
        self.model.side_effect = [READ, ANSWER]
        self.service.policy.configured = True
        result = {
            "probabilities": {
                "CONTINUE_MACRO": 0.02,
                "PAUSE_AND_REFINE": 0.03,
                "COMPRESS_AND_FINISH": 0.80,
                "EXPAND_READ_VERIFY": 0.15,
            },
            "latency_ms": 7,
            "prompt_tokens": 450,
        }
        with patch.object(self.service.policy, "predict", return_value=result):
            self.start()
            rows = self.wait("done")["events"]
        self.assertEqual(rows[1]["decision"]["action"], "EXPAND_READ_VERIFY")
        self.assertEqual(rows[1]["decision"]["expanded"], 121)
        self.assertTrue(rows[2]["automatic"])
        self.assertIn("last", rows[2]["text"])
        self.assertEqual(self.model.call_count, 2)

    def test_policy_failure_does_not_forge_scores_or_apply(self):
        self.service.policy.configured = True
        self.model.side_effect = [READ, WRITE]
        with patch.object(self.service.policy, "predict", side_effect=TimeoutError):
            self.start()
            decision = self.wait("approval")["events"][-1]["decision"]
        self.assertEqual(decision["source"], "fallback")
        self.assertEqual(decision["scores"], {})
        self.assertTrue(decision["verified"])
        self.assertEqual(self.notes.read_text(), "initial")

    def test_deduplicate_authorized_appworld_write(self):
        self.payload["space"] = "world:test"
        write = {
            "action": "call",
            "app": "simple_note",
            "api": "create_note",
            "params": {"title": "temp"},
        }
        self.model.side_effect = [write, write, ANSWER]
        with (
            patch("backend.app.agent.world_tools.environments", return_value=["test"]),
            patch("backend.app.agent.world_tools.World") as factory,
        ):
            world = factory.return_value
            world.run.side_effect = [None, '{"id":9}']
            self.start()
            pending = self.wait("approval")["pending"]
            res = self.client.post(self.path + "/approve", json={"seq": pending["seq"]})
            self.assertEqual(res.status_code, 200)
            rows = self.wait("done")["events"]
            self.assertEqual(world.run.call_count, 2)
            self.assertEqual(rows[-2]["reused"], rows[-3]["seq"])
            self.assertEqual(rows[-2]["deps"], [str(rows[-3]["seq"])])
            self.assertNotIn("reused", rows[-3])

    def test_controller_boundary_priority_and_budget(self):
        from .app.policy import allowed, boundary

        self.assertEqual(boundary("failed", None, {}, 9, 70000), "error")
        self.assertEqual(boundary("valid", None, None, 8, 10), "budget")
        self.assertEqual(allowed("budget", 100), ("CONTINUE_MACRO",))
        self.assertIn("COMPRESS_AND_FINISH", allowed("budget", 65000))
        self.assertIsNone(boundary("valid", None, None, 1, 350))

    def test_numeric_answer_is_usable_text(self):
        for n in (0, 1740, 12.5):
            action = parse_action(json.dumps({"action": "answer", "answer": n}))
            self.assertEqual(action["answer"], str(n))

    def cloud_setup(self):
        self.fake_key = uuid4().hex
        self.enterContext(
            patch.dict(os.environ, GAIT_DEEPSEEK="1", DEEPSEEK_API_KEY=self.fake_key)
        )
        self.enterContext(
            patch("backend.app.agent.world_tools.environments", return_value=["demo"])
        )
        self.enterContext(patch("backend.app.agent.world_tools.World"))
        self.service.planner = infer
        self.payload.update(space="world:demo", model=deepseek.MODEL)
        return self.enterContext(patch("backend.app.deepseek.httpx.post"))

    def test_cloud_receipt_and_no_local_data(self):
        post = self.cloud_setup()
        post.return_value.status_code = 200
        post.return_value.json.return_value = {
            "choices": [{"message": {"content": json.dumps(ANSWER)}}],
            "usage": {"total_tokens": 42},
        }
        opts = self.client.get(BASE + "/options")
        self.assertEqual(opts.json()["deepseek"], deepseek.MODEL)
        self.assertNotIn(self.fake_key, opts.text)
        self.assertEqual(
            self.client.post(
                BASE + "/turn", json={**self.payload, "space": "project"}
            ).status_code,
            503,
        )
        post.assert_not_called()
        self.start()
        t = self.wait("done")
        self.assertEqual(t["events"][-1]["model"], deepseek.MODEL)
        self.assertEqual((t["calls"], t["tokens"]), (1, 42))
        self.assertNotIn(self.fake_key, json.dumps(t))
        self.assertNotIn("notes.md", str(post.call_args.kwargs["json"]))
        self.assertFalse(post.call_args.kwargs["follow_redirects"])
        self.assertEqual(post.call_args.args[0], deepseek.URL)
        self.start()
        post.assert_called_once()

    def test_switch_to_cloud_does_not_forward_prior_local_chat(self):
        self.payload.update(space="world:demo", message="private local history")
        self.model.return_value = ANSWER
        with (
            patch("backend.app.agent.world_tools.environments", return_value=["demo"]),
            patch("backend.app.agent.world_tools.World"),
        ):
            self.start()
            self.wait("done")
            post = self.cloud_setup()
            self.payload.update(
                thread=self.key, message="new cloud turn", request_id=uuid4().hex
            )
            post.return_value.status_code = 402
            self.start()
            t = self.wait("deepseek_balance")
            self.assertNotIn(
                "private local history", str(post.call_args.kwargs["json"])
            )
            self.assertIn("new cloud turn", str(post.call_args.kwargs["json"]))
            self.assertEqual(t["calls"], 0)
            post.assert_called_once()

    def test_deepseek_disabled_and_error_handling(self):
        post = self.cloud_setup()
        with patch.dict(os.environ, DEEPSEEK_API_KEY=""):
            self.assertIsNone(self.client.get(BASE + "/options").json()["deepseek"])
            self.assertEqual(
                self.client.post(BASE + "/turn", json=self.payload).status_code, 503
            )
        with patch.dict(os.environ, GAIT_DEEPSEEK="0"):
            self.assertEqual(
                self.client.post(BASE + "/turn", json=self.payload).status_code, 503
            )
        with self.assertRaisesRegex(deepseek.ProviderError, "deepseek_sensitive"):
            deepseek.complete([{"content": self.fake_key}])
        post.assert_not_called()
        for code, reason in (
            (401, "auth"),
            (402, "balance"),
            (429, "rate"),
            (500, "service"),
        ):
            post.return_value.status_code = code
            with self.assertRaisesRegex(deepseek.ProviderError, "deepseek_" + reason):
                deepseek.complete([{"content": "sample"}])

    def test_collect_validates_all_reads_and_unions_results(self):
        from .app.world_tools import ToolIssue

        f = Mock()
        detail = {"method": "GET", "parameters": [{"name": "item_id"}]}
        source = {"method": "GET", "parameters": [{"name": "page_index"}]}
        action = {
            "action": "collect",
            "app": "store",
            "api": "show_item",
            "params": {
                "key": "item_id",
                "sources": ["first", "second"],
                "fields": ["item_id", "rating"],
                "sort": "-rating",
                "where": {"genre": "Pop"},
                "limit": 1,
            },
        }
        f.schema.side_effect = lambda app, api: detail if api == "show_item" else source
        f.fetch_all.side_effect = [
            [{"item_id": 2}, {"item_id": 1}],
            [{"item_ids": [1, 3]}],
        ]
        f.request.side_effect = lambda app, api, item_id: {
            "item_id": item_id,
            "rating": item_id,
            "genre": "pop" if item_id < 3 else "rock",
        }
        output = invoke(f, ["store"], action, False)
        self.assertEqual(output["items"], [{"item_id": 2, "rating": 2}])
        self.assertEqual(
            (output["unique"], output["matched"], f.request.call_count), (3, 2, 3)
        )
        f.reset_mock()
        for obj in (source, detail):
            with patch.dict(obj, method="POST"), self.assertRaises(ValueError):
                invoke(f, ["store"], action, False)
        f.fetch_all.assert_not_called()
        f.request.assert_not_called()
        f.fetch_all.side_effect = ToolIssue("Source exceeded the page cap.")
        with self.assertRaisesRegex(ValueError, "page cap"):
            invoke(f, ["store"], action, False)
        f.request.assert_not_called()

    def test_world_requires_review(self):
        f = Mock()
        f.schema.return_value = {"method": "POST"}
        action = {"action": "call", "app": "notes", "api": "edit", "params": {"id": 2}}
        self.assertIsNone(invoke(f, ["notes"], action, False))
        f.request.assert_not_called()
        invoke(f, ["notes"], action, True)
        f.request.assert_called_once_with("notes", "edit", id=2)
        with self.assertRaises(ValueError):
            invoke(f, ["supervisor"], {**action, "app": "supervisor"}, True)
