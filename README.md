<div align="center">

<img src="./docs/assets/icon-192.png" width="76" height="76" alt="NodeReel emblem" />

# NodeReel

**Local-First Multimodal Node Workflow OS**  
*Open-source Weavy / Flora × ComfyUI × n8n for Video, Audio & AI Creators — 60fps Infinite Canvas, SQLite + SHA-256 CAS Cache, 42 Production Nodes, Local FFmpeg, CSV Batch Matrix, CLI & 10-Tool MCP Server.*

[Live Offline Studio (0 B Cloud Upload)](https://xixihhhh.github.io/nodereel/) · [简体中文](./README.zh-CN.md) · [Agent Skill](./skills/nodereel/SKILL.md) · [Releases](https://github.com/xixihhhh/nodereel/releases)

[![CI](https://github.com/xixihhhh/nodereel/actions/workflows/ci.yml/badge.svg)](https://github.com/xixihhhh/nodereel/actions/workflows/ci.yml)
[![Security Audit](https://github.com/xixihhhh/nodereel/actions/workflows/security.yml/badge.svg)](https://github.com/xixihhhh/nodereel/actions/workflows/security.yml)
[![Release v0.1.0](https://img.shields.io/badge/release-v0.1.0-10B981?style=flat-square)](https://github.com/xixihhhh/nodereel/releases/tag/v0.1.0)
[![License: MIT](https://img.shields.io/badge/license-MIT-F59E0B?style=flat-square)](./LICENSE)

<br />

<img src="./docs/assets/demo.gif" alt="NodeReel Studio live demo — 60fps infinite canvas, AI Short-Drama Pipeline execution, instant SHA-256 CAS cache hit, and CSV Batch Matrix" width="100%" />

</div>

---

## Why NodeReel?

Cloud node builders lock your prompts, media, and renders behind $60–$400/mo subscriptions and re-charge you every time you tweak a caption font or aspect ratio. **NodeReel** runs 100% locally on your machine — or completely offline in your browser with **`0 B` cloud upload**:

- **60fps Precision Instrument Studio**: Matte obsidian infinite canvas (`Space+Drag` / wheel zoom `0.25×–2.0×`, Zoom-to-Fit `F`, Auto-Layout `L`, live interactive Minimap, `⌘K` Command Palette, Undo/Redo `⌘Z`/`⇧⌘Z`, live type-validated Bezier port wires, inline media thumbnails, audio waveforms, and `FCPXML v1.10` badges).
- **Dual-Mode Seamless Runtime**:
  - **Local Runtime Mode** (`nodereel studio`): Auto-detects `/api/health` -> real `sql.js` SQLite persistence (`.nodereel/workspace.sqlite`), live SSE execution stream, real local `ffmpeg`/`ffprobe`, and on-disk SHA-256 CAS artifact storage.
  - **Offline Browser Studio Mode** ([GitHub Pages PWA](https://xixihhhh.github.io/nodereel/)): Runs the exact same typed DAG + SHA-256 CAS + 42-node engine in browser RAM with an interactive `PerformanceObserver` `0 B` privacy audit and full Airplane Mode PWA offline reload.
- **SHA-256 Content-Addressed Cache (CAS)**: Every node output is keyed by `{ nodeType, nodeVersion, normalizedParams, upstreamArtifactHashes }`. Edit a downstream subtitle or FCPXML node and re-run (`--from-node` or 1-click **"Re-run from this node"**) — unchanged upstream AI video/image/TTS generations hit **`CACHED · 0ms · $0.00`** automatically while tracking cumulative `$ saved`.
- **CSV × Variants Batch Matrix Fan-Out**: Paste a SKU or episode CSV, define aspect/style variants, and execute `N × M` matrix pipelines in parallel with shared CAS deduplication and resume-from-failure.
- **Native Ecosystem Interop**: Emit canonical `shot-manifest.json` v1.0 and DaVinci Resolve / Final Cut Pro **`FCPXML v1.10`** timelines interoperable with `cutbridge`, `thumblab`, `hotclip`, and `clipforge`.

---

## Architecture

```mermaid
flowchart LR
  subgraph Studio["60fps Infinite Node Canvas (web/ -> docs/)"]
    Canvas["Bezier Wire Canvas · Minimap · ⌘K · Mobile 4-Tab"]
    Inspector["Inspector · CAS Waterfall · CSV Batch Matrix"]
  end

  subgraph Modes["Auto-Detected Dual Runtime"]
    Browser["Offline Browser Mode\nsrc/browser-engine.ts\nBrowser RAM + localStorage · 0 B Upload"]
    Local["Local Server Mode (nodereel studio)\nPure node:http REST + SSE Stream"]
  end

  subgraph Core["Core Execution Engine (src/)"]
    DAG["Typed Port DAG Scheduler\nKahn + DFS Cycle Check · Parallel Pool"]
    CAS["SHA-256 Content-Addressed Cache\n0ms · $0.00 Deduplication"]
    SQLite[("WASM SQLite\n.nodereel/workspace.sqlite\n6 Tables · Zero C++ node-gyp")]
    Nodes["42 Production Nodes\n14 FFmpeg · 10 BYOK AI · 18 Data/Interop"]
  end

  subgraph Interfaces["Headless Automation"]
    CLI["CLI (nodereel run / batch / cache)"]
    MCP["10-Tool Stdio MCP Server (nodereel mcp)"]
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

## Quick Start

### Option 1: Open Offline Studio in Browser (Zero Install, `0 B` Upload)

Visit **[https://xixihhhh.github.io/nodereel/](https://xixihhhh.github.io/nodereel/)**. The **AI Short-Drama Pipeline** (12 nodes, 16 wires) loads automatically — click **`▶ Run Workflow`** twice to watch Run #1 execute and Run #2 hit **`12/12 CACHED · 0ms`**!

### Option 2: Install CLI + Local Studio via Homebrew (macOS / Linux)

```bash
brew install xixihhhh/tap/nodereel

# Start Local Studio (HTTP + SSE + SQLite + local FFmpeg) on http://127.0.0.1:4180
nodereel studio --port 4180
```

### Option 3: Zero-Install Pinned Release Tarball (Node.js >= 20)

```bash
# Start Local Studio
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel studio --port 4180

# Validate & execute any template or .nodereel.json workflow
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel validate ai-short-drama
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel run ai-short-drama --dry-run

# Re-run again to observe 100% SHA-256 CAS hits & inspect savings
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel run ai-short-drama --dry-run
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel cache stats

# Run CSV batch matrix fan-out
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel run ecommerce-batch-ads --batch ./skus.csv --dry-run
```

> **Live BYOK AI & FFmpeg Execution**: Omit `--dry-run` to execute real local `ffmpeg`/`ffprobe` binaries and real BYOK endpoints (`OPENAI_API_KEY` / `OPENAI_BASE_URL`, `OLLAMA_HOST`, or `MUXGATE_URL`). Without credentials, AI nodes cleanly emit deterministic fixtures so local testing never burns paid credits accidentally.

---

## 42 Production Nodes Across 7 Categories

| Category | Count | Wire Accent | Nodes |
| :--- | :---: | :--- | :--- |
| **Inputs** | 3 | Amber `#F59E0B` | `input.text`, `input.media`, `input.csv_batch` |
| **Multimodal AI (BYOK)** | 10 | Cobalt `#3B82F6` | `llm.prompt`, `llm.structured_json`, `llm.script_writer`, `image.generate`, `image.edit`, `video.generate`, `tts.synthesize`, `asr.transcribe`, `vision.analyze`, `prompt.expand` |
| **Video FFmpeg** | 9 | Vermilion `#FF4D2E` | `video.trim`, `video.concat`, `video.resize_crop`, `video.speed`, `video.burn_subtitles`, `video.overlay_pip`, `video.chroma_key`, `video.extract_audio`, `video.probe` |
| **Audio & Image** | 5 | Emerald `#10B981` | `audio.normalize_lufs`, `audio.mix_duck`, `audio.silence_cut`, `image.compose_grid`, `image.watermark` |
| **Data & Control Flow** | 9 | Slate `#94A3B8` | `data.json_map`, `data.template`, `data.merge_rows`, `data.filter`, `flow.branch_if`, `flow.switch`, `flow.merge`, `flow.delay`, `flow.subgraph` |
| **Ecosystem Interop** | 4 | Gold `#EAB308` | `ecosystem.shot_manifest` (v1.0), `ecosystem.cutbridge_fcpxml` (v1.10), `ecosystem.thumblab_audit`, `ecosystem.hotclip_score` |
| **Outputs** | 2 | Silver `#CBD5E1` | `output.save_asset`, `output.zip_bundle` |

### 5 Prebuilt Production Templates (`templates/*.nodereel.json`)

1. **`ai-short-drama`** — Premise → Script & Shot List → Keyframe Art + Hero Video + TTS + `-14 LUFS` → Burned Captions → `shot-manifest v1.0` + DaVinci `FCPXML v1.10` + ZIP Bundle.
2. **`ecommerce-batch-ads`** — CSV SKU Catalog → Prompt Template → Structured Ad Angles + Hero Packshot + Watermark + ThumbLab CTR Audit → Batch Ad Pack.
3. **`podcast-to-vertical-reels`** — Long Video → Demux WAV → Silence Cut + `-14 LUFS` → Whisper SRT → HotClip Viral Score → `9:16` Reframe + Bold Captions.
4. **`multilingual-dub-burnin`** — Source Video → Extract Audio → ASR → LLM Localization → Localized TTS + Sidechain BGM Ducking → Burn Localized Subtitles.
5. **`ab-thumbnail-cover-factory`** — Topic → Parallel Variant A & B Art Direction → Dual Image Gen + Relight → 2×2 Comparison Grid + Vision QA + ThumbLab CTR Gate.

---

## 10-Tool Stdio MCP Server (`nodereel mcp`)

Connect NodeReel directly to **Claude Code**, **Codex**, **Cursor**, or **OpenClaw**:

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

Tools exposed: `list_nodes` · `list_templates` · `validate_workflow` · `run_workflow` · `run_batch_matrix` · `get_run_history` · `get_cache_stats` · `prune_cache` · `export_shot_manifest` · `export_fcpxml`.

---

## Keyboard Shortcuts & Local Studio API

| Shortcut | Action |
| :--- | :--- |
| `⌘↵` / `Ctrl+Enter` | Run Workflow |
| `⌘K` / `Ctrl+K` | Open Command Palette (search 42 nodes, 5 templates, actions) |
| `⌘Z` / `⇧⌘Z` | Undo / Redo canvas edits |
| `F` / `L` | Zoom to Fit / Auto-Layout DAG tidy |
| `Space + Drag` / Wheel | Pan & zoom infinite canvas (`0.25×`–`2.0×`) |
| `Click Wire` / `Del` | Disconnect wire / Delete selected node |

Local Studio REST + SSE endpoints (`nodereel studio --port 4180`):
`GET /api/health` · `GET /api/nodes` · `GET /api/templates` · `POST /api/validate` · `GET/POST/PUT/DELETE /api/workflows` · `POST/GET /api/runs` · `GET /api/runs/:id/stream` (SSE) · `POST/GET /api/batch` · `GET /api/cache/stats` · `POST /api/cache/prune` · `GET /api/artifacts/:hash`.

---

## Development & Verification

```bash
npm ci
npm run typecheck
npm run build
npm test
npm audit --audit-level=high
```

## License

MIT © [xixihhhh](https://github.com/xixihhhh)
