# Security Policy

## Execution and network boundaries

1. The Pages Studio runs sample workflows and keeps the preview cache in the browser. The request panel uses browser resource timing. It cannot certify upload bytes or observe traffic from a Node.js server.
2. Local Studio, the CLI and MCP can access local files. Review imported workflows and paths before executing them. Keep the server on loopback. The default address is `127.0.0.1`.
3. Local BYOK calls can transmit prompts to a configured provider. Use `--dry-run` or `dryRun: true` for previews. Keep keys in the environment, never in workflow parameters, filenames or prompts.
4. Cache metadata and receipts can contain local paths, content and provider responses. Treat the workspace as private. Use one writer process per workspace, and share only the intended output files.
5. Timeout signals cannot revoke a remote job already submitted. Check provider records before a manual retry. Custom executors must honor the abort signal.

## Supported Versions

| Version | Supported |
| ------- | --------- |
| `0.2.x` | ✅ Yes    |
| `0.1.x` | ✅ Yes    |

## Reporting a Vulnerability

If you discover a security vulnerability (such as path traversal, command injection in FFmpeg argument handling, XSS in node preview rendering, or credential leakage), please report it privately:

- Open a **Private Security Advisory** on GitHub (`Security` → `Advisories` → `Report a vulnerability`), or
- Contact `@xixihhhh` via GitHub.

Please avoid disclosing unpatched vulnerabilities in public issues. We aim to acknowledge reports within 48 hours.
