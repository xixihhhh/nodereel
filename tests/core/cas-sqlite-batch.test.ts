import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AI_SHORT_DRAMA_TEMPLATE,
  ECOMMERCE_BATCH_ADS_TEMPLATE,
  NodeReelWorkspace,
  SqliteWorkspaceStore,
  type WorkflowDocument,
} from "../../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), `nodereel-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("SQLite Workspace Store Persistence (sql.js)", () => {
  it("creates all 8 SQLite tables and persists projects/workflows across close & reopen", async () => {
    const dir = makeTempDir("sqlite");
    const store1 = new SqliteWorkspaceStore(dir);
    await store1.init();

    const tables = store1.listTableNames();
    expect(tables).toEqual([
      "batch_runs",
      "cas_artifacts",
      "image_orders",
      "node_runs",
      "projects",
      "run_snapshots",
      "runs",
      "workflows",
    ]);

    store1.upsertProject({ id: "p_creator", name: "Creator Lab", description: "Main studio" });
    store1.saveWorkflow(AI_SHORT_DRAMA_TEMPLATE, "p_creator");
    store1.close();

    expect(existsSync(join(dir, "workspace.sqlite"))).toBe(true);

    // Reopen fresh instance from disk
    const store2 = new SqliteWorkspaceStore(dir);
    await store2.init();
    const projects = store2.listProjects();
    expect(projects.some((p) => p.id === "p_creator")).toBe(true);
    const wf = store2.getWorkflow(AI_SHORT_DRAMA_TEMPLATE.id);
    expect(wf?.name).toBe(AI_SHORT_DRAMA_TEMPLATE.name);
    expect(wf?.nodes.length).toBe(AI_SHORT_DRAMA_TEMPLATE.nodes.length);

    expect(store2.deleteWorkflow(AI_SHORT_DRAMA_TEMPLATE.id)).toBe(true);
    expect(store2.getWorkflow(AI_SHORT_DRAMA_TEMPLATE.id)).toBeNull();
    store2.close();
  });
});

