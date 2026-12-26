<p align="center">
  <img src="docs/assets/studio.svg" width="100%" alt="GAIT Studio">
</p>

<p align="center">
  <strong>在本机运行的 AI Agent 工作台</strong><br>
  让 Agent 整理文件、分析表格、操作虚拟应用。由 GAIT 7B 在关键步骤决定何时继续，何时停下来核对。
</p>

<p align="center">
  <a href="#核心创新">核心创新</a> · <a href="#基本功能">基本功能</a> · <a href="#快速开始">快速开始</a> · <a href="#接入-gait-7b">接入 GAIT 7B</a> · <a href="docs/README.en.md">English</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/approval-dark-zh.png">
  <img src="docs/assets/approval-zh.png" width="100%" alt="左侧为工作区，中间是订单统计和待批准的变更，右侧展示 GAIT 7B 的四个动作分数及实际选择。">
</picture>

<p align="center"><sub>一次真实的订单分析。右侧显示 7B 的选择，中间的文件变更仍等你确认。</sub></p>

## 核心创新

**一次交给工具做多少步？** 一次查完多个来源可以减少模型调用，但整批重试容易把已经成功的操作再做一遍。GAIT 在任务执行中调整粒度，让可靠的步骤成批推进，出现异常时再拆开检查。

**执行模型负责规划，GAIT 7B 负责判断下一步的粒度。** 主模型可以用本机 Ollama、DeepSeek 或 GPT。控制器在本机读取当前指令、工具反馈、进度和剩余预算，给四个动作打分。Studio 先排除当前不允许的动作，再从剩余动作中选择分数最高的一个。

<img src="docs/assets/granularity-zh.svg" width="100%" alt="一次执行五项操作。前两项成功，第三项超时。单独核实第三项已经生效后，只合并执行剩下的第四项和第五项。">

- **执行计划和检查点**保留已经完成的步骤，续读、重试和审批后的操作都能追溯到前一步。上图以五项操作说明为什么要先核查超时项。
- **四态证据账本**区分有效、已失效、失败和未知。输入版本变化会使依赖它的记录失效。无法确认写入是否成功时，Studio 停止执行，留给你核对。

| 什么时候询问控制器 | 除了继续执行，还可以做什么 |
| --- | --- |
| 遇到分页或读取不全 | **展开读验证**，接着读下一页，或额外复核批量查询的首页 |
| 工具出错 | **暂停并细化**，修正参数后重试。比如按唯一匹配的原始列名重查 CSV |
| 提交操作前 | **暂停并细化**，对本地变更再核查一次版本。任何写入仍需批准 |
| 预算紧张 | **压缩并结束**，提示主模型优先用已核实的结果收尾。预算充足时此动作被屏蔽 |

控制器通过**同起点反事实比较**学习。对同一份执行状态，比较保持当前粒度和调整粒度两条路径的结果。先看任务能否完成，两条路径都成功时才比较消耗。

点击对话里的 **GAIT 7B** 决策，检查器会展示模型分数、被屏蔽的动作、最终选择和推理耗时。分数反映动作偏好，不能用来估算任务成功率。

### 在 Studio 里把常听的歌整理成笔记

在一次 AppWorld 查询中，GAIT 7B 在读取第一个非空来源的首页后选择了「继续执行」。工具继续完成整批查询。接下来的写入需要单独确认。

> 从我的 Spotify 曲库、专辑和歌单中找出播放次数最多的 6 首 EDM，按播放次数从高到低列出歌名和播放次数。

**粗粒度查询**　Agent 调用一次 `collect`，把整批查询交给工具。工具仍会多次请求数据，完成翻页、按歌曲 ID 去重、筛选和排序，模型无需逐页做决定。

<img src="docs/assets/query-zh.svg" width="100%" alt="本次查询汇总 3 个来源，去重后得到 79 首歌，其中 15 首属于 EDM，按播放次数返回前 6 首。">

> 请把这 6 首歌的歌名和播放次数保存到一条新笔记，标题是「我的 EDM Top 6」。请先查 `simple_note` 的接口再创建。

**细粒度写入**　创建笔记是一次独立操作。工作台先展示标题和正文，你可以根据查询结果核对 6 首歌，再选择「批准这一次」或「拒绝」。

**复用写入回执**　同一轮内，如果 Agent 紧接着又发出完全相同的创建请求，工作台会复用刚才的成功回执。若写入结果未知，工作台会停止执行，提示你先核对笔记。

## 基本功能

