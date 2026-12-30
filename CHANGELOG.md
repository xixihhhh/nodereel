# Changelog

All notable changes to **NodeReel** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
