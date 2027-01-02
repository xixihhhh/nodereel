/**
 * Local Studio HTTP + SSE Live Execution Server (`nodereel studio --port 4180`).
 * Pure `node:http` (zero Express/Fastify dependencies, zero CVEs).
 *
 * Endpoints:
 *   GET    /api/health
 *   GET    /api/nodes
 *   GET    /api/templates
 *   POST   /api/validate
 *   GET    /api/workflows
 *   POST   /api/workflows
 *   GET    /api/workflows/:id
 *   PUT    /api/workflows/:id
 *   DELETE /api/workflows/:id
 *   POST   /api/runs
 *   GET    /api/runs
 *   GET    /api/runs/:id
 *   GET    /api/runs/:id/snapshot
 *   POST   /api/runs/:id/diff
 *   POST   /api/runs/:id/restore      (returns a detached draft, never executes)
 *   GET    /api/runs/:id/stream       (SSE live node execution & cache events)
 *   POST   /api/batch
 *   GET    /api/batch
 *   GET    /api/batch/:id
 *   GET    /api/cache/stats
 *   POST   /api/cache/prune
 *   GET    /api/artifacts/:hash
 */

import { importVideo } from "./import-video.js";
import { pipeline } from "node:stream/promises";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import {
  type IncomingMessage,
  type Server,
  type ServerResponse,
  createServer,
} from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NODE_CATEGORIES, PORT_COLORS, type RunEvent, type WorkflowDocument } from "../types/graph.js";
import { validateWorkflow } from "../engine/dag.js";
import { NodeReelWorkspace } from "../engine/node-runtime.js";
import {
  base64ToBytes,
  bytesToBase64,
  exportWorkflowPack,
  verifyWorkflowPack,
} from "../engine/pack-export.js";
import { profileRun, renderFlamegraphSvg } from "../engine/profiler.js";
import {
  buildProvenanceBundle,
  verifyProvenanceBundle,
} from "../engine/provenance.js";
import { type SweepAxis, type SweepConfig, suggestSweepAxes } from "../engine/sweep.js";
import { NODE_REGISTRY, listNodeMetadata } from "../nodes/registry.js";
import { MODEL_CATALOG, MODEL_CATALOG_AS_OF } from "../nodes/model-catalog.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(__dirname, "../..");

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".mp4": "video/mp4",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".zip": "application/zip",
};

interface RunStreamHub {
  events: RunEvent[];
  done: boolean;
  clients: Set<ServerResponse>;
}

export interface StudioServerOptions {
  port?: number;
  host?: string;
  workspaceDir?: string;
  staticDir?: string;
  workspace?: NodeReelWorkspace;
}

export interface StudioServerInstance {
  server: Server;
  workspace: NodeReelWorkspace;
  url: string;
  port: number;
  close(): Promise<void>;
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  const maxBytes = 10 * 1024 * 1024; // 10 MiB limit
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error("Request body exceeds 10 MiB limit");
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function writeSseEvent(res: ServerResponse, event: RunEvent): void {
  res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
}

async function streamArtifact(req: IncomingMessage, res: ServerResponse, path: string, mime: string) {
  const size = statSync(path).size;
  const range = req.headers.range;
  let start = 0;
  let end = size - 1;
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
    if (match?.[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else if (match?.[2]) {
      start = Math.max(0, size - Number(match[2]));
    }
    if ((!match?.[1] && !match?.[2]) || !Number.isSafeInteger(start) || start > end) {
      res.writeHead(416, { "Content-Range": `bytes */${size}` });
      res.end();
      return;
    }
    res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
  }
  res.writeHead(range ? 206 : 200, {
    "Content-Type": MIME_TYPES[extname(path).toLowerCase()] ?? mime,
    "Content-Length": end - start + 1,
  });
  if (req.method === "HEAD" || !size) {
    res.end();
    return;
  }
  await pipeline(createReadStream(path, { start, end }), res);
}

function serveStaticFile(res: ServerResponse, staticDir: string, pathname: string): boolean {
  if (!existsSync(staticDir)) return false;
  const cleanPath = pathname === "/" ? "/index.html" : pathname;
  const normalized = normalize(cleanPath).replace(/^(\.\.(\/|\\|$))+/, "");
  const fullPath = resolve(staticDir, `.${normalized.startsWith("/") ? normalized : `/${normalized}`}`);
  const rootResolved = resolve(staticDir);

  if (!fullPath.startsWith(rootResolved)) {
    res.writeHead(403, { "Content-Type": "text/plain" });
    res.end("Forbidden");
    return true;
  }

  let target = fullPath;
  if (existsSync(target) && statSync(target).isDirectory()) {
    target = join(target, "index.html");
  }
  if (!existsSync(target)) {
    const fallback = join(rootResolved, "index.html");
    if (!pathname.includes(".") && existsSync(fallback)) {
      target = fallback;
    } else {
      return false;
    }
  }

  const ext = extname(target).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
  const content = readFileSync(target);
  res.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": content.length,
  });
  res.end(content);
  return true;
}

