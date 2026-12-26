<p align="center">
  <img src="assets/studio.svg" width="100%" alt="GAIT Studio">
</p>

<p align="center">
  <strong>A local workspace for AI agents</strong><br>
  Organize files, analyze tables and work across virtual apps. GAIT 7B can decide when to continue and when to check the evidence.
</p>

<p align="center">
  <a href="#how-it-works">Workflow</a> · <a href="#features">Features</a> · <a href="#quick-start">Quick start</a> · <a href="#connect-gait-7b">Connect GAIT 7B</a> · <a href="../README.md">中文</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/approval-dark-en.png">
  <img src="assets/approval-en.png" width="100%" alt="An order analysis with a pending file change and four GAIT 7B scores in the inspector.">
</picture>

<p align="center"><sub>During an order analysis, the controller selects a next step. The file change still waits for your approval.</sub></p>

## How it works

**How much work should a tool do in one step?** A batch query saves calls to the planner. Repeating an entire batch can duplicate side effects. GAIT adapts the granularity of execution as evidence changes. It keeps reliable steps together and separates uncertain steps for review.

**An execution model plans the work. GAIT 7B controls its granularity.** Use a local Ollama model, DeepSeek or GPT for planning. The on-device controller scores four actions using the current instruction, tool feedback, progress and remaining budget. Studio masks inapplicable actions and selects the highest-scoring permitted one.

<img src="assets/granularity-en.svg" width="100%" alt="Five operations start as a batch. The first two succeed and the third times out. After verifying that the third took effect, group only the fourth and fifth operations.">

- **Plans and checkpoints** retain completed steps and connect follow-up reads, retries and approved actions to their preceding steps. The diagram illustrates why a timed-out item needs checking.
- **A four-state ledger** tracks valid, invalidated, failed and unknown evidence. A changed file invalidates dependent results. An uncertain write stops execution for review.

| When the controller runs | What it can choose beyond continuing |
| --- | --- |
| An incomplete or paginated read | **Expand and verify** by requesting another page or rechecking the first page of a batch query |
| A tool error | **Pause and refine** the arguments, such as retrying a CSV query with the unique matching column name |
| Before approval | **Pause and refine** by rechecking the local file version. Writes always require approval |
| Budget pressure | **Compress and finish** by directing the planner to prioritize verified results. This action is masked when the token budget is plentiful |

The controller learns through **counterfactual comparisons from a shared starting state**. It compares maintaining and changing granularity, prioritizing completion and comparing cost only when both paths succeed.

Select a **GAIT 7B** decision in the conversation to see the scores, masked actions, selected action and inference time. The scores express preferences among actions and do not estimate task success.

### From a music library to a note in Studio

In an AppWorld run, GAIT 7B chose to continue after the first non-empty page. The tool finished the batch query. Saving a note is a separate approval step.

> Find the 6 most played EDM tracks across my Spotify library, albums and playlists. List the titles and play counts, highest first.

**Coarse-grained reads.** The agent delegates the whole query in one `collect` call. The tool makes multiple requests to fetch the pages, then deduplicates tracks by ID, filters by genre and sorts by play count.

<img src="assets/query-en.svg" width="100%" alt="Three sources yielded 79 unique tracks. Of the 15 EDM tracks, the six most played were returned.">

> Save these six titles and play counts in a new note called My EDM Top 6. Check the `simple_note` APIs before creating the note.

**A fine-grained write.** Creating the note is a separate action. Check the proposed title and body against the six results, then choose **Approve once** or **Reject**.

**Reusing a receipt.** If the agent immediately repeats the same create request within the same turn, Studio reuses the last confirmed receipt. An unknown write outcome stops the run so you can check the note first.

## Features

| Feature | What you can do |
| --- | --- |
| **Files** | Search Word and PDF, compare versions and convert text. Sort files into folders with individual approvals. |
| **Task plans** | Select multiple inputs, inspect progress, repair a failed step and resume after checking input versions. |
| **Model choice** | Run Ollama locally or review each task before sharing selected inputs with DeepSeek or GPT. |
| **Tables** | Combine Excel and CSV files, group rows and reconcile changes. Download tables and Word or PDF reports. |
| **Local tools** | Run isolated Python or read static pages after reviewing the code, optional table or URL. |
| **AppWorld** | Find tasks and press <kbd>Tab</kbd> to fill a draft. Filter playlists, organize notes or check a calendar. |
| **Inspector** | Inspect tools and results. Stop further steps or add instructions during a local model run. |
| **Review** | Find failed steps, export a summary or compare two runs of the same single prompt in one workspace. |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/agent-dark-en.png">
  <img src="assets/agent-en.png" width="100%" alt="The agent summarizes order statuses in the center. The inspector shows counts returned by the CSV tool on the right.">
