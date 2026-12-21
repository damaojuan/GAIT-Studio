"""Offline checks of the API surface, local file boundaries and virtual-app adapter."""

import json
import os
import tempfile
from pathlib import Path
from unittest import TestCase
from unittest.mock import Mock, patch
from uuid import uuid4

from fastapi.testclient import TestClient

from .app.agent import parse_action
from .app.local_tools import Local
from .app.main import build_app
from .app.world_tools import AppSession, ToolIssue, invoke


class WorkspaceTests(TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.folder = Path(tmp)
        self.enterContext(patch.dict(os.environ, GAIT_RUNTIME_CONFIG="off", GAIT_DEEPSEEK="0"))
        self.client = self.enterContext(TestClient(build_app("sqlite:///" + tmp + "/test.db")))

    def test_starter_data_and_service_scope(self):
        self.assertEqual(self.client.get("/api/v1/health").json(), {"service": "gait-studio"})
        documented = self.client.get("/openapi.json").json()["paths"]
        self.assertTrue(all(p == "/api/v1/health" or p.startswith("/api/v1/agent/") for p in documented))
        info = self.client.post(
            "/api/v1/agent/csv-preview",
            json={"space": "project", "path": "orders.csv", "column": 1},
        )
        self.assertEqual(info.status_code, 200)
        self.assertEqual(info.json()["rows"], 30)
        self.assertEqual(info.json()["top"], [["shipped", 18], ["pending", 8], ["returned", 4]])
        self.assertEqual(info.headers["cache-control"], "no-store")
        self.assertEqual(self.client.get("/api/v1/agent/threads").json(), [])

    def test_browser_check_and_secret_filter(self):
        endpoint = "/api/v1/agent/turn"
        key = uuid4().hex
        request = dict(space="project", message=key, request_id=uuid4().hex, model="local")
        with patch.dict(os.environ, DEEPSEEK_API_KEY=key):
            response = self.client.post(endpoint, json=request)
            self.assertEqual(response.status_code, 422)
            self.assertNotIn(key, response.text)
            self.assertEqual(self.client.get("/api/v1/agent/threads").json(), [])
            self.assertEqual(
                self.client.post(endpoint, json=request, headers={"origin": "https://example.org"}).status_code, 403
            )
            self.assertEqual(self.client.post(endpoint, content=json.dumps(request)).status_code, 403)
            with self.assertRaises(ValueError):
                parse_action(json.dumps({"action": "answer", "answer": key}))
            (self.folder / "notes.txt").write_text(key)
            with self.assertRaises(ValueError):
                Local(self.folder).read("notes.txt")

    def test_sensitive_csv_is_blocked_for_all_local_tools(self):
        filename = "accounts.csv"
        (self.folder / filename).write_text("name,access_token\nrow," + uuid4().hex)
        local = Local(self.folder)
        for kind in ("csv", "read"):
            with self.assertRaises(ValueError):
                local.run({"action": kind, "path": filename}, {})
        self.assertNotIn("access_token", local.run({"action": "search", "query": "name"}, {}))

    def test_bounded_collection(self):
        requester = Mock()
        session = AppSession(requester)
        session.request = Mock(side_effect=[[{"id": 1}], {"rows": [{"id": 2}]}, []])
        self.assertEqual(session.fetch_all("store", "orders", 3), [{"id": 1}, {"id": 2}])
        session.request = Mock(return_value=[{"id": 1}])
        with self.assertRaisesRegex(ToolIssue, "page cap"):
            session.fetch_all("store", "orders", 2)
        self.assertEqual(session.request.call_count, 2)

    def test_virtual_account_session_is_internal(self):
        access = uuid4().hex

        def dispatch(app, api, **args):
            if app == "api_docs":
                fields = ["email", "password"] if args["api_name"] == "login" else ["access_token"]
                return {"method": "GET", "parameters": [{"name": name} for name in fields]}
            if api == "show_profile":
                return {"email": "virtual-user"}
            if api == "show_account_passwords":
                return [{"account_name": "store", "password": uuid4().hex}]
            if api == "login":
                self.assertEqual(args["email"], "virtual-user")
                return {"access_token": access}
            self.assertEqual(args, {"access_token": access})
            return {"items": []}

        requester = Mock()
        requester.request.side_effect = dispatch
        session = AppSession(requester)
        action = {"action": "call", "app": "store", "api": "show_orders"}
        for _ in range(2):
            self.assertEqual(invoke(session, ["store"], action, False), {"result": {"items": []}})
        self.assertEqual(sum(c.args[1] == "login" for c in requester.request.call_args_list), 1)
        with self.assertRaises(ValueError):
            invoke(session, ["store"], action | {"params": {"access_token": access}}, True)