export async function createStudioServer(
  options: StudioServerOptions = {}
): Promise<StudioServerInstance> {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 4180;
  const ownsWorkspace = !options.workspace;
  const workspace = options.workspace ?? new NodeReelWorkspace(options.workspaceDir ?? ".nodereel");
  await workspace.init();

  const staticDir = resolve(options.staticDir ?? join(PACKAGE_ROOT, "docs"));
  const streams = new Map<string, RunStreamHub>();

  const pushEvent = (runId: string, event: RunEvent) => {
    let hub = streams.get(runId);
    if (!hub) {
      hub = { events: [], done: false, clients: new Set() };
      streams.set(runId, hub);
    }
    // Replay small status updates only. Full artifacts remain available in the persisted run.
    if (event.type === "node:done" || event.type === "node:cache_hit") {
      hub.events.push({ ...event, outputs: {}, preview: undefined });
    } else hub.events.push(event);
    if (hub.events.length > 512) hub.events.splice(1, 1);
    for (const client of hub.clients) {
      try {
        writeSseEvent(client, event);
      } catch {
        hub.clients.delete(client);
      }
    }
    if (event.type === "run:done") {
      hub.done = true;
      for (const client of hub.clients) {
        try {
          client.end();
        } catch {
          // ignore
        }
      }
      hub.clients.clear();
      setTimeout(() => streams.delete(runId), 30_000).unref();
    }
  };

  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const reqUrl = new URL(req.url ?? "/", `http://${req.headers.host ?? `${host}:${port}`}`);
    const pathname = reqUrl.pathname;
    const method = (req.method ?? "GET").toUpperCase();

    try {
      // GET /api/health
      if (method === "GET" && pathname === "/api/health") {
        const ffmpegAvailable = await workspace.mediaExecutor.isAvailable();
        sendJson(res, 200, {
          ok: true,
          name: "nodereel",
          version: "0.7.1",
          mode: "local",
          ffmpegAvailable,
          workspaceDir: workspace.workspaceDir,
          nodeCount: listNodeMetadata().length,
          templateCount: workspace.listTemplates().length,
        });
        return;
      }

      if (method === "POST" && pathname === "/api/media/import") {
        if ((origin && origin !== reqUrl.origin) || req.headers["x-nodereel-import"] !== "video") {
          sendJson(res, 403, { error: "Choose a video in Local Studio." });
          return;
        }
        try {
          sendJson(res, 201, await importVideo(workspace, req));
        } catch (error) {
          sendJson(res, 422, { error: error instanceof Error ? error.message : "Could not import video." });
        }
        return;
      }

      // GET /api/nodes
      if (method === "GET" && pathname === "/api/nodes") {
        sendJson(res, 200, {
          nodes: listNodeMetadata(),
          categories: NODE_CATEGORIES,
          portColors: PORT_COLORS,
          modelCatalogAsOf: MODEL_CATALOG_AS_OF,
          modelCatalog: MODEL_CATALOG,
        });
        return;
      }

      // GET /api/templates
      if (method === "GET" && pathname === "/api/templates") {
        sendJson(res, 200, { templates: workspace.listTemplates() });
        return;
      }

      // POST /api/validate
      if (method === "POST" && pathname === "/api/validate") {
        const body = await readJsonBody(req);
        const workflow = (body.workflow ?? body) as WorkflowDocument;
        const result = validateWorkflow(workflow, NODE_REGISTRY);
        sendJson(res, 200, result);
        return;
      }

      // GET /api/workflows
      if (method === "GET" && pathname === "/api/workflows") {
        sendJson(res, 200, { workflows: workspace.sqlite.listWorkflows() });
        return;
      }

      // POST /api/workflows
      if (method === "POST" && pathname === "/api/workflows") {
        const body = await readJsonBody(req);
        const wf = (body.workflow ?? body) as WorkflowDocument;
        if (!wf || typeof wf !== "object" || !Array.isArray(wf.nodes)) {
          sendJson(res, 400, { error: "Invalid workflow document" });
          return;
        }
        const id = wf.id || `wf_${Date.now().toString(36)}`;
        const saved = workspace.sqlite.saveWorkflow({
          ...wf,
          id,
          name: wf.name || "Untitled Workflow",
          description: wf.description || "",
          version: wf.version || "1.0.0",
          schemaVersion: "1.0",
          edges: Array.isArray(wf.edges) ? wf.edges : [],
        });
        sendJson(res, 201, { workflow: saved });
        return;
      }

      // /api/workflows/:id
      const wfMatch = pathname.match(/^\/api\/workflows\/([^/]+)$/);
      if (wfMatch) {
        const id = decodeURIComponent(wfMatch[1]!);
        if (method === "GET") {
          const wf = workspace.sqlite.getWorkflow(id);
          if (!wf) {
            sendJson(res, 404, { error: `Workflow "${id}" not found` });
            return;
          }
          sendJson(res, 200, { workflow: wf });
          return;
        }
        if (method === "PUT") {
          const body = await readJsonBody(req);
          const wf = (body.workflow ?? body) as WorkflowDocument;
          const saved = workspace.sqlite.saveWorkflow({ ...wf, id });
          sendJson(res, 200, { workflow: saved });
          return;
        }
        if (method === "DELETE") {
          const deleted = workspace.sqlite.deleteWorkflow(id);
          if (!deleted) {
            sendJson(res, 404, { error: `Workflow "${id}" not found` });
            return;
          }
          sendJson(res, 200, { deleted: true, id });
          return;
        }
      }

      // POST /api/runs
      if (method === "POST" && pathname === "/api/runs") {
        const body = await readJsonBody(req);
        let workflow = body.workflow as WorkflowDocument | undefined;
        if (!workflow && typeof body.workflowId === "string") {
          workflow =
            workspace.sqlite.getWorkflow(body.workflowId) ??
            workspace.getTemplate(body.workflowId);
        }
        if (!workflow) {
          sendJson(res, 400, { error: "Provide `workflow` object or valid `workflowId`" });
          return;
        }

        const runId = `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        const dryRun = body.dryRun !== undefined ? Boolean(body.dryRun) : true;
        const fromNodeId = typeof body.fromNodeId === "string" ? body.fromNodeId : undefined;
        const maxConcurrency =
          typeof body.maxConcurrency === "number" ? body.maxConcurrency : 4;
        const simulatedNodeDelayMs =
          typeof body.simulatedNodeDelayMs === "number" ? body.simulatedNodeDelayMs : 0;
        const asyncMode = body.async === true;

        streams.set(runId, { events: [], done: false, clients: new Set() });

        const execPromise = workspace.runWorkflow(workflow, {
          runId,
          dryRun,
          fromNodeId,
          maxConcurrency,
          simulatedNodeDelayMs,
          onEvent: (ev) => pushEvent(runId, ev),
        });

        if (asyncMode) {
          void execPromise.catch(() => {
            // error already recorded & streamed
          });
          sendJson(res, 202, {
            runId,
            streamUrl: `/api/runs/${runId}/stream`,
          });
          return;
        }

        const run = await execPromise;
        sendJson(res, 200, {
          runId: run.id,
          run,
          streamUrl: `/api/runs/${run.id}/stream`,
        });
        return;
      }

      // GET /api/runs
      if (method === "GET" && pathname === "/api/runs") {
        if (reqUrl.searchParams.get("summary") === "1") {
          sendJson(res, 200, { runs: workspace.sqlite.listRunHeaders() });
          return;
        }
        const limit = Number(reqUrl.searchParams.get("limit") ?? "30");
        const workflowId = reqUrl.searchParams.get("workflowId") ?? undefined;
        const runs = workspace.sqlite.listRuns(
          Number.isFinite(limit) && limit > 0 ? Math.min(limit, 100) : 30,
          workflowId
        );
        sendJson(res, 200, { runs });
        return;
      }

      // GET /api/runs/:id/stream (SSE)
      const streamMatch = pathname.match(/^\/api\/runs\/([^/]+)\/stream$/);
      if (method === "GET" && streamMatch) {
        const runId = decodeURIComponent(streamMatch[1]!);
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        });

        const hub = streams.get(runId);
        if (hub) {
          for (const pastEvent of hub.events) {
            writeSseEvent(res, pastEvent);
          }
          if (hub.done) {
            res.end();
            return;
          }
          hub.clients.add(res);
          req.on("close", () => {
            hub.clients.delete(res);
          });
          return;
        }

        // Reconstruct summary event if run is already persisted in SQLite
        const existingRun = workspace.sqlite.getRun(runId);
        if (existingRun) {
          writeSseEvent(res, {
            type: "run:done",
            runId: existingRun.id,
            status: existingRun.status,
            verified: existingRun.verified,
            durationMs: existingRun.durationMs,
            cacheHits: existingRun.cacheHits,
            cacheMisses: existingRun.cacheMisses,
            costUsd: existingRun.costUsd,
            costSavedUsd: existingRun.costSavedUsd,
            error: existingRun.error,
            timestamp: existingRun.finishedAt ?? existingRun.startedAt,
          });
          res.end();
          return;
        }

        res.write(`event: error\ndata: ${JSON.stringify({ error: `Run "${runId}" not found` })}\n\n`);
        res.end();
        return;
      }

      const snapshotRoute = pathname.match(/^\/api\/runs\/([^/]+)\/(snapshot|diff|restore)$/);
      if (snapshotRoute && method === (snapshotRoute[2] === "snapshot" ? "GET" : "POST")) {
        const id = decodeURIComponent(snapshotRoute[1]!);
        const snapshot = workspace.sqlite.getRunSnapshot(id);
        if (!snapshot) {
          sendJson(res, 404, { error: "No workflow snapshot for this run." });
        } else if (snapshotRoute[2] === "diff") {
          const { workflow } = await readJsonBody(req);
          if (!workflow || typeof workflow !== "object" || !Array.isArray((workflow as WorkflowDocument).nodes) ||
              !Array.isArray((workflow as WorkflowDocument).edges)) {
            sendJson(res, 400, { error: "Provide a workflow to compare." });
          } else sendJson(res, 200, { changes: workspace.sqlite.compareRun(id, workflow as WorkflowDocument) });
        } else if (snapshotRoute[2] === "restore") {
          sendJson(res, 200, { workflow: workspace.sqlite.restoreRun(id) });
        } else sendJson(res, 200, { snapshot });
        return;
      }

      // GET /api/runs/:id/profile
      const profileMatch = pathname.match(/^\/api\/runs\/([^/]+)\/profile$/);
      if (method === "GET" && profileMatch) {
        const runId = decodeURIComponent(profileMatch[1]!);
        const run = workspace.sqlite.getRun(runId);
        if (!run) {
          sendJson(res, 404, { error: `Run "${runId}" not found` });
          return;
        }
        const profile = profileRun(run);
        if (reqUrl.searchParams.get("format") === "svg") {
          const svg = renderFlamegraphSvg(profile, {
            locale: reqUrl.searchParams.get("lang") === "zh" ? "zh" : "en",
          });
          res.writeHead(200, {
            "Content-Type": "image/svg+xml; charset=utf-8",
            "Content-Length": Buffer.byteLength(svg),
            "Cache-Control": "no-store",
          });
          res.end(svg);
          return;
        }
        sendJson(res, 200, { profile, svg: renderFlamegraphSvg(profile) });
        return;
      }

      // GET /api/runs/:id
      const runMatch = pathname.match(/^\/api\/runs\/([^/]+)$/);
      if (method === "GET" && runMatch) {
        const runId = decodeURIComponent(runMatch[1]!);
        const run = workspace.sqlite.getRun(runId);
        if (!run && streams.has(runId) && !streams.get(runId)?.done) {
          sendJson(res, 202, { runId, status: "running" });
          return;
        }
        if (!run) {
          sendJson(res, 404, { error: `Run "${runId}" not found` });
          return;
        }
        sendJson(res, 200, { run });
        return;
      }

      // POST /api/sweep
      if (method === "POST" && pathname === "/api/sweep") {
        const body = await readJsonBody(req);
        let workflow = body.workflow as WorkflowDocument | undefined;
        if (!workflow && typeof body.workflowId === "string") {
          workflow =
            workspace.sqlite.getWorkflow(body.workflowId) ??
            workspace.getTemplate(body.workflowId);
        }
        if (!workflow) {
          sendJson(res, 400, { error: "Provide `workflow` object or valid `workflowId`" });
          return;
        }
        const axes =
          Array.isArray(body.axes) && body.axes.length > 0
            ? (body.axes as SweepAxis[])
            : suggestSweepAxes(workflow);
        const schedule = body.schedule === "serial" ? "serial" : "parallel";
        const maxConcurrency =
          typeof body.maxConcurrency === "number" ? body.maxConcurrency : 4;
        const dryRun = body.dryRun !== undefined ? Boolean(body.dryRun) : true;
        const sweep = await workspace.runSweep(
          workflow,
          { axes, schedule, maxConcurrency },
          { dryRun }
        );
        sendJson(res, 200, { sweep });
        return;
      }

      // GET /api/runs/:id/provenance
      const runProvMatch = pathname.match(/^\/api\/runs\/([^/]+)\/provenance$/);
      if (method === "GET" && runProvMatch) {
        const runId = decodeURIComponent(runProvMatch[1]!);
        const run = workspace.sqlite.getRun(runId);
        if (!run) {
          sendJson(res, 404, { error: `Run "${runId}" not found` });
          return;
        }
        const wf =
          run.snapshot?.workflow ??
          workspace.sqlite.getWorkflow(run.workflowId) ??
          workspace.getTemplate(run.workflowId);
        if (!wf) {
          sendJson(res, 404, { error: `Workflow "${run.workflowId}" not found for run "${runId}"` });
          return;
        }
        const provenance = buildProvenanceBundle({ workflow: wf, run });
        const verification = verifyProvenanceBundle(provenance, { workflow: wf, run });
        sendJson(res, 200, { provenance, verification });
        return;
      }

      // POST /api/provenance/export
      if (method === "POST" && pathname === "/api/provenance/export") {
        const body = await readJsonBody(req);
        const run =
          typeof body.runId === "string" && body.runId.trim()
            ? workspace.sqlite.getRun(body.runId.trim()) ?? undefined
            : undefined;
        let workflow = body.workflow as WorkflowDocument | undefined;
        if (!workflow && run?.snapshot?.workflow) {
          workflow = run.snapshot.workflow;
        }
        if (!workflow && typeof body.workflowId === "string") {
          workflow =
            workspace.sqlite.getWorkflow(body.workflowId) ??
            workspace.getTemplate(body.workflowId);
        }
        if (!workflow) {
          sendJson(res, 400, { error: "Provide `workflow`, `workflowId`, or valid `runId`" });
          return;
        }
        const provenance = buildProvenanceBundle({ workflow, run });
        const verification = verifyProvenanceBundle(provenance, { workflow, run });
        sendJson(res, 200, { provenance, verification });
        return;
      }

      // POST /api/provenance/verify
      if (method === "POST" && pathname === "/api/provenance/verify") {
        const body = await readJsonBody(req);
        const candidate = body.provenance ?? body;
        const workflow = body.workflow as WorkflowDocument | undefined;
        const artifactHashes =
          body.artifactHashes && typeof body.artifactHashes === "object"
            ? (body.artifactHashes as Record<string, string>)
            : undefined;
        const verification = verifyProvenanceBundle(candidate, {
          workflow,
          artifactHashes,
        });
        sendJson(res, verification.valid ? 200 : 422, verification);
        return;
      }

      // POST /api/pack/export
      if (method === "POST" && pathname === "/api/pack/export") {
        const body = await readJsonBody(req);
        let workflow = body.workflow as WorkflowDocument | undefined;
        if (!workflow && typeof body.workflowId === "string") {
          workflow =
            workspace.sqlite.getWorkflow(body.workflowId) ??
            workspace.getTemplate(body.workflowId);
        }
        if (!workflow) {
          sendJson(res, 400, { error: "Provide `workflow` object or valid `workflowId`" });
          return;
        }
        const sweep =
          body.sweep && typeof body.sweep === "object"
            ? (body.sweep as SweepConfig)
            : undefined;
        const boundRun =
          typeof body.runId === "string" && body.runId.trim()
            ? workspace.sqlite.getRun(body.runId.trim()) ?? undefined
            : undefined;
        const exported = exportWorkflowPack({
          workflow,
          sweep,
          includeDefaultSamples: body.includeDefaultSamples !== false,
          includeProvenance: Boolean(body.includeProvenance),
          run: boundRun,
        });
        if (reqUrl.searchParams.get("format") === "binary") {
          res.writeHead(200, {
            "Content-Type": "application/zip",
            "Content-Disposition": `attachment; filename="${exported.filename}"`,
            "Content-Length": exported.zipBytes.length,
            "X-NodeReel-Pack-Sha256": exported.packSha256,
            "Cache-Control": "no-store",
          });
          res.end(Buffer.from(exported.zipBytes));
          return;
        }
        sendJson(res, 200, {
          filename: exported.filename,
          packSha256: exported.packSha256,
          byteSize: exported.byteSize,
          entryCount: exported.entryCount,
          hasProvenance: Boolean(exported.provenance),
          provenance: exported.provenance,
          manifest: exported.manifest,
          base64: bytesToBase64(exported.zipBytes),
        });
        return;
      }

      // POST /api/pack/verify
      if (method === "POST" && pathname === "/api/pack/verify") {
        const body = await readJsonBody(req);
        if (typeof body.base64 !== "string" || !body.base64) {
          sendJson(res, 400, { error: "Provide base64-encoded .nodereel.zip payload" });
          return;
        }
        const report = verifyWorkflowPack(base64ToBytes(body.base64));
        sendJson(res, report.valid ? 200 : 422, {
          valid: report.valid,
          packSha256: report.packSha256,
          manifest: report.manifest,
          workflow: report.workflow,
          sweep: report.sweep,
          provenance: report.provenance,
          provenanceVerification: report.provenanceVerification,
          assets: report.assets.map((a) => ({
            path: a.path,
            byteSize: a.byteSize,
            sha256: a.sha256,
            mimeType: a.mimeType,
          })),
          errors: report.errors,
          warnings: report.warnings,
        });
        return;
      }

      // POST /api/batch
      if (method === "POST" && pathname === "/api/batch") {
        const body = await readJsonBody(req);
        let workflow = body.workflow as WorkflowDocument | undefined;
        if (!workflow && typeof body.workflowId === "string") {
          workflow =
            workspace.sqlite.getWorkflow(body.workflowId) ??
            workspace.getTemplate(body.workflowId);
        }
        if (!workflow) {
          sendJson(res, 400, { error: "Provide `workflow` object or valid `workflowId`" });
          return;
        }
        const batch = await workspace.runBatch(workflow, {
          csv: typeof body.csv === "string" ? body.csv : undefined,
          rows: Array.isArray(body.rows) ? (body.rows as Array<Record<string, unknown>>) : undefined,
          variants: Array.isArray(body.variants)
            ? (body.variants as WorkflowDocument["batchSampleVariants"])
            : undefined,
          resumeBatchId: typeof body.resumeBatchId === "string" ? body.resumeBatchId : undefined,
          dryRun: body.dryRun !== undefined ? Boolean(body.dryRun) : true,
          maxConcurrency: typeof body.maxConcurrency === "number" ? body.maxConcurrency : 4,
        });
        sendJson(res, 200, { batch });
        return;
      }

      // GET /api/batch
      if (method === "GET" && pathname === "/api/batch") {
        sendJson(res, 200, { batches: workspace.sqlite.listBatchRuns() });
        return;
      }

      const batchMatch = pathname.match(/^\/api\/batch\/([^/]+)$/);
      if (method === "GET" && batchMatch) {
        const id = decodeURIComponent(batchMatch[1]!);
        const batch = workspace.sqlite.getBatchRun(id);
        if (!batch) {
          sendJson(res, 404, { error: `Batch "${id}" not found` });
          return;
        }
        sendJson(res, 200, { batch });
        return;
      }

      // GET /api/cache/stats
      if (method === "GET" && pathname === "/api/cache/stats") {
        const stats = await workspace.getCacheStats();
        sendJson(res, 200, { stats });
        return;
      }

      // POST /api/cache/prune
      if (method === "POST" && pathname === "/api/cache/prune") {
        const body = await readJsonBody(req);
        const result = await workspace.pruneCache({
          clearAll: Boolean(body.clearAll),
          maxAgeDays: typeof body.maxAgeDays === "number" ? body.maxAgeDays : undefined,
          maxBytes: typeof body.maxBytes === "number" ? body.maxBytes : undefined,
        });
        const stats = await workspace.getCacheStats();
        sendJson(res, 200, { result, stats });
        return;
      }

      // GET /api/artifacts/:hash
      const artMatch = pathname.match(/^\/api\/artifacts\/([a-f0-9]+)$/i);
      if ((method === "GET" || method === "HEAD") && artMatch) {
        const hash = artMatch[1]!;
        const entry = await workspace.cas.get(hash);
        if (!entry) {
          sendJson(res, 404, { error: `Artifact "${hash}" not found` });
          return;
        }
        if (reqUrl.searchParams.get("raw") === "1" && entry.filePath && existsSync(entry.filePath)) {
          const digest = reqUrl.searchParams.get("sha256");
          if (digest && !Object.values(entry.outputs).some((a) => a.filePath === entry.filePath && a.fileSha256 === digest)) {
            sendJson(res, 409, { error: "The file has changed since this run." });
            return;
          }
          await streamArtifact(req, res, entry.filePath, entry.mimeType || "application/octet-stream");
          return;
        }
        sendJson(res, 200, { artifact: entry });
        return;
      }

      // Static docs/ studio bundle
      if (method === "GET" && !pathname.startsWith("/api/")) {
        if (serveStaticFile(res, staticDir, pathname)) return;
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(
          `<!doctype html><html><body style="background:#0B0D10;color:#E2E8F0;font-family:ui-monospace,monospace;padding:32px">` +
            `<h2>NodeReel Local Studio API v0.7.1</h2>` +
            `<p>API running at <code>/api/health</code>. Build studio web bundle into <code>docs/</code> to serve the canvas UI.</p>` +
            `</body></html>`
        );
        return;
      }

      sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
    } catch (err) {
      if (res.headersSent || res.destroyed) {
        res.destroy();
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { error: message });
    }
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    const onError = (err: Error) => {
      if (ownsWorkspace) workspace.close();
      rejectListen(err);
    };
    server.once("error", onError);
    server.listen(port, host, () => {
      server.removeListener("error", onError);
      resolveListen();
    });
  });

  const addr = server.address() as AddressInfo;
  const boundPort = addr.port;
  const url = `http://${host}:${boundPort}`;

  return {
    server,
    workspace,
    url,
    port: boundPort,
    async close() {
      for (const hub of streams.values()) {
        for (const client of hub.clients) {
          try {
            client.end();
          } catch {
            // ignore
          }
        }
      }
      streams.clear();
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      if (ownsWorkspace) {
        workspace.close();
      }
    },
  };
}

export const startStudioServer = createStudioServer;
