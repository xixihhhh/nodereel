<div align="center">

<img src="./docs/assets/icon-192.png" width="76" height="76" alt="NodeReel 图标" />

# NodeReel

**本地优先多模态节点工作流操作系统**  
*开源本地版 Weavy / Flora × ComfyUI × n8n — 60fps 无限节点画布、SQLite + SHA-256 内容寻址缓存（CAS）、42 个 FFmpeg / BYOK AI / 生态互操作节点、CSV 批量矩阵、CLI 与 10 工具 MCP 服务。*

[立即体验离线工作台（0 B 云端上传）](https://xixihhhh.github.io/nodereel/) · [English](./README.md) · [Agent Skill](./skills/nodereel/SKILL.md) · [发布版本](https://github.com/xixihhhh/nodereel/releases)

[![CI](https://github.com/xixihhhh/nodereel/actions/workflows/ci.yml/badge.svg)](https://github.com/xixihhhh/nodereel/actions/workflows/ci.yml)
[![安全审计](https://github.com/xixihhhh/nodereel/actions/workflows/security.yml/badge.svg)](https://github.com/xixihhhh/nodereel/actions/workflows/security.yml)
[![Release v0.1.0](https://img.shields.io/badge/release-v0.1.0-10B981?style=flat-square)](https://github.com/xixihhhh/nodereel/releases/tag/v0.1.0)
[![MIT 协议](https://img.shields.io/badge/license-MIT-F59E0B?style=flat-square)](./LICENSE)

<br />

<img src="./docs/assets/demo.gif" alt="NodeReel 实时演示：60fps 无限画布、AI 短剧流水线执行、秒级 SHA-256 CAS 缓存命中与 CSV 批量矩阵" width="100%" />

</div>

---

## 为什么选择 NodeReel？

云端 AI 节点工具动辄每月 $60–$400 订阅费，改一个字幕字号或画幅比例就得为整条链路上游生图/生视频重复付费。**NodeReel** 100% 本地运行，甚至可以在 GitHub Pages 离线浏览器内存里零上传直接跑通整条多模态工作流：

- **60fps 精密仪器级画布**：哑光黑曜石（`#0B0D10`）无限画布，支持 `Space+拖拽` / 滚轮缩放（`0.25×–2.0×`）、居中适配（`F`）、拓扑自动整理（`L`）、右下角实时小地图、`⌘K` 命令面板、撤销重做（`⌘Z`/`⇧⌘Z`）、端口类型校验贝塞尔连线，以及节点内实时渲染画面缩略图、音频波形与 `FCPXML v1.10` 徽章。
- **双模式无感切换**：
  - **本地运行模式（`nodereel studio`）**：自动探测 `/api/health`，启用真实 `sql.js` 本地 SQLite 持久化（`.nodereel/workspace.sqlite`）、SSE 实时执行事件流、本机真实 `ffmpeg`/`ffprobe` 与磁盘 SHA-256 CAS 缓存。
  - **离线浏览器模式（[GitHub Pages PWA](https://xixihhhh.github.io/nodereel/)）**：在浏览器内存中运行完全一致的 DAG 调度器与 SHA-256 CAS 引擎，内置 `PerformanceObserver` 实时 `0 B` 隐私审计弹窗，断网/飞行模式下依然可用。
- **SHA-256 内容寻址缓存（CAS）**：按 `{ nodeType, nodeVersion, normalizedParams, upstreamArtifactHashes }` 生成内容指纹。局部微调下游节点并点击「从当前节点重跑」（或 CLI `--from-node`）时，未改动上游自动秒级 **`CACHED · 0ms · $0.00`** 命中，实时统计命中率与累计节省金额。
- **CSV × 风格变体批量矩阵**：粘贴商品 SKU 或短剧集数 CSV，叠加多画幅/风格变体一键裂变 `N × M` 任务，自动复用共享 CAS 缓存，支持失败断点续跑。
- **剪辑与工具生态原生互通**：直接导出标准 `shot-manifest.json` v1.0 与达芬奇 / Final Cut Pro **`FCPXML v1.10`**，无缝衔接 `cutbridge`、`thumblab`、`hotclip` 与 `clipforge`。

---

## 系统架构

```mermaid
flowchart LR
  subgraph Studio["60fps 无限节点画布 (web/ -> docs/)"]
    Canvas["贝塞尔连线画布 · 小地图 · ⌘K · 移动端 4 标签"]
    Inspector["参数检查器 · CAS 耗时瀑布 · CSV 批量矩阵"]
  end

  subgraph Modes["自动探测双引擎"]
    Browser["离线浏览器模式\nsrc/browser-engine.ts\n浏览器内存 + localStorage · 0 B 上传"]
    Local["本地服务模式 (nodereel studio)\n纯 node:http REST + SSE 实时流"]
  end

  subgraph Core["核心执行引擎 (src/)"]
    DAG["强类型端口 DAG 调度器\nKahn + DFS 环路检测 · 并发池"]
    CAS["SHA-256 内容寻址缓存\n0ms · $0.00 自动去重"]
    SQLite[("WASM SQLite\n.nodereel/workspace.sqlite\n6 张核心表 · 零 C++ 编译")]
    Nodes["42 个生产级节点\n14 FFmpeg · 10 BYOK AI · 18 数据与生态"]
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

### 方式一：浏览器直接打开离线工作台（免安装、零上传）

访问 **[https://xixihhhh.github.io/nodereel/](https://xixihhhh.github.io/nodereel/)**，默认已加载 **AI 短剧工业化流水线**（12 节点、16 条类型连线）。连续点击两次右上角 **`▶ 运行工作流`**，即可亲眼见证首次完整执行与第二次 **`12/12 CACHED · 0ms`** 秒级缓存命中！

### 方式二：Homebrew 一键安装（macOS / Linux）

```bash
brew install xixihhhh/tap/nodereel

# 启动本地工作台（HTTP + SSE + SQLite + 本机 FFmpeg），默认监听 http://127.0.0.1:4180
nodereel studio --port 4180
```

### 方式三：免全局安装直接运行 v0.1.0 官方 Release 包（Node.js >= 20）

```bash
# 启动本地工作台
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel studio --port 4180

# 校验并运行内置模板或自定义 .nodereel.json
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel validate ai-short-drama
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel run ai-short-drama --dry-run

# 第二次运行立即触发 100% CAS 缓存命中并查看省钱统计
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel run ai-short-drama --dry-run
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel cache stats

# 执行 CSV 批量矩阵裂变
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel run ecommerce-batch-ads --batch ./skus.csv --dry-run
```

> **实装调用说明**：去掉 `--dry-run` 后，音视频节点会直接调用本机 `ffmpeg`/`ffprobe`，BYOK AI 节点会自动使用你的 `OPENAI_API_KEY` / `OPENAI_BASE_URL`、`OLLAMA_HOST` 或 `MUXGATE_URL`；未配置密钥时自动回退至确定性本地模拟产物，不会误扣费。

---

## 42 个生产节点全景矩阵（7 大分类）

| 分类 | 数量 | 连线色标 | 节点列表 |
| :--- | :---: | :--- | :--- |
| **输入源** | 3 | 琥珀 `#F59E0B` | `input.text`, `input.media`, `input.csv_batch` |
| **多模态 AI (BYOK)** | 10 | 钴蓝 `#3B82F6` | `llm.prompt`, `llm.structured_json`, `llm.script_writer`, `image.generate`, `image.edit`, `video.generate`, `tts.synthesize`, `asr.transcribe`, `vision.analyze`, `prompt.expand` |
| **本地视频 FFmpeg** | 9 | 朱红 `#FF4D2E` | `video.trim`, `video.concat`, `video.resize_crop`, `video.speed`, `video.burn_subtitles`, `video.overlay_pip`, `video.chroma_key`, `video.extract_audio`, `video.probe` |
| **音频与图像** | 5 | 翠绿 `#10B981` | `audio.normalize_lufs`, `audio.mix_duck`, `audio.silence_cut`, `image.compose_grid`, `image.watermark` |
| **数据与控制流** | 9 | 岩灰 `#94A3B8` | `data.json_map`, `data.template`, `data.merge_rows`, `data.filter`, `flow.branch_if`, `flow.switch`, `flow.merge`, `flow.delay`, `flow.subgraph` |
| **生态互操作** | 4 | 鎏金 `#EAB308` | `ecosystem.shot_manifest` (v1.0), `ecosystem.cutbridge_fcpxml` (v1.10), `ecosystem.thumblab_audit`, `ecosystem.hotclip_score` |
| **产物导出** | 2 | 银白 `#CBD5E1` | `output.save_asset`, `output.zip_bundle` |

### 5 套开箱即用生产模板（`templates/*.nodereel.json`）

1. **`ai-short-drama`（AI 短剧工业化流水线）**：一句话创意 → 分镜剧本 → 关键帧生图 + 视频生成 + 配音与 `-14 LUFS` 响度标准化 → 硬字幕烧录 → `shot-manifest v1.0` + 达芬奇 `FCPXML v1.10` + ZIP 打包。
2. **`ecommerce-batch-ads`（电商矩阵批量广告工厂）**：CSV 商品表 → 卖点模板 → 广告钩子脚本 + 棚拍主图 + 品牌水印 + ThumbLab 点击率质检 → 批量矩阵导出。
3. **`podcast-to-vertical-reels`（长播客转竖屏爆款短视频）**：长视频 → 提取原声 → 静音气口切除 + 响度均衡 → ASR 字幕 → HotClip 爆款评分 → `9:16` 竖屏裁切与字幕烧录。
4. **`multilingual-dub-burnin`（多语种出海配音与烧录）**：源视频 → 分离音轨 → ASR → 大模型本地化翻译 → 多语种配音 + 背景音乐避让混音 → 烧录本地化字幕。
5. **`ab-thumbnail-cover-factory`（A/B 爆款封面工坊）**：视频标题 → 并行 A/B 双视觉扩写 → 双路生图与光影重绘 → 宫格对比图 + 多模态视觉质检 + ThumbLab 点击率条件门控。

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
        "https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz",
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
