<h1 align="center"><img src="frontend/public/logo.svg" width="44" height="44" align="center" alt=""> GAIT Studio</h1>

<p align="center">
  <strong>一个能处理本地文件和 AppWorld 任务的双语智能体工作台</strong><br>
  输入任务，核对每一步工具调用，写入前由你确认。
</p>

<p align="center"><strong>简体中文</strong> · <a href="docs/README.en.md">English</a></p>

<p align="center">
  <a href="#快速启动">快速启动</a>　·　<a href="#试用订单分析">试用订单分析</a>　·　<a href="#切换工作区">切换工作区</a>　·　<a href="#任务复盘">任务复盘</a>　·　<a href="#数据与权限">数据与权限</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/agent-dark-zh.png">
  <img src="docs/assets/agent-zh.png" width="100%" alt="GAIT Studio 在本机统计订单状态。左侧切换工作区，中间显示对话，右侧展示 CSV 工具参数和原始计数。">
</picture>

<p align="center"><sub>本地文件工作区 · 展开执行检查器，将回答和工具返回逐项核对。</sub></p>

## 快速启动

准备 **Python 3.11 或 3.12** 和 **Node.js 22.12+**（含 npm）。首次启动需要联网安装依赖并构建页面。**预览 CSV 和导出统计无需安装模型。**

```sh
git clone https://github.com/damaojuan/GAIT-Studio.git
cd GAIT-Studio
```

**Windows** 双击 `GAIT-Studio.cmd`，或在 PowerShell 里运行

```powershell
.\GAIT-Studio.cmd
```

**macOS / Linux** 在项目目录中运行

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m scripts.start_studio
```

打开 [GAIT Studio](http://127.0.0.1:8775/)。右上角可切换中英文和明暗主题。按 <kbd>Ctrl</kbd> + <kbd>C</kbd> 停止服务。

## 试用订单分析

仓库自带一份含 30 条虚构订单的 [orders.csv](workspace/orders.csv)，可以走两条路径。

**直接查看数据**　点击输入框旁的 **＋**，选择 `orders.csv` 旁的「预览统计」，再选择 `status` 列。全表有 18 笔已发货、8 笔待处理、4 笔已退货。点「导出频次」保存统计结果。

**交给 Agent**　启动 Ollama 并安装一个本地对话模型，在「模型设置」中重新检测并选中它。发送下面的请求。

> 用 CSV 工具统计 orders.csv 的 status 列，保留英文状态名，按订单数从高到低列出。

再发送「把这份统计写入订单摘要.md，包含总数和各状态的数量。」工作台会先显示文件名和变更内容。选择批准才会写入，选择拒绝则保留原文件。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/approval-dark-zh.png">
  <img src="docs/assets/approval-zh.png" width="100%" alt="订单摘要的写入预览。用户可以逐行核对新增内容，并选择批准或拒绝。">
</picture>

## 切换工作区

| 工作区 | 适合的任务 | 如何开始 |
| --- | --- | --- |
| **本地文件** | 搜索目录、阅读文本、汇总 CSV、检查 Python 语法、起草或修改文件 | 默认打开 `workspace/`。用侧栏「工作区」旁的 **＋** 选择其他文件夹。对话只使用本机 Ollama。 |
| **AppWorld** | 在虚拟应用中查询日程、整理笔记、筛选歌单或汇总多页结果 | 连接 AppWorld 后，按应用、关键词或编号搜索任务。按 <kbd>Tab</kbd> 接受灰色预览，编辑后发送，按 <kbd>Esc</kbd> 收起。 |

<details>
<summary><strong>连接 AppWorld 与可选的云端模型</strong></summary>

在独立环境安装 AppWorld 并准备官方 dev 数据。将 [配置模板](backend/runtime.example.json) 复制到 `outputs/agent-runtime.local.json`，把 `python` 改为该环境的 Python 可执行文件，把 `root` 改为包含 `data/datasets/dev.txt` 的目录。Windows 使用 WSL 时，在 `appworld` 对象中添加 `distribution` 并填写发行版名，路径使用 Linux 格式。重启工作台后选择 AppWorld。

默认可使用本机 Ollama。如需 DeepSeek Flash，在启动服务的进程环境中设置 `GAIT_DEEPSEEK=1` 和 `DEEPSEEK_API_KEY`，然后重启。密钥只放在服务端环境里。启用后，发送前请查看输入框下方的模型和计费提示。

</details>

## 任务复盘

- 在对话中展开工具行，查看具体参数、执行状态和返回值。运行中可以补充要求，也可以停止后续步骤。
- 通过侧栏「任务复盘」查找异常或待批准的会话。相同工作区里有两次相同的单条指令时，可以并排对比执行过程和结果。
- 复用指令会先填入草稿。导出的摘要包含指令和回答，分享前请检查敏感信息。

## 数据与权限

- 工作台面向本机单用户，默认只监听 `127.0.0.1`。会话保存在 `outputs/studio.db`，草稿保存在浏览器中。只选择完成任务所需的目录。
- 文件写入需要逐次确认。目标文件发生变化时，旧批准会失效。停止执行不会撤销已经完成的操作。
- 在 AppWorld 选择 DeepSeek 后发送任务，指令、相关云端对话和经过凭据过滤的虚拟应用结果会发送给服务商，并可能产生费用。不要在对话中输入密码或密钥。
