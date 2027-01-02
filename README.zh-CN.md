<div align="center">

<img src="./docs/assets/icon-192.png" width="76" height="76" alt="NodeReel 图标" />

# NodeReel

**本地优先多模态节点工作流操作系统**  
*在节点画布中连接本地素材、FFmpeg、数据处理和可选的模型服务。可用命令行或MCP批量运行，并逐个核验产物。*

**[15 秒体验 ComfyUI 预检与 Run-Diff 缓存对比](https://xixihhhh.github.io/nodereel/preflight-demo.html?lang=zh)** · 免安装、免密钥，查看四份真实交付清单

[体验浏览器离线预览](https://xixihhhh.github.io/nodereel/) · [English](./README.md) · [Agent Skill](./skills/nodereel/SKILL.md) · [发布版本](https://github.com/xixihhhh/nodereel/releases)

[![CI](https://github.com/xixihhhh/nodereel/actions/workflows/ci.yml/badge.svg)](https://github.com/xixihhhh/nodereel/actions/workflows/ci.yml)
[![安全审计](https://github.com/xixihhhh/nodereel/actions/workflows/security.yml/badge.svg)](https://github.com/xixihhhh/nodereel/actions/workflows/security.yml)
[![Release v0.7.0](https://img.shields.io/badge/release-v0.7.0-10B981?style=flat-square)](https://github.com/xixihhhh/nodereel/releases/tag/v0.7.0)
[![MIT 协议](https://img.shields.io/badge/license-MIT-F59E0B?style=flat-square)](./LICENSE)

<br />

<img src="./docs/assets/demo.gif" alt="历史版本的工作流画布和批处理示意，预览不代表真实交付" width="100%" />

</div>

---

## 先导出一份 MP4 和 ZIP

安装 FFmpeg 和 ffprobe 后运行 `nodereel run local-delivery --json`，或在本地工作台默认的「本地交付」模板点击「运行工作流」。首次运行创建两秒测试片，截取第一秒，导出 `master.mp4` 和 `delivery.zip`。再次运行应有 5/5 个节点命中缓存。「更换视频」会把 512 MiB 以内的 MP4、MOV 或 WebM 复制到本地工作区。大文件可直接填写路径。自己指定的文件缺失时会报错。

本地运行可查看 FFmpeg 进度、解码帧和音频前一分钟的波形。在运行历史选择一条记录，比较当时与当前画布的差异，再恢复到画布。恢复操作支持撤销，不会自动执行。快照包括节点版本、实际参数和批次输入，源素材需自行保留。不要将密钥写进工作流。

## 四套免密钥本地交付工作流

在本机安装 FFmpeg 和 ffprobe 后，前四套模板可直接运行。可先试用两秒测试片，再点「更换视频」换成自己的素材，并根据实际内容调整裁切与字幕时间。网页版用于预览流程。

| 模板 | 产物 |
| --- | --- |
| [本地交付](templates/local-delivery.nodereel.json) | 一秒 MP4，以及含剪辑片段与原片探测信息的 ZIP |
| [播客章节精剪](templates/podcast-chapter-cut.nodereel.json) | 裁切后将 −14 LUFS 音轨封回视频，烧录两条 SRT。分镜清单跟随成片实际帧率。ZIP 另含字幕、帧接触表和引用包内视频的分镜清单。 |
| [多画幅社媒交付包](templates/social-multi-aspect-pack.nodereel.json) | 并行输出 1080×1920 和 1080×1080 两版带文字水印的视频，各有一张接触表，统一打包 |
| [ComfyUI 工作流桥接](templates/comfyui-workflow-bridge.nodereel.json) | 打包真实帧接触表、工作流 JSON 和预检清单，默认操作无需启动模型服务 |

```bash
nodereel run podcast-chapter-cut --json
nodereel run social-multi-aspect-pack --json
nodereel run comfyui-workflow-bridge --json
nodereel run comfyui-workflow-bridge --comfy-workflow workflow.json --dry-run --json
nodereel run comfyui-workflow-bridge --comfy-preset ltx-2.5-multi-shot-av --dry-run --json
nodereel run comfyui-workflow-bridge --comfy-preset ltx-2-4k-50fps-av --dry-run --json
nodereel run comfyui-workflow-bridge --comfy-workflow workflow.json --comfy-mode preflight --comfy-endpoint http://127.0.0.1:8188 --json
nodereel pack validate examples/sample-node-pack --json
nodereel sweep local-delivery --axis trim.endSec=0.6,1.0 --axis save.filename=cut-a.mp4,cut-b.mp4 --svg sweep.svg --json
nodereel profile local-delivery --svg flamegraph.svg --json
nodereel provenance ai-short-drama --dry-run --out provenance.json --json
nodereel provenance verify provenance.json --workflow ai-short-drama --json
nodereel pack export local-delivery --include-provenance --out local-delivery.nodereel.zip --json
nodereel pack verify local-delivery.nodereel.zip --json
```

### DAG 级联血统与商用合规证明（`nodereel.provenance.v1`）

- **全链路血统追踪（`nodereel provenance` / 工作台「血统合规」抽屉 / MCP `export_provenance_bundle`）**：自动从工作流图 + CAS 运行记录追踪每个产物节点的完整血统链，包含上游素材 SHA-256、经过的所有 AI 模型节点（模型 ID、提供方、`licenseTier` 许可分级：`commercial-api` / `open-weights-apache2` / `open-weights-community` / `local-original` / `unknown`、参数哈希）、合成音视频标记、抖音 / TikTok / YouTube 平台 AI 披露要求、C2PA 2.1 语义凭证（与 CutBridge `verify-provenance` 100% 互通）及商用合规灯色（`green` / `amber` / `red`）。
- **防篡改与防伪造验真（`verifyProvenanceBundle` / `nodereel provenance verify`）**：重算每个产物的 `lineageDigest`、主 SHA-256 封印以及模型目录/披露语义一致性，精准拦截产物文件哈希篡改、伪造许可等级或抹除平台披露声明。
- **打包内嵌血统证明（`nodereel pack export --include-provenance`）**：可选将已验真的 `provenance.json` 自动嵌入确定性 `.nodereel.zip` 工作流包，`nodereel pack verify` 导入时自动联检。

### 批产参数矩阵扫描、执行火焰图与可分享 `.nodereel.zip` 工作流包

- **参数扫描矩阵（`nodereel sweep` / 工作台「批量矩阵 → 参数扫描」/ MCP `run_parameter_sweep`）**：对任意 DAG 节点参数或模板变量定义多维笛卡尔积网格，支持并行或串行调度，并在所有变体间共享同一套 SQLite + SHA-256 CAS 缓存——公共上游节点严格只执行 1 次、其余变体 100% 命中复用，并输出每组缓存命中率、耗时与产物哈希。
- **执行火焰图分析（`nodereel profile --svg` / 工作台运行与扫描面板）**：记录逐节点起止偏移、并行泳道、CAS 命中状态与 DAG **关键路径（Critical Path）**，支持浏览器交互缩放、悬停查看与独立 SVG 导出。
- **自包含 `.nodereel.zip` 工作流包（`nodereel pack export|verify` / 工作台一键导出 / MCP `export_workflow_pack`）**：将工作流图定义、可选参数扫描配置、小体积样例素材、`manifest.json` 与 `SHA256SUMS.txt` 打包为确定性 PKZIP。导入校验严格拦截路径穿越（`../`、绝对路径、反斜杠）、符号链接、重复条目、CRC-32 损坏与 SHA-256 篡改。

### 核对 ComfyUI 工作流

打开「ComfyUI 工作流」节点，可直接通过「本地架构预设」零配置切换默认参考图缩放、**`LTX-2.5 Multi-Shot Audio-Video Local`**（1440p 20s 多镜头原生音画与音频驱动视频）、**`LTX-2 (4K 50fps Audio-Video Local)`** 与 **`Wan 2.6+ Local`** 预检模板，或点「导入 ComfyUI JSON」。[编辑器格式](https://docs.comfy.org/specs/workflow_json)可以预检，提交任务需要导出 API 格式。离线清单列出所需节点、模型和连接问题，并支持 `SaveImage`、`PreviewImage`、`SaveVideo` 与 `VHS_VideoCombine` 输出节点。通过 `--comfy-inventory object_info.json` 或节点编辑器填入保存的 `object_info` 核对本机库存。无法核对的模型会标为待确认。ZIP 核验只覆盖实际写出的文件。

### 2027-01-02 一线模型目录、`licenseTier` 与 Sora 退役拦截

AI 节点内置集中声明式模型目录（`src/nodes/model-catalog.ts`，`asOf: "2027-01-02"`），全量补齐商用许可分级 `licenseTier` 并始终支持自由输入任意自定义模型 ID：
- **视频生成（`video.generate`）**：默认 `seedance-2.6`，内置一线建议含 `seedance-2.6-flash`、`sand-ai/magi-2.5/text-to-video`（1080p 25fps 原生音画、4–30s、70 参考）、`alibaba/happywan`（最长 45s 1080p 24fps 原生音画、70 参考、30+ 语种，别名 `happywan` / `happywan-prime`）、**`fal-ai/ltx-2.5/text-to-video/fast`**（别名 `ltx-2.5-fast`：20s 1440p 原生多镜头 / Audio-to-Video，`open-weights-community`）、**`fal-ai/ltx-2.5/text-to-video/pro`**（别名 `ltx-2.5-pro`：10s 1440p DFR 精细细节，`open-weights-community`）、`meta/muse-video-2`（`$0.08/s` 720p 24fps 原生音画）、`sand-ai/magi-2/text-to-video`（482B MoE）、`wan3.0-video`、`kling-4.5-preview`、`MiniMax-H3`、`fal-ai/veo3.1`、`fal-ai/vidu/q3/text-to-video`、`fal-ai/ltx-2/text-to-video/fast`。
- **图像生成与编辑（`image.generate` / `image.edit`）**：默认 `gpt-image-2`，内置 `seedream-5-5`、`gemini-nano-banana-3`、`fal-ai/flux-2-pro`。
- **文本 / 分镜 / 结构化 JSON / 视觉**：文本默认 `deepseek-v4-flash`（视觉默认 `gpt-5.4-mini`），内置 `gpt-5.4-mini`、`qwen3.5-flash`、`deepseek-v4-pro` 及 Ollama 本地 `qwen3.5:4b`。
- **Sora 停服预检拦截**：显式使用 `sora-2` / `sora-2-pro` 的工作流在校验与检查器中会展示 2026-09-24 OpenAI Sora API 停服告警与一键迁移按钮（`seedance-2.6` / `sand-ai/magi-2.5/text-to-video` / `meta/muse-video-2` / `sand-ai/magi-2/text-to-video`），实时调用时由 `ByokAiClient` 阻断，同时保留全部历史老工作流 JSON 的正常加载与 dry-run 兼容。

选择「核对本机清单」会请求 [ComfyUI 本地接口](https://docs.comfy.org/development/comfyui-server/comms_routes)。检查工作流并确认信任本机已安装的节点后，才选择「上传参考图并在本机运行」或 `--comfy-mode run`。只允许 `127.0.0.1` 或 `localhost` 的显式 HTTP 端口，不跟随重定向。若 `LoadImage` 引用了 `contact-sheet.png`，桥接节点会上传已连接的 PNG。每次运行只提交一次，回收 SaveImage 或 PreviewImage 的首张 PNG，并解码和记录 SHA-256。本机服务也可能是模拟服务，因此回收图片和所属运行始终保留 `verified: false`。请核对 `review.png` 和原始任务后再用。本机等待超时不会取消已提交任务。

### 对比历史运行和检查第三方节点包

在运行面板点「对比两次运行」，左右任选两条记录，可查看实际参数、节点版本、耗时变化、缓存命中、重新计算的节点和产物摘要。对比不会修改当前画布。没有快照的早期记录仍可对比执行结果。

[声明式节点包示例](examples/sample-node-pack/)使用 `nodereel-pack.json`。CLI 先按 [Schema](schemas/nodereel-pack.schema.json) 校验，再由有时间和内存限制的独立工作线程通过内置操作检查测试夹具。校验不授予权限，不加载第三方代码，成功也不会安装或注册节点。

## 如何确认交付

**浏览器工作台适合预览。** [GitHub Pages](https://xixihhhh.github.io/nodereel/)和`--dry-run`在样例模式运行，不调用本机FFmpeg或付费模型，也不会生成交付文件。浏览器请求面板只统计可见的资源请求，无法测量上传字节或服务端BYOK流量。

**本机工作台可以处理真实文件。** 用`nodereel studio`启动本机服务，或在命令行运行工作流。请先安装带有libx264、subtitles、drawtext、tile、overlay、xstack和xfade的FFmpeg以及ffprobe。使用自己配置的模型接口时，本机服务可能发送提示词并产生费用。

- 每个节点返回`executionMode`和`verified`。真实执行标为`real`，演示标为`simulated`，缓存命中标为`cached`。只有`verified: true`的收据才可用于交付。模拟结果及其缓存不计费用和节省。金额取自接口明确返回的费用，未报告时记零，不代表服务商免费。
- 真实素材用文件字节的SHA-256参与寻址，命中时复查磁盘文件。替换源片、篡改或删除派生文件都会触发必要的重算。清理缓存保留源片和正式导出。
- 按工作流修订、行内容、重复序号和变体参数匹配批次。重排不会串号，修改SKU后会重新执行。每个工作区同一时间只允许一个进程写入。跨进程运行请分别指定`--workspace`。
- 超时会发出取消信号，不自动重试超时或付费请求。自定义节点必须响应`ctx.signal`，远端服务可能已经受理请求。

---

## 系统架构

```mermaid
flowchart LR
  subgraph Studio["无限节点画布 (web/ -> docs/)"]
    Canvas["贝塞尔连线画布 · 小地图 · ⌘K · 移动端 4 标签"]
    Inspector["参数检查器 · CAS 耗时瀑布 · CSV 批量矩阵"]
  end

  subgraph Modes["自动探测双引擎"]
    Browser["离线浏览器模式\nsrc/browser-engine.ts\n浏览器内存 + localStorage · 离线预览"]
    Local["本地服务模式 (nodereel studio)\n纯 node:http REST + SSE 实时流"]
  end

  subgraph Core["核心执行引擎 (src/)"]
    DAG["强类型端口 DAG 调度器\nKahn + DFS 环路检测 · 并发池"]
    CAS["SHA-256 内容寻址缓存\n文件摘要校验"]
    SQLite[("WASM SQLite\n.nodereel/workspace.sqlite\n6 张核心表 · 零 C++ 编译")]
    Nodes["46 个类型化节点\n17 FFmpeg · 5 BYOK · 7 演示 · 17 本地"]
  end

  subgraph Interfaces["自动化与 Agent 接入"]
    CLI["CLI 命令行 (nodereel run / sweep / profile / provenance / pack / cache)"]
    MCP["13 工具 Stdio MCP 服务 (nodereel mcp)"]
  end

  Canvas --> Modes
  Inspector --> Modes
  Browser --> DAG
  Local --> DAG
  CLI --> DAG
  MCP --> DAG
  DAG --> CAS
  CAS --> SQLite
  DAG --> Nodes
```

---

## 快速开始

### 浏览器预览

打开[离线工作台](https://xixihhhh.github.io/nodereel/)，连续两次运行默认的12节点短剧模板即可查看预览缓存。第二次可命中12个节点，模拟节省为零。

### Homebrew 一键安装（macOS / Linux）

```bash
brew install xixihhhh/tap/nodereel

# 启动本地工作台（HTTP + SSE + SQLite + 本机 FFmpeg），默认监听 http://127.0.0.1:4180
nodereel studio --port 4180
```

### 免全局安装直接运行 v0.7.0 官方 Release 包（Node.js >= 20）

```bash
# 启动本地工作台
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel studio --port 4180

# 校验并运行内置模板或自定义 .nodereel.json
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel validate ai-short-drama
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel run ai-short-drama --dry-run

# 再次运行查看预览缓存命中
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel run ai-short-drama --dry-run
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel cache stats

# 导出与验真 DAG 级联血统及商用合规证明（nodereel.provenance.v1）
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel provenance ai-short-drama --dry-run --out provenance.json --json
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel provenance verify provenance.json --workflow ai-short-drama --json

# 执行 2×2 参数扫描、导出火焰图 SVG 与打包/校验含血统 .nodereel.zip
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel sweep local-delivery --axis trim.endSec=0.6,1.0 --axis save.filename=cut-a.mp4,cut-b.mp4 --dry-run --svg sweep.svg
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel pack export local-delivery --include-provenance --out local-delivery.nodereel.zip
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel pack verify local-delivery.nodereel.zip

# 执行 CSV 批量矩阵裂变
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel run ecommerce-batch-ads --batch ./skus.csv --dry-run
```

### 导出真实MP4和ZIP

在仓库根目录放入自己的`input.mp4`，或修改[本地交付示例](./examples/local-delivery.nodereel.json)的`filePath`。导入时会读取实际媒体流。示例裁切首秒，调用ffprobe，保存`master.mp4`并将同一段视频和探测结果打进ZIP。

```bash
nodereel run examples/local-delivery.nodereel.json --json
```

在运行记录中查看`filePath`和`fileSha256`。导出位于`.nodereel/outputs/<缓存键>/`，同名的不同内容分开保存。ZIP使用STORE，单包须小于4 GiB。视频变速范围为0.25–4倍，拼接支持硬切、叠化和左划，并统一片段规格。时间线支持`30000/1001`等有理帧率，严格导出需要非空清单。

---

## 46个节点的执行能力

| 分类 | 数量 | 连线色标 | 节点列表 |
| :--- | :---: | :--- | :--- |
| **输入源** | 3 | 琥珀 `#F59E0B` | `input.text`, `input.media`, `input.csv_batch` |
| **需要服务配置的BYOK** | 5 | 蓝色 | `llm.prompt`, `llm.structured_json`, `llm.script_writer`, `image.generate`, `prompt.expand` |
| **仅供离线演示的AI节点** | 5 | 蓝色 | `image.edit`, `video.generate`, `tts.synthesize`, `asr.transcribe`, `vision.analyze` |
| **本地视频 FFmpeg** | 12 | 朱红 `#FF4D2E` | `video.trim`, `video.concat`, `video.resize_crop`, `video.speed`, `video.burn_subtitles`, `video.overlay_pip`, `video.chroma_key`, `video.extract_audio`, `video.probe`, `video.mux_audio`, `video.watermark`, `video.contact_sheet` |
| **本地音频与图像 FFmpeg** | 5 | 翠绿 `#10B981` | `audio.normalize_lufs`, `audio.mix_duck`, `audio.silence_cut`, `image.compose_grid`, `image.watermark` |
| **数据与控制流** | 9 | 岩灰 `#94A3B8` | `data.json_map`, `data.template`, `data.merge_rows`, `data.filter`, `flow.branch_if`, `flow.switch`, `flow.merge`, `flow.delay`, `flow.subgraph` |
| **本地清单与时间线** | 2 | 金色 | `ecosystem.shot_manifest` (v1.0), `ecosystem.cutbridge_fcpxml` (v1.10) |
| **ComfyUI 工作流** | 1 | 金色 | `comfyui.validate_and_run` |
| **仅供离线演示的生态节点** | 2 | 金色 | `ecosystem.thumblab_audit`, `ecosystem.hotclip_score` |
| **产物导出** | 2 | 银白 `#CBD5E1` | `output.save_asset`, `output.zip_bundle` |

使用`OPENAI_API_KEY`和可选的`OPENAI_BASE_URL`，或设置`OLLAMA_HOST`。网关通过`MUXGATE_API_KEY`和`MUXGATE_BASE_URL`配置，具体模型和端点要与服务匹配。文本接口需要兼容Chat Completions，MuxGate 生图会请求 `b64_json`，在解码前保存任务号并核对 PNG 或 JPEG。清缓存后重试仍按原任务取图。要另下一单，请更换种子。`X-MuxGate-Mode` 缺失、非 live 或 mock 输出均为未验证预览。无凭据时会生成未验证的预览。演示节点不调用对应产品，ThumbLab不返回图片分数，HotClip仅展示文本启发式示例。

### 九套示例工作流

前四套不含演示节点。`ai-short-drama`、`ecommerce-batch-ads`、`podcast-to-vertical-reels`、`multilingual-dub-burnin`和`ab-thumbnail-cover-factory`都包含演示步骤。先用`--dry-run`查看流程。真实交付时请用本机素材或已验证结果替换演示输入。缺文件、缺工具、输入未验证会阻止正式渲染或导出。

---

## 13 工具 Stdio MCP 服务（`nodereel mcp`）

在 **Claude Code**、**Codex**、**Cursor** 或 **OpenClaw** 中配置即可让 AI Agent 直接编排与执行多模态节点工作流：

```json
{
  "mcpServers": {
    "nodereel": {
      "command": "npx",
      "args": [
        "-y",
        "--package",
        "https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz",
        "nodereel",
        "mcp"
      ]
    }
  }
}
```

内置 13 个工具：`list_nodes` · `list_templates` · `validate_workflow` · `run_workflow` · `run_batch_matrix` · `run_parameter_sweep` · `export_workflow_pack` · `export_provenance_bundle` · `get_run_history` · `get_cache_stats` · `prune_cache` · `export_shot_manifest` · `export_fcpxml`。

---

## 本地开发与校验

```bash
npm ci
npm run typecheck
npm run build
npm test
npm run test:chrome
npm audit --audit-level=high
```

## 开源协议

MIT © [xixihhhh](https://github.com/xixihhhh)
