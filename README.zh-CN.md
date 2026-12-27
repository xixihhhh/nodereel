<div align="center">

<img src="./docs/assets/icon-192.png" width="76" height="76" alt="NodeReel 图标" />

# NodeReel

**本地优先多模态节点工作流操作系统**  
*在节点画布中连接本地素材、FFmpeg、数据处理和可选的模型服务。可用命令行或MCP批量运行，并逐个核验产物。*

[体验浏览器离线预览](https://xixihhhh.github.io/nodereel/) · [English](./README.md) · [Agent Skill](./skills/nodereel/SKILL.md) · [发布版本](https://github.com/xixihhhh/nodereel/releases)

[![CI](https://github.com/xixihhhh/nodereel/actions/workflows/ci.yml/badge.svg)](https://github.com/xixihhhh/nodereel/actions/workflows/ci.yml)
[![安全审计](https://github.com/xixihhhh/nodereel/actions/workflows/security.yml/badge.svg)](https://github.com/xixihhhh/nodereel/actions/workflows/security.yml)
[![Release v0.3.0](https://img.shields.io/badge/release-v0.3.0-10B981?style=flat-square)](https://github.com/xixihhhh/nodereel/releases/tag/v0.3.0)
[![MIT 协议](https://img.shields.io/badge/license-MIT-F59E0B?style=flat-square)](./LICENSE)

<br />

<img src="./docs/assets/demo.gif" alt="历史版本的工作流画布和批处理示意，预览不代表真实交付" width="100%" />

</div>

---

## 先导出一份 MP4 和 ZIP

安装 FFmpeg 和 ffprobe 后运行 `nodereel run local-delivery --json`，或在本地工作台默认的「本地交付」模板点击「运行工作流」。首次运行创建两秒测试片，截取第一秒，导出 `master.mp4` 和 `delivery.zip`。再次运行应有 5/5 个节点命中缓存。「更换视频」会把 512 MiB 以内的 MP4、MOV 或 WebM 复制到本地工作区。大文件可直接填写路径。自己指定的文件缺失时会报错。

本地运行可查看 FFmpeg 进度、解码帧和音频前一分钟的波形。在运行历史选择一条记录，比较当时与当前画布的差异，再恢复到画布。恢复操作支持撤销，不会自动执行。快照包括节点版本、实际参数和批次输入，源素材需自行保留。不要将密钥写进工作流。

## 如何确认交付

**浏览器工作台适合预览。** [GitHub Pages](https://xixihhhh.github.io/nodereel/)和`--dry-run`在样例模式运行，不调用本机FFmpeg或付费模型，也不会生成交付文件。浏览器请求面板只统计可见的资源请求，无法测量上传字节或服务端BYOK流量。

**本机工作台可以处理真实文件。** 用`nodereel studio`启动本机服务，或在命令行运行工作流。请先安装带有libx264、subtitles、drawtext、overlay、xstack和xfade的FFmpeg以及ffprobe。使用自己配置的模型接口时，本机服务可能发送提示词并产生费用。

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
    Nodes["42 个类型化节点\n14 FFmpeg · 5 BYOK · 7 演示 · 16 本地"]
  end

  subgraph Interfaces["自动化与 Agent 接入"]
    CLI["CLI 命令行 (nodereel run / batch / cache)"]
    MCP["10 工具 Stdio MCP 服务 (nodereel mcp)"]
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

### 免全局安装直接运行 v0.3.0 官方 Release 包（Node.js >= 20）

```bash
# 启动本地工作台
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.3.0/nodereel-0.3.0.tgz nodereel studio --port 4180

# 校验并运行内置模板或自定义 .nodereel.json
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.3.0/nodereel-0.3.0.tgz nodereel validate ai-short-drama
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.3.0/nodereel-0.3.0.tgz nodereel run ai-short-drama --dry-run

# 再次运行查看预览缓存命中
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.3.0/nodereel-0.3.0.tgz nodereel run ai-short-drama --dry-run
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.3.0/nodereel-0.3.0.tgz nodereel cache stats

# 执行 CSV 批量矩阵裂变
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.3.0/nodereel-0.3.0.tgz nodereel run ecommerce-batch-ads --batch ./skus.csv --dry-run
```

### 导出真实MP4和ZIP

在仓库根目录放入自己的`input.mp4`，或修改[本地交付示例](./examples/local-delivery.nodereel.json)的`filePath`。导入时会读取实际媒体流。示例裁切首秒，调用ffprobe，保存`master.mp4`并将同一段视频和探测结果打进ZIP。

```bash
nodereel run examples/local-delivery.nodereel.json --json
```

在运行记录中查看`filePath`和`fileSha256`。导出位于`.nodereel/outputs/<缓存键>/`，同名的不同内容分开保存。ZIP使用STORE，单包须小于4 GiB。视频变速范围为0.25–4倍，拼接支持硬切、叠化和左划，并统一片段规格。时间线支持`30000/1001`等有理帧率，严格导出需要非空清单。

---

## 42个节点的执行能力

| 分类 | 数量 | 连线色标 | 节点列表 |
| :--- | :---: | :--- | :--- |
| **输入源** | 3 | 琥珀 `#F59E0B` | `input.text`, `input.media`, `input.csv_batch` |
| **需要服务配置的BYOK** | 5 | 蓝色 | `llm.prompt`, `llm.structured_json`, `llm.script_writer`, `image.generate`, `prompt.expand` |
| **仅供离线演示的AI节点** | 5 | 蓝色 | `image.edit`, `video.generate`, `tts.synthesize`, `asr.transcribe`, `vision.analyze` |
| **本地视频 FFmpeg** | 9 | 朱红 `#FF4D2E` | `video.trim`, `video.concat`, `video.resize_crop`, `video.speed`, `video.burn_subtitles`, `video.overlay_pip`, `video.chroma_key`, `video.extract_audio`, `video.probe` |
| **本地音频与图像 FFmpeg** | 5 | 翠绿 `#10B981` | `audio.normalize_lufs`, `audio.mix_duck`, `audio.silence_cut`, `image.compose_grid`, `image.watermark` |
| **数据与控制流** | 9 | 岩灰 `#94A3B8` | `data.json_map`, `data.template`, `data.merge_rows`, `data.filter`, `flow.branch_if`, `flow.switch`, `flow.merge`, `flow.delay`, `flow.subgraph` |
| **本地清单与时间线** | 2 | 金色 | `ecosystem.shot_manifest` (v1.0), `ecosystem.cutbridge_fcpxml` (v1.10) |
| **仅供离线演示的生态节点** | 2 | 金色 | `ecosystem.thumblab_audit`, `ecosystem.hotclip_score` |
| **产物导出** | 2 | 银白 `#CBD5E1` | `output.save_asset`, `output.zip_bundle` |

使用`OPENAI_API_KEY`和可选的`OPENAI_BASE_URL`，或设置`OLLAMA_HOST`。网关通过`MUXGATE_API_KEY`和`MUXGATE_BASE_URL`配置，具体模型和端点要与服务匹配。文本接口需要兼容Chat Completions，MuxGate 生图会请求 `b64_json`，在解码前保存任务号并核对 PNG 或 JPEG。清缓存后重试仍按原任务取图。要另下一单，请更换种子。`X-MuxGate-Mode` 缺失、非 live 或 mock 输出均为未验证预览。无凭据时会生成未验证的预览。演示节点不调用对应产品，ThumbLab不返回图片分数，HotClip仅展示文本启发式示例。

### 六套示例工作流

`local-delivery` 不需要模型密钥。`ai-short-drama`、`ecommerce-batch-ads`、`podcast-to-vertical-reels`、`multilingual-dub-burnin`和`ab-thumbnail-cover-factory`都包含演示步骤。先用`--dry-run`查看流程。真实交付时请用本机素材或已验证结果替换演示输入。缺文件、缺工具、输入未验证会阻止正式渲染或导出。

---

## 10 工具 Stdio MCP 服务（`nodereel mcp`）

在 **Claude Code**、**Codex**、**Cursor** 或 **OpenClaw** 中配置即可让 AI Agent 直接编排与执行多模态节点工作流：

```json
{
  "mcpServers": {
    "nodereel": {
      "command": "npx",
      "args": [
        "-y",
        "--package",
        "https://github.com/xixihhhh/nodereel/releases/download/v0.3.0/nodereel-0.3.0.tgz",
        "nodereel",
        "mcp"
      ]
    }
  }
}
```

内置 10 个工具：`list_nodes` · `list_templates` · `validate_workflow` · `run_workflow` · `run_batch_matrix` · `get_run_history` · `get_cache_stats` · `prune_cache` · `export_shot_manifest` · `export_fcpxml`。

---

## 本地开发与校验

```bash
npm ci
npm run typecheck
npm run build
npm test
npm audit --audit-level=high
```

## 开源协议

MIT © [xixihhhh](https://github.com/xixihhhh)