</picture>

<p align="center"><sub>Compare the agent’s answer with the chart built directly from the CSV tool’s output.</sub></p>

## Quick start

Install **Python 3.11 or 3.12** and **Node.js 22.12+** with npm. The first launch needs an internet connection to install dependencies.

```sh
git clone https://github.com/damaojuan/GAIT-Studio.git
cd GAIT-Studio
```

**Windows** — Double-click `GAIT-Studio.cmd` or run `.\GAIT-Studio.cmd` in PowerShell.

**macOS / Linux** — Run these commands in the project directory.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m scripts.start_studio
```

Open [Studio on your machine](http://127.0.0.1:8775/). Press <kbd>Ctrl</kbd> + <kbd>C</kbd> in the terminal to stop the service.

### Make your first order report

1. **Explore the data without a model.** Click **＋** beside the composer, choose **Inspect CSV** next to [orders.csv](../workspace/orders.csv) and select `status`. The 30 sample orders include 18 shipped, 8 pending and 4 returned.
2. **Ask the agent.** Start Ollama with a local chat model installed. Select **Refresh** in **Model settings**, choose the model and send “Count orders by status in orders.csv. List the counts from highest to lowest.”
3. **Review and save.** Follow up with “Save the counts and the total number of orders in order-summary.md.” Review the diff and choose **Approve once** or **Reject**.

## Connect GAIT 7B

Studio ships the inference runtime. **Supply model weights separately.** Studio does not download them. Without the adapter, Studio runs with rules. Direct local tools work independently of either model.

1. In a separate Linux or WSL environment, install a CUDA build of PyTorch and the [controller dependencies](../backend/controller-requirements.txt). The tested setup uses Python 3.11, PyTorch 2.11.0 + CUDA 12.8 and a GPU supporting BF16 and NF4.
2. Merge the `controller` section of the [template](../backend/runtime.example.json) into `outputs/agent-runtime.local.json`. Keep existing settings and omit unused sections. Set `python` to the inference interpreter, `model` to the local Qwen2.5-7B-Instruct snapshot and `adapter` to the matching GAIT 7B adapter directory. Use absolute paths. For Windows with WSL, include `distribution` in the section and use Linux paths.
3. The adapter directory needs `adapter_model.safetensors`, `adapter_config.json` and `controller_config.json`. Restart Studio. Click the top controller badge and select **Run self-test**. The check uses one fixed input locally, reads no workspace files and does not count as a conversation decision.
4. Once the controller is **Ready**, request a report in chat. Select the **GAIT 7B** decision below a tool step to inspect it. Simple reads may need no decision. When loading fails, Studio displays **Fallback** and shows no model scores.

<details>
<summary>Checks and troubleshooting</summary>

In the server environment, run `python -m unittest discover -s backend -t .`. For a real GPU check, set `GAIT_TEST_CONTROLLER=1` and run `python -m unittest backend.test_controller.ControllerTests.test_real_local_inference`. Check the interpreter, model and adapter compatibility and available VRAM if loading fails. `GAIT_RUNTIME_CONFIG=off` skips the local runtime configuration, including AppWorld settings.

</details>

## Local tools

Click **Local tools** beside the composer in a file workspace. Each operation opens a separate chat and keeps the current draft intact. You can run the tools without a chat model. To delegate a task to the agent, attach the files with **＋** and describe the outcome.

| Task | Behavior |
| --- | --- |
| Summarize or reconcile | Select up to eight CSV or Excel (`.xlsx`) files in order. Choose a visible sheet for each workbook. The first visible sheet is the default. Use unique column names. Formulas stay as text. Reconciliation needs two tables and a unique key. |
| Search, compare or convert | Preview Word paragraphs and tables or PDFs with selectable text. Find matching lines, compare two versions or save extracted text as Word, PDF or TXT. Images, comments and layout are omitted. Scans need OCR first. |
| Organize files | Copy into category folders by default. Name conflicts get a number and identical selections are skipped. Choose **Move originals** explicitly to relocate files. Review each file separately. |
| Run Python | Select a script or enter a snippet. An optional table is available as `rows`, a list of dictionaries with string values. Review all code first. The interpreter supports a subset of Python without host files, networking or shell access. |
| Read a page | Choose local HTML or a public HTTPS URL without parameters. An isolated browser reads static content without cookies, site scripts or redirects. Review each follow-up link separately. |

Documents are limited to 12 MiB and PDFs to 250 pages. Download reports as Word, PDF or Markdown. Word and PDF include the first 80 rows and six columns of each table. Use Excel or CSV for the complete result table.

Python uses [Monty](https://github.com/pydantic/monty) with limits of two seconds, 24 MiB of execution memory and 16 KiB of output. Use installed Chromium, Chrome or Edge, or run `python -m playwright install chromium` inside the activated environment. The reader accepts verified public addresses. Selected [reference sites](../backend/app/_browser.py) can use a configured loopback proxy. When a page is blocked, open a local HTML copy instead.

<details>
<summary>Verify the local tools</summary>

With both backend and frontend dependencies installed, activate the virtual environment and run `python -m scripts.check_local_tools` from the repository root. The checks use Chrome and a temporary workspace to verify sheet selection, page reads, code approvals and report downloads without a chat model. To use installed Playwright Chromium, set `STUDIO_BROWSER` to `chromium`.

</details>

## Work across local files

Select up to eight files in order. Studio inspects the inputs and shows a live execution plan. The model picks operations. Local tools read the files, compute results and save changes.

| Task | Try this | Output |
| --- | --- | --- |
| Combine orders | Combine both files. Group by `channel`, count orders and sum `amount`. Save the table as `totals.csv`. | Group totals, source counts and a downloadable CSV |
| Compare snapshots | Match rows by `id` and show additions, removals and price changes. | Changes with before and after values |
| Locate evidence | Find “delivery date” in these documents. Cite file names and line numbers and check for conflicting dates. | Excerpts with locations and a Markdown report |

Review each change before approving it. Studio reads the saved file back to verify it. **Resume task** checks each input version and repeats affected steps. If a write could not be verified, check the file before continuing.

## Choose where the model runs

| Model | Setup |
| --- | --- |
| Local Ollama | Start an installed chat model and refresh **Model settings** |
| DeepSeek Flash / V4 Pro | Set `DEEPSEEK_API_KEY` in the server process environment |
| GPT-5.4 / GPT-5.4 mini | Set `OPENAI_API_KEY` in the server process environment |

Restart the server and use the model menu in the composer. Keep keys out of chat, source control and configuration templates. `GAIT_CLOUD_FILES=0` disables all cloud models in local workspaces.

**Cloud sharing** requires review before every new task or resume. If you mention a file by name, you can attach the suggested match in the review dialog. With no files attached, only the current instruction is shared. Previous conversations and the folder index stay local. Each approval allows up to six billable requests.

- CSV and Excel requests may include relative paths, selected sheet names, column names, row counts, group labels and statistics. Raw rows and individual reconciliation details stay on your device. Group labels can contain personal information.
- Selected text, Word and PDF inputs may share relative paths, excerpts and diffs, including the entire contents of short files. Choose a local model for sensitive material.

<details>
<summary><strong>Connect AppWorld and optionally enable DeepSeek</strong></summary>

Install AppWorld and its official dev data in a separate environment. Merge the `appworld` section of the [configuration template](../backend/runtime.example.json) into `outputs/agent-runtime.local.json`. Set `python` to that environment’s Python executable and `root` to the directory containing `data/datasets/dev.txt`. For WSL, add the distribution name as `distribution` inside the `appworld` object and use Linux paths. Restart Studio and select AppWorld.

AppWorld can use local Ollama. To enable DeepSeek Flash, set `GAIT_DEEPSEEK=1` and provide `DEEPSEEK_API_KEY` in the server process environment, then restart. Keep credentials on the server.

</details>

<details>
<summary><strong>Data, permissions and costs</strong></summary>

- Studio runs as a single-user service bound to `127.0.0.1` by default. Conversations stay in `outputs/studio.db` and drafts stay in your browser.
- Studio opens `workspace/` by default. Click **＋** beside **Workspaces** to select another folder. Choose only the directory the task needs.
- Sending an AppWorld task with DeepSeek shares the instruction, relevant cloud conversation and filtered virtual app results with the provider. Usage charges may apply. Check the model and billing indicator before sending.
- Stopping a run leaves completed actions in place. Keep passwords and keys out of chat. Review exported summaries before sharing them.

</details>
