# Changelog

All notable changes to **NodeReel** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.7.1] - 2027-01-02

### Added
- **Full MCP 2026 Tool Annotations (13/13 tools)**: Added `annotations` (`title`, `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) across all 13 NodeReel MCP tools (`prune_cache` marked `destructiveHint: true`, DAG execution tools marked `openWorldHint: true` and `idempotentHint: false`) and enforced explicit boolean-hint assertions in `tests/core/server-cli-mcp.test.ts`.
- **Official Plugin Manifest & 512×512 Brand Icon**: Added `.claude-plugin/plugin.json` and `.claude-plugin/icon.png` (512×512 PNG), passing `claude plugin validate --strict .` with 0 `ICON_MISSING`.
- Refreshed offline PWA Service Worker cache key (`nodereel-pwa-v0.7.1-sw7-*`).

## [0.7.0] - 2027-01-02

### Added
- **DAG Cascading Provenance & Commercial Compliance (`src/engine/provenance.ts`)**:
  - Emits deterministic **`nodereel.provenance.v1`** JSON bundles (C2PA 2.1 semantic claims, 100% interoperable with CutBridge `verify-provenance`) tracing every artifact node's upstream input SHA-256 digests, all AI/generative nodes traversed (model ID, provider, `licenseTier`, lifecycle, canonical `paramsHash`), synthetic audio/video/image flags, platform AI disclosure requirements (**Douyin / TikTok / YouTube**), and commercial compliance status (**`green` / `amber` / `red`**).
  - Ships deterministic verifier **`verifyProvenanceBundle()`** intercepting artifact hash tampering, lineage digest corruption, forged `licenseTier`/`lifecycle` claims, downgraded compliance tiers, or suppressed platform AIGC disclosures.
  - Added CLI `nodereel provenance` / `nodereel provenance verify`, `nodereel pack export --include-provenance` (verified automatically by `nodereel pack verify`), Local Studio REST endpoints (`/api/provenance/export`, `/api/provenance/verify`, `/api/runs/:id/provenance`), **13th MCP tool `export_provenance_bundle`**, and the interactive **Web Studio Provenance & Compliance Drawer** (live compliance badge, one-click verification, external JSON check, JSON & `.nodereel.zip` with provenance export).
- **Lightricks `LTX-2.5` Sync & Full `licenseTier` Model Catalog (`asOf: "2027-01-02"`)**:
  - Added **`fal-ai/ltx-2.5/text-to-video/fast`** (alias `ltx-2.5-fast`, 20s / 1440p / native multi-shot / Audio-to-Video, `licenseTier: "open-weights-community"`) and **`fal-ai/ltx-2.5/text-to-video/pro`** (alias `ltx-2.5-pro`, 10s / 1440p / DFR fine detail, `licenseTier: "open-weights-community"`).
  - Backfilled `licenseTier` (`commercial-api` / `open-weights-apache2` / `open-weights-community` / `local-original` / `unknown`) across every entry in `src/nodes/model-catalog.ts` and updated `MODEL_CATALOG_AS_OF` to `2027-01-02`.
  - Added zero-config ComfyUI preflight preset **`LTX-2.5 Multi-Shot Audio-Video Local`** (`ltx-2.5-multi-shot-av`, 2560×1440 @ 24fps, 20s multi-shot & A2V) in `src/engine/comfy-preflight.ts` and `src/nodes/comfy-node.ts`.
- Refreshed offline PWA Service Worker cache key (`nodereel-pwa-v0.7.0-sw7-*`) while preserving `cache: 'reload'` and strictly self-referencing canonical URLs.

## [0.6.1] - 2026-12-31

### Added
- **Alibaba HappyWan Flagship Preset (`alibaba/happywan`)**: Added Alibaba HappyWan (up to 45s continuous single-shot, 480p/720p/1080p 24fps, 70 multimodal references, 30+ language native audio-video & video editing/continuation) to `src/nodes/model-catalog.ts` and `video.generate` dropdown presets alongside `seedance-2.6`, `sand-ai/magi-2.5/text-to-video`, `meta/muse-video-2`, and `wan3.0-video`, with alias resolution (`happywan`, `happywan-prime`, `alibaba/happy-wan/text-to-video`) and `video.generate` `durationSec` max raised to `45s`.
- Extended Vitest catalog/sweep tests and real Chrome E2E verification to cover `alibaba/happywan`.
- Refreshed offline PWA Service Worker cache key (`nodereel-pwa-v0.6.1-sw6-*`) while preserving `cache: 'reload'` and strict self-referencing canonical URLs.

## [0.6.0] - 2026-12-31

### Added
- **2026-12-31 Declarative AI Model Catalog (`src/nodes/model-catalog.ts`)**: Centralized `MODEL_CATALOG` (`asOf: "2026-12-31"`) with `lifecycle` (`active` | `legacy` | `deprecated`) and `replacement` migration targets, exposed in Web Studio Inspector (curated preset dropdown + free-form custom Model ID input) and `GET /api/nodes`.
- **Upgraded Default AI Models & Built-In Templates**:
  - Video generation (`video.generate`): default upgraded to `seedance-2.6`, with curated presets `seedance-2.6`, `seedance-2.6-flash`, `sand-ai/magi-2.5/text-to-video` (MAGI top pick: 1080p 25fps native AV, 4–30s, up to 70 multimodal refs & prompt-driven editing), `meta/muse-video-2` (`$0.08/s` 720p 24fps native AV), `sand-ai/magi-2/text-to-video` (482B MoE 1080p native AV), `wan3.0-video`, `kling-4.5-preview`, `MiniMax-H3`, `fal-ai/veo3.1`, `fal-ai/vidu/q3/text-to-video`, and `fal-ai/ltx-2/text-to-video/fast`.
  - Image generation/edit (`image.generate`, `image.edit`): default upgraded to `gpt-image-2`, with presets `seedream-5-5`, `gemini-nano-banana-3`, and `fal-ai/flux-2-pro`.
  - Text/script/JSON/vision (`llm.prompt`, `llm.structured_json`, `llm.script_writer`, `prompt.expand`, `vision.analyze`): defaults upgraded to `deepseek-v4-flash` and `gpt-5.4-mini`, with presets `gpt-5.4-mini`, `qwen3.5-flash`, `deepseek-v4-pro`, and Ollama local `qwen3.5:4b`.
- **Retired Sora API Interception (`sora-2` / `sora-2-pro`)**: Blocks live `ByokAiClient.invoke` / `invokeByok` execution with `DeprecatedModelError` citing the 2026-09-24 OpenAI Sora API shutdown and migration suggestions (`seedance-2.6`, `sand-ai/magi-2.5/text-to-video`, `meta/muse-video-2`, `sand-ai/magi-2/text-to-video`). Emits `DEPRECATED_MODEL` warnings in `validateWorkflow`, `preflightWorkflowModels` (`src/engine/pack-validator.ts`), `validateNodePack`, `verifyWorkflowPack`, and Web Studio Inspector (with one-click migration) while keeping legacy workflow JSONs loadable and dry-run compatible.
- **ComfyUI Local Presets (`src/engine/comfy-preflight.ts`, `src/nodes/comfy-node.ts`)**: Added zero-config **`LTX-2 (4K 50fps Audio-Video Local)`** (`ltx-2-4k-50fps-av`) and **`Wan 2.6+ Local`** (`wan-2.6-local`) preflight presets plus `SaveVideo`/`VHS_VideoCombine` output node support and CLI `--comfy-preset`.
- Refreshed offline PWA Service Worker cache key (`nodereel-pwa-v0.6.0-sw5-*`) while preserving `cache: 'reload'` and strict self-referencing canonicals.

## [0.5.0] - 2026-12-30

### Added
- **Batch Parameter Sweep Matrix Runner (`src/engine/sweep.ts`)**: Expand multi-dimensional Cartesian parameter grids across DAG node parameters or template variables with parallel/serial scheduling and cross-variant SHA-256 CAS deduplication (shared upstream nodes execute strictly once). Exposed via `nodereel sweep`, `POST /api/sweep`, MCP `run_parameter_sweep`, and the Web Studio Batch Sweep panel.
- **Run & Sweep Profiler Flamegraph (`src/engine/profiler.ts`)**: High-resolution per-node start/end offsets, concurrency lane packing, DAG critical-path DP analysis, standalone SVG flamegraph export (`nodereel profile --svg`), `GET /api/runs/:id/profile`, and interactive zoom/hover/CAS-highlight Flamegraph panels in Web Studio.
- **Portable `.nodereel.zip` Workflow Packs (`src/engine/pack-export.ts`)**: Deterministic self-contained PKZIP bundles containing `workflow.nodereel.json`, optional `sweep.json`, small sample assets, `manifest.json`, and `SHA256SUMS.txt`. Hardened verifier rejects path traversal, POSIX symlinks, duplicate entries, CRC-32 corruption, and SHA-256 tampering. Exposed via `nodereel pack export/verify`, `POST /api/pack/export|verify`, MCP `export_workflow_pack`, and one-click Studio export/import.
- **12-Tool Stdio MCP Server**: Added `run_parameter_sweep` and `export_workflow_pack` alongside all 10 existing tools.
- Refreshed offline PWA Service Worker cache key (`nodereel-pwa-v0.5.0-sw4-*`) while preserving `cache: 'reload'` and `.nodereel.zip` file-handler support.

## [0.4.0] - 2026-12-27

- Add podcast chapter, social aspect pack and ComfyUI workflow bridge to the existing local delivery template. All four create files without model credentials.
- Add audio replacement, per-frame video watermarking, 1080 px reframing and PNG contact sheets. Package named files and portable media references in ZIPs.
- Inspect ComfyUI editor and API JSON, compare an inventory and optionally submit a prompt on loopback. Retrieved image provenance remains unverified.
- Validate declarative node packs and run typed fixtures in isolated workers without loading third-party code.
- Compare two saved runs in Studio with effective parameters, CAS status, duration deltas and file digests.

## [0.3.0] - 2026-12-27

- Start with the five-step local delivery graph, import your own video, and download verified MP4 and ZIP outputs. Demo steps in the other templates include replacement instructions.
- Show FFmpeg progress, thumbnails from actual frames and decoded audio peaks. Recover the same run after a lost event stream.
- Preserve workflow and parameter snapshots in SQLite. Compare a historical run with the canvas and restore an editable copy without execution.
- Persist MuxGate image job IDs before decoding, recover existing orders, isolate preview modes and validate image bytes.
- Add MCP metadata, plugin catalogs and community templates. Pin Actions by commit and keep framework upgrades coordinated.

## [0.2.0] - 2026-12-27

### Added
- Execution receipts distinguish real, simulated and cached results in Studio, CLI, SQLite, SSE and MCP. Only verified provider charges contribute to cost and savings.
- FFmpeg now burns subtitles, overlays a picture, keys a foreground, composes PNG contact sheets and draws watermarks. Local delivery includes 13 transforms and one probe.
- A [local delivery example](./examples/local-delivery.nodereel.json) trims a real clip and writes both an MP4 and a ZIP. Raw artifact downloads support single byte ranges.

### Fixed
- Real and preview caches are isolated. SHA-256 checks detect replaced inputs and missing or changed outputs. Pruning removes managed renders while preserving source files and exports.
- Save and ZIP transfer verified binary bytes. Distinct revisions can use the same filename. Resume matches normalized row content, workflow revision, occurrence and variant settings.
- Speed handles 0.25–4×. Concat normalizes inputs and applies the selected transition. Silence removal cuts interior pauses.
- FCPXML uses rational frame boundaries and permits short clips. Missing manifests fail strict export. Demo scoring is explicitly unverified.
- Studio surfaces failed nodes and distinguishes browser requests from server-side BYOK traffic. Service workers respect application scope and evict only older NodeReel caches.
- Workspace stores share one writer per process and reject competing writer processes. Timeouts signal cancellation and suppress automatic resubmission.

## [0.1.0] - 2026-12-26

### Added
- **60fps Infinite Node Canvas Studio (`web/` -> `docs/`)**:
  - Matte obsidian precision instrument aesthetic (`#0B0D10`, elevated `#14171D` node cards, dynamic dot-grid, type-coded Bezier port wires, tabular monospace metrics).
  - Dual-mode auto-switching runtime: **Local Runtime Mode** (auto-detects `nodereel studio` via `/api/health` for real SQLite persistence, live SSE execution streaming, and local FFmpeg) and **Offline Browser Studio Mode** (runs `BrowserStudioEngine` 100% locally in browser RAM on GitHub Pages with `0 B` cloud upload).
  - Live type-validated Bezier wiring, drag-to-place from 42-node searchable Node Library, `⌘K` Command Palette, Undo/Redo (`⌘Z` / `⇧⌘Z`), Auto-Layout DAG tidy (`L`), Zoom-to-Fit (`F`), live bottom-right Minimap, inline media thumbnails / audio waveforms / `FCPXML v1.10` badges, interactive `PerformanceObserver` `0 B` Privacy Audit popover, bilingual `EN/中文` auto-detection, WeChat/XHS WebView guard banner, and `<900px` 4-tab mobile navigation.
  - Installable offline-first PWA (`sw.js`, `manifest.webmanifest` with `.nodereel.json` `file_handlers` + `window.launchQueue`).
- **Typed Multimodal DAG Engine + SHA-256 Content-Addressed Cache (CAS) + SQLite Store (`src/`)**:
  - 9 typed multimodal ports (`text`, `image`, `video`, `audio`, `subtitle`, `timeline`, `table`, `json`, `any`) with deterministic compatibility validation and Kahn + DFS cycle path reporting.
  - WASM SQLite (`sql.js`) 6-table workspace database (`projects`, `workflows`, `runs`, `node_runs`, `cas_artifacts`, `batch_runs`) persisted atomically to `.nodereel/workspace.sqlite` with zero C++ native compile steps.
  - SHA-256 CAS deduplication delivering `CACHED · 0ms · $0.00` hits on unchanged upstream nodes across re-runs, partial `--from-node` executions, and CSV × Variants Batch Matrix runs with resume-from-failure.
- **42 Production Nodes & 5 Prebuilt Templates**:
  - 14 local FFmpeg video/audio/image nodes, 10 BYOK multimodal AI nodes (OpenAI-compatible / Ollama / MuxGate), 18 data, control-flow, output, and `xixihhhh` ecosystem interop nodes (`shot-manifest v1.0`, CutBridge `FCPXML v1.10`, ThumbLab audit, HotClip score).
  - 5 production templates: `ai-short-drama`, `ecommerce-batch-ads`, `podcast-to-vertical-reels`, `multilingual-dub-burnin`, and `ab-thumbnail-cover-factory`.
- **CLI & 10-Tool Stdio MCP Server (`nodereel`)**:
  - Commands: `studio`, `run`, `validate`, `nodes`, `cache stats|prune`, `templates`, `mcp`, `--version`, `--help`.
  - 10 stdio JSON-RPC 2.0 MCP tools: `list_nodes`, `list_templates`, `validate_workflow`, `run_workflow`, `run_batch_matrix`, `get_run_history`, `get_cache_stats`, `prune_cache`, `export_shot_manifest`, `export_fcpxml`.
