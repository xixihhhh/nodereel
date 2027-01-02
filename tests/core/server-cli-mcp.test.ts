import { execFile, spawn } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  AI_SHORT_DRAMA_TEMPLATE,
  createStudioServer,
  NODEREEL_MCP_TOOLS,
} from "../../src/index.js";

const execFileAsync = promisify(execFile);
const CLI_DIST = resolve("dist/cli/index.js");

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), `nodereel-int-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Local Studio HTTP + SSE Server", () => {
  it("serves health, 46 nodes, 9 templates, workflow CRUD, SSE live run stream, batch, artifacts & cache prune", async () => {
    const dir = makeTempDir("server");
    const staticDir = join(dir, "docs");
    const srv = await createStudioServer({
      port: 0,
      host: "127.0.0.1",
      workspaceDir: join(dir, ".nodereel"),
      staticDir,
    });

    try {
      // 1. Health
      const health = await (await fetch(`${srv.url}/api/health`)).json() as Record<string, unknown>;
      expect(health.ok).toBe(true);
      expect(health.version).toBe("0.7.1");
      expect(health.mode).toBe("local");
      expect(Number(health.nodeCount)).toBeGreaterThanOrEqual(46);
      expect(health.templateCount).toBe(9);

      // 2. Nodes & Templates
      const nodesRes = await (await fetch(`${srv.url}/api/nodes`)).json() as { nodes: unknown[]; categories: unknown[] };
      expect(nodesRes.nodes.length).toBeGreaterThanOrEqual(46);
      expect(nodesRes.categories).toHaveLength(7);

      const tplRes = await (await fetch(`${srv.url}/api/templates`)).json() as { templates: unknown[] };
      expect(tplRes.templates).toHaveLength(9);

      // 3. Workflow CRUD
      const createRes = await fetch(`${srv.url}/api/workflows`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workflow: { ...AI_SHORT_DRAMA_TEMPLATE, id: "custom-drama" } }),
      });
      expect(createRes.status).toBe(201);

      const listWfs = await (await fetch(`${srv.url}/api/workflows`)).json() as { workflows: Array<{ id: string }> };
      expect(listWfs.workflows.some((w) => w.id === "custom-drama")).toBe(true);

      const putRes = await fetch(`${srv.url}/api/workflows/custom-drama`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workflow: { ...AI_SHORT_DRAMA_TEMPLATE, id: "custom-drama", name: "Renamed Drama" } }),
      });
      expect(putRes.status).toBe(200);
      expect(((await putRes.json()) as { workflow: { name: string } }).workflow.name).toBe("Renamed Drama");

      // 4. Sync Run + SSE Event Stream Replay
      const run1Res = await fetch(`${srv.url}/api/runs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workflowId: "custom-drama", dryRun: true }),
      });
      expect(run1Res.status).toBe(200);
      const run1Payload = (await run1Res.json()) as {
        runId: string;
        run: { status: string; cacheHits: number; cacheMisses: number; nodeRuns: Array<{ cacheKey: string }> };
      };
      expect(run1Payload.run.status).toBe("completed");
      expect(run1Payload.run.cacheMisses).toBe(AI_SHORT_DRAMA_TEMPLATE.nodes.length);

      const sseText = await (await fetch(`${srv.url}/api/runs/${run1Payload.runId}/stream`)).text();
      expect(sseText).toContain("event: run:start");
      expect(sseText).toContain("event: node:done");
      expect(sseText).toContain("event: run:done");

      // 5. Second Async Run -> Live SSE stream with CACHE HIT events!
      const run2Res = await fetch(`${srv.url}/api/runs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workflowId: "custom-drama", dryRun: true, async: true }),
      });
      expect(run2Res.status).toBe(202);
      const run2Meta = (await run2Res.json()) as { runId: string; streamUrl: string };
      const sse2Text = await (await fetch(`${srv.url}${run2Meta.streamUrl}`)).text();
      expect(sse2Text).toContain("event: node:cache_hit");
      expect(sse2Text).toContain("event: run:done");

      // 6. Artifacts endpoint
      const hash = run1Payload.run.nodeRuns[0]!.cacheKey;
      const artRes = await fetch(`${srv.url}/api/artifacts/${hash}`);
      expect(artRes.status).toBe(200);
      const artJson = (await artRes.json()) as { artifact: { hash: string } };
      expect(artJson.artifact.hash).toBe(hash);

      // 7. Batch Matrix API
      const batchRes = await fetch(`${srv.url}/api/batch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workflowId: "ecommerce-batch-ads",
          csv: "sku,product,benefit,price\nA1,Lens,Sharp,$50\nA2,Mic,Clear,$80",
          dryRun: true,
        }),
      });
      expect(batchRes.status).toBe(200);
      const batchData = (await batchRes.json()) as { batch: { totalJobs: number; completedJobs: number } };
      expect(batchData.batch.totalJobs).toBe(4); // 2 rows × 2 template variants
      expect(batchData.batch.completedJobs).toBe(4);

      // 8. Cache Stats & Prune
      const statsRes = await (await fetch(`${srv.url}/api/cache/stats`)).json() as { stats: { totalArtifacts: number; totalHits: number } };
      expect(statsRes.stats.totalArtifacts).toBeGreaterThan(0);
      expect(statsRes.stats.totalHits).toBeGreaterThan(0);

      const pruneRes = await fetch(`${srv.url}/api/cache/prune`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clearAll: true }),
      });
      expect(pruneRes.status).toBe(200);
      const pruneData = (await pruneRes.json()) as { stats: { totalArtifacts: number } };
      expect(pruneData.stats.totalArtifacts).toBe(0);

      // 9. Delete Workflow
      const delRes = await fetch(`${srv.url}/api/workflows/custom-drama`, { method: "DELETE" });
      expect(delRes.status).toBe(200);
    } finally {
      await srv.close();
    }
  });
});