describe("Content-Addressed Artifact Cache (CAS) & Partial Re-Execution", () => {
  it("writes SHA-256 artifacts to disk on 1st run and hits 100% CAS (0ms, $0.00) on 2nd run", async () => {
    const dir = makeTempDir("cas");
    const ws = new NodeReelWorkspace(dir);
    await ws.init();

    const run1 = await ws.runWorkflow(AI_SHORT_DRAMA_TEMPLATE, { dryRun: true });
    expect(run1.status).toBe("completed");
    expect(run1.cacheHits).toBe(0);
    expect(run1.cacheMisses).toBe(AI_SHORT_DRAMA_TEMPLATE.nodes.length);
    expect(run1.costUsd).toBe(0);
    expect(run1.nodeRuns.every((n) => n.executionMode === "simulated" && !n.verified)).toBe(true);

    // Verify CAS artifact files exist on disk
    const firstKey = run1.nodeRuns[0]!.cacheKey;
    expect(existsSync(join(dir, "cas", `${firstKey}.json`))).toBe(true);

    // 2nd identical run: 100% cache hit, $0.00 cost and savings for dry runs
    const run2 = await ws.runWorkflow(AI_SHORT_DRAMA_TEMPLATE, { dryRun: true });
    expect(run2.status).toBe("completed");
    expect(run2.cacheHits).toBe(AI_SHORT_DRAMA_TEMPLATE.nodes.length);
    expect(run2.cacheMisses).toBe(0);
    expect(run2.costUsd).toBe(0);
    expect(run2.costSavedUsd).toBeCloseTo(run1.costUsd, 5);

    const stats = await ws.getCacheStats();
    expect(stats.totalArtifacts).toBe(AI_SHORT_DRAMA_TEMPLATE.nodes.length);
    expect(stats.hitRate).toBeCloseTo(0.5, 2);
    expect(stats.cumulativeCostSavedUsd).toBeCloseTo(run1.costUsd, 5);

    // Verify run history persisted in SQLite
    const history = ws.sqlite.listRuns(10);
    expect(history).toHaveLength(2);
    expect(history[0]!.id).toBe(run2.id);

    // Verify prune clears disk + SQLite cleanly
    const pruned = await ws.pruneCache({ clearAll: true });
    expect(pruned.removedCount).toBe(AI_SHORT_DRAMA_TEMPLATE.nodes.length);
    expect(pruned.remainingArtifacts).toBe(0);
    expect(existsSync(join(dir, "cas", `${firstKey}.json`))).toBe(false);

    ws.close();
  });

  it("supports partial re-execution (`fromNodeId`) preserving upstream CAS hits", async () => {
    const dir = makeTempDir("partial");
    const ws = new NodeReelWorkspace(dir);
    await ws.init();

    await ws.runWorkflow(AI_SHORT_DRAMA_TEMPLATE, { dryRun: true });
    // Re-execute starting from `burn_captions` (downstream: burn_captions -> deliverable_zip = 2 nodes)
    const partial = await ws.runWorkflow(AI_SHORT_DRAMA_TEMPLATE, {
      dryRun: true,
      fromNodeId: "burn_captions",
    });

    expect(partial.status).toBe("completed");
    expect(partial.cacheMisses).toBe(2);
    expect(partial.cacheHits).toBe(AI_SHORT_DRAMA_TEMPLATE.nodes.length - 2);
    expect(partial.nodeRuns.find((n) => n.nodeId === "premise_in")?.cacheHit).toBe(true);
    expect(partial.nodeRuns.find((n) => n.nodeId === "shot_video")?.cacheHit).toBe(true);
    expect(partial.nodeRuns.find((n) => n.nodeId === "burn_captions")?.cacheHit).toBe(false);
    expect(partial.nodeRuns.find((n) => n.nodeId === "deliverable_zip")?.cacheHit).toBe(false);

    ws.close();
  });

  it("persists real asset file and valid PKZIP archive when dryRun=false on output nodes", async () => {
    const dir = makeTempDir("zip");
    const ws = new NodeReelWorkspace(dir);
    await ws.init();

    const wf: WorkflowDocument = {
      id: "zip-wf",
      name: "Disk Export Test",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        { id: "t1", type: "input.text", position: { x: 0, y: 0 }, params: { text: "Hello NodeReel ZIP" } },
        { id: "save", type: "output.save_asset", position: { x: 250, y: 0 }, params: { filename: "note.txt" } },
        { id: "zip", type: "output.zip_bundle", position: { x: 500, y: 0 }, params: { bundleName: "pack.zip" } },
      ],
      edges: [
        { id: "e1", source: "t1", sourcePort: "text", target: "save", targetPort: "asset" },
        { id: "e2", source: "t1", sourcePort: "text", target: "zip", targetPort: "assets" },
      ],
    };

    const run = await ws.runWorkflow(wf, { dryRun: false });
    expect(run.status).toBe("completed");

    const savedPath = run.nodeRuns.find((n) => n.nodeId === "save")?.outputs?.saved?.filePath;
    expect(savedPath && existsSync(savedPath)).toBe(true);
    expect(readFileSync(savedPath!, "utf8")).toBe("Hello NodeReel ZIP");

    const zipPath = run.nodeRuns.find((n) => n.nodeId === "zip")?.outputs?.bundle?.filePath;
    expect(zipPath && existsSync(zipPath)).toBe(true);
    const zipBytes = readFileSync(zipPath!);
    // PKZIP local header signature PK\x03\x04
    expect(zipBytes[0]).toBe(0x50);
    expect(zipBytes[1]).toBe(0x4b);
    expect(zipBytes[2]).toBe(0x03);
    expect(zipBytes[3]).toBe(0x04);

    ws.close();
  });
});

describe("CSV / JSON Batch Matrix Fan-Out & Resume-From-Failure", () => {
  it("runs 3 rows × 2 variants = 6 jobs and resumes cleanly after injected failures", async () => {
    const dir = makeTempDir("batch");
    const ws = new NodeReelWorkspace(dir);
    await ws.init();

    // Inject failure on 2 jobs in initial batch
    const failedKeys = new Set(["row_1__minimal_dark", "row_2__warm_editorial"]);
    const batch1 = await ws.runBatch(ECOMMERCE_BATCH_ADS_TEMPLATE, {
      dryRun: true,
      maxConcurrency: 3,
      shouldFailJob: (jobKey) => failedKeys.has(jobKey),
    });

    expect(batch1.totalJobs).toBe(6);
    expect(batch1.completedJobs).toBe(4);
    expect(batch1.failedJobs).toBe(2);
    expect(batch1.status).toBe("failed");

    // Verify stored in SQLite batch_runs
    expect(ws.sqlite.getBatchRun(batch1.id)?.failedJobs).toBe(2);

    // Resume from failure without re-running the 4 already completed jobs
    const resumedJobs: string[] = [];
    const batch2 = await ws.runBatch(ECOMMERCE_BATCH_ADS_TEMPLATE, {
      dryRun: true,
      resumeBatchId: batch1.id,
      onJobDone: (job) => resumedJobs.push(job.jobKey),
    });

    expect(batch2.id).toBe(batch1.id);
    expect(batch2.status).toBe("completed");
    expect(batch2.completedJobs).toBe(6);
    expect(batch2.failedJobs).toBe(0);
    expect(resumedJobs.sort()).toEqual(["row_1__minimal_dark", "row_2__warm_editorial"]);

    ws.close();
  });
});
