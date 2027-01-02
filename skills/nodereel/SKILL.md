---
name: nodereel
description: Local-first multimodal node workflow OS — run, validate, audit DAG provenance & commercial compliance (nodereel.provenance.v1 / C2PA), parameter-sweep, profile flamegraphs, pack portable .nodereel.zip bundles, batch-execute, cache, and export typed video/audio/image/AI DAG pipelines via CLI or 13-tool stdio MCP server (`nodereel mcp`), with SQLite + SHA-256 content-addressed caching (CAS), 46 nodes including local FFmpeg, BYOK and offline previews, CSV batch matrix fan-out, unified shot-manifest v1.0, and DaVinci Resolve FCPXML v1.10 export. Use when automating video/audio production graphs, verifying AI commercial provenance & platform disclosure rules, running multimodal parameter sweeps or batch matrices, analyzing critical paths with flamegraphs, sharing verified .nodereel.zip workflow packs, avoiding repeated AI generation spend with CAS caching, or exporting timelines to CutBridge/DaVinci Resolve.
---

# NodeReel v0.7.0 — Local-First Multimodal Node Workflow OS

Use `nodereel run local-delivery --json` for a local sample MP4 and ZIP with FFmpeg. Use `podcast-chapter-cut` for a captioned −14 LUFS MP4, `social-multi-aspect-pack` for vertical and square cuts, and `comfyui-workflow-bridge` (with `--comfy-preset default|ltx-2.5-multi-shot-av|ltx-2-4k-50fps-av|wan-2.6-local`) for a local contact sheet and workflow checklist. Use `--comfy-mode preflight` to check the local inventory and only queue trusted workflows with explicit authorization. Retrieved images stay unverified. AI nodes ship with the 2027-01-02 declarative model catalog (`seedance-2.6`, `sand-ai/magi-2.5/text-to-video`, `alibaba/happywan`, `fal-ai/ltx-2.5/text-to-video/fast`, `fal-ai/ltx-2.5/text-to-video/pro`, `meta/muse-video-2`, `sand-ai/magi-2/text-to-video`, `gpt-image-2`, `deepseek-v4-flash`, Ollama `qwen3.5:4b`) with explicit `licenseTier` metadata and retired OpenAI Sora API (`sora-2` / `sora-2-pro`) preflight interception. Use `nodereel provenance` and `nodereel provenance verify` (or MCP `export_provenance_bundle`) to emit and verify C2PA-compatible `nodereel.provenance.v1` DAG lineage and commercial compliance bundles.

NodeReel provides 17 local media operations, five configurable BYOK nodes, seven offline demos and 17 other local nodes. Use `list_nodes` to inspect each node's `capability`. Check `verified` and `executionMode` before relying on any output. Browser and dry runs are previews. A cached preview remains unverified.

The real delivery example in `examples/local-delivery.nodereel.json` reads `input.mp4` and saves a trimmed video plus a ZIP. Check `filePath` and `fileSha256` on materialized outputs. Avoid concurrent writer processes in a shared workspace.

Install once via Homebrew (`brew install xixihhhh/tap/nodereel`) or invoke zero-install using the pinned `v0.7.0` Release tarball below.

Run `nodereel pack validate examples/sample-node-pack --json` for isolated checks of a declarative pack. It grants no permissions. Use `nodereel pack export --include-provenance` / `nodereel pack verify` for self-contained SHA-256 verified `.nodereel.zip` workflow packs with embedded `provenance.json`, `nodereel sweep` for multi-dimensional parameter grids with shared CAS caching, and `nodereel profile --svg` for DAG critical-path flamegraphs. Studio can compare any two historical runs under Runs & CAS and inspect live compliance badges in the Provenance drawer.

## When to Use `nodereel`

- Orchestrating multi-step video, audio, subtitle, and BYOK AI pipelines (short drama, e-commerce ad factory, podcast-to-vertical-reels, multilingual dubbing, A/B thumbnail covers).
- Tracing DAG cascading lineage, model `licenseTier`, Douyin/TikTok/YouTube AIGC disclosure rules, and verifying C2PA-compatible `nodereel.provenance.v1` compliance proofs (interoperable with CutBridge `verify-provenance`).
- Re-running downstream steps after editing a single prompt or subtitle parameter without re-paying for unchanged upstream AI generations (`--from-node` + SHA-256 file checks).
- Fanning out a workflow across a CSV SKU/episode catalog × style variants (`--batch rows.csv`) with automatic CAS deduplication and resume-from-failure.
- Emitting canonical `shot-manifest.json` v1.0 or DaVinci Resolve / Final Cut Pro `FCPXML v1.10` timelines directly from node graphs.

