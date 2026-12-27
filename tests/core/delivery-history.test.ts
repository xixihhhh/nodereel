import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BUILTIN_TEMPLATES, LOCAL_DELIVERY_TEMPLATE, NodeReelWorkspace,
  checkFfmpegAvailable, createStudioServer, type RunRecord, type WorkflowDocument,
} from "../../src/index.js";
import { demoHint, demoNodes } from "../../web/src/utils/demo-nodes.js";

const available = await checkFfmpegAvailable();
let dir: string;
let workspace: NodeReelWorkspace;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "nodereel-delivery-"));
  workspace = new NodeReelWorkspace(dir);
});
afterEach(() => {
  workspace.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("Delivery first", () => {
  it("shows all nine templates in the same order and supplies a replacement for every demo node", () => {
    expect(workspace.listTemplates().map(t => t.id)).toEqual(BUILTIN_TEMPLATES.map(t => t.id));
    expect(BUILTIN_TEMPLATES[0]?.id).toBe("local-delivery");
    for (const tpl of BUILTIN_TEMPLATES.slice(0, 4)) expect(demoNodes(tpl)).toEqual([]);
    for (const tpl of BUILTIN_TEMPLATES.slice(4)) {
      const demos = demoNodes(tpl);
      expect(demos.length).toBeGreaterThan(0);
      for (const demo of demos) {
        expect(demoHint(demo.type, "en")).toBeTruthy();
        expect(demoHint(demo.type, "zh")).toBeTruthy();
      }
    }
  });

  it("freezes effective parameters, redacts secrets, restores a detached graph and survives a reopen", async () => {
    const doc = structuredClone(LOCAL_DELIVERY_TEMPLATE);
    doc.nodes[0]!.params.apiKey = "never-store-this";
    const run = await workspace.runWorkflow(doc, { dryRun: true });
    doc.nodes[1]!.params.endSec = 5;
    workspace.sqlite.saveWorkflow(doc);
    workspace.close();
    workspace = new NodeReelWorkspace(dir);
    await workspace.init();
    const snapshot = workspace.sqlite.getRunSnapshot(run.id)!;
    expect(snapshot.parameters.trim).toMatchObject({ startSec: 0, endSec: 1, reencode: true });
    expect(snapshot.nodeVersions.trim).toBeTruthy();
    expect(JSON.stringify(snapshot)).not.toContain("never-store-this");
    expect(workspace.sqlite.compareRun(run.id, doc)).toEqual([{ path: "nodes.trim.params.endSec", before: 1, after: 5 }]);
    const restored = workspace.sqlite.restoreRun(run.id)!;
    restored.nodes[1]!.params.endSec = 99;
    expect(workspace.sqlite.restoreRun(run.id)!.nodes[1]!.params.endSec).toBe(1);
    expect(workspace.sqlite.getWorkflow(doc.id)!.nodes[1]!.params.endSec).toBe(5);
    expect(() => workspace.sqlite.saveRun({ ...run, snapshot: { ...snapshot, workflow: restored } })).toThrow(/snapshot/);
    expect(workspace.sqlite.getRunSnapshot("old-run")).toBeNull();
    const failedDoc = { ...doc, nodes: [], edges: [] };
    const failed = await workspace.runWorkflow(failedDoc, { dryRun: true });
    expect(failed.status).toBe("failed");
    expect(workspace.sqlite.getRunSnapshot(failed.id)?.workflow.nodes).toEqual([]);
  });

  it("captures each batch row and variant separately", async () => {
    const graph = structuredClone(LOCAL_DELIVERY_TEMPLATE);
    graph.nodes[0]!.params.filePath = "{{clip}}.mp4";
    await workspace.runBatch(graph, { dryRun: true, rows: [{ clip: "one" }, { clip: "two" }],
      variants: [{ id: "short", label: "Short", overrides: { endSec: 0.5 } }] });
    const runs = workspace.sqlite.listRuns();
    expect(runs).toHaveLength(2);
    for (const { snapshot } of runs) {
      expect(snapshot?.parameters.src?.filePath).toBe(`${snapshot?.batchRow?.clip}.mp4`);
      expect(snapshot?.parameters.trim?.endSec).toBe(0.5);
    }
  });

  it.skipIf(!available)("streams substeps, decodes pixels and peaks, serves both deliveries and reuses all five nodes", async () => {
    const srv = await createStudioServer({ port: 0, workspace });
    const post = (route: string, data: unknown) => fetch(srv.url + route, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    });
    try {
      const request = { workflowId: "local-delivery", dryRun: false };
      const { run, streamUrl } = await (await post("/api/runs", request)).json() as { run: RunRecord; streamUrl: string };
      expect(run).toMatchObject({ status: "completed", cacheMisses: 5, verified: true });
      const events = await (await fetch(srv.url + streamUrl)).text();
      expect(events.match(/event: node:progress/g)?.length).toBeGreaterThanOrEqual(8);
      expect(events).toMatch(/Encoding · [0-9.]+s/);
      const source = run.nodeRuns.find(n => n.nodeId === "src")!;
      const picture = source.preview?.thumbnailDataUrl;
      expect(picture).toMatch(/^data:image\/jpeg;base64,/);
      expect(source.preview?.svgDataUrl).toBeUndefined();
      expect(source.outputs?.audio?.preview.waveform?.some(peak => peak > 0)).toBe(true);
      const raw = execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-i", source.outputs!.video!.filePath!,
        "-map", "0:v:0", "-frames:v", "1", "-vf", "scale=320:180:force_original_aspect_ratio=decrease",
        "-threads", "1", "-c:v", "mjpeg", "-q:v", "4", "-f", "image2pipe", "pipe:1"]);
      expect(picture).toBe(`data:image/jpeg;base64,${raw.toString("base64")}`);
      for (const step of ["save", "zip"]) {
        const nr = run.nodeRuns.find(n => n.nodeId === step)!;
        const file = Object.values(nr.outputs!)[0]!;
        const url = srv.url + "/api/artifacts/" + nr.cacheKey + "?raw=1&sha256=";
        const body = Buffer.from(await (await fetch(url + file.fileSha256)).arrayBuffer());
        expect(createHash("sha256").update(body).digest("hex")).toBe(file.fileSha256);
        expect((await fetch(url + "wrong")).status).toBe(409);
        if (step === "zip") expect(body.subarray(0, 2).toString()).toBe("PK");
      }
      const second = await (await post("/api/runs", request)).json() as { run: RunRecord };
      expect(second.run).toMatchObject({ cacheHits: 5, cacheMisses: 0, verified: true });
      const route = "/api/runs/" + run.id;
      expect((await fetch(srv.url + route + "/snapshot")).status).toBe(200);
      const draft = await (await post(route + "/restore", {})).json() as { workflow: WorkflowDocument };
      draft.workflow.nodes[1]!.params.endSec = 3;
      expect(await (await post(route + "/diff", draft)).json()).toMatchObject({
        changes: [{ path: "nodes.trim.params.endSec", before: 1, after: 3 }],
      });
      const upload = await fetch(srv.url + "/api/media/import", {
        method: "POST", headers: { "X-NodeReel-Import": "video" }, body: readFileSync(source.outputs!.video!.filePath!),
      });
      expect(upload.status).toBe(201);
      expect(await upload.json()).toMatchObject({ width: 1280, height: 720 });
    } finally { await srv.close(); }
  }, 30_000);
});
