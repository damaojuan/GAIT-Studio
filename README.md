<p align="center">
  <img src="docs/assets/studio.svg" width="100%" alt="GAIT Studio">
</p>

<p align="center">
  <strong>在本机运行的 AI Agent 工作台</strong><br>
  用自然语言查找文件、分析 CSV，或操作 AppWorld 里的虚拟应用。
</p>

<p align="center">
  <a href="#核心创新">核心创新</a> · <a href="#基本功能">基本功能</a> · <a href="#快速开始">快速开始</a> · <a href="docs/README.en.md">English</a>
</p>

## 核心创新

**按风险调整工具调用的粒度。** 在 GAIT Studio 里，Agent 可以一次查询多个来源，但每次写入都要单独征得你的同意。

> 从我的 Spotify 曲库、专辑和歌单中找出播放次数最多的 6 首 EDM，按播放次数从高到低列出歌名和播放次数。

**批量查询**　在这次 AppWorld 任务中，Agent 只调用了一次 `collect`。工具自动翻页、按歌曲 ID 去重，再筛选曲风并按播放次数排序。你可以核对结果表，也可以导出 CSV。

<img src="docs/assets/query-zh.svg" width="100%" alt="本次查询汇总 3 个来源，去重后得到 79 首歌，其中 15 首属于 EDM，按播放次数返回前 6 首。">

> 请把这 6 首歌的歌名和播放次数保存到一条新笔记，标题是「我的 EDM Top 6」。请先查 `simple_note` 的接口再创建。

**逐次确认**　工作台先展示笔记标题和正文。核对这 6 首歌后，点「批准这一次」才会创建笔记。

**避免重复写入**　如果 Agent 在同一轮里紧接着又提交相同的创建请求，工作台会复用刚收到的回执，避免多建一份笔记。写入结果不确定时，工作台会停止执行并提示你核对。

## 基本功能

| 功能 | 你可以做什么 |
| --- | --- |
| **本地文件** | 搜索项目、阅读文本、检查 Python 语法。写入前可看逐行差异，保存后自动回读核对。 |
| **表格分析** | 预览 CSV，按列统计频次、查看分布并导出。无需安装模型。 |
| **AppWorld** | 搜索任务，按 <kbd>Tab</kbd> 填入建议。筛选歌单、整理笔记或查询日程。 |
| **执行检查** | 查看工具参数和返回值。执行中可补充指令或停止后续操作。 |
| **任务复盘** | 定位失败步骤、导出摘要。在同一工作区里，比较相同单条指令的两次独立执行。 |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/agent-dark-zh.png">
  <img src="docs/assets/agent-zh.png" width="100%" alt="左侧选择工作区，中间是 Agent 对订单的统计，右侧执行检查器直接显示 CSV 工具返回的计数。">
</picture>

<p align="center"><sub>中间是模型回答，右侧图表直接来自 CSV 工具的返回值。</sub></p>

<details>
<summary><strong>查看文件写入预览</strong></summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/approval-dark-zh.png">
  <img src="docs/assets/approval-zh.png" width="100%" alt="订单摘要的逐行变更预览，以及拒绝和批准这一次两个按钮。">
</picture>

如果你在预览期间修改了目标文件，原来的批准会失效。Agent 需要重新读取最新版本，再提交变更。

</details>

## 快速开始

准备 **Python 3.11 或 3.12** 和 **Node.js 22.12+**（含 npm）。首次启动需要联网安装依赖。

```sh
git clone https://github.com/damaojuan/GAIT-Studio.git
cd GAIT-Studio
```

**Windows**　双击 `GAIT-Studio.cmd`，或在 PowerShell 中运行 `.\GAIT-Studio.cmd`。

**macOS / Linux**　在项目目录中运行以下命令。

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m scripts.start_studio
```

打开 [本机工作台](http://127.0.0.1:8775/)。在终端按 <kbd>Ctrl</kbd> + <kbd>C</kbd> 停止服务。

### 试试第一份订单报告

1. **无需模型即可查看数据。** 点击输入框旁的 **＋**，在 [orders.csv](workspace/orders.csv) 旁选择「预览统计」，再选 `status` 列。30 笔示例订单中，18 笔已发货，8 笔待处理，4 笔已退货。
2. **让 Agent 生成报告。** 启动 Ollama 并安装本地对话模型，在「模型设置」中重新检测并选中它。发送「统计 orders.csv 的 status 列，按数量从高到低列出。」
3. **检查并保存。** 继续发送「把统计结果和订单总数写入订单摘要.md。」核对变更后，选择「批准这一次」或「拒绝」。

<details>
<summary><strong>连接 AppWorld 和可选的 DeepSeek 模型</strong></summary>

在独立环境中安装 AppWorld 并准备官方 dev 数据。将 [配置模板](backend/runtime.example.json) 复制到 `outputs/agent-runtime.local.json`。设置 `python` 为该环境的 Python 可执行文件，`root` 为包含 `data/datasets/dev.txt` 的目录。使用 WSL 时，在 `appworld` 对象中添加 `distribution` 并填写发行版名称，路径使用 Linux 格式。重启工作台后选择 AppWorld。

AppWorld 支持本机 Ollama。若要启用 DeepSeek Flash，在服务端进程环境中设置 `GAIT_DEEPSEEK=1` 和 `DEEPSEEK_API_KEY`，然后重启。密钥只放在服务端环境中。

</details>

<details>
<summary><strong>数据、权限与费用</strong></summary>

- 工作台面向本机单用户，默认监听 `127.0.0.1`。会话保存在 `outputs/studio.db`，草稿保存在浏览器中。
- 本地文件对话只使用 Ollama。默认目录为 `workspace/`，可通过侧栏「工作区」旁的 **＋** 选择其他文件夹。只选择任务需要的目录。
- 在 AppWorld 选用 DeepSeek 后，任务指令、相关云端对话和经过凭据过滤的虚拟应用结果将发送给服务商，可能产生费用。发送前请核对模型和计费提示。
- 停止执行不会撤销已经完成的操作。请勿在对话中输入密码或密钥，分享任务摘要前请先检查内容。

</details>
