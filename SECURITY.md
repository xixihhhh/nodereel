# Security Policy

## Local-First & Zero-Upload Guarantee

**NodeReel** is architected from day one around strict local execution and data sovereignty:

1. **Zero cloud telemetry or uploads**: In Offline Browser Studio Mode (`https://xixihhhh.github.io/nodereel/`), 100% of graph validation, DAG execution, SHA-256 content-addressed caching, and run history execute inside browser RAM / localStorage with **`0 B` uploaded**.
2. **Bring-Your-Own-Key (BYOK) only**: AI nodes only make outbound HTTP requests when you explicitly run in local mode without `--dry-run` AND configure your own API credentials (`OPENAI_API_KEY`, `OLLAMA_HOST`, or `MUXGATE_URL`) in your local environment. Credentials are never logged into SQLite or exported into `.nodereel.json`.
3. **Strict local server binding**: `nodereel studio` binds to `127.0.0.1` by default, restricts CORS to `localhost` / `127.0.0.1`, enforces a 10 MiB JSON body cap, and prevents directory traversal when serving static files.
4. **Zero-CVE minimal dependency tree**: Core runtime uses only `sql.js` (WASM) + Node.js built-ins (`node:http`, `node:crypto`, `node:child_process`).

## Supported Versions

| Version | Supported |
| ------- | --------- |
| `0.1.x` | ✅ Yes    |

## Reporting a Vulnerability

If you discover a security vulnerability (such as path traversal, command injection in FFmpeg argument handling, XSS in node preview rendering, or credential leakage), please report it privately:

- Open a **Private Security Advisory** on GitHub (`Security` → `Advisories` → `Report a vulnerability`), or
- Contact `@xixihhhh` via GitHub.

Please avoid disclosing unpatched vulnerabilities in public issues. We aim to acknowledge reports within 48 hours.
