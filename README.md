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

**Agent 做一次决定，工具可以连续执行多少步？** 这就是工具执行的粒度。**细粒度执行**让模型每一步都能根据反馈纠错，代价是频繁调用模型。**粗粒度执行**把多步合成一批，能减少往返，但中途出错后整批重试可能导致重复写入。

GAIT 的核心设计是**在线双向粒度控制**。执行模型决定做什么，粒度控制器在任务运行中根据进度和证据，判断何时拆出一步单独核验，何时把剩余操作重新合并。

<img src="docs/assets/granularity-zh.svg" width="100%" alt="一次执行五项操作。前两项成功，第三项超时。单独核实第三项已经生效后，只合并执行剩下的第四项和第五项。">

- **动态执行树**记录每次调用属于哪个批次。图中第 3 项超时，检查点保留前两项的进度，只需单独核查第 3 项。
- **四态证据账本**把结果分为有效、已失效、失败和未知。第 3 项超时只能说明结果未知，写入可能已经生效。若核实成功，就从第 4 项继续。

<details>
<summary><strong>控制器如何决定什么时候拆、什么时候合？</strong></summary>

控制器只在四类关键节点重新判断。它可以继续当前操作，也可以选择与该节点匹配的调整方式，避免在信息不全时贸然合并。

- **批次部分失败**时，拆出失败项，保留已经完成的部分。
- **分页读取不完整**时，展开查询，补齐做决定所需的信息。
- **高风险批量写入前**，先核对写入目标和依据。
- **剩余预算紧张**时，在必要信息齐备的前提下，合并能一起完成的后续步骤。

控制器在离线训练时采用**同起点反事实比较**。从同一个执行状态出发，分别沿“维持粒度”和“调整粒度”两条路径执行到底。先看任务能否完成，两条路径都成功时才比较消耗。没有明确优胜者时，跳过这次比较。

</details>

### 在 Studio 里把常听的歌整理成笔记

下面是一次实际的 AppWorld 会话。当前版本的 Studio 通过内置工具和写入确认规则体现这两种粒度，未接入独立的粒度控制器。

> 从我的 Spotify 曲库、专辑和歌单中找出播放次数最多的 6 首 EDM，按播放次数从高到低列出歌名和播放次数。

**粗粒度查询**　Agent 调用一次 `collect`，把整批查询交给工具。工具仍会多次请求数据，完成翻页、按歌曲 ID 去重、筛选和排序，模型无需逐页做决定。

<img src="docs/assets/query-zh.svg" width="100%" alt="本次查询汇总 3 个来源，去重后得到 79 首歌，其中 15 首属于 EDM，按播放次数返回前 6 首。">

> 请把这 6 首歌的歌名和播放次数保存到一条新笔记，标题是「我的 EDM Top 6」。请先查 `simple_note` 的接口再创建。

**细粒度写入**　创建笔记是一次独立操作。工作台先展示标题和正文，你可以根据查询结果核对 6 首歌，再选择「批准这一次」或「拒绝」。

**复用写入回执**　同一轮内，如果 Agent 紧接着又发出完全相同的创建请求，工作台会复用刚才的成功回执。若写入结果未知，工作台会停止执行，提示你先核对笔记。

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