describe("Symlink-Safe CLI Execution", () => {
  it("runs --version, --help, nodes, templates, validate, run (twice for CAS), batch & cache via symlink", async () => {
    const dir = makeTempDir("cli");
    const wsDir = join(dir, ".nodereel");
    const symlinkBin = join(dir, "nodereel-link.js");
    symlinkSync(CLI_DIST, symlinkBin);

    const ver = await execFileAsync(process.execPath, [symlinkBin, "--version"]);
    expect(ver.stdout.trim()).toBe("0.7.1");

    const help = await execFileAsync(process.execPath, [symlinkBin, "--help"]);
    expect(help.stdout).toContain("nodereel studio");
    expect(help.stdout).toContain("nodereel mcp");

    const nodes = await execFileAsync(process.execPath, [symlinkBin, "nodes", "--json"]);
    expect(JSON.parse(nodes.stdout).count).toBeGreaterThanOrEqual(46);

    const tpls = await execFileAsync(process.execPath, [symlinkBin, "templates", "--json"]);
    expect(JSON.parse(tpls.stdout).count).toBe(9);

    const val = await execFileAsync(process.execPath, [symlinkBin, "validate", "ai-short-drama", "--json"]);
    expect(JSON.parse(val.stdout).valid).toBe(true);

    // Run twice to prove CLI CAS caching across separate processes!
    const run1 = await execFileAsync(process.execPath, [
      symlinkBin,
      "run",
      "ai-short-drama",
      "--dry-run",
      "--workspace",
      wsDir,
      "--json",
    ]);
    const r1 = JSON.parse(run1.stdout);
    expect(r1.status).toBe("completed");
    expect(r1.cacheHits).toBe(0);

    const run2 = await execFileAsync(process.execPath, [
      symlinkBin,
      "run",
      "ai-short-drama",
      "--dry-run",
      "--workspace",
      wsDir,
      "--json",
    ]);
    const r2 = JSON.parse(run2.stdout);
    expect(r2.status).toBe("completed");
    expect(r2.cacheHits).toBe(r1.totalNodes);
    expect(r2.costUsd).toBe(0);

    // CSV Batch CLI
    const csvPath = join(dir, "rows.csv");
    writeFileSync(csvPath, "sku,product,benefit,price\nS1,Lamp,Bright,$49\nS2,Stand,Solid,$29\n", "utf8");
    const batch = await execFileAsync(process.execPath, [
      symlinkBin,
      "run",
      "ecommerce-batch-ads",
      "--batch",
      csvPath,
      "--dry-run",
      "--workspace",
      wsDir,
      "--json",
    ]);
    const bJson = JSON.parse(batch.stdout);
    expect(bJson.status).toBe("completed");
    expect(bJson.totalJobs).toBe(4);

    // Cache stats & prune CLI
    const stats = await execFileAsync(process.execPath, [
      symlinkBin,
      "cache",
      "stats",
      "--workspace",
      wsDir,
      "--json",
    ]);
    expect(JSON.parse(stats.stdout).totalArtifacts).toBeGreaterThan(0);

    const prune = await execFileAsync(process.execPath, [
      symlinkBin,
      "cache",
      "prune",
      "--all",
      "--workspace",
      wsDir,
      "--json",
    ]);
    expect(JSON.parse(prune.stdout).remainingArtifacts).toBe(0);
  });
});