| 功能 | 你可以做什么 |
| --- | --- |
| **本地文件** | 检索 Word 和 PDF、比较版本、转换正文。按类型整理文件，写入前逐次确认。 |
| **任务规划** | 选择多份输入，查看每一步的进展。出错时调整失败步骤，恢复前核对文件版本。 |
| **模型选择** | 本机运行 Ollama，或逐轮确认后使用 DeepSeek、GPT 处理选定文件。 |
| **表格分析** | 合并 Excel 和 CSV、按列分组、核对差异，下载表格或 Word、PDF 报告。 |
| **本地工具** | 运行隔离 Python、读取静态网页。每次先核对代码、表格输入或网址。 |
| **AppWorld** | 搜索任务，按 <kbd>Tab</kbd> 填入建议。筛选歌单、整理笔记或查询日程。 |
| **执行检查** | 查看工具参数和返回值，随时停止后续操作。本机模型执行时可补充指令。 |
| **任务复盘** | 定位失败步骤、导出摘要。在同一工作区里，比较相同单条指令的两次独立执行。 |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/agent-dark-zh.png">
  <img src="docs/assets/agent-zh.png" width="100%" alt="左侧选择工作区，中间是 Agent 对订单的统计，右侧执行检查器直接显示 CSV 工具返回的计数。">
</picture>

<p align="center"><sub>中间是模型回答，右侧图表直接来自 CSV 工具的返回值。</sub></p>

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

## 接入 GAIT 7B

Studio 自带完整的控制器推理代码。**模型权重需另行准备**，不会自动下载。没有适配器时可以使用规则模式，直接点击「本地工具」也能独立完成操作。

1. 在单独的 Linux 或 WSL 推理环境中安装 CUDA 版 PyTorch 和 [控制器依赖](backend/controller-requirements.txt)。已验证的环境为 Python 3.11、PyTorch 2.11.0 + CUDA 12.8，GPU 支持 BF16 和 NF4 量化。
2. 将 [配置模板](backend/runtime.example.json) 中的 `controller` 段加入 `outputs/agent-runtime.local.json`。保留已有配置，删除不用的段。`python` 指向推理解释器，`model` 指向本机 Qwen2.5-7B-Instruct 快照，`adapter` 指向配套的 GAIT 7B 适配器目录。请使用绝对路径。Windows 调用 WSL 时，在该段添加 `distribution` 字段并填写发行版名称，路径用 Linux 格式。
3. 确认适配器目录含 `adapter_model.safetensors`、`adapter_config.json` 和 `controller_config.json`。重启 Studio，点击顶部控制器，选择「运行自检」。自检用固定输入执行一次本机推理，不读工作区文件，也不计入会话的决策数。
4. 看到「就绪」后，在对话中请求生成报告。打开操作下方的 **GAIT 7B** 查看真实决策。普通读取可能不会触发控制器。加载失败时界面显示「规则回退」，不会伪造模型分数。

<details>
<summary>验证与排查</summary>

服务环境中运行 `python -m unittest discover -s backend -t .`。若要验证真实 GPU 推理，设置环境变量 `GAIT_TEST_CONTROLLER=1`，运行 `python -m unittest backend.test_controller.ControllerTests.test_real_local_inference`。自检失败时优先核对解释器路径、基座与适配器是否配套，以及剩余显存。`GAIT_RUNTIME_CONFIG=off` 会禁用本机运行配置，包括其中的 AppWorld 设置。

</details>

## 本地工具

在文件工作区点击输入框旁的 **本地工具**，选好操作和文件即可开始。工具会单独开一个会话，保留当前草稿。直接使用工具无需对话模型。要交给 Agent 规划，可以用 **＋** 添加附件，再用自然语言描述目标。

| 想做的事 | 操作与范围 |
| --- | --- |
| 汇总、对账 | 按顺序选择最多 8 份 CSV 或 Excel（`.xlsx`）。每个工作簿选择一张可见表，默认使用第一张。表头应为唯一列名，公式按文本读取。对账用两张表和一个唯一标识列。 |
| 查原文、比较、转换 | 预览 Word 正文和表格、带文字层的 PDF。可搜索原文、对比两版，也可将提取的文字另存为 Word、PDF 或 TXT。图片、批注和原排版不会复制，扫描件需先识别文字。 |
| 整理文件 | 默认按类型复制，重名自动编号，所选文件中的相同内容会跳过。需要移动原件时请手动选择「移动原件」。每个文件单独确认。 |
| 运行 Python | 选择脚本或输入代码，可附一张表。用 `rows` 访问每行字典，单元格值为字符串。运行前展示完整代码。隔离解释器仅支持部分 Python 功能，不开放终端、文件系统或网络。 |
| 读取网页 | 选本地 HTML 或填写不含参数的 HTTPS 网址。独立浏览器只读取静态内容，不带登录状态、不运行网页脚本、不跟随跳转。点击结果中的链接需重新确认。 |

文档上限为 12 MiB，PDF 最多 250 页。报告可下载 Word、PDF 和 Markdown，核验表格可另存 Excel 或 CSV。Word 和 PDF 报告显示前 80 行、前 6 列，完整数据请用表格下载。

