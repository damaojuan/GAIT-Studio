<h1 align="center"><img src="../frontend/public/logo.svg" width="44" height="44" align="center" alt=""> GAIT Studio</h1>

<p align="center">
  <strong>A bilingual agent workspace for local files and AppWorld</strong><br>
  Describe a task, inspect each tool call and review changes before the agent writes.
</p>

<p align="center"><a href="../README.md">简体中文</a> · <strong>English</strong></p>

<p align="center">
  <a href="#quick-start">Quick start</a>　·　<a href="#analyze-orders">Analyze orders</a>　·　<a href="#workspaces">Workspaces</a>　·　<a href="#task-review">Task review</a>　·　<a href="#data-and-permissions">Data and permissions</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/agent-dark-en.png">
  <img src="assets/agent-en.png" width="100%" alt="GAIT Studio counts orders by status. The inspector shows the CSV request and the actual counts alongside the conversation.">
</picture>

<p align="center"><sub>Local workspace · Compare the answer with the tool output in the inspector.</sub></p>

## Quick start

Install **Python 3.11 or 3.12** and **Node.js 22.12+** with npm. The first launch needs an internet connection to install dependencies and build the interface. **CSV preview and export work without a model.**

```sh
git clone https://github.com/damaojuan/GAIT-Studio.git
cd GAIT-Studio
```

**Windows** — double-click `GAIT-Studio.cmd` or run it in PowerShell.

```powershell
.\GAIT-Studio.cmd
```

**macOS / Linux** — run these commands from the project directory.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m scripts.start_studio
```

Open [GAIT Studio](http://127.0.0.1:8775/). The controls at the top right switch between Chinese and English and between light and dark themes. Press <kbd>Ctrl</kbd> + <kbd>C</kbd> in the terminal to stop the service.

## Analyze orders

The starter workspace includes [`orders.csv`](../workspace/orders.csv) with 30 fictional orders.

**Inspect the data.** Click **＋** beside the composer, choose **Inspect CSV** next to `orders.csv` and select `status`. You should see 18 shipped, 8 pending and 4 returned. Click **Export counts** to save the breakdown.

**Ask the agent.** Start Ollama with a local chat model installed. Select **Refresh** in **Model settings**, choose the model and send this request.

> Use the CSV tool to count orders by status in orders.csv. List the counts in descending order.

Follow up with **“Save the total and the counts for each status in order-summary.md.”** Inspect the proposed changes, then choose **Approve once** to write the file or **Reject** to leave the workspace unchanged.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/approval-dark-en.png">
  <img src="assets/approval-en.png" width="100%" alt="Preview of order-summary.md with added lines and controls to approve once or reject the change.">
</picture>

## Workspaces

| Workspace | What you can do | Get started |
| --- | --- | --- |
| **Local files** | Search a project, read text, summarize CSVs, check Python syntax and draft file changes. | Studio opens `workspace/` by default. Click **＋** beside **Workspaces** to choose a different folder. File chat uses local Ollama. |
| **AppWorld** | Check a calendar, organize notes, filter playlists or combine paginated results in virtual apps. | Connect AppWorld and search by app, keyword or task ID. Press <kbd>Tab</kbd> to insert the suggestion, edit it and send when ready. Press <kbd>Esc</kbd> to dismiss. |

<details>
<summary><strong>Connect AppWorld and an optional cloud model</strong></summary>

Install AppWorld and its official dev data in a separate environment. Copy the [configuration template](../backend/runtime.example.json) to `outputs/agent-runtime.local.json`. Set `python` to the interpreter in that environment and `root` to the directory containing `data/datasets/dev.txt`. For WSL, add the distribution name as `distribution` inside the `appworld` object and use Linux paths. Restart Studio and choose AppWorld.

You can use local Ollama. To enable DeepSeek Flash, set `GAIT_DEEPSEEK=1` and provide `DEEPSEEK_API_KEY` through the server process environment, then restart. Keep credentials on the server. Check the model and billing indicator below the composer before sending.

</details>

## Task review

- Expand a tool call to check its arguments, status and output. You can add instructions or stop further steps during a run.
- Open **Task review** to find failed steps and pending approvals. Compare two single-instruction runs side by side when they share the same workspace and prompt.
- Reusing a prompt fills an editable draft. Exported summaries include prompts and answers, so check them before sharing.

## Data and permissions

- Studio is a single-user service bound to `127.0.0.1` by default. Conversations stay in `outputs/studio.db` and drafts stay in the browser. Select only the folder the task needs.
- Each file write needs approval. An approval expires if the target changes. Stopping a task leaves completed actions in place.
- Sending an AppWorld task with DeepSeek shares the instruction, relevant cloud conversation and filtered virtual tool results with the provider. Usage charges may apply. Keep passwords and keys out of chat.