describe("13-Tool Stdio MCP JSON-RPC 2.0 Server", () => {
  it("handles initialize, tools/list (exact 13 tools), and real calls to all 13 tools over stdio", async () => {
    const dir = makeTempDir("mcp");
    const wsDir = join(dir, ".nodereel");
    const child = spawn(process.execPath, [CLI_DIST, "mcp", "--workspace", wsDir], {
      stdio: ["pipe", "pipe", "pipe"],
    });

    const responses: Array<Record<string, unknown>> = [];
    let pendingLine = "";
    const waiters = new Map<number, (msg: Record<string, unknown>) => void>();

    child.stdout.on("data", (chunk: Buffer) => {
      pendingLine += chunk.toString("utf8");
      let nl: number;
      while ((nl = pendingLine.indexOf("\n")) !== -1) {
        const line = pendingLine.slice(0, nl).trim();
        pendingLine = pendingLine.slice(nl + 1);
        if (!line) continue;
        const parsed = JSON.parse(line) as Record<string, unknown>;
        responses.push(parsed);
        const id = parsed.id as number;
        const resolveWait = waiters.get(id);
        if (resolveWait) {
          waiters.delete(id);
          resolveWait(parsed);
        }
      }
    });

    let nextId = 1;
    const rpc = (method: string, params?: Record<string, unknown>) => {
      const id = nextId++;
      return new Promise<Record<string, unknown>>((resolveMsg, rejectMsg) => {
        const timer = setTimeout(() => rejectMsg(new Error(`MCP timeout for ${method}`)), 10_000);
        waiters.set(id, (msg) => {
          clearTimeout(timer);
          resolveMsg(msg);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });
    };

    try {
      const init = await rpc("initialize", { protocolVersion: "2024-11-05" });
      expect((init.result as Record<string, unknown>).serverInfo).toEqual({
        name: "nodereel",
        version: "0.7.1",
      });

      const list = await rpc("tools/list");
      const tools = (
        list.result as {
          tools: Array<{
            name: string;
            annotations?: {
              title?: string;
              readOnlyHint?: boolean;
              destructiveHint?: boolean;
              idempotentHint?: boolean;
              openWorldHint?: boolean;
            };
          }>;
        }
      ).tools;
      expect(tools).toHaveLength(13);
      expect(tools.map((t) => t.name)).toEqual(NODEREEL_MCP_TOOLS.map((t) => t.name));
      for (const tool of tools) {
        expect(typeof tool.annotations?.title).toBe("string");
        expect((tool.annotations?.title ?? "").length).toBeGreaterThan(0);
        expect(typeof tool.annotations?.readOnlyHint).toBe("boolean");
        expect(typeof tool.annotations?.destructiveHint).toBe("boolean");
        expect(typeof tool.annotations?.idempotentHint).toBe("boolean");
        expect(typeof tool.annotations?.openWorldHint).toBe("boolean");
      }

      const callTool = async (name: string, args: Record<string, unknown> = {}) => {
        const res = await rpc("tools/call", { name, arguments: args });
        const result = res.result as { content: Array<{ text: string }>; isError?: boolean };
        expect(result.isError).toBeFalsy();
        return result.content[0]!.text;
      };

      // 1. list_nodes
      expect(JSON.parse(await callTool("list_nodes")).count).toBeGreaterThanOrEqual(46);
      // 2. list_templates
      expect(JSON.parse(await callTool("list_templates")).count).toBe(9);
      // 3. validate_workflow
      expect(JSON.parse(await callTool("validate_workflow", { templateId: "ai-short-drama" })).valid).toBe(true);
      // 4. run_workflow
      const runOut = JSON.parse(await callTool("run_workflow", { templateId: "ai-short-drama", dryRun: true }));
      expect(runOut.status).toBe("completed");
      // 5. run_batch_matrix
      const batchOut = JSON.parse(
        await callTool("run_batch_matrix", {
          templateId: "ecommerce-batch-ads",
          csv: "sku,product,benefit,price\nM1,Desk,Clean,$99",
          dryRun: true,
        })
      );
      expect(batchOut.status).toBe("completed");
      expect(batchOut.totalJobs).toBe(2);
      // 6. get_run_history
      expect(JSON.parse(await callTool("get_run_history", { limit: 5 })).count).toBeGreaterThanOrEqual(1);
      // 7. get_cache_stats
      expect(JSON.parse(await callTool("get_cache_stats")).totalArtifacts).toBeGreaterThan(0);
      // 8. export_shot_manifest
      const manifest = JSON.parse(await callTool("export_shot_manifest", { templateId: "ai-short-drama", dryRun: true }));
      expect(manifest.schema_version).toBe("1.0");
      // 9. export_fcpxml
      const fcpxml = await callTool("export_fcpxml", { templateId: "ai-short-drama", dryRun: true });
      expect(fcpxml).toContain('<fcpxml version="1.10">');
      // 10. run_parameter_sweep
      const sweepOut = JSON.parse(
        await callTool("run_parameter_sweep", {
          templateId: "local-delivery",
          axes: [
            { key: "trim.endSec", values: [0.6, 1.0] },
            { key: "save.filename", values: ["a.mp4", "b.mp4"] },
          ],
          dryRun: true,
          includeFlamegraphSvg: true,
        })
      );
      expect(sweepOut.status).toBe("completed");
      expect(sweepOut.totalCombinations).toBe(4);
      expect(sweepOut.totalCacheHits).toBeGreaterThanOrEqual(8);
      expect(sweepOut.flamegraphSvg).toContain("<svg");
      // 11. export_workflow_pack (with embedded provenance.json)
      const packOutPath = join(dir, "mcp-exported.nodereel.zip");
      const packOut = JSON.parse(
        await callTool("export_workflow_pack", {
          templateId: "local-delivery",
          sweep: { axes: [{ key: "trim.endSec", values: [0.6, 1.0] }] },
          includeProvenance: true,
          outputPath: packOutPath,
        })
      );
      expect(packOut.valid).toBe(true);
      expect(packOut.hasProvenance).toBe(true);
      expect(packOut.complianceStatus).toBe("green");
      expect(packOut.packSha256).toMatch(/^[a-f0-9]{64}$/);
      // 12. export_provenance_bundle (13th MCP tool)
      const provOutPath = join(dir, "mcp-provenance.json");
      const provOut = JSON.parse(
        await callTool("export_provenance_bundle", {
          templateId: "ai-short-drama",
          dryRun: true,
          outputPath: provOutPath,
        })
      );
      expect(provOut.valid).toBe(true);
      expect(provOut.provenance.schema).toBe("nodereel.provenance.v1");
      expect(provOut.provenance.compliance.status).toBe("amber");
      expect(provOut.verification.valid).toBe(true);
      expect(provOut.outputPath).toBe(provOutPath);
      // 13. prune_cache
      const pruned = JSON.parse(await callTool("prune_cache", { clearAll: true }));
      expect(pruned.remainingArtifacts).toBe(0);
    } finally {
      child.stdin.end();
      child.kill();
    }
  });
});
