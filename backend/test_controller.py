"""Offline controller contracts, with a separate opt-in GPU check."""

import json
import os
import tempfile
from pathlib import Path
from unittest import TestCase, skipUnless
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient

from .app.controller import (
    ACTIONS,
    COMPRESS,
    CONTINUE,
    EXPAND,
    PAUSE,
    IncompatibleAdapter,
    load_recipe,
)
from .app.ledger import ExecutionLedger, invalidate_files
from .app.main import build_app
from .app.policy import Policy, check_packet, safe_text
from .app.world_tools import AppSession, ToolIssue, World, next_page

URL = "/api/v1/agent/controller"
SETTINGS = {"controller": {"python": "local", "model": "base", "adapter": "adapter"}}


def prediction():
    return {
        "probabilities": {CONTINUE: 0.01, PAUSE: 0.19, EXPAND: 0.10, COMPRESS: 0.70},
        "latency_ms": 123,
        "prompt_tokens": 427,
    }


class ControllerTests(TestCase):
    def policy(self):
        with patch("backend.app.policy.runtime_config", return_value=SETTINGS):
            return Policy()

    def test_rule_mode_is_explicit(self):
        with patch("backend.app.policy.runtime_config", return_value={}):
            p = Policy()
        self.assertEqual(p.snapshot()["status"], "unconfigured")
        with patch.object(p, "predict") as infer:
            result = p.decide("pre_commit", check_packet())
            infer.assert_not_called()
        self.assertEqual((result["source"], result["scores"]), ("rules", {}))

    def test_bad_config_does_not_launch_a_worker(self):
        with patch(
            "backend.app.policy.runtime_config", return_value={"controller": None}
        ):
            p = Policy()
        with patch.object(p, "predict") as infer:
            r = p.decide("pagination", check_packet())
            infer.assert_not_called()
        self.assertEqual((r["source"], r["issue"]), ("fallback", "config"))

    def test_online_mask_selects_only_a_legal_action(self):
        p = self.policy()
        self.assertEqual(p.snapshot()["status"], "configured")
        with patch.object(p, "predict", return_value=prediction()):
            for category, expected in [
                ("pre_commit", PAUSE),
                ("error", PAUSE),
                ("pagination", EXPAND),
                ("budget", CONTINUE),
            ]:
                result = p.decide(category, check_packet())
                self.assertEqual(result["source"], "controller")
                self.assertEqual(result["raw_action"], COMPRESS)
                self.assertEqual(result["action"], expected)
            packet = check_packet()
            packet["budget"]["tokens_used"] = 65000
            self.assertEqual(p.decide("budget", packet)["action"], COMPRESS)

    def test_invalid_outputs_are_never_presented_as_controller_decisions(self):
        p = self.policy()
        for field, value in [
            ("probabilities", {}),
            ("probabilities", dict.fromkeys(ACTIONS, 0.5)),
            ("latency_ms", float("nan")),
            ("prompt_tokens", True),
            ("prompt_tokens", 1281),
        ]:
            with patch.object(
                p, "predict", return_value={**prediction(), field: value}
            ):
                decision = p.decide("error", check_packet())
                self.assertEqual(decision["source"], "fallback")
                self.assertEqual(decision["scores"], {})
                self.assertEqual(p.snapshot()["issue"], "invalid_output")

    def test_self_test_cannot_select_a_path_or_create_a_task(self):
        with (
            tempfile.TemporaryDirectory() as d,
            patch("backend.app.policy.runtime_config", return_value=SETTINGS),
            TestClient(
                build_app("sqlite:///" + (Path(d) / "test.db").as_posix())
            ) as client,
        ):
            agent = client.app.state.agent
            self.assertEqual(client.get(URL).json()["status"], "configured")
            self.assertEqual(
                client.post(
                    URL + "/check", json={}, headers={"origin": "https://example.org"}
                ).status_code,
                403,
            )
            with patch.object(
                agent.policy, "predict", return_value=prediction()
            ) as run:
                response = client.post(
                    URL + "/check", json={"model": "unexpected", "path": "other"}
                )
                run.assert_called_once_with(check_packet())
                self.assertNotIn("unexpected", response.text)
                self.assertEqual(response.json()["decision"]["source"], "controller")
            self.assertFalse(agent.threads)
            with patch.object(
                agent.policy, "predict", side_effect=RuntimeError("sensitive detail")
            ):
                response = client.post(URL + "/check", json={})
                self.assertNotIn("sensitive detail", response.text)
                self.assertEqual(response.json()["status"], "fallback")
            agent.active.add("existing")
            self.assertEqual(client.post(URL + "/check", json={}).status_code, 409)

    def test_only_compatible_adapter_recipes_are_accepted(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d)
            (path / "controller_config.json").write_text(
                json.dumps(
                    {
                        "actions": [CONTINUE, PAUSE, EXPAND, COMPRESS],
                        "controller_system": "different",
                        "max_prompt_length": 1280,
                    }
                )
            )
            with self.assertRaises(IncompatibleAdapter):
                load_recipe(path, path)

    def test_packet_redaction_and_lengths(self):
        for label in ("api_key", "authorization", "password", "access_token"):
            self.assertNotIn("privatevalue", safe_text({label: "privatevalue"}, 100))
        self.assertLess(len(safe_text("a" * 300, 30)), 50)

    def test_invalidation_propagates_and_survives_reload(self):
        ledger = ExecutionLedger()
        ledger.source("file:a", "v1")
        ledger.put("2", "2", ["file:a"], {}, "read", "valid", "read")
        ledger.put("3", "3", ["2"], {}, "computed", "valid", "read")
        t = {
            "ledger": ledger.export(),
            "events": [
                {"seq": 2, "state": "valid"},
                {"seq": 3, "state": "valid", "data": {"old": True}},
            ],
        }
        invalidate_files(t, {"a"})
        restored = ExecutionLedger.restore(json.loads(json.dumps(t["ledger"])))
        self.assertFalse(restored.valid("3"))
        self.assertNotIn("data", t["events"][-1])
        self.assertEqual(t["events"][-1]["state"], "invalidated")

    def test_only_documented_read_pages_may_expand(self):
        schema = {
            "method": "GET",
            "parameters": [
                {"name": "page_index", "default": 0},
                {"name": "page_limit", "default": 2},
            ],
        }
        items = [{}, {}]
        self.assertEqual(next_page(schema, {}, items)["next"], 1)
        self.assertEqual(
            next_page(schema, {"page_index": 2}, {"rows": items})["next"], 3
        )
        self.assertIsNone(next_page({**schema, "method": "POST"}, {}, items))
        self.assertIsNone(next_page(schema, {}, items[:1]))
        self.assertIsNone(next_page(schema, {"page_index": 49}, items))
        self.assertIsNone(next_page(schema, {"page_limit": 62}, items * 31))

    def test_coverage_check_is_read_only_and_aborts_on_changes(self):
        session = AppSession(Mock())
        session.coverage = Mock(return_value=True)
        session.request = Mock(side_effect=[[{"id": 1}], [{"id": 2}]])
        with self.assertRaises(ToolIssue):
            session.fetch_all("app", "list", 12)
        self.assertEqual(session.request.call_count, 2)
        self.assertTrue(
            all(c.kwargs == {"page_index": 0} for c in session.request.call_args_list)
        )

    def test_world_sends_only_a_boolean_in_reply_to_a_coverage_request(self):
        world = World.__new__(World)
        world.remote = Mock()
        probe = {"source": "items", "count": 2}
        world.remote.receive.side_effect = [{"coverage": probe}, "{}"]
        check = Mock(return_value=True)
        self.assertEqual(world.run({"action": "collect"}, coverage=check), "{}")
        check.assert_called_once_with(probe)
        world.remote.send.assert_called_with(True)

    @skipUnless(
        os.environ.get("GAIT_TEST_CONTROLLER") == "1",
        "Needs a local GAIT 7B adapter and GPU",
    )
    def test_real_local_inference(self):
        p = Policy()
        try:
            d = p.decide("pre_commit", check_packet())
            self.assertEqual(d["source"], "controller", p.snapshot())
            self.assertEqual(set(d["scores"]), set(ACTIONS))
            self.assertIn(d["action"], d["allowed"])
        finally:
            p.close()