## Core CLI Workflows

### 1. Launch Local Studio (HTTP + SSE + SQLite + Local FFmpeg)

```bash
brew install xixihhhh/tap/nodereel
nodereel studio --port 4180
```

Or zero-install via pinned `v0.7.0` Release tarball:

```bash
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel studio --port 4180
```

### 2. Validate, Execute & Audit DAG Provenance

```bash
# Inspect all 46 nodes and 9 built-in templates
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel nodes --json
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel templates

# Validate port type compatibility & cycle detection
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel validate ai-short-drama --json

# Export & verify nodereel.provenance.v1 commercial compliance bundle
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel provenance ai-short-drama --dry-run --out provenance.json --json
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel provenance verify provenance.json --workflow ai-short-drama --json

# Preview a template without paid calls
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel run ai-short-drama --dry-run --json

# Recompute one node and its descendants
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel run ai-short-drama --dry-run --from-node burn_captions --json
```

### 3. Parameter Sweep, Flamegraph Profiler, `.nodereel.zip` Packs & Batch Matrix

```bash
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel sweep local-delivery --axis trim.endSec=0.6,1.0 --axis save.filename=cut-a.mp4,cut-b.mp4 --dry-run --svg sweep.svg --json
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel profile local-delivery --dry-run --svg profile.svg --json
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel pack export local-delivery --include-provenance --out local-delivery.nodereel.zip --json
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel pack verify local-delivery.nodereel.zip --json
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel run ecommerce-batch-ads --batch ./skus.csv --dry-run --json
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel cache stats --json
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.7.0/nodereel-0.7.0.tgz nodereel cache prune --max-age-days 14 --json
```

## MCP Server (`nodereel mcp` — 13 Native Stdio Tools)

Register in Claude Code, Cursor, Codex, or OpenClaw:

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

Available MCP tools:
1. `list_nodes` — List all 46 nodes with typed ports, capabilities and schemas (optional `category` filter).
2. `list_templates` — List the 9 example workflows (`includeGraph: true` for full JSON).
3. `validate_workflow` — Type-check every wire and detect DAG cycles with exact cycle paths.
4. `run_workflow` — Execute any workflow/template with SHA-256 CAS caching, SQLite persistence, and optional `fromNodeId`.
5. `run_batch_matrix` — Fan out CSV/JSON rows × style variants with shared CAS deduplication and `resumeBatchId`.
6. `get_run_history` — Query recent workflow runs from `.nodereel/workspace.sqlite`.
7. `get_cache_stats` — Inspect CAS artifact count, hit rate %, bytes used, and cumulative USD saved.
8. `prune_cache` — Prune cache by `maxAgeDays`, LRU `maxBytes`, or `clearAll: true`.
9. `export_shot_manifest` — Emit canonical `shot-manifest.json` v1.0 interoperable with `cutbridge`, `hotclip`, and `clipforge`.
10. `export_fcpxml` — Compile a workflow timeline into DaVinci Resolve / Final Cut Pro `FCPXML v1.10`.
11. `run_parameter_sweep` — Expand a multi-dimensional parameter grid, schedule parallel/serial executions sharing CAS cache, and return structured matrix metrics + critical-path flamegraph profile.
12. `export_workflow_pack` — Package workflow graph, optional sweep config, optional embedded `provenance.json`, sample assets, and SHA-256 manifest into a deterministic, verified `.nodereel.zip` pack.
13. `export_provenance_bundle` — Emit and verify a C2PA-compatible `nodereel.provenance.v1` DAG cascading lineage & commercial compliance JSON bundle (with license tiers, synthetic audio/video flags, Douyin/TikTok/YouTube disclosure obligations, and tamper detection).

## Hard Rules

1. Preview the example workflows with `--dry-run` or `dryRun: true`. Local media workflows require ffprobe and FFmpeg. Use configured providers only when authorized. Credentials are read from `OPENAI_API_KEY`, `OLLAMA_HOST` or `MUXGATE_API_KEY` with `MUXGATE_BASE_URL`.
2. Use `fromNodeId` to recompute a branch. Verify persisted files and report failed nodes. Simulated results never count as a paid execution or savings.
3. A timeout cancels cooperative executors. Check a provider's existing job before manually resubmitting.
