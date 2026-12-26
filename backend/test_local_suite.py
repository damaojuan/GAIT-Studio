"""End-to-end local tool coverage with disposable inputs and no external model calls."""

import io
import json
import os
import socket
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless
from unittest.mock import Mock, patch
from uuid import uuid4
from zipfile import ZipFile

from docx import Document
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook
from pypdf import PdfReader, PdfWriter

from .app import _browser, cloud, operations, workflow
from .app.agent import agent_messages
from .app.documents import extract, render, report_bytes
from .app.local_tools import Local
from .app.main import build_app

API = "/api/v1/agent"
ANSWER = {"action": "answer", "answer": "操作已核验"}


class LocalSuite(TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(
            patch.dict(
                os.environ,
                GAIT_RUNTIME_CONFIG="off",
                GAIT_CLOUD_FILES="1",
                GAIT_DEEPSEEK="1",
                DEEPSEEK_API_KEY=uuid4().hex,
            )
        )
        self.client = self.enterContext(
            TestClient(build_app("sqlite:///" + (self.root / "test.db").as_posix()))
        )
        self.agent = self.client.app.state.agent
        self.agent.policy.configured = False
        self.agent.folders["project"] = self.root
        self.agent.model_list = lambda: ["test"]
        self.agent.planner = Mock(
            side_effect=AssertionError("Unexpected model request")
        )
        self.file("a.csv", "name,price\nA,4\nB,3\n")
        self.file("a.txt", "文档内容\n摘要 & <note>")
        self.file("add.py", "print(sum(int(r['price']) for r in rows))\n")
        self.file(
            "page.html",
            "<title>课堂</title><h1>学期</h1><p>课程42</p><script>document.body.innerText='changed'</script>",
        )

    def file(self, name, text):
        (self.root / name).write_bytes(text.encode())

    def book(self, filename="sales.xlsx"):
        book = Workbook()
        book.active.title = "概要"
        book.active.append(["name", "price"])
        book.active.append(["never-upload-this", 900])
        ws = book.create_sheet("订单")
        ws.append(["name", "price"])
        ws.append(["A", 4])
        ws.append(["B", 8])
        hidden = book.create_sheet("隐藏")
        hidden.sheet_state = "hidden"
        book.save(self.root / filename)

    def post(self, spec=None, paths=(), **more):
        body = {
            "space": "project",
            "request_id": uuid4().hex,
            "files": list(paths),
            "message": "核验操作",
            "model": operations.DIRECT if spec else "test",
            "tool": spec,
        }
        return self.client.post(API + "/turn", json={**body, **more})

    def run_task(self, spec=None, paths=(), **more):
        r = self.post(spec, paths, **more)
        self.assertEqual(r.status_code, 200, r.text[:150])
        self.thread = API + "/threads/" + r.json()["id"]
        return self.wait()

    def wait(self):
        deadline = time.monotonic() + 37
        while time.monotonic() < deadline:
            t = self.client.get(self.thread).json()
            if t["status"] not in ("running", "applying", "stopping"):
                return t
            time.sleep(0.03)
        self.fail("worker timed out")

    def status(self, t, expected):
        self.assertEqual(
            t["status"],
            expected,
            [(r.get("state"), r["text"][:160]) for r in t["events"]],
        )

    def approve(self, t, verb="approve"):
        self.status(t, "approval")
        seq = t["pending"]["seq"]
        r = self.client.post(self.thread + "/" + verb, json={"seq": seq})
        self.assertEqual(r.status_code, 200, r.text[:150])
        return self.wait()

    def preview(self, path, **more):
        return self.client.post(
            API + "/document-preview", json=dict(space="project", path=path, **more)
        )

    def test_excel_preview_and_aggregate(self):
        self.book()
        p = self.preview("sales.xlsx", sheet="订单").json()
        self.assertEqual(p["sheets"], ["概要", "订单"])
        self.assertEqual(p["sample"], [["A", "4"], ["B", "8"]])
        self.assertEqual(self.preview("sales.xlsx", sheet="隐藏").status_code, 422)
        t = self.run_task(
            {"kind": "aggregate", "op": "sum", "column": "price", "group_by": "name"},
            ["sales.xlsx", "a.csv"],
            sheets={"sales.xlsx": "订单"},
        )
        self.status(t, "done")
        result = t["events"][-2]
        self.assertEqual(result["data"]["total"], "19")
        self.assertEqual(result["data"]["worksheets"], {"sales.xlsx": "订单"})
        self.assertEqual(t["calls"], 0)
        self.agent.planner.assert_not_called()
        r = self.client.get(self.thread + f"/exports/{result['seq']}?fmt=xlsx")
        self.assertEqual(r.status_code, 200)
        ws = load_workbook(io.BytesIO(r.content)).active
        self.assertEqual(list(ws.values)[1:], [("A", 2, 8), ("B", 2, 11)])
        self.assertEqual(ws.freeze_panes, "A2")
        self.assertTrue(ws.auto_filter.ref)

    def test_convert_and_report(self):
        t = self.run_task({"kind": "convert", "format": "pdf"}, ["a.txt"])
        self.assertFalse((self.root / "a.pdf").exists())
        self.assertIn("文档内容", t["pending"]["diff"])
        t = self.approve(t)
        self.status(t, "done")
        seq = t["events"][-2]["seq"]
        file = self.client.get(self.thread + f"/files/{seq}").content
        self.assertEqual(file, (self.root / "a.pdf").read_bytes())
        self.assertIn("文档内容", self.preview("a.pdf").json()["text"])
        seq = t["events"][-1]["seq"]
        for fmt in ("docx", "pdf"):
            r = self.client.get(self.thread + f"/exports/{seq}?fmt={fmt}")
            self.assertEqual(r.status_code, 200)
            self.assertIn("任务报告", extract("." + fmt, r.content)[0])
        t = self.approve(
            self.run_task({"kind": "convert", "format": "docx"}, ["a.pdf"])
        )
        self.status(t, "done")
        self.assertIn("文档内容", self.preview("a.docx").json()["text"])

    def test_office_invalid_only_text_and_privacy(self):
        self.file("bad.docx", "not an archive")
        self.assertEqual(self.preview("bad.docx").status_code, 422)
        writer = PdfWriter()
        writer.add_blank_page(width=120, height=150)
        writer.write(self.root / "scan.pdf")
        self.assertIn("OCR", self.preview("scan.pdf").json()["detail"])
        book = Workbook()
        book.active.append(["name", "password"])
        book.active.append(["A", "blocked"])
        book.save(self.root / "s.xlsx")
        self.assertEqual(self.preview("s.xlsx").status_code, 422)
        with ZipFile(self.root / "bad.docx", "w") as z:
            z.writestr("word/vbaProject.bin", "blocked")
        self.assertEqual(self.preview("bad.docx").status_code, 422)
        self.assertEqual(self.preview("../a.txt").status_code, 422)

    def test_word_body_and_table_search(self):
        doc = Document()
        doc.add_paragraph("需求说明")
        table = doc.add_table(rows=1, cols=2)
        table.cell(0, 0).text = "事项"
        table.cell(0, 1).text = "文档内容"
        doc.save(self.root / "brief.docx")
        pdf = render(".pdf", "# 数据\n文档内容")
        (self.root / "brief.pdf").write_bytes(pdf)
        self.assertIn("文档内容", PdfReader(io.BytesIO(pdf)).pages[0].extract_text())
        t = self.run_task(
            {"kind": "search", "query": "文档内容"},
            ["brief.docx", "a.txt", "brief.pdf"],
        )
        self.status(t, "done")
        self.assertEqual(t["events"][-2]["data"]["matched"], 3)

    def test_agent_saves_typed_excel_without_formulas(self):
        self.file("a.csv", "name,price\n=2+2,5\nB,7\n")
        self.agent.planner.side_effect = [
            {
                "action": "aggregate",
                "paths": ["a.csv"],
                "group_by": "name",
                "column": "price",
                "op": "sum",
            },
            {"action": "export", "path": "汇总.xlsx"},
            ANSWER,
        ]
        t = self.run_task(paths=["a.csv"])
        self.status(t, "approval")
        self.assertFalse((self.root / "汇总.xlsx").exists())
        t = self.approve(t)
        self.status(t, "done")
        ws = load_workbook(self.root / "汇总.xlsx").active
        self.assertEqual(ws["A2"].value, "=2+2")
        self.assertEqual(ws["A2"].data_type, "s")
        self.assertEqual(ws["C2"].data_type, "n")
        self.assertEqual(
            t["events"][-2]["file"]["bytes"], (self.root / "汇总.xlsx").stat().st_size
        )
        name = self.thread + "/files/" + str(t["events"][-2]["seq"])
        self.assertEqual(self.client.get(name).status_code, 200)
        with (self.root / "汇总.xlsx").open("ab") as f:
            f.write(b"new")
        self.assertEqual(self.client.get(name).status_code, 409)
        self.assertRaises(
            ValueError,
            Local(self.root).proposal,
            {"path": "汇总.xlsx", "content": "x"},
            {},
        )

    def test_excel_formulas_not_evaluated(self):
        book = Workbook()
        book.active.append(["name", "price"])
        book.active.append(["A", "=3+1"])
        book.save(self.root / "f.xlsx")
        self.assertEqual(self.preview("f.xlsx").json()["formulas"], 1)
        t = self.run_task(
            {"kind": "aggregate", "column": "price", "op": "sum"}, ["f.xlsx"]
        )
        self.status(t, "blocked")

    def test_cloud_scope_sheet_and_recheck(self):
        self.book()
        model = next(iter(cloud.PROVIDERS))
        body = {
            "space": "project",
            "message": "sum price",
            "files": ["sales.xlsx"],
            "model": model,
            "request_id": uuid4().hex,
            "sheets": {"sales.xlsx": "订单"},
        }
        with patch.object(cloud, "verify"):
            preview = self.client.post(API + "/cloud-preview", json=body).json()
            self.assertEqual(preview["sheets"], body["sheets"])
            self.assertEqual(
                self.client.post(
                    API + "/turn",
                    json={**body, "ticket": preview["ticket"], "sheets": {}},
                ).status_code,
                409,
            )
            preview = self.client.post(API + "/cloud-preview", json=body).json()
            self.agent.planner.side_effect = [
                {
                    "action": "aggregate",
                    "paths": ["sales.xlsx"],
                    "op": "sum",
                    "column": "price",
                },
                ANSWER,
            ]
            t = self.run_task(
                **{k: v for k, v in body.items() if k != "files"},
                paths=body["files"],
                ticket=preview["ticket"],
            )
            self.status(t, "done")
            self.assertEqual(t["events"][-2]["data"]["total"], "12")
            for args in self.agent.planner.call_args_list:
                messages = json.dumps(agent_messages(args.args[0]), ensure_ascii=False)
                self.assertNotIn("never-upload-this", messages)
                self.assertNotIn("概要", messages)
                self.assertNotIn("sample", messages)
            w = self.agent.fetch(t["id"])["work"]
            self.assertRaises(
                ValueError,
                workflow.validate_step,
                Local(self.root),
                w,
                {"action": "read", "path": "sales.xlsx"},
            )
            with (self.root / "sales.xlsx").open("ab") as f:
                f.write(b"same-data-different-file")
            self.assertIn("sales.xlsx", workflow.stale(Local(self.root), w))

    def test_copy_move_skip_and_no_overwrite(self):
        self.file("same.csv", (self.root / "a.csv").read_text())
        dest = self.root / "整理/表格"
        dest.mkdir(parents=True)
        (dest / "a.csv").write_text("original")
        t = self.run_task({"kind": "organize"}, ["a.csv", "same.csv"])
        self.status(t, "approval")
        self.assertEqual(t["pending"]["path"], "整理/表格/a (2).csv")
        t = self.approve(t)
        self.status(t, "done")
        self.assertEqual((dest / "a.csv").read_text(), "original")
        self.assertEqual(
            (dest / "a (2).csv").read_bytes(), (self.root / "a.csv").read_bytes()
        )
        self.assertTrue(t["events"][-2]["native"]["skipped"])
        self.assertTrue((self.root / "same.csv").is_file())
        t = self.run_task(
            {"kind": "organize", "move": True, "folder": "分类"}, ["a.txt"]
        )
        self.assertFalse((self.root / "分类").exists())
        self.assertTrue(t["pending"]["move"])
        t = self.approve(t)
        self.status(t, "done")
        self.assertFalse((self.root / "a.txt").exists())
        self.assertTrue((self.root / "分类/文档/a.txt").is_file())
        self.assertEqual(t["calls"], 0)

    def test_changed_source_or_new_target(self):
        spec = {"kind": "organize", "move": True}
        t = self.run_task(spec, ["a.txt"])
        self.file("a.txt", "changed")
        self.status(self.approve(t), "invalidated")
        self.assertFalse((self.root / "整理").exists())
        t = self.run_task(spec, ["a.txt"])
        target = self.root / t["pending"]["path"]
        target.parent.mkdir(parents=True)
        target.write_text("unrelated")
        self.status(self.approve(t), "invalidated")
        self.assertEqual(target.read_text(), "unrelated")
        self.assertEqual((self.root / "a.txt").read_text(), "changed")
        t = self.run_task({**spec, "folder": "../escape"}, ["a.txt"])
        self.status(t, "blocked")

    def test_reject_and_no_replay(self):
        t = self.run_task({"kind": "python"}, ["add.py", "a.csv"])
        seq = t["pending"]["seq"]
        self.assertIn("sum", t["pending"]["diff"])
        self.status(self.approve(t, "reject"), "rejected")
        self.assertEqual(
            self.client.post(self.thread + "/approve", json={"seq": seq}).status_code,
            409,
        )
        self.assertEqual(
            self.post({"kind": "python", "code": "5"}, model="test").status_code, 422
        )
        self.assertEqual(self.post(None, model=operations.DIRECT).status_code, 422)
        self.assertEqual(
            self.post({"kind": "browse", "url": "https://localhost/"}).status_code, 422
        )

    def test_python_worker_runs_selected_table(self):
        t = self.run_task({"kind": "python"}, ["add.py", "a.csv"])
        self.status(t, "approval")
        self.assertEqual(t["pending"]["input"], "a.csv")
        t = self.approve(t)
        self.status(t, "done")
        self.assertEqual(t["events"][-2]["native"]["output"], "7")
        self.agent.planner.assert_not_called()
        t = self.run_task({"kind": "python", "code": "sum(n*n for n in range(6))"})
        t = self.approve(t)
        self.status(t, "done")
        self.assertEqual(t["events"][-2]["native"]["output"], "55")

    def test_python_deny_host_and_limit(self):
        for code in [
            "import os\nprint(os.getcwd())",
            "open('test.db')",
            "print('x'*20000)",
            "while True: pass",
        ]:
            with self.subTest(code=code):
                t = self.run_task({"kind": "python", "code": code})
                t = self.approve(t)
                self.status(t, "blocked")
                self.assertIsNone(t["resume"])
        t = self.run_task({"kind": "python"}, ["add.py", "a.csv"])
        self.file("add.py", "1")
        self.status(self.approve(t), "invalidated")

    def test_model_tool_proposal_and_scope(self):
        self.agent.planner.side_effect = [
            {"action": "check", "path": "add.py"},
            {"action": "python", "path": "add.py", "input": "a.csv"},
            ANSWER,
        ]
        t = self.approve(self.run_task(paths=["add.py", "a.csv"]))
        self.status(t, "done")
        self.assertEqual(t["events"][-2]["native"]["output"], "7")
        context = self.agent.planner.call_args.args[0]
        self.assertIn('"result": "7"', agent_messages(context)[-1]["content"])
        context["work"]["scope"] = {}
        self.assertNotIn('"result": "7"', agent_messages(context)[-1]["content"])

    def test_network_policy(self):
        for url in (
            "http://example.net",
            "https://localhost",
            "https://127.0.0.1/",
            "https://[::1]/",
            "https://example.net:8080/",
            "https://user@example.net/",
            "https://example.net/?a=b",
            "file:///a.txt",
            "https://a.internal/",
            "https://example.net/%0a",
        ):
            with self.assertRaises(ValueError):
                _browser.target(url)
        self.assertEqual(
            _browser.target("https://example.org/a"), ("example.org", "/a")
        )
        for ip in (
            "127.0.0.1",
            "169.254.169.254",
            "10.1.2.3",
            "198.18.0.1",
            "224.0.0.1",
        ):
            with (
                patch.object(
                    socket,
                    "getaddrinfo",
                    return_value=[
                        (socket.AF_INET, 1, 0, "", ("93.184.216.34", 443)),
                        (socket.AF_INET, 1, 0, "", (ip, 443)),
                    ],
                ),
                self.assertRaises(ValueError),
            ):
                _browser.public_addresses("example.org")
        w = {"files": [], "goal": "read https://example.org/page"}
        with self.assertRaises(ValueError):
            operations.prepare(
                Local(self.root),
                w,
                {"action": "browse", "url": "https://example.org/"},
                "",
            )
        with self.assertRaises(ValueError):
            operations.prepare(
                Local(self.root),
                w,
                {"action": "organize", "path": "a.txt", "move": True},
                "",
            )

    @skipUnless(
        os.getenv("GAIT_TEST_BROWSER"),
        "requires installed Playwright Chromium, Chrome or Edge",
    )
    def test_local_browser_real(self):
        t = self.run_task({"kind": "browse", "query": "42"}, ["page.html"])
        self.status(t, "approval")
        t = self.approve(t)
        self.status(t, "done")
        d = t["events"][-2]["native"]
        self.assertEqual(d["title"], "课堂")
        self.assertEqual(d["headings"], ["学期"])
        self.assertEqual(d["output"], "课程42")
        self.assertEqual(d["links"], [])
        self.assertEqual(d["matched"], 1)

    def test_multi_page_report_tables(self):
        table = [["地区", "项目", "金额"]] + [
            ["南区", f"记录{i}", str(i)] for i in range(80)
        ]
        sections = ["# 月报", "## 核验结果", table]
        doc = Document(io.BytesIO(report_bytes(".docx", sections)))
        self.assertEqual(len(doc.tables[0].rows), 81)
        self.assertEqual(doc.tables[0].cell(80, 2).text, "79")
        pdf = PdfReader(io.BytesIO(report_bytes(".pdf", sections)))
        pages = [p.extract_text() for p in pdf.pages]
        self.assertGreater(len(pages), 1)
        self.assertTrue(all("金额" in page for page in pages))
        self.assertEqual(sum(page.count("记录") for page in pages), 80)

    def test_proxy_requires_exact_trusted_site_and_no_credentials(self):
        with patch.object(
            _browser, "getproxies", return_value={"https": "http://127.0.0.1:8123"}
        ):
            self.assertEqual(
                _browser.local_proxy("docs.python.org"), ("127.0.0.1", 8123)
            )
            self.assertIsNone(_browser.local_proxy("docs.python.org.example.net"))
            self.assertIsNone(_browser.local_proxy("other.example.org"))
        for proxy in [
            "http://example.org:8123",
            "http://127.0.0.1:8123/path",
            "http://user@127.0.0.1:8123",
        ]:
            with patch.object(_browser, "getproxies", return_value={"https": proxy}):
                self.assertIsNone(_browser.local_proxy("docs.python.org"))

    def test_snippet_without_input_and_no_stale_error(self):
        self.agent.planner.side_effect = [
            {"action": "python", "code": "print(12 * 9)"},
            {"action": "python", "code": "print(12 * 9)"},
            ANSWER,
        ]
        t = self.approve(self.run_task(message="使用 Python 计算 12 乘以 9"))
        self.status(t, "done")
        self.assertNotIn("error", t["events"][0]["plan"])
        self.assertEqual(t["events"][-2]["native"]["output"], "108")
        self.assertEqual(t["events"][-2]["native"]["code"], "print(12 * 9)")
        self.assertEqual(len([row for row in t["events"] if row.get("native")]), 1)

    def test_manual_operation_does_not_start_a_configured_controller(self):
        self.agent.policy.configured = True
        self.agent.policy.predict = Mock(
            side_effect=AssertionError("No model for manual tools")
        )
        t = self.run_task({"kind": "organize"}, ["a.txt"])
        self.status(t, "approval")
        self.assertEqual(t["events"][-1]["decision"]["source"], "rules")
        self.status(self.approve(t), "done")
        self.agent.policy.predict.assert_not_called()
        self.agent.planner.assert_not_called()
