<p align="center">
  <img src="assets/studio.svg" width="100%" alt="GAIT Studio">
</p>

<p align="center">
  <strong>A local workspace for AI agents</strong><br>
  Search local files, analyze CSVs and work across virtual apps in AppWorld.
</p>

<p align="center">
  <a href="#how-it-works">Workflow</a> · <a href="#features">Features</a> · <a href="#quick-start">Quick start</a> · <a href="../README.md">中文</a>
</p>

## How it works

**Batch the reads. Review each write.** GAIT Studio lets an agent query several sources in a single tool call. You decide which changes go through. Here’s one session with AppWorld’s music and notes apps.

> Find the 6 most played EDM tracks across my Spotify library, albums and playlists. List the titles and play counts, highest first.

**One query across three collections.** The agent called `collect` once. The tool fetched each page, removed duplicates by track ID, filtered by genre and sorted by play count. You can check the results in a table or export them as CSV.

<img src="assets/query-en.svg" width="100%" alt="Three sources yielded 79 unique tracks. Of the 15 EDM tracks, the six most played were returned.">

> Save these six titles and play counts in a new note called My EDM Top 6. Check the `simple_note` APIs before creating the note.

**Review before saving.** Check the proposed title and all six tracks. Studio waits for you to select **Approve once** before creating the note.

**Duplicate protection.** If the agent repeats its last confirmed write within the same turn, with the same app, API and parameters, Studio reuses the receipt. An uncertain outcome stops the run for inspection.

## Features

| Feature | What you can do |
| --- | --- |
| **Files** | Search text and check Python syntax. Review the diff before saving. Studio reads the file back to verify the change. |
| **CSV** | Preview rows, count values by column and export the results without a model. |
| **AppWorld** | Find tasks and press <kbd>Tab</kbd> to fill a draft. Filter playlists, organize notes or check a calendar. |
| **Inspector** | Check tool inputs and results, add instructions mid-run or stop further steps. |
| **Review** | Find failed steps, export a summary or compare two runs of the same single prompt in one workspace. |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/agent-dark-en.png">
  <img src="assets/agent-en.png" width="100%" alt="The agent summarizes order statuses in the center. The inspector shows counts returned by the CSV tool on the right.">
</picture>

<p align="center"><sub>Compare the agent’s answer with the chart built directly from the CSV tool’s output.</sub></p>

<details>
<summary><strong>See the file approval step</strong></summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/approval-dark-en.png">
  <img src="assets/approval-en.png" width="100%" alt="Review the proposed order summary line by line, then choose Reject or Approve once.">
</picture>

If the file changes while you review the proposal, the approval expires. The agent must read the current version and submit a new proposal.

</details>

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

<details>
<summary><strong>Connect AppWorld and optionally enable DeepSeek</strong></summary>

Install AppWorld and its official dev data in a separate environment. Copy the [configuration template](../backend/runtime.example.json) to `outputs/agent-runtime.local.json`. Set `python` to that environment’s Python executable and `root` to the directory containing `data/datasets/dev.txt`. For WSL, add the distribution name as `distribution` inside the `appworld` object and use Linux paths. Restart Studio and select AppWorld.

AppWorld can use local Ollama. To enable DeepSeek Flash, set `GAIT_DEEPSEEK=1` and provide `DEEPSEEK_API_KEY` in the server process environment, then restart. Keep credentials on the server.

</details>

<details>
<summary><strong>Data, permissions and costs</strong></summary>

- Studio runs as a single-user service bound to `127.0.0.1` by default. Conversations stay in `outputs/studio.db` and drafts stay in your browser.
- Local file chat uses Ollama only. Studio opens `workspace/` by default. Click **＋** beside **Workspaces** to select another folder. Choose only the directory the task needs.
- Sending an AppWorld task with DeepSeek shares the instruction, relevant cloud conversation and filtered virtual app results with the provider. Usage charges may apply. Check the model and billing indicator before sending.
- Stopping a run leaves completed actions in place. Keep passwords and keys out of chat. Review exported summaries before sharing them.

</details>
