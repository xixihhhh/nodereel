---
name: nodereel
description: Local-first multimodal node workflow OS — run, validate, batch-execute, cache, and export typed video/audio/image/AI DAG pipelines via CLI or 10-tool stdio MCP server (`nodereel mcp`), with SQLite + SHA-256 content-addressed caching (CAS), 42+ local FFmpeg & BYOK AI nodes, CSV batch matrix fan-out, unified shot-manifest v1.0, and DaVinci Resolve FCPXML v1.10 export. Use when automating video/audio production graphs, running multimodal batch matrices, avoiding repeated AI generation spend with CAS caching, or exporting timelines to CutBridge/DaVinci Resolve.
---

# NodeReel v0.1.0 — Local-First Multimodal Node Workflow OS

**NodeReel** gives coding agents and media creators a deterministic, local-first node workflow runtime with **SQLite + SHA-256 Content-Addressed Caching (CAS)**, **42 production nodes** (14 local FFmpeg + 10 BYOK AI + 18 data/flow/ecosystem nodes), **CSV × Variants Batch Matrix fan-out**, and **10 native stdio MCP tools**.

Install once via Homebrew (`brew install xixihhhh/tap/nodereel`) or invoke zero-install using the pinned `v0.1.0` Release tarball below.

## When to Use `nodereel`

- Orchestrating multi-step video, audio, subtitle, and BYOK AI pipelines (short drama, e-commerce ad factory, podcast-to-vertical-reels, multilingual dubbing, A/B thumbnail covers).
- Re-running downstream steps after editing a single prompt or subtitle parameter without re-paying for unchanged upstream AI generations (`--from-node` + SHA-256 CAS `0ms, $0.00` cache hits).
- Fanning out a workflow across a CSV SKU/episode catalog × style variants (`--batch rows.csv`) with automatic CAS deduplication and resume-from-failure.
- Emitting canonical `shot-manifest.json` v1.0 or DaVinci Resolve / Final Cut Pro `FCPXML v1.10` timelines directly from node graphs.

## Core CLI Workflows

### 1. Launch the 60fps Local Studio (HTTP + SSE + SQLite + Local FFmpeg)

```bash
brew install xixihhhh/tap/nodereel
nodereel studio --port 4180
```

Or zero-install via pinned `v0.1.0` Release tarball:

```bash
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel studio --port 4180
```

### 2. Validate & Execute a Workflow DAG (with SHA-256 CAS Caching)

```bash
# Inspect all 42 nodes and 5 built-in templates
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel nodes --json
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel templates

# Validate port type compatibility & cycle detection
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel validate ai-short-drama --json

# Run workflow (dry-run uses deterministic fixtures with $0 API spend; omit --dry-run to call real local FFmpeg & BYOK APIs)
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel run ai-short-drama --dry-run --json

# Partial re-execution from a single node (upstream nodes hit CAS 0ms!)
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel run ai-short-drama --dry-run --from-node burn_captions --json
```

### 3. CSV × Variants Batch Matrix & CAS Cache Analytics

```bash
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel run ecommerce-batch-ads --batch ./skus.csv --dry-run --json
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel cache stats --json
npx -y --package https://github.com/xixihhhh/nodereel/releases/download/v0.1.0/nodereel-0.1.0.tgz nodereel cache prune --max-age-days 14 --json
```

## MCP Server (`nodereel mcp` — 10 Native Stdio Tools)

Register in Claude Code, Cursor, Codex, or OpenClaw:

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

Available MCP tools:
1. `list_nodes` — List all 42+ nodes with typed ports, schemas, and USD estimates (optional `category` filter).
2. `list_templates` — List the 5 prebuilt production templates (`includeGraph: true` for full JSON).
3. `validate_workflow` — Type-check every wire and detect DAG cycles with exact cycle paths.
4. `run_workflow` — Execute any workflow/template with SHA-256 CAS caching, SQLite persistence, and optional `fromNodeId`.
5. `run_batch_matrix` — Fan out CSV/JSON rows × style variants with shared CAS deduplication and `resumeBatchId`.
6. `get_run_history` — Query recent workflow runs from `.nodereel/workspace.sqlite`.
7. `get_cache_stats` — Inspect CAS artifact count, hit rate %, bytes used, and cumulative USD saved.
8. `prune_cache` — Prune cache by `maxAgeDays`, LRU `maxBytes`, or `clearAll: true`.
9. `export_shot_manifest` — Emit canonical `shot-manifest.json` v1.0 interoperable with `cutbridge`, `hotclip`, and `clipforge`.
10. `export_fcpxml` — Compile a workflow timeline into DaVinci Resolve / Final Cut Pro `FCPXML v1.10`.

## Hard Rules

1. Always pass `--dry-run` (or `dryRun: true` in MCP) during automated agent testing unless the user explicitly provides BYOK API keys (`OPENAI_API_KEY` / `OLLAMA_HOST` / `MUXGATE_URL`) and requests live generation.
2. Prefer `run_workflow` with `fromNodeId` when iterating on downstream captions, audio ducking, or FCPXML exports so expensive upstream video/image generations hit CAS (`0ms, $0.00`).
