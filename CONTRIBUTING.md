# Contributing to NodeReel

Thank you for helping build the open-source, local-first multimodal node workflow OS!

## Development Setup

Requirements: **Node.js >= 20** (and optional local `ffmpeg` / `ffprobe` for live media execution).

```bash
git clone https://github.com/xixihhhh/nodereel.git
cd nodereel
npm ci
npm run typecheck
npm run build
npm test
```

## Repository Structure

- `src/types/graph.ts` — Typed multimodal port contract, workflow schema, and execution events
- `src/engine/` — DAG cycle/layer scheduler (`dag.ts`), SHA-256 CAS (`cas.ts` / `cas-memory.ts`), parallel worker pool & batch matrix runner (`runner.ts`), local FFmpeg runner (`media-runner.ts`), BYOK AI client (`ai-client.ts`)
- `src/storage/sqlite-store.ts` — Atomic `sql.js` workspace store (`.nodereel/workspace.sqlite`)
- `src/nodes/` — 42+ production nodes across 7 categories (`media-nodes.ts`, `ai-nodes.ts`, `data-flow-nodes.ts`, `ecosystem-nodes.ts`, `registry.ts`)
- `src/server/index.ts` — Zero-dependency `node:http` Local Studio REST + SSE server
- `src/cli/index.ts` & `src/mcp/server.ts` — Symlink-safe CLI and 10-tool stdio MCP server
- `src/browser-engine.ts` — Browser-safe entry (strictly zero `node:*` imports)
- `web/` — 60fps Infinite Node Canvas Studio (React 18 + Vite), compiled into `docs/`
- `scripts/postbuild-pwa.mjs` — Offline PWA service worker generator (`docs/sw.js`)
- `templates/` — 5 prebuilt `.nodereel.json` production templates
- `tests/core/` & `tests/web/` — Vitest suites for core engine, FFmpeg, SQLite, MCP, and Studio UI

## Engineering Guidelines

1. **Zero native C++ addons**: Keep cross-platform installs frictionless across macOS, Linux, and Windows (`sql.js` WASM instead of `better-sqlite3`).
2. **Keep `src/browser-engine.ts` 100% browser-safe**: Never import `node:fs`, `node:path`, or `node:child_process` into browser-shared engine modules.
3. **Never ship bare `npx` commands** in docs or skills: always reference Homebrew (`brew install xixihhhh/tap/nodereel`) or the versioned Release `.tgz` URL (`npx -y --package <release-tgz-url> nodereel ...`).
4. **Verify before opening a PR**:
   ```bash
   npm run typecheck && npm run build && npm test && npm audit --audit-level=high
   ```
