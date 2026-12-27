import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkFfmpegAvailable, NodeReelWorkspace, type WorkflowDocument } from "../../src/index.js";

const available = await checkFfmpegAvailable();
const graph: WorkflowDocument = {
  id: "receipt", name: "Receipt", description: "", schemaVersion: "1.0", version: "1",
  nodes: [{ id: "img", type: "image.generate", position: { x: 0, y: 0 }, params: { provider: "muxgate", model: "gpt-image-1" } }],
  edges: [],
};
let dir: string;
let ws: NodeReelWorkspace;
let png: Buffer;
const jobId = "mgj_receipt_1";
const auth = "synthetic-test-key";

describe.skipIf(!available)("MuxGate image receipts", () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nodereel-gateway-"));
    vi.stubEnv("MUXGATE_API_KEY", auth);
    vi.stubEnv("MUXGATE_BASE_URL", "http://fixture.invalid/v1/");
    ws = new NodeReelWorkspace(dir);
    png = execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=s=96x64:c=red:d=1",
      "-frames:v", "1", "-threads", "1", "-c:v", "png", "-f", "image2pipe", "-"]);
  });
  afterEach(() => {
    ws.close();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it("persists the job before decoding, then recovers it after a restart and prune without another POST", async () => {
    const hash = createHash("sha256").update(png).digest("hex");
    let posts = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init: RequestInit) => {
      const url = new URL(input);
      expect(url.origin).toBe("http://fixture.invalid");
      expect(new Headers(init.headers).get("Authorization")).toBe("Bearer " + auth);
      if (url.pathname === "/v1/capabilities") return Response.json({ mode: "live" });
      if (init.method === "POST") {
        posts++;
        expect(JSON.parse(String(init.body)).response_format).toBe("b64_json");
        expect(new Headers(init.headers).get("Idempotency-Key")).toMatch(/^nodereel-/);
        const response = Response.json({ data: [{ b64_json: "definitely-not-a-png" }] },
          { headers: { "X-MuxGate-Job-Id": jobId, "X-MuxGate-Mode": "live" } });
        const parse = response.json.bind(response);
        response.json = async () => {
          expect(readFileSync(ws.sqlite.dbPath).includes(jobId)).toBe(true);
          return parse();
        };
        return response;
      }
      if (url.pathname === "/v1/media/jobs/" + jobId) {
        return Response.json({ id: jobId, provider: "openai", status: "succeeded", mode: "live",
          assets: [{ url: "/assets/" + hash + ".png", sha256: hash }] }, { headers: { "X-MuxGate-Mode": "live" } });
      }
      expect(url.pathname).toBe("/assets/" + hash + ".png");
      expect(init.redirect).toBe("error");
      return new Response(new Uint8Array(png));
    }));
    const failed = await ws.runWorkflow(graph, { dryRun: false });
    expect(failed.status).toBe("failed");
    expect(failed.nodeRuns[0]?.remoteJobId).toBe(jobId);
    ws.close();
    ws = new NodeReelWorkspace(dir);
    await ws.init();
    expect(ws.sqlite.getRun(failed.id)?.nodeRuns[0]?.remoteJobId).toBe(jobId);
    await ws.pruneCache({ clearAll: true });
    const recovered = await ws.runWorkflow(graph, { dryRun: false });
    expect(recovered).toMatchObject({ verified: true, costUsd: 0, status: "completed" });
    expect(recovered.nodeRuns[0]?.outputs?.image).toMatchObject({ fileSha256: hash, data: { live: true, jobId } });
    expect(posts).toBe(1);
    expect(readFileSync(ws.sqlite.dbPath).includes(auth)).toBe(false);
  });

  it("keeps dry-run, VCR, missing or conflicting modes and mock providers unverified", async () => {
    let mode = "live";
    let provider = "openai";
    let bodyMode = "live";
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.endsWith("/capabilities")) return Response.json({ mode: mode || "unknown" });
      return Response.json({ job_id: jobId, mode: bodyMode, provider, cost_usd: 0.2, data: [{ b64_json: png.toString("base64") }] },
        { headers: mode ? { "X-MuxGate-Mode": mode } : {} });
    });
    const verified = await ws.runWorkflow(graph, { dryRun: false });
    expect(verified.verified).toBe(true);
    for (const value of ["dry-run", "vcr", "", "live", "live"]) {
      mode = value;
      if (value === "live") {
        provider = provider === "mock" ? "openai" : "mock";
        bodyMode = provider === "openai" ? "dry-run" : "live";
      }
      const wf = structuredClone(graph);
      if (value === "live") wf.nodes[0]!.params.seed = provider === "mock" ? 43 : 44;
      const run = await ws.runWorkflow(wf, { dryRun: false });
      expect(run).toMatchObject({ verified: false, status: "completed", costUsd: 0 });
      expect(run.nodeRuns[0]).toMatchObject({ remoteJobId: jobId, executionMode: "simulated",
        outputs: { image: { verified: false, data: { live: false, jobId } } } });
    }
  });

  it("refuses a cross-origin URL without forwarding the gateway key", async () => {
    const request = vi.fn(async (url: string) => url.endsWith("/capabilities") ? Response.json({ mode: "live" })
      : Response.json({ job_id: jobId, data: [{ url: "https://third-party.invalid/assets/test.png" }] },
        { headers: { "X-MuxGate-Mode": "live" } }));
    vi.stubGlobal("fetch", request);
    const run = await ws.runWorkflow(graph, { dryRun: false });
    expect(run.status).toBe("failed");
    expect(run.nodeRuns[0]?.remoteJobId).toBe(jobId);
    expect(request).toHaveBeenCalledTimes(2);
  });
});
