<div align="center">

<img src="./docs/assets/icon-192.png" width="76" height="76" alt="NodeReel emblem" />

# NodeReel

**Local-First Multimodal Node Workflow OS**  
*Connect local media, FFmpeg, data transforms and optional model services on a node canvas. Run the same graph from the CLI or MCP and inspect each delivery receipt.*

**[Try ComfyUI preflight and Run-Diff in 15 seconds](https://xixihhhh.github.io/nodereel/preflight-demo.html)** · Four real delivery lists, no install or API key

[Browser preview](https://xixihhhh.github.io/nodereel/) · [简体中文](./README.zh-CN.md) · [Agent Skill](./skills/nodereel/SKILL.md) · [Releases](https://github.com/xixihhhh/nodereel/releases)

[![CI](https://github.com/xixihhhh/nodereel/actions/workflows/ci.yml/badge.svg)](https://github.com/xixihhhh/nodereel/actions/workflows/ci.yml)
[![Security Audit](https://github.com/xixihhhh/nodereel/actions/workflows/security.yml/badge.svg)](https://github.com/xixihhhh/nodereel/actions/workflows/security.yml)
[![Release v0.7.0](https://img.shields.io/badge/release-v0.7.0-10B981?style=flat-square)](https://github.com/xixihhhh/nodereel/releases/tag/v0.7.0)
[![License: MIT](https://img.shields.io/badge/license-MIT-F59E0B?style=flat-square)](./LICENSE)

<br />

<img src="./docs/assets/demo.gif" alt="Earlier Studio canvas and batch preview. Preview data is illustrative." width="100%" />

</div>

---

## Start with a local MP4 and ZIP

Run `nodereel run local-delivery --json` with FFmpeg and ffprobe, or open **Local delivery** in Local Studio and click **Run Workflow**. The first run builds a two-second test clip, trims one second and exports `master.mp4` and `delivery.zip`. The next run should show 5/5 cache hits. **Change video** copies an MP4, MOV or WebM up to 512 MiB to the local workspace. For larger inputs use **Enter a file path**. Explicit paths never fall back to sample content.

Local runs stream FFmpeg progress and show decoded frames and PCM peaks from the first minute of audio. Under **Runs**, compare the selected snapshot to the current canvas and restore it without executing. Undo returns to your previous canvas. Snapshots include node versions, effective parameters and batch inputs, but do not copy media files. Keep original media and avoid placing credentials in a graph.

## Four local deliveries without a model key

The first four templates run in Local Studio or the CLI with FFmpeg and ffprobe. Start with the two-second test signal or choose **Change video**. Adjust trim and subtitle times to your material. The hosted editor offers offline previews.

| Template | Files to review |
| --- | --- |
| [Local delivery](templates/local-delivery.nodereel.json) | One-second MP4 and a ZIP containing the cut and source probe |
| [Podcast chapter cut](templates/podcast-chapter-cut.nodereel.json) | Chapter MP4 with normalized −14 LUFS audio and two burned SRT cues. The shot list uses the actual output frame rate. The ZIP adds SRT, a frame sheet and a shot manifest with relative media references. |
| [Social multi-aspect pack](templates/social-multi-aspect-pack.nodereel.json) | Parallel 1080×1920 and 1080×1080 cuts, a shared text watermark and a separate frame sheet per cut in the ZIP |
| [ComfyUI workflow bridge](templates/comfyui-workflow-bridge.nodereel.json) | A ZIP of a real contact sheet, workflow JSON and preflight checklist. The default action works without a server. |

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

### DAG cascading provenance & commercial compliance (`nodereel.provenance.v1`)

- **Full DAG Lineage (`nodereel provenance` / Studio Provenance Drawer / MCP `export_provenance_bundle`)**: Traces every artifact node through the DAG + CAS run receipts — recording upstream input SHA-256 digests, all AI/generative nodes traversed (model ID, provider, `licenseTier`: `commercial-api` / `open-weights-apache2` / `open-weights-community` / `local-original` / `unknown`, canonical `paramsHash`), synthetic audio/video flags, platform AI disclosure rules (**Douyin / TikTok / YouTube**), C2PA 2.1 semantic claims (100% interoperable with CutBridge `verify-provenance`), and overall commercial status (**`green` / `amber` / `red`**).
- **Tamper & Forgery Interception (`verifyProvenanceBundle` / `nodereel provenance verify`)**: Deterministically re-computes per-artifact `lineageDigest`, master SHA-256 seals, and semantic catalog/disclosure rules so altered media bytes, downgraded compliance tiers, or falsified model licenses are immediately rejected.
- **Embedded Pack Proof (`nodereel pack export --include-provenance`)**: Optionally embeds verified `provenance.json` directly inside deterministic `.nodereel.zip` bundles and verifies it automatically on `nodereel pack verify`.

### Parameter sweeps, execution flamegraphs & portable `.nodereel.zip` packs

- **Parameter Sweep Matrix (`nodereel sweep` / Studio Batch → Parameter Sweep / MCP `run_parameter_sweep`)**: Define multi-dimensional Cartesian grids over any node parameter (`trim.endSec`, `burn.stylePreset`, `fps`, or `var:` placeholders) in parallel or serial mode. Shared upstream nodes serialize on identical SHA-256 cache keys and execute **strictly once** across all variants, reporting per-variant cache hit rates, latency, per-node reuse counts, and output artifact hashes.
- **Execution Flamegraph (`nodereel profile --svg` / Studio Runs & Sweep panels)**: Records per-node start/end offsets, concurrency lanes, CAS hit status, and the DAG **Critical Path**. Inspect interactively with zoom, hover details, CAS-hit highlighting, and standalone SVG export.
- **Portable `.nodereel.zip` Packs (`nodereel pack export|verify` / Studio `Pack .zip` / MCP `export_workflow_pack`)**: Bundle the workflow graph, optional sweep grid, small sample assets, `manifest.json`, and `SHA256SUMS.txt` into a deterministic PKZIP archive. Verification rejects path traversal, symlinks, duplicate entries, CRC-32 corruption, and SHA-256 tampering.

### Check a ComfyUI graph

Select **ComfyUI Bridge → Workflow Preset** to switch zero-config between the key-free default contact-sheet graph, **`LTX-2.5 Multi-Shot Audio-Video Local`** (`ltx-2.5-multi-shot-av`, 1440p 20s multi-shot & A2V), **`LTX-2 (4K 50fps Audio-Video Local)`**, and **`Wan 2.6+ Local`** (or click **Import ComfyUI JSON**). The [editor format](https://docs.comfy.org/specs/workflow_json) supports inspection. Queueing requires an API export. Offline checks list required classes, models and broken links, supporting `SaveImage`, `PreviewImage`, `SaveVideo`, and `VHS_VideoCombine` outputs. Supply a saved `object_info` snapshot via `--comfy-inventory object_info.json` or in the node editor to check availability without a server. An unchecked model stays unconfirmed. A verified ZIP certifies the written files only.

### 2027-01-02 AI model catalog, `licenseTier` & retired Sora guard

AI nodes ship with a declarative `asOf: "2027-01-02"` catalog (`src/nodes/model-catalog.ts`) with explicit commercial `licenseTier` metadata while always accepting arbitrary custom Model IDs:
- **Video (`video.generate`)**: default `seedance-2.6`; curated suggestions include `seedance-2.6-flash`, `sand-ai/magi-2.5/text-to-video` (1080p 25fps native AV, 4–30s, 70 refs), `alibaba/happywan` (up to 45s 1080p 24fps AV, 70 refs, 30+ langs; aliases `happywan`, `happywan-prime`), **`fal-ai/ltx-2.5/text-to-video/fast`** (alias `ltx-2.5-fast`: 20s 1440p native multi-shot / Audio-to-Video, `open-weights-community`), **`fal-ai/ltx-2.5/text-to-video/pro`** (alias `ltx-2.5-pro`: 10s 1440p DFR fine detail, `open-weights-community`), `meta/muse-video-2` (`$0.08/s` 720p 24fps native AV), `sand-ai/magi-2/text-to-video` (482B MoE), `wan3.0-video`, `kling-4.5-preview`, `MiniMax-H3`, `fal-ai/veo3.1`, `fal-ai/vidu/q3/text-to-video`, and `fal-ai/ltx-2/text-to-video/fast`.
- **Image (`image.generate`, `image.edit`)**: default `gpt-image-2`; suggestions include `seedream-5-5`, `gemini-nano-banana-3`, and `fal-ai/flux-2-pro`.
- **Text / Script / JSON / Vision**: default `deepseek-v4-flash` (vision `gpt-5.4-mini`); suggestions include `gpt-5.4-mini`, `qwen3.5-flash`, `deepseek-v4-pro`, and local Ollama `qwen3.5:4b`.
- **Retired Sora API guard**: workflows explicitly naming `sora-2` or `sora-2-pro` raise clear preflight retirement warnings (OpenAI Sora API shut down 2026-09-24) with one-click migration to `seedance-2.6` / `sand-ai/magi-2.5/text-to-video` / `meta/muse-video-2` / `sand-ai/magi-2/text-to-video`, block live execution in `ByokAiClient`, and stay loadable & dry-run compatible for historical workflow JSON files.

Choose **Check local server** to compare against [ComfyUI's local API](https://docs.comfy.org/development/comfyui-server/comms_routes). Choose **Upload reference and run locally** or `--comfy-mode run` only after checking the graph and trusting the installed nodes. The bridge uses HTTP on `127.0.0.1` or `localhost` with an explicit port, rejects redirects and submits once. When a `LoadImage` input names `contact-sheet.png` it uploads the connected PNG. It fetches the first PNG from a SaveImage or PreviewImage node, decodes it and records the SHA-256 digest. A local endpoint can be a mock. Retrieved images and their runs stay `verified: false`. Check `review.png` and the original job before reuse. A local timeout does not cancel a queued server job.

### Inspect changes and validate node packs

Open **Runs & CAS → Compare runs**. Pick any two saved runs to compare the effective settings, node versions, actual durations, CAS hits, recomputed nodes and output digests. The two selectors use saved receipts and leave the current canvas untouched. Earlier runs without snapshots still show execution data.

A [declarative pack](examples/sample-node-pack/) has a `nodereel-pack.json` manifest. The CLI validates the [schema](schemas/nodereel-pack.schema.json) and evaluates typed fixtures using a fixed worker interpreter with time and memory limits. It grants no permissions and never imports pack code. A valid report does not install or register the pack.

## How to verify a delivery

**Use the [browser Studio](https://xixihhhh.github.io/nodereel/) to preview graphs.** Browser runs and `--dry-run` use sample data. They do not run local FFmpeg, contact paid models or produce delivery files. The request panel counts resource requests visible in the browser. It cannot measure upload bytes or server-side BYOK traffic.

**Use local Studio or the CLI for real files.** Install ffprobe and an FFmpeg build with libx264, subtitles, drawtext, tile, overlay, xstack and xfade. Configured providers may receive prompts and charge for requests.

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
    Nodes["46 Typed Nodes\n17 FFmpeg · 5 BYOK · 7 Demo · 17 Local"]
  end

  subgraph Interfaces["Headless Automation"]
    CLI["CLI (nodereel run / sweep / profile / provenance / pack / cache)"]
    MCP["13-Tool Stdio MCP Server (nodereel mcp)"]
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
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel studio --port 4180

# Validate & execute any template or .nodereel.json workflow
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel validate ai-short-drama
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel run ai-short-drama --dry-run

# Repeat to inspect preview cache hits
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel run ai-short-drama --dry-run
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel cache stats

# Export & verify nodereel.provenance.v1 DAG lineage & commercial compliance proof
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel provenance ai-short-drama --dry-run --out provenance.json --json
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel provenance verify provenance.json --workflow ai-short-drama --json

# Run 2x2 parameter sweep, profile flamegraph, and export/verify portable .nodereel.zip pack with provenance
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel sweep local-delivery --axis trim.endSec=0.6,1.0 --axis save.filename=cut-a.mp4,cut-b.mp4 --dry-run --svg sweep.svg
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel pack export local-delivery --include-provenance --out local-delivery.nodereel.zip
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel pack verify local-delivery.nodereel.zip

# Run CSV batch matrix fan-out
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel run ecommerce-batch-ads --batch ./skus.csv --dry-run
```

### Deliver a real MP4 and ZIP

From the repository root, provide your own `input.mp4` or change `filePath` in the [local delivery graph](./examples/local-delivery.nodereel.json). It probes the source, trims the first second, saves `master.mp4` and bundles the same video bytes with probe data.

```bash
nodereel run examples/local-delivery.nodereel.json --json
```

Inspect `filePath` and `fileSha256` in the receipt. Deliveries live in `.nodereel/outputs/<cache-key>/` so different jobs can use the same filename. ZIP uses STORE and requires archives under 4 GiB. Speed supports 0.25–4×. Concat normalizes clips and supports cuts, fades and left wipes. Timeline export accepts rational rates such as `30000/1001`. Strict export requires a non-empty manifest.

---

## Execution capabilities of the 46 nodes

| Category | Count | Wire Accent | Nodes |
| :--- | :---: | :--- | :--- |
| **Inputs** | 3 | Amber `#F59E0B` | `input.text`, `input.media`, `input.csv_batch` |
| **Configured BYOK** | 5 | Blue | `llm.prompt`, `llm.structured_json`, `llm.script_writer`, `image.generate`, `prompt.expand` |
| **Offline AI demos** | 5 | Blue | `image.edit`, `video.generate`, `tts.synthesize`, `asr.transcribe`, `vision.analyze` |
| **Video FFmpeg** | 12 | Vermilion `#FF4D2E` | `video.trim`, `video.concat`, `video.resize_crop`, `video.speed`, `video.burn_subtitles`, `video.overlay_pip`, `video.chroma_key`, `video.extract_audio`, `video.probe`, `video.mux_audio`, `video.watermark`, `video.contact_sheet` |
| **Local audio & image FFmpeg** | 5 | Emerald `#10B981` | `audio.normalize_lufs`, `audio.mix_duck`, `audio.silence_cut`, `image.compose_grid`, `image.watermark` |
| **Data & Control Flow** | 9 | Slate `#94A3B8` | `data.json_map`, `data.template`, `data.merge_rows`, `data.filter`, `flow.branch_if`, `flow.switch`, `flow.merge`, `flow.delay`, `flow.subgraph` |
| **Local timelines** | 2 | Gold | `ecosystem.shot_manifest` (v1.0), `ecosystem.cutbridge_fcpxml` (v1.10) |
| **ComfyUI bridge** | 1 | Gold | `comfyui.validate_and_run` |
| **Offline ecosystem demos** | 2 | Gold | `ecosystem.thumblab_audit`, `ecosystem.hotclip_score` |
| **Outputs** | 2 | Silver `#CBD5E1` | `output.save_asset`, `output.zip_bundle` |

Configure `OPENAI_API_KEY` and optionally `OPENAI_BASE_URL`, or set `OLLAMA_HOST`. For a compatible gateway use `MUXGATE_API_KEY` and `MUXGATE_BASE_URL`. Check endpoint and model availability with your provider. Text nodes require Chat Completions compatibility. The MuxGate image node requests `b64_json`, validates PNG or JPEG bytes and saves the remote job ID before decoding. A retry uses the original order, including after cache pruning. Change the seed for an intentionally different order. A missing or non-live `X-MuxGate-Mode` header and mock output yield an unverified preview. Missing credentials produce unverified previews. Ecosystem demos do not invoke the named products. ThumbLab returns no pixel score, and HotClip illustrates a text heuristic.

### Nine example workflows

The first four templates have no demo steps. `ai-short-drama`, `ecommerce-batch-ads`, `podcast-to-vertical-reels`, `multilingual-dub-burnin` and `ab-thumbnail-cover-factory` each include demo steps. Preview with `--dry-run`. For delivery, replace demo inputs with local media or verified results. Missing files, missing tools and unverified inputs block real rendering or export.

---

## 13-Tool Stdio MCP Server (`nodereel mcp`)

The [v0.7.0 release](https://github.com/xixihhhh/nodereel/releases/tag/v0.7.0) includes the pinned tarball. Claude Code users with the CLI installed on PATH can use `/plugin install nodereel --marketplace xixihhhh/nodereel`. The plugin launches the CLI with its own `--workspace .nodereel-mcp`.

Connect NodeReel directly to **Claude Code**, **Codex**, **Cursor**, or **OpenClaw**:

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

Tools exposed: `list_nodes` · `list_templates` · `validate_workflow` · `run_workflow` · `run_batch_matrix` · `run_parameter_sweep` · `export_workflow_pack` · `export_provenance_bundle` · `get_run_history` · `get_cache_stats` · `prune_cache` · `export_shot_manifest` · `export_fcpxml`.

---

## Keyboard Shortcuts & Local Studio API

| Shortcut | Action |
| :--- | :--- |
| `⌘↵` / `Ctrl+Enter` | Run Workflow |
| `⌘K` / `Ctrl+K` | Open Command Palette (search 46 nodes, 9 templates, actions) |
| `⌘Z` / `⇧⌘Z` | Undo / Redo canvas edits |
| `F` / `L` | Zoom to Fit / Auto-Layout DAG tidy |
| `Space + Drag` / Wheel | Pan & zoom infinite canvas (`0.25×`–`2.0×`) |
| `Click Wire` / `Del` | Disconnect wire / Delete selected node |

Local Studio REST + SSE endpoints (`nodereel studio --port 4180`):
`GET /api/health` · `GET /api/nodes` · `GET /api/templates` · `POST /api/validate` · `GET/POST/PUT/DELETE /api/workflows` · `POST/GET /api/runs` · `GET /api/runs?summary=1` · `GET /api/runs/:id/stream` (SSE) · `GET /api/runs/:id/profile` · `GET /api/runs/:id/provenance` · `POST /api/provenance/export` · `POST /api/provenance/verify` · `POST /api/sweep` · `POST /api/pack/export` · `POST /api/pack/verify` · `POST/GET /api/batch` · `GET /api/cache/stats` · `POST /api/cache/prune` · `GET /api/artifacts/:hash`.

---

## Development & Verification

```bash
npm ci
npm run typecheck
npm run build
npm test
npm run test:chrome
npm audit --audit-level=high
```

## License

MIT © [xixihhhh](https://github.com/xixihhhh)