Python 使用 [Monty](https://github.com/pydantic/monty)，单次运行上限 2 秒、24 MiB 计算内存、16 KiB 输出。网页工具优先使用本机已安装的 Chromium、Chrome 或 Edge。若缺少浏览器，在激活的虚拟环境运行 `python -m playwright install chromium`。网页只访问可验证的公网地址，部分[参考站点](backend/app/_browser.py)可用已配置的本机代理。遇到网络拦截，可改用本地 HTML。

<details>
<summary>验证本地工具</summary>

安装后端与前端依赖，激活虚拟环境，在项目根目录运行 `python -m scripts.check_local_tools`。自检默认使用 Chrome，在临时工作区验证工作表切换、网页读取、代码审批和报告下载，不调用对话模型。已有 Playwright Chromium 时，可将 `STUDIO_BROWSER` 设置为 `chromium`。

</details>

## 在本机处理多份文件

勾选文件后，Agent 会先检查输入，再列出执行计划。你能展开每一步查看实际结果。模型负责选择操作，本机工具负责读取文件、逐行核算和保存。

| 要做的事 | 可以这样说 | 交付结果 |
| --- | --- | --- |
| 合并订单 | 合并这两份订单，按 `channel` 统计订单数和 `amount` 合计，把汇总表保存为 `totals.csv`。 | 分组表、各文件行数、总金额和可下载的 CSV |
| 核对两个版本 | 按 `id` 对比新旧清单，标出新增、移除和金额变化的记录。 | 逐项差异和原值、新值 |
| 找到原文 | 在这些文档里搜索「交付日期」，列出文件名、行号，检查日期是否一致。 | 原文片段、位置和 Markdown 报告 |

按先后顺序选择最多 8 个文件。写入前先看差异并逐次批准。保存后，Studio 会读回文件并核验内容。任务中断时，「从断点继续」会核对输入版本，重做受影响的步骤。无法确认写入结果时，请先检查目标文件。

## 选用本机或云端模型

| 模型 | 如何启用 |
| --- | --- |
| 本机 Ollama | 安装并启动本机对话模型，在「模型设置」中重新检测 |
| DeepSeek Flash / V4 Pro | 在服务端进程环境中设置 `DEEPSEEK_API_KEY` |
| GPT-5.4 / GPT-5.4 mini | 在服务端进程环境中设置 `OPENAI_API_KEY` |

配置后重启服务，点击输入框右下角选择模型。无需在网页、仓库或配置模板中填写密钥。可用 `GAIT_CLOUD_FILES=0` 禁用文件工作区的全部云端调用。

**云端共享范围**　每次发送或继续任务都需要核对指令和文件。仅输入文件名时，可在确认框中添加匹配项。若未选文件，只发送本轮指令。目录清单和历史对话不会随请求发送。单次确认最多允许 6 次按量计费的请求。

- CSV 和 Excel 的相对路径、所选工作表名、列名、行数、分组值和统计结果可能发送给服务商。整行记录与逐条对账明细留在本机。分组值也可能含有个人信息。
- 所选文本、Word 和 PDF 的相对路径、片段和差异可能发送给服务商，短文档可能包含全文。处理敏感资料时，请选用本机模型。

<details>
<summary><strong>连接 AppWorld 和可选的 DeepSeek 模型</strong></summary>

在独立环境中安装 AppWorld 并准备官方 dev 数据。将 [配置模板](backend/runtime.example.json) 中的 `appworld` 段合并到 `outputs/agent-runtime.local.json`。设置 `python` 为该环境的 Python 可执行文件，`root` 为包含 `data/datasets/dev.txt` 的目录。使用 WSL 时，在 `appworld` 对象中添加 `distribution` 并填写发行版名称，路径使用 Linux 格式。重启工作台后选择 AppWorld。

AppWorld 支持本机 Ollama。若要启用 DeepSeek Flash，在服务端进程环境中设置 `GAIT_DEEPSEEK=1` 和 `DEEPSEEK_API_KEY`，然后重启。密钥只放在服务端环境中。

</details>

<details>
<summary><strong>数据、权限与费用</strong></summary>

- 工作台面向本机单用户，默认监听 `127.0.0.1`。会话保存在 `outputs/studio.db`，草稿保存在浏览器中。
- 默认目录为 `workspace/`，可通过侧栏「工作区」旁的 **＋** 选择其他文件夹。只选择任务需要的目录。
- 在 AppWorld 选用 DeepSeek 后，任务指令、相关云端对话和经过凭据过滤的虚拟应用结果将发送给服务商，可能产生费用。发送前请核对模型和计费提示。
- 停止执行不会撤销已经完成的操作。请勿在对话中输入密码或密钥，分享任务摘要前请先检查内容。

</details>
