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

**How much work should a tool do before the agent decides again?** That scope is the granularity of execution. **Fine-grained execution** gives the model feedback after each step but requires more model calls. **Coarse-grained execution** batches several operations into one decision. It saves round trips, yet retrying a whole batch can repeat writes that already took effect.

GAIT’s core design is **bidirectional granularity control during execution**. The execution model decides what to do. A controller uses progress and evidence to decide when to isolate a step for verification and when to group the remaining work again.

<img src="assets/granularity-en.svg" width="100%" alt="Five operations start as a batch. The first two succeed and the third times out. After verifying that the third took effect, group only the fourth and fifth operations.">

- **A dynamic execution tree** links each batch to its individual calls. A checkpoint preserves progress on the first two items. When item 3 times out, only that item needs checking.
- **A four-state evidence ledger** marks results as valid, invalidated, failed or unknown. A timeout leaves the outcome unknown. The write may have succeeded. Once verified, execution can continue at item 4 without submitting item 3 again.

<details>
<summary><strong>When does the controller split or group operations?</strong></summary>

The controller reassesses granularity at four boundaries. At each one it can continue as planned or consider at most one relevant adjustment. This keeps it from grouping work while information is missing.

- **Partial batch failure.** Isolate the failed item and keep completed work.
- **Incomplete pagination.** Fetch the missing pages needed for the next decision.
- **Before a high-risk batch write.** Check the targets and the evidence behind the proposed changes.
- **Tight remaining budget.** Group compatible steps once the necessary evidence is available.

The controller learns through **counterfactual comparisons from the same starting state**. During offline training, one path keeps the current granularity and another changes it. Task completion takes priority. Cost matters only if both paths succeed. Training skips comparisons without a clear winner.

</details>

### From a music library to a note in Studio

These two turns come from an AppWorld session. The current version of Studio uses built-in tools and write approvals to illustrate the two levels of granularity. It does not run a separate granularity controller.

> Find the 6 most played EDM tracks across my Spotify library, albums and playlists. List the titles and play counts, highest first.

**Coarse-grained reads.** The agent delegates the whole query in one `collect` call. The tool makes multiple requests to fetch the pages, then deduplicates tracks by ID, filters by genre and sorts by play count.

<img src="assets/query-en.svg" width="100%" alt="Three sources yielded 79 unique tracks. Of the 15 EDM tracks, the six most played were returned.">

> Save these six titles and play counts in a new note called My EDM Top 6. Check the `simple_note` APIs before creating the note.

**A fine-grained write.** Creating the note is a separate action. Check the proposed title and body against the six results, then choose **Approve once** or **Reject**.

**Reusing a receipt.** If the agent immediately repeats the same create request within the same turn, Studio reuses the last confirmed receipt. An unknown write outcome stops the run so you can check the note first.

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
