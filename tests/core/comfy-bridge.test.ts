import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkFfmpegAvailable, COMFY_BRIDGE_TEMPLATE, DEFAULT_COMFY_PROMPT, inspectComfyWorkflow,
  LocalComfyClient, localComfyOrigin, NodeReelWorkspace, type ComfyPrompt,
} from "../../src/index.js";

const available = await checkFfmpegAvailable();
const inventory = { LoadImage: {}, ImageScale: {}, SaveImage: {} };
describe("ComfyUI preflight", () => {
  it("reports unknown classes, model choices, broken links and editor-only graphs without claiming an offline inventory", () => {
    const raw = {
      "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "movie.safetensors" } },
      "2": { class_type: "UnknownFilter", inputs: { model: ["1", 0] } },
      "3": { class_type: "SaveImage", inputs: { images: ["2", 0], filename_prefix: "film" } },
    };
    const offline = inspectComfyWorkflow({ prompt: raw });
    expect(offline.report).toMatchObject({ ready: false, inventoryChecked: false, uncheckedModels: ["movie.safetensors"] });
    const catalog = { CheckpointLoaderSimple: { input: { required: { ckpt_name: [["other.safetensors"]] } } }, SaveImage: {} };
    const audit = inspectComfyWorkflow(JSON.stringify(raw), catalog).report;
    expect(audit).toMatchObject({ missingModels: ["movie.safetensors"], missingNodes: ["UnknownFilter"], ready: false });
    expect(inspectComfyWorkflow(DEFAULT_COMFY_PROMPT, inventory).report.ready).toBe(true);
    const editor = inspectComfyWorkflow({ nodes: [
      { id: 1, type: "CheckpointLoaderSimple", widgets_values: ["film.ckpt"] }, { id: 2, type: "SaveImage" },
    ], links: [[1, 1, 0, 2, 0, "IMAGE"]] }, catalog);
    expect(editor.report).toMatchObject({ format: "editor", ready: false, missingModels: ["film.ckpt"] });
    expect(editor.prompt).toBeUndefined();
    const invalid = { "1": { class_type: "SaveImage", inputs: { images: ["1", 0], absent: ["12", 1] } } };
    expect(inspectComfyWorkflow(invalid).report.issues.join(" ")).toMatch(/cycle.*Missing connected/i);
    expect(() => inspectComfyWorkflow("{}")).toThrow();
    for (const origin of ["https://example.com", "http://127.0.0.1:8188/other", "http://localhost:80000", "http://user@localhost:8188"]) {
      expect(() => localComfyOrigin(origin)).toThrow();
    }
  });

  it.skipIf(!available)("checks a local server, posts once, retrieves actual PNG bytes and keeps even decodable mock output unverified", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nr-comfy-"));
    const png = execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=96x64:d=1",
      "-frames:v", "1", "-threads", "1", "-f", "image2pipe", "-c:v", "png", "-"]);
    const paths: string[] = [];
    let prompt: ComfyPrompt | undefined, missing = false, bad = false, redirect = false;
    const workspace = new NodeReelWorkspace(dir);
    const server = createServer(async (req, res) => {
      const url = new URL(req.url!, "http://localhost");
      paths.push(url.pathname);
      const json = (data: unknown) => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(data));
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      if (url.pathname === "/object_info" && redirect) return res.writeHead(302, { Location: "/forbidden" }).end();
      if (url.pathname === "/object_info") return json(missing ? { LoadImage: {} } : inventory);
      if (url.pathname === "/upload/image" && body.includes(Buffer.from("89504e470d0a1a0a", "hex"))) return json({ name: "sheet.png" });
      if (url.pathname === "/prompt" && req.method === "POST") {
        prompt = JSON.parse(body.toString()).prompt;
        return json({ prompt_id: "job-7" });
      }
      if (url.pathname === "/history/job-7") return json({ "job-7": { status: { completed: true },
        outputs: { "3": { images: [{ filename: "test file.png", subfolder: "output 3", type: "output" }] } } } });
      if (url.pathname === "/view" && url.searchParams.get("filename") === "test file.png" &&
          url.searchParams.get("subfolder") === "output 3") {
        return res.writeHead(200, { "Content-Type": "image/png" }).end(bad ? "invalid png" : png);
      }
      res.writeHead(404).end();
    });
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(Number(process.env.NODEREEL_TEST_PORT ?? 0), "127.0.0.1", resolve);
      });
      const endpoint = "http://127.0.0.1:" + (server.address() as { port: number }).port;
      const workflow = structuredClone(COMFY_BRIDGE_TEMPLATE);
      const node = workflow.nodes.find(n => n.id === "bridge")!;
      node.params = { endpoint, mode: "run", workflow: DEFAULT_COMFY_PROMPT };
      const dry = await workspace.runWorkflow(workflow, { dryRun: true });
      expect(dry).toMatchObject({ status: "completed", verified: false });
      expect(paths).toEqual([]);
      node.params.mode = "preflight";
      const check = await workspace.runWorkflow(workflow, { dryRun: false });
      expect(check.nodeRuns.at(-1)?.outputs?.report?.data).toMatchObject({ inventoryChecked: true, ready: true });
      expect(paths).toEqual(["/object_info"]);
      missing = true;
      node.params.mode = "run";
      const refused = await workspace.runWorkflow(workflow, { dryRun: false });
      expect(refused.status).toBe("failed");
      expect(refused.error).toContain("ImageScale");
      expect(paths).toEqual(["/object_info", "/object_info"]);
      missing = false;
      const run = await workspace.runWorkflow(workflow, { dryRun: false });
      expect(run.status, run.error).toBe("completed");
      expect(run.verified).toBe(false);
      expect(run.nodeRuns.at(-1)).toMatchObject({ remoteJobId: "job-7", verified: false, executionMode: "simulated" });
      const image = run.nodeRuns.at(-1)!.outputs!.image!;
      expect(image.verified).toBe(false);
      expect(image.fileSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(readFileSync(image.filePath!)).toEqual(png);
      expect(paths.slice(-5)).toEqual(["/object_info", "/upload/image", "/prompt", "/history/job-7", "/view"]);
      expect(prompt?.["1"]?.inputs.image).toBe("sheet.png");
      expect(paths.filter(p => p === "/prompt")).toHaveLength(1);
      bad = true;
      const failed = await workspace.runWorkflow(workflow, { dryRun: false });
      expect(failed.status).toBe("failed");
      expect(failed.error).toContain("PNG");
      expect(readFileSync(image.filePath!)).toEqual(png);
      redirect = true;
      await expect(new LocalComfyClient().inventory(endpoint)).rejects.toThrow();
      expect(paths).not.toContain("/forbidden");
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      workspace.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
