"""Build and test the local tools in a disposable, model-free workspace."""

import json
import os
import shutil
import socket
import subprocess
import threading
import time
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn
from docx import Document
from openpyxl import Workbook, load_workbook
from pypdf import PdfReader


def fixtures(root):
    root.mkdir()
    book = Workbook()
    book.active.title = "目录"
    book.active.append(["城市", "金额"])
    book.active.append(["旧数据", 990])
    sheet = book.create_sheet("订单")
    for row in (["城市", "金额"], ["上海", 18], ["广州", 10], ["上海", 9.5]):
        sheet.append(row)
    book.save(root / "工作簿.xlsx")
    doc = Document()
    doc.add_heading("项目进度", level=1)
    doc.add_paragraph("整理附件和任务检查清单。")
    doc.save(root / "进度.docx")
    (root / "说明.txt").write_text("一份简短说明", encoding="utf8")
    (root / "课程.html").write_text(
        "<title>下周安排</title><h1>课程</h1><p>星期一 集合</p><p>星期三 周会</p>",
        encoding="utf8",
    )


def check(temp, workspace):
    pdf = PdfReader(temp / "report.pdf")
    doc = Document(temp / "report.docx")
    xlsx = load_workbook(temp / "report.xlsx").active
    if (
        "37.5" not in "\n".join(p.extract_text() for p in pdf.pages)
        or "37.5" not in "\n".join(p.text for p in doc.paragraphs)
        or not doc.tables
        or sum(row[-1] for row in list(xlsx.values)[1:]) != 37.5
        or (workspace / "整理").exists()
        or not (workspace / "进度.pdf").is_file()
    ):
        raise RuntimeError(
            "A report or the approval outcome did not match the source files."
        )


def main():
    for key in list(os.environ):
        if (
            key.endswith("_API_KEY")
            or key.startswith("GAIT_")
            or key == "APPWORLD_ROOT"
        ):
            os.environ.pop(key, None)
    os.environ.update(
        GAIT_RUNTIME_CONFIG="off",
        GAIT_DEEPSEEK="0",
        GAIT_CLOUD_FILES="0",
        GAIT_APPWORLD="0",
        GAIT_LIVE="0",
        GAIT_START_OLLAMA="0",
    )
    from backend.app import main as backend

    root = Path(__file__).resolve().parents[1]
    web = root / "frontend"
    runtime = shutil.which("node")
    if not runtime or not (web / "node_modules/@playwright/test/cli.js").is_file():
        raise RuntimeError("Install Node and the frontend dependencies first.")
    with TemporaryDirectory(prefix="studio-tools-") as folder:
        temp = Path(folder)
        workspace = temp / "selected"
        fixtures(workspace)
        subprocess.run(
            [
                runtime,
                "node_modules/vite/bin/vite.js",
                "build",
                "--outDir",
                str(temp / "frontend/dist"),
                "--emptyOutDir=false",
            ],
            cwd=web,
            check=True,
        )
        backend.ROOT = temp
        app = backend.build_app("sqlite:///" + (temp / "case.db").as_posix())
        sock = socket.socket()
        sock.bind(("127.0.0.1", 0))
        url = "http://127.0.0.1:" + str(sock.getsockname()[1])
        server = uvicorn.Server(uvicorn.Config(app, log_level="warning"))
        thread = threading.Thread(
            target=server.run, kwargs={"sockets": [sock]}, daemon=True
        )
        thread.start()
        try:
            for _ in range(300):
                if server.started or not thread.is_alive():
                    break
                time.sleep(0.1)
            if not server.started:
                raise RuntimeError("Temporary server did not start.")
            agent = app.state.agent
            agent.folders = {"project": workspace}
            agent.model_list = list
            if hasattr(agent, "policy"):
                agent.policy.configured = False
            with TemporaryDirectory(dir=web, prefix=".tools-browser-") as test_config:
                config = Path(test_config) / "suite.config.ts"
                params = {"testDir": "../e2e", "outputDir": str(temp / "results")}
                config.write_text(
                    "import base from '../playwright.config'; export default {...base,..."
                    + json.dumps(params)
                    + ",webServer:undefined,use:{...base.use,baseURL:"
                    + json.dumps(url)
                    + "}};",
                    encoding="utf8",
                )
                subprocess.run(
                    [
                        runtime,
                        "node_modules/@playwright/test/cli.js",
                        "test",
                        "--config",
                        str(config),
                        "--reporter=line",
                        "local-tools.spec.ts",
                    ],
                    cwd=web,
                    check=True,
                    env={
                        **os.environ,
                        "GAIT_TOOL_FIXTURES": "1",
                        "GAIT_TOOL_EXPORTS": str(temp),
                    },
                )
            check(temp, workspace)
            print("Verified report contents and file approval outcomes.")
        finally:
            server.should_exit = True
            thread.join(20)
            sock.close()


if __name__ == "__main__":
    main()
