<div align="center">

<img src="./docs/assets/icon-192.png" width="76" height="76" alt="NodeReel emblem" />

# NodeReel

**Local-First Multimodal Node Workflow OS**  
*Connect local media, FFmpeg, data transforms and optional model services on a node canvas. Run the same graph from the CLI or MCP and inspect each delivery receipt.*

[Browser preview](https://xixihhhh.github.io/nodereel/) · [简体中文](./README.zh-CN.md) · [Agent Skill](./skills/nodereel/SKILL.md) · [Releases](https://github.com/xixihhhh/nodereel/releases)

[![CI](https://github.com/xixihhhh/nodereel/actions/workflows/ci.yml/badge.svg)](https://github.com/xixihhhh/nodereel/actions/workflows/ci.yml)
[![Security Audit](https://github.com/xixihhhh/nodereel/actions/workflows/security.yml/badge.svg)](https://github.com/xixihhhh/nodereel/actions/workflows/security.yml)
[![Release v0.3.0](https://img.shields.io/badge/release-v0.3.0-10B981?style=flat-square)](https://github.com/xixihhhh/nodereel/releases/tag/v0.3.0)
[![License: MIT](https://img.shields.io/badge/license-MIT-F59E0B?style=flat-square)](./LICENSE)

<br />

<img src="./docs/assets/demo.gif" alt="Earlier Studio canvas and batch preview. Preview data is illustrative." width="100%" />

</div>

---

## Start with a local MP4 and ZIP

Run `nodereel run local-delivery --json` with FFmpeg and ffprobe, or open **Local delivery** in Local Studio and click **Run Workflow**. The first run builds a two-second test clip, trims one second and exports `master.mp4` and `delivery.zip`. The next run should show 5/5 cache hits. **Change video** copies an MP4, MOV or WebM up to 512 MiB to the local workspace. For larger inputs use **Enter a file path**. Explicit paths never fall back to sample content.

Local runs stream FFmpeg progress and show decoded frames and PCM peaks from the first minute of audio. Under **Runs**, compare the selected snapshot to the current canvas and restore it without executing. Undo returns to your previous canvas. Snapshots include node versions, effective parameters and batch inputs, but do not copy media files. Keep original media and avoid placing credentials in a graph.

## How to verify a delivery

**Use the [browser Studio](https://xixihhhh.github.io/nodereel/) to preview graphs.** Browser runs and `--dry-run` use sample data. They do not run local FFmpeg, contact paid models or produce delivery files. The request panel counts resource requests visible in the browser. It cannot measure upload bytes or server-side BYOK traffic.

**Use local Studio or the CLI for real files.** Install ffprobe and an FFmpeg build with libx264, subtitles, drawtext, overlay, xstack and xfade. Configured providers may receive prompts and charge for requests.

- Check each node's `executionMode` and `verified`. The modes are `real`, `simulated` and `cached`. Only verified receipts qualify for delivery. Simulations and their cache hits contribute zero cost and savings. Amounts come from reported provider charges. A zero may mean that a provider supplied no billing data.
- SHA-256 of the actual media bytes participates in the cache key. Files are checked again on a hit. Source replacement, missing output and corruption trigger the necessary recomputation. Pruning leaves sources and deliveries intact.
- Resume matches workflow revision, row content, duplicate occurrence and variant settings. Reordering preserves matches. Changing the SKU creates a new job. Workspace writes are limited to one process at a time. Use separate `--workspace` directories for concurrent processes.
- A timeout sends an abort signal. Timed-out and paid requests are never retried automatically. Custom nodes must honor `ctx.signal`. A remote job may already have been accepted.

---

## Architecture

```mermaid
flowchart LR
  subgraph Studio["Infinite Node Canvas (web/ -> docs/)"]
    Canvas["Bezier Wire Canvas · Minimap · ⌘K · Mobile 4-Tab"]
    Inspector["Inspector · CAS Waterfall · CSV Batch Matrix"]
  end

  subgraph Modes["Auto-Detected Dual Runtime"]
    Browser["Offline Browser Mode\nsrc/browser-engine.ts\nBrowser RAM + localStorage · Preview"]
    Local["Local Server Mode (nodereel studio)\nPure node:http REST + SSE Stream"]
  end

  subgraph Core["Core Execution Engine (src/)"]
    DAG["Typed Port DAG Scheduler\nKahn + DFS Cycle Check · Parallel Pool"]
    CAS["SHA-256 Content-Addressed Cache\nVerified file digests"]
    SQLite[("WASM SQLite\n.nodereel/workspace.sqlite\n6 Tables · Zero C++ node-gyp")]
    Nodes["42 Typed Nodes\n14 FFmpeg · 5 BYOK · 7 Demo · 16 Local"]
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

### Browser preview

Open [Studio](https://xixihhhh.github.io/nodereel/) and run the 12-node short-drama template twice. The second preview can reuse all 12 entries with zero claimed savings.

### Install CLI + Local Studio via Homebrew (macOS / Linux)

```bash
brew install xixihhhh/tap/nodereel

# Start Local Studio (HTTP + SSE + SQLite + local FFmpeg) on http://127.0.0.1:4180
nodereel studio --port 4180
```

### Run the pinned release tarball (Node.js >= 20)

```bash
# Start Local Studio
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.3.0/nodereel-0.3.0.tgz nodereel studio --port 4180

# Validate & execute any template or .nodereel.json workflow
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.3.0/nodereel-0.3.0.tgz nodereel validate ai-short-drama
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.3.0/nodereel-0.3.0.tgz nodereel run ai-short-drama --dry-run

# Repeat to inspect preview cache hits
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.3.0/nodereel-0.3.0.tgz nodereel run ai-short-drama --dry-run
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.3.0/nodereel-0.3.0.tgz nodereel cache stats

# Run CSV batch matrix fan-out
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.3.0/nodereel-0.3.0.tgz nodereel run ecommerce-batch-ads --batch ./skus.csv --dry-run
```

### Deliver a real MP4 and ZIP

From the repository root, provide your own `input.mp4` or change `filePath` in the [local delivery graph](./examples/local-delivery.nodereel.json). It probes the source, trims the first second, saves `master.mp4` and bundles the same video bytes with probe data.

```bash
nodereel run examples/local-delivery.nodereel.json --json
```

Inspect `filePath` and `fileSha256` in the receipt. Deliveries live in `.nodereel/outputs/<cache-key>/` so different jobs can use the same filename. ZIP uses STORE and requires archives under 4 GiB. Speed supports 0.25–4×. Concat normalizes clips and supports cuts, fades and left wipes. Timeline export accepts rational rates such as `30000/1001`. Strict export requires a non-empty manifest.

---

## Execution capabilities of the 42 nodes

| Category | Count | Wire Accent | Nodes |
| :--- | :---: | :--- | :--- |
| **Inputs** | 3 | Amber `#F59E0B` | `input.text`, `input.media`, `input.csv_batch` |
| **Configured BYOK** | 5 | Blue | `llm.prompt`, `llm.structured_json`, `llm.script_writer`, `image.generate`, `prompt.expand` |
| **Offline AI demos** | 5 | Blue | `image.edit`, `video.generate`, `tts.synthesize`, `asr.transcribe`, `vision.analyze` |
| **Video FFmpeg** | 9 | Vermilion `#FF4D2E` | `video.trim`, `video.concat`, `video.resize_crop`, `video.speed`, `video.burn_subtitles`, `video.overlay_pip`, `video.chroma_key`, `video.extract_audio`, `video.probe` |
| **Local audio & image FFmpeg** | 5 | Emerald `#10B981` | `audio.normalize_lufs`, `audio.mix_duck`, `audio.silence_cut`, `image.compose_grid`, `image.watermark` |
| **Data & Control Flow** | 9 | Slate `#94A3B8` | `data.json_map`, `data.template`, `data.merge_rows`, `data.filter`, `flow.branch_if`, `flow.switch`, `flow.merge`, `flow.delay`, `flow.subgraph` |
| **Local timelines** | 2 | Gold | `ecosystem.shot_manifest` (v1.0), `ecosystem.cutbridge_fcpxml` (v1.10) |
| **Offline ecosystem demos** | 2 | Gold | `ecosystem.thumblab_audit`, `ecosystem.hotclip_score` |
| **Outputs** | 2 | Silver `#CBD5E1` | `output.save_asset`, `output.zip_bundle` |

Configure `OPENAI_API_KEY` and optionally `OPENAI_BASE_URL`, or set `OLLAMA_HOST`. For a compatible gateway use `MUXGATE_API_KEY` and `MUXGATE_BASE_URL`. Check endpoint and model availability with your provider. Text nodes require Chat Completions compatibility. The MuxGate image node requests `b64_json`, validates PNG or JPEG bytes and saves the remote job ID before decoding. A retry uses the original order, including after cache pruning. Change the seed for an intentionally different order. A missing or non-live `X-MuxGate-Mode` header and mock output yield an unverified preview. Missing credentials produce unverified previews. Ecosystem demos do not invoke the named products. ThumbLab returns no pixel score, and HotClip illustrates a text heuristic.

### Six example workflows

`local-delivery` runs locally without a model key. `ai-short-drama`, `ecommerce-batch-ads`, `podcast-to-vertical-reels`, `multilingual-dub-burnin` and `ab-thumbnail-cover-factory` each include demo steps. Preview with `--dry-run`. For delivery, replace demo inputs with local media or verified results. Missing files, missing tools and unverified inputs block real rendering or export.

---

## 10-Tool Stdio MCP Server (`nodereel mcp`)

The [v0.3.0 release](https://github.com/xixihhhh/nodereel/releases/tag/v0.3.0) includes the pinned tarball. Claude Code users with the CLI installed on PATH can use `/plugin install nodereel --marketplace xixihhhh/nodereel`. The plugin launches the CLI with its own `--workspace .nodereel-mcp`.

Connect NodeReel directly to **Claude Code**, **Codex**, **Cursor**, or **OpenClaw**:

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

Tools exposed: `list_nodes` · `list_templates` · `validate_workflow` · `run_workflow` · `run_batch_matrix` · `get_run_history` · `get_cache_stats` · `prune_cache` · `export_shot_manifest` · `export_fcpxml`.

---

## Keyboard Shortcuts & Local Studio API

| Shortcut | Action |
| :--- | :--- |
| `⌘↵` / `Ctrl+Enter` | Run Workflow |
| `⌘K` / `Ctrl+K` | Open Command Palette (search 42 nodes, 6 templates, actions) |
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
