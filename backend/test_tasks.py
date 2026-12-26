"""Integration tests for the real planner loop. No external models or personal files."""

import csv
import io
import json
import os
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from unittest import TestCase
from unittest.mock import Mock, patch
from uuid import uuid4

from fastapi.testclient import TestClient

from .app import cloud, deepseek, workflow
from .app.agent import Agent, agent_messages, infer
from .app.analysis_tools import aggregate, compare, reconcile
from .app.main import build_app

BASE = "/api/v1/agent"
SOURCE = ["一月.csv", "two.csv"]
TOTAL = {
    "action": "aggregate",
    "paths": SOURCE,
    "op": "sum",
    "column": "amount",
    "group_by": "city",
}
ANSWER = {"action": "answer", "answer": "Checked."}


def plan(*actions):
    return {"action": "plan", "steps": list(actions)}


class TaskTests(TestCase):
    def setUp(self):
        tmp = self.enterContext(TemporaryDirectory())
        self.root = Path(tmp)
        self.one, self.two = [self.root / n for n in SOURCE]
        self.one.write_text(
            "\ufeffcity,amount,id,detail\nA,0.1,1,not_for_upload\nB,-0.30,2,hiddenrow\n",
            encoding="utf8",
        )
        self.two.write_text(
            "amount,id,city,detail\n0.20,2,A,not_for_upload\n4,3,B,hiddenrow\n",
            encoding="utf8",
        )
        (self.root / "unselected.md").write_text("never-forward-this", encoding="utf8")
        self.enterContext(
            patch.dict(
                os.environ,
                GAIT_RUNTIME_CONFIG="off",
                GAIT_DEEPSEEK="1",
                DEEPSEEK_API_KEY=uuid4().hex,
                OPENAI_API_KEY=uuid4().hex,
                GAIT_CLOUD_FILES="1",
            )
        )
        self.client = self.enterContext(
            TestClient(build_app("sqlite:///" + (self.root / "studio.db").as_posix()))
        )
        self.agent = self.client.app.state.agent
        self.agent.policy.configured = False
        self.agent.folders["project"] = self.root
        self.agent.model_list = lambda: ["local"]
        self.model = Mock()
        self.agent.planner = self.model
        self.request = {
            "message": "按 city 汇总 amount",
            "space": "project",
            "model": "local",
            "files": SOURCE,
            "request_id": uuid4().hex,
        }

    def start(self):
        response = self.client.post(BASE + "/turn", json=self.request)
        self.assertEqual(response.status_code, 200, response.text[:180])
        self.key = response.json()["id"]
        self.path = BASE + "/threads/" + self.key

    def wait(self, expected):
        for _ in range(250):
            t = self.client.get(self.path).json()
            if t["status"] == expected:
                return t
            if t["status"] not in ("running", "applying", "stopping"):
                break
            time.sleep(0.012)
        self.fail(
            (
                expected,
                t["status"],
                [(r.get("state"), r.get("text", "")[:80]) for r in t["events"]],
            )
        )

    def post(self, verb, seq, ticket=""):
        return self.client.post(
            self.path + "/" + verb, json={"seq": seq, "ticket": ticket}
        )

    def test_real_math_and_local_sources(self):
        self.request.update(files=[], message="@一月.csv @two.csv 请合并汇总")
        self.model.side_effect = [plan(TOTAL, {**TOTAL, "op": "count"}), ANSWER]
        self.start()
        task = self.wait("done")
        user = task["events"][0]
        self.assertEqual(user["files"], SOURCE)
        self.assertEqual([x["state"] for x in user["plan"]["steps"]], ["valid"] * 3)
        result = task["events"][-2]["data"]
        self.assertEqual(result["rows"], [["A", "2", "0.3"], ["B", "2", "3.7"]])
        self.assertEqual(result["total"], "4")
        self.assertEqual(result["matched"], 4)
        self.assertEqual(task["calls"], 2)
        self.assertIsNone(task["resume"])
        self.assertEqual(self.post("resume", len(task["events"])).status_code, 409)

    def test_compare_and_reconcile(self):
        result = reconcile(
            {name: (self.root / name).read_text("utf8") for name in SOURCE},
            {"key": "id", "column": "amount"},
        )
        self.assertEqual(result["counts"], {"changed": 1, "added": 1, "removed": 1})
        self.assertIn(["2", "changed", "amount", "-0.30", "0.20"], result["rows"])
        with self.assertRaises(ValueError):
            reconcile({"a.csv": "id,n\n1,1\n1,2", "b.csv": "id,n\n1,2"}, {"key": "id"})
        patch_data = compare({"a.md": "one\ntwo\n", "b.md": "one\nthree\n"})
        self.assertEqual((patch_data["added"], patch_data["removed"]), (1, 1))
        self.assertIn("-two", patch_data["diff"])
        self.assertIn("+three", patch_data["diff"])

    def test_invalid_data_never_omitted(self):
        for raw in ["a,n\nx,nan", "a,n\nx,1,2", "a,n\nx,", "a,n\nx,1e999", "n,n\n1,2"]:
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                aggregate({"a.csv": raw}, {"op": "sum", "column": "n"})
        r = aggregate(
            {"a.csv": "a,n\nx,-5\nx,1\ny,2"},
            {"op": "average", "column": "n", "filter_column": "a", "filter_value": "x"},
        )
        self.assertEqual((r["scanned"], r["matched"], r["total"]), (3, 2, "-2"))

    def test_repair_only_failed_step(self):
        self.model.side_effect = [
            plan({**TOTAL, "column": "ammount"}),
            plan(TOTAL),
            ANSWER,
        ]
        self.start()
        t = self.wait("done")
        self.assertEqual(
            [e.get("state") for e in t["events"][1:-1]],
            ["valid", "valid", "failed", "valid"],
        )
        self.assertEqual(t["events"][0]["plan"]["steps"][-1]["tries"], 2)
        self.assertEqual(t["events"][-2]["data"]["total"], "4")

    def test_failed_read_pause_resume_does_not_repeat_good_input(self):
        self.two.write_text("city,amount\nB,6,3", encoding="utf8")
        self.model.side_effect = [plan(TOTAL), ANSWER]
        self.start()
        t = self.wait("blocked")
        self.assertTrue(t["resume"])
        self.assertEqual(self.model.call_count, 0)
        self.two.write_text("city,amount\nB,6", encoding="utf8")
        self.assertEqual(self.post("resume", t["resume"] - 1).status_code, 409)
        self.assertEqual(self.post("resume", t["resume"]).status_code, 200)
        t2 = self.wait("done")
        self.assertEqual(t2["events"][-2]["data"]["total"], "5.8")
        self.assertEqual(
            len(
                [e for e in t2["events"] if e.get("args", {}).get("path") == SOURCE[0]]
            ),
            1,
        )
        self.assertEqual(self.post("resume", t["resume"]).status_code, 409)

    def test_source_changed_while_waiting_for_write(self):
        out = self.root / "result.csv"
        self.model.side_effect = [
            plan(TOTAL),
            {"action": "export", "path": "result.csv"},
        ]
        self.start()
        pending = self.wait("approval")
        self.assertFalse(out.exists())
        self.one.write_text("city,amount\nA,99", encoding="utf8")
        self.post("approve", pending["pending"]["seq"])
        invalid = self.wait("invalidated")
        self.assertFalse(out.exists())
        self.assertEqual(invalid["events"][1]["state"], "invalidated")
        self.assertEqual(invalid["events"][2]["state"], "valid")
        self.assertNotIn("data", invalid["events"][3])
        self.model.side_effect = [ANSWER]
        self.post("resume", invalid["resume"])
        final = self.wait("done")
        self.assertEqual(final["events"][-2]["data"]["total"], "103.2")
        self.assertFalse(out.exists())

    def test_exact_export_requires_consent_and_hash_on_download(self):
        self.model.side_effect = [
            plan(TOTAL),
            {"action": "export", "path": "result.csv"},
            ANSWER,
        ]
        self.start()
        p = self.wait("approval")["pending"]
        self.assertIn("sum(amount)", p["diff"])
        f = self.root / "result.csv"
        self.assertFalse(f.exists())
        self.assertEqual(self.post("approve", p["seq"]).status_code, 200)
        t = self.wait("done")
        row = t["events"][-2]
        self.assertEqual(row["file"]["name"], "result.csv")
        endpoint = self.path + "/files/" + str(row["seq"])
        dl = self.client.get(endpoint)
        self.assertEqual(dl.status_code, 200)
        self.assertEqual(dl.content, f.read_bytes())
        self.assertEqual(list(csv.reader(io.StringIO(dl.text)))[1], ["A", "2", "0.3"])
        self.assertEqual(self.post("approve", p["seq"]).status_code, 409)
        self.assertEqual(self.client.get(self.path + "/files/2").status_code, 404)
        f.write_text("edited", encoding="utf8")
        self.assertEqual(self.client.get(endpoint).status_code, 409)

    def test_stop_then_resume_and_reread_modified_evidence(self):
        entered, release = Event(), Event()

        def hold(ctx):
            entered.set()
            release.wait(4)
            return plan(TOTAL)

        self.model.side_effect = hold
        self.start()
        self.assertTrue(entered.wait(3))
        self.assertEqual(self.post("stop", 0).status_code, 200)
        release.set()
        task = self.wait("stopped")
        self.two.write_text("city,amount\nB,8", encoding="utf8")
        self.model.side_effect = [plan(TOTAL), ANSWER]
        self.post("resume", task["resume"])
        t = self.wait("done")
        self.assertEqual(t["events"][2]["state"], "invalidated")
        self.assertEqual(t["events"][-2]["data"]["total"], "7.8")
        self.assertEqual(
            sum(e.get("args", {}).get("path") == SOURCE[0] for e in t["events"]), 1
        )

    def test_declines_writes_in_plan_and_unselected_files(self):
        self.model.side_effect = [
            plan({"action": "write", "path": "other.txt", "content": "no"}),
            plan({"action": "read", "path": "unselected.md"}),
        ]
        self.start()
        t = self.wait("blocked")
        self.assertFalse((self.root / "other.txt").exists())
        self.assertNotIn("never-forward-this", str(t))
        self.assertEqual(self.model.call_count, 2)
        for files in [["../bad.csv"], [".env"], [SOURCE[0], SOURCE[0]], ["x"] * 9]:
            self.assertEqual(
                self.client.post(
                    BASE + "/turn",
                    json={**self.request, "request_id": uuid4().hex, "files": files},
                ).status_code,
                422,
            )

    def cloud_setup(self, name=cloud.PRO):
        self.request["model"] = name
        self.agent.planner = infer
        return self.enterContext(patch("backend.app.cloud.httpx.post"))

    def authorize(self):
        response = self.client.post(BASE + "/cloud-preview", json=self.request)
        self.assertEqual(response.status_code, 200, response.text[:85])
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(response.json()["files"], self.request["files"])
        self.request["ticket"] = response.json()["ticket"]

    @staticmethod
    def reply(result, gpt=False):
        msg = json.dumps(result)
        response = Mock(status_code=200)
        payload = {"usage": {"total_tokens": 32}}
        if gpt:
            payload.update(
                status="completed",
                output=[
                    {"type": "reasoning"},
                    {
                        "type": "message",
                        "content": [{"type": "output_text", "text": msg}],
                    },
                ],
            )
        else:
            payload["choices"] = [{"message": {"content": msg}}]
        response.json.return_value = payload
        return response

    def test_paid_review_bound_to_input_and_selection(self):
        post = self.cloud_setup()
        self.assertEqual(
            self.client.post(BASE + "/turn", json=self.request).status_code, 503
        )
        self.authorize()
        changed = {**self.request, "message": "another task"}
        self.assertEqual(
            self.client.post(BASE + "/turn", json=changed).status_code, 409
        )
        self.assertEqual(
            self.client.post(BASE + "/turn", json=self.request).status_code, 409
        )
        self.request.pop("ticket")
        self.authorize()
        self.one.write_text("city,amount\nnew,123", encoding="utf8")
        self.assertEqual(
            self.client.post(BASE + "/turn", json=self.request).status_code, 409
        )
        post.assert_not_called()
        self.request.pop("ticket")
        self.one.write_text("city,access_token\nA," + uuid4().hex, encoding="utf8")
        self.assertEqual(
            self.client.post(BASE + "/cloud-preview", json=self.request).status_code,
            422,
        )
        self.assertFalse(self.agent.threads)

    def test_paid_no_inventory_history_raw_csv_or_credential(self):
        self.model.return_value = ANSWER
        self.request.update(message="previous private local note", files=[])
        self.start()
        self.wait("done")
        self.request.update(
            thread=self.key,
            request_id=uuid4().hex,
            message="按 city 汇总 amount",
            files=SOURCE,
        )
        post = self.cloud_setup()
        self.authorize()
        post.assert_not_called()
        post.side_effect = [self.reply(plan(TOTAL)), self.reply(ANSWER)]
        self.start()
        t = self.wait("done")
        self.assertEqual((t["calls"], t["tokens"]), (2, 64))
        self.assertNotIn(self.request["ticket"], str(t))
        for call in post.call_args_list:
            self.assertEqual(call.args[0], deepseek.URL)
            self.assertEqual(call.kwargs["json"]["model"], cloud.PRO)
            msg = json.dumps(call.kwargs["json"], ensure_ascii=False)
            for value in (
                "unselected.md",
                "never-forward-this",
                "previous private local note",
                "not_for_upload",
                "hiddenrow",
                str(self.root),
                os.environ["OPENAI_API_KEY"],
                os.environ["DEEPSEEK_API_KEY"],
            ):
                self.assertNotIn(value, msg)
            self.assertIn("two.csv", msg)
        self.assertEqual(
            self.client.post(BASE + "/turn", json=self.request).status_code, 200
        )
        self.assertEqual(post.call_count, 2)

    def test_openai_response_no_file_grant(self):
        post = self.cloud_setup(cloud.GPT)
        self.request["files"] = []
        self.request["message"] = "Draft a short email."
        self.authorize()
        post.side_effect = [
            self.reply({"action": "read", "path": "unselected.md"}, True),
            self.reply(ANSWER, True),
        ]
        self.start()
        t = self.wait("done")
        self.assertEqual([r["type"] for r in t["events"]], ["user", "answer"])
        for call in post.call_args_list:
            self.assertEqual(call.args[0], cloud.OPENAI_URL)
            data = call.kwargs["json"]
            self.assertFalse(data["store"])
            self.assertEqual(data["text"]["format"]["type"], "json_object")
            self.assertNotIn("unselected.md", str(data))
            self.assertNotIn("never-forward-this", str(data))
            self.assertNotIn("two.csv", str(data))
            self.assertFalse(call.kwargs["follow_redirects"])

    def test_expiry_and_unknown_effect_do_not_restart(self):
        post = self.cloud_setup()
        self.authorize()
        ticket = self.request["ticket"]
        receipts = self.agent.reviews.pending
        receipts[ticket] = (0, *receipts[ticket][1:])
        self.assertEqual(
            self.client.post(BASE + "/turn", json=self.request).status_code, 409
        )
        post.assert_not_called()
        self.request.pop("ticket")
        self.request["model"] = "local"
        self.model.side_effect = [
            plan(TOTAL),
            {"action": "export", "path": "output.csv"},
        ]
        self.agent.planner = self.model
        self.start()
        seq = self.wait("approval")["pending"]["seq"]
        with patch("backend.app.agent.Local.apply", side_effect=OSError):
            self.post("approve", seq)
            t = self.wait("unknown")
        self.assertIsNone(t["resume"])
        self.assertEqual(self.post("resume", len(t["events"])).status_code, 409)

    def test_paid_resume_needs_renewal_and_only_newest_versions(self):
        post = self.cloud_setup()
        self.authorize()
        post.side_effect = [self.reply(plan(TOTAL)), Mock(status_code=429)]
        self.start()
        paused = self.wait("deepseek_rate")
        seq = paused["resume"]
        self.assertIsInstance(seq, int)
        self.assertEqual(self.post("resume", seq).status_code, 409)
        self.two.write_text("city,amount\nX,99", encoding="utf8")
        grant = self.post("resume-preview", seq)
        post.side_effect = [self.reply(ANSWER)]
        self.assertEqual(
            self.post("resume", seq, grant.json()["ticket"]).status_code, 200
        )
        final = self.wait("done")
        self.assertEqual(final["events"][-2]["data"]["total"], "98.8")
        self.assertNotIn('"total": "4"', str(post.call_args.kwargs["json"]))

    def test_paid_csv_cannot_request_raw_rows_or_files_outside_selection(self):
        post = self.cloud_setup()
        self.authorize()
        post.side_effect = [
            self.reply(plan({"action": "read", "path": "two.csv"})),
            self.reply(plan({"action": "read", "path": "unselected.md"})),
        ]
        self.start()
        t = self.wait("blocked")
        self.assertEqual(post.call_count, 2)
        self.assertNotIn("never-forward-this", str(t))
        self.assertNotIn("not_for_upload", str(post.call_args.kwargs["json"]))

    def test_read_approval_interruption_never_automatically_applies(self):
        self.model.side_effect = [
            plan(TOTAL),
            {"action": "export", "path": "after.csv"},
        ]
        self.start()
        self.wait("approval")
        restarted = Agent(
            self.agent.engine, root=self.root, model_list=lambda: ["local"]
        )
        self.addCleanup(restarted.close)
        ref = restarted.fetch(self.key)
        self.assertEqual(ref["status"], "interrupted")
        self.assertFalse((self.root / "after.csv").exists())
        self.assertIsNone(ref["pending"])
        self.assertTrue(workflow.resumable(ref))
        self.assertNotIn("never-forward-this", str(agent_messages(ref)))

    def test_restart_between_approval_and_execution_never_replays_a_write(self):
        self.model.side_effect = [plan(TOTAL), {"action": "export", "path": "new.csv"}]
        self.start()
        self.wait("approval")
        with self.agent.lock:
            old = self.agent.fetch(self.key)
            old["status"] = "applying"
            old["events"][-1]["state"] = "approved"
            self.agent.save(old)
        after = Agent(self.agent.engine, root=self.root, model_list=lambda: ["local"])
        self.addCleanup(after.close)
        ref = after.fetch(self.key)
        self.assertEqual(ref["status"], "interrupted")
        self.assertFalse(workflow.resumable(ref))
        self.assertFalse((self.root / "new.csv").exists())

    def test_conflicting_snapshots_do_not_replace_an_earlier_version(self):
        evaluate = workflow.evaluate

        def replace_between_steps(local, action, seen):
            if action["action"] == "aggregate":
                self.two.write_text("city,amount\nB,77", encoding="utf8")
            return evaluate(local, action, seen)

        with patch.object(workflow, "evaluate", side_effect=replace_between_steps):
            self.model.side_effect = [plan(TOTAL)]
            self.start()
            bad = self.wait("invalidated")
        self.assertEqual(self.model.call_count, 1)
        self.assertEqual(
            [r["state"] for r in bad["events"][1:4]],
            ["valid", "invalidated", "invalidated"],
        )
        self.assertNotIn("data", bad["events"][3])
        self.model.side_effect = [ANSWER]
        self.post("resume", bad["resume"])
        self.assertEqual(self.wait("done")["events"][-2]["data"]["total"], "76.8")

    def test_external_edit_after_verified_write_is_not_overwritten(self):
        entered, release = Event(), Event()
        calls = iter([plan(TOTAL), {"action": "export", "path": "saved.csv"}])

        def hold(ctx):
            a = next(calls, None)
            if a:
                return a
            entered.set()
            release.wait(4)
            return ANSWER

        self.model.side_effect = hold
        self.start()
        self.post("approve", self.wait("approval")["pending"]["seq"])
        self.assertTrue(entered.wait(3))
        target = self.root / "saved.csv"
        self.assertTrue(target.is_file())
        target.write_text("manual change", encoding="utf8")
        release.set()
        t = self.wait("invalidated")
        self.assertIsNone(t["resume"])
        self.assertEqual(target.read_text("utf8"), "manual change")
        self.assertFalse(any("file" in row for row in t["events"]))

    def test_paid_request_limit_is_enforced_before_sending(self):
        post = self.cloud_setup()
        self.authorize()
        actions = [
            plan(TOTAL),
            *[{**TOTAL, "op": op} for op in ("average", "max", "min", "count")],
            {"action": "csv", "path": "two.csv"},
        ]
        post.side_effect = [self.reply(v) for v in actions]
        self.start()
        t = self.wait("limit")
        self.assertEqual(post.call_count, cloud.MAX_CALLS)
        self.assertIsNotNone(t["resume"])

    def test_no_network_on_configured_secret_or_disabled_service(self):
        post = self.cloud_setup()
        for provider in ("OPENAI_API_KEY", "DEEPSEEK_API_KEY"):
            secret = os.environ[provider]
            r = self.client.post(
                BASE + "/cloud-preview", json={**self.request, "message": secret}
            )
            self.assertEqual(r.status_code, 422)
            self.assertNotIn(secret, r.text)
            self.two.write_text("a,b\n1," + secret, encoding="utf8")
            r = self.client.post(BASE + "/cloud-preview", json=self.request)
            self.assertEqual(r.status_code, 422)
            self.assertNotIn(secret, r.text)
        with patch.dict(os.environ, GAIT_CLOUD_FILES="0"):
            self.assertFalse(any(cloud.options().values()))
            self.assertEqual(
                self.client.post(
                    BASE + "/cloud-preview", json=self.request
                ).status_code,
                503,
            )
        post.assert_not_called()

    def test_csv_export_neutralizes_formulas_and_keeps_negative_numbers(self):
        self.one.write_text("city,amount\n=1+2,-2.75\n＠bad,3\n", encoding="utf8")
        self.model.side_effect = [
            plan(TOTAL),
            {"action": "export", "path": "summary.csv"},
        ]
        self.start()
        self.wait("approval")
        data = self.agent.fetch(self.key)["pending"]["content"]
        rows = list(csv.reader(io.StringIO(data)))
        self.assertIn(["'=1+2", "1", "-2.75"], rows)
        self.assertIn(["'＠bad", "1", "3"], rows)

    def test_openai_full_receives_only_approved_text_matches(self):
        post = self.cloud_setup(cloud.GPT_FULL)
        names = ["a.md", "b.txt"]
        (self.root / names[0]).write_text(
            "status\nMilestone: Friday\n", encoding="utf8"
        )
        (self.root / names[1]).write_text(
            "status\nline\nmilestone: Monday\n", encoding="utf8"
        )
        self.request.update(files=names, message="找 Milestone 并标出出处")
        self.authorize()
        search = {"action": "search", "query": "Milestone", "paths": names}
        post.side_effect = [self.reply(plan(search), True), self.reply(ANSWER, True)]
        self.start()
        t = self.wait("done")
        result = t["events"][-2]["data"]
        self.assertEqual(result["matched"], 2)
        self.assertEqual(result["scanned"], 5)
        self.assertEqual(
            result["rows"],
            [["a.md", "2", "Milestone: Friday"], ["b.txt", "3", "milestone: Monday"]],
        )
        request = post.call_args.kwargs["json"]
        self.assertEqual(request["model"], cloud.GPT_FULL)
        self.assertFalse(request["store"])
        self.assertNotIn("never-forward-this", str(request))
        self.assertIn("Friday", str(request))

    def test_search_is_bounded_and_csv_access_cannot_be_bypassed(self):
        from .app.analysis_tools import search_text

        res = search_text({"alpha.md": "a.b\naxb\n" * 135}, {"query": "a.b"})
        self.assertEqual(res["matched"], 135)
        self.assertEqual(len(res["rows"]), 120)
        self.assertTrue(res["truncated"])
        self.assertEqual(res["rows"][1][1], "3")
        with self.assertRaises(ValueError):
            search_text({"sample.csv": "header\nprivate"}, {"query": "private"})
        post = self.cloud_setup()
        self.authorize()
        post.return_value = self.reply(
            plan({"action": "search", "query": "private", "paths": SOURCE})
        )
        self.start()
        self.wait("blocked")
        self.assertNotIn("not_for_upload", str(post.call_args.kwargs["json"]))

    def test_suggestions_never_grant_permission(self):
        post = self.cloud_setup()
        self.request.update(files=[], message="请总结 unselected.md 和 two.csv。")
        res = self.client.post(BASE + "/cloud-preview", json=self.request)
        self.assertEqual(res.json()["files"], [])
        self.assertEqual(res.json()["suggestions"], ["unselected.md", "two.csv"])
        self.request["ticket"] = res.json()["ticket"]
        post.side_effect = [
            self.reply({"action": "read", "path": "unselected.md"}),
            self.reply(ANSWER),
        ]
        self.start()
        t = self.wait("done")
        self.assertEqual([e["type"] for e in t["events"]], ["user", "answer"])
        self.assertNotIn("never-forward-this", str(post.call_args.kwargs["json"]))

    def test_invalid_python_check_is_never_run_on_csv(self):
        self.model.side_effect = [
            plan({"action": "check", "path": SOURCE[0]}),
            plan(TOTAL, {"action": "csv", "path": SOURCE[0]}),
            ANSWER,
        ]
        self.start()
        t = self.wait("done")
        self.assertEqual(
            [step["args"]["action"] for step in t["events"][0]["plan"]["steps"]],
            ["inspect", "inspect", "aggregate"],
        )
        self.assertEqual(t["events"][-2]["data"]["total"], "4")
        self.assertNotIn(
            "check", workflow.tools_for(self.agent.fetch(self.key)["work"])
        )

    def test_paged_edit_requires_all_lines_from_this_turn(self):
        # Disable automatic expansion to exercise the manual second-page path.
        from .app.policy import CONTINUE

        self.enterContext(
            patch.object(self.agent.policy, "decide", return_value={"action": CONTINUE})
        )
        file = self.root / "long.md"
        old = "one line\n" * 122
        file.write_bytes(old.encode())
        self.request.update(files=[file.name], message="Revise long.md")
        first = {"action": "read", "path": file.name}
        edit = {"action": "write", "path": file.name, "content": "new content"}
        self.model.side_effect = [
            plan(first),
            edit,
            {"action": "read", "path": file.name, "start": 121},
            edit,
            ANSWER,
        ]
        self.start()
        t = self.wait("approval")
        self.assertEqual(t["events"][3]["state"], "failed")
        self.assertEqual(file.read_text("utf8"), old)
        self.post("approve", t["pending"]["seq"])
        self.wait("done")
        self.assertEqual(file.read_text("utf8"), "new content")

    def test_changed_cloud_input_fails_before_data_is_processed(self):
        from .app.analysis_tools import evaluate
        from .app.local_tools import Local, digest

        local = Local(self.root)
        versions = {p: digest(local.read(p)) for p in SOURCE}
        self.one.write_text("changed,name\nsensitive-field,x", encoding="utf8")
        with (
            patch("backend.app.analysis_tools.aggregate") as calc,
            self.assertRaisesRegex(ValueError, "Source changed"),
        ):
            evaluate(local, TOTAL, {}, reviewed=versions)
        calc.assert_not_called()

    def test_file_counts_are_already_in_an_aggregate(self):
        by_file = {
            "action": "aggregate",
            "paths": SOURCE,
            "op": "count",
            "group_by": "$file",
        }
        self.assertEqual(workflow.compact([by_file, TOTAL]), [TOTAL])
        self.assertEqual(workflow.compact([by_file]), [by_file])
        distinct = {**by_file, "filter_column": "city", "filter_value": "B"}
        self.assertEqual(workflow.compact([distinct, TOTAL]), [distinct, TOTAL])

    def test_complete_old_turn_cannot_reauthorize_an_edit(self):
        file = self.root / "unselected.md"
        self.request.update(files=[file.name], message="Read this document")
        self.model.side_effect = [plan({"action": "read", "path": file.name}), ANSWER]
        self.start()
        self.wait("done")
        self.request.update(
            thread=self.key,
            request_id=uuid4().hex,
            message="Analyze city",
            files=SOURCE,
        )
        edit = {"action": "write", "path": file.name, "content": "not permitted"}
        self.model.side_effect = [plan(TOTAL), edit, edit]
        self.start()
        self.wait("blocked")
        self.assertEqual(file.read_text("utf8"), "never-forward-this")

    def test_planned_read_expands_into_a_verified_checkpoint(self):
        name = "long.txt"
        (self.root / name).write_bytes(
            ("header\n" * 120 + "last verified line").encode()
        )
        self.request.update(files=[name], message="Summarize the selected text")
        self.model.side_effect = [plan({"action": "read", "path": name}), ANSWER]
        self.start()
        done = self.wait("done")
        reads = [e for e in done["events"] if e.get("args", {}).get("action") == "read"]
        self.assertEqual(len(reads), 2)
        self.assertEqual(reads[0]["decision"]["expanded"], 121)
        self.assertIn("last verified line", reads[1]["text"])
        self.assertEqual(done["events"][0]["plan"]["steps"][-1]["seq"], reads[1]["seq"])
        self.assertEqual(done["calls"], 2)

    def test_inspecting_eight_files_does_not_consume_eight_model_turns(self):
        sources = [str(n) + ".txt" for n in range(8)]
        for name in sources:
            (self.root / name).write_text("hello", encoding="utf8")
        self.request.update(files=sources, message="Find hello")
        self.model.side_effect = [
            plan({"action": "search", "paths": sources, "query": "hello"}),
            ANSWER,
        ]
        self.start()
        done = self.wait("done")
        self.assertFalse(any(r.get("boundary") == "budget" for r in done["events"]))
        self.assertEqual(done["events"][-2]["data"]["matched"], 8)

    def test_only_same_origin_can_read_local_input_lists(self):
        endpoint = BASE + "/files?space=project"
        self.assertEqual(
            self.client.get(
                endpoint, headers={"origin": "https://external.invalid"}
            ).status_code,
            403,
        )
        r = self.client.get(endpoint)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.headers["cache-control"], "no-store")
        self.assertEqual(r.headers["x-content-type-options"], "nosniff")
        self.assertEqual(r.headers["x-frame-options"], "DENY")
