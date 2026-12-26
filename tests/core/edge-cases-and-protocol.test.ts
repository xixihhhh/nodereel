import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  ByokAiClient,
  NODE_REGISTRY,
  NodeReelWorkspace,
  buildZipBuffer,
  checkFfmpegAvailable,
  createStudioServer,
  generateSampleMediaFile,
  handleMcpMessage,
  probeMediaFile,
  validateWorkflow,
  type WorkflowDocument,
} from "../../src/index.js";

const execFileAsync = promisify(execFile);
const CLI_DIST = resolve("dist/cli/index.js");
const hasFfmpeg = await checkFfmpegAvailable();
const describeFfmpeg = hasFfmpeg ? describe : describe.skip;

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), `nodereel-edge-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("DAG Validation Edge Cases", () => {
  it("reports EMPTY_WORKFLOW for 0-node workflow", () => {
    const res = validateWorkflow(
      { id: "e", name: "Empty", description: "", version: "1", schemaVersion: "1.0", nodes: [], edges: [] },
      NODE_REGISTRY
    );
    expect(res.valid).toBe(false);
    expect(res.issues[0]?.code).toBe("EMPTY_WORKFLOW");
  });

  it("reports DUPLICATE_NODE_ID and UNKNOWN_NODE_TYPE", () => {
    const res = validateWorkflow(
      {
        id: "dup",
        name: "Dup",
        description: "",
        version: "1",
        schemaVersion: "1.0",
        nodes: [
          { id: "a", type: "input.text", position: { x: 0, y: 0 }, params: {} },
          { id: "a", type: "input.text", position: { x: 100, y: 0 }, params: {} },
          { id: "b", type: "nonexistent.magic", position: { x: 200, y: 0 }, params: {} },
        ],
        edges: [],
      },
      NODE_REGISTRY
    );
    expect(res.valid).toBe(false);
    expect(res.issues.some((i) => i.code === "DUPLICATE_NODE_ID")).toBe(true);
    expect(res.issues.some((i) => i.code === "UNKNOWN_NODE_TYPE")).toBe(true);
  });

  it("reports SELF_LOOP, MISSING_SOURCE_NODE, MISSING_TARGET_NODE and unknown ports", () => {
    const res = validateWorkflow(
      {
        id: "bad-edges",
        name: "Bad Edges",
        description: "",
        version: "1",
        schemaVersion: "1.0",
        nodes: [
          { id: "n1", type: "input.text", position: { x: 0, y: 0 }, params: {} },
          { id: "n2", type: "llm.prompt", position: { x: 200, y: 0 }, params: {} },
        ],
        edges: [
          { id: "self", source: "n1", sourcePort: "text", target: "n1", targetPort: "text" },
          { id: "msrc", source: "ghost", sourcePort: "text", target: "n2", targetPort: "prompt" },
          { id: "mdst", source: "n1", sourcePort: "text", target: "ghost2", targetPort: "prompt" },
          { id: "badp", source: "n1", sourcePort: "wrongOut", target: "n2", targetPort: "wrongIn" },
        ],
      },
      NODE_REGISTRY
    );
    expect(res.valid).toBe(false);
    const codes = new Set(res.issues.map((i) => i.code));
    expect(codes.has("SELF_LOOP")).toBe(true);
    expect(codes.has("MISSING_SOURCE_NODE")).toBe(true);
    expect(codes.has("MISSING_TARGET_NODE")).toBe(true);
    expect(codes.has("UNKNOWN_SOURCE_PORT")).toBe(true);
    expect(codes.has("UNKNOWN_TARGET_PORT")).toBe(true);
  });

  it("emits warning (not error) for unwired required input ports", () => {
    const res = validateWorkflow(
      {
        id: "warn-only",
        name: "Warn",
        description: "",
        version: "1",
        schemaVersion: "1.0",
        nodes: [{ id: "trim", type: "video.trim", position: { x: 0, y: 0 }, params: {} }],
        edges: [],
      },
      NODE_REGISTRY
    );
    expect(res.valid).toBe(true);
    expect(res.issues.some((i) => i.severity === "warning" && i.code === "MISSING_REQUIRED_INPUT")).toBe(true);
  });
});

describe("BYOK AI Client & PKZIP Writer", () => {
  it("detects credentials per provider and returns null cleanly when unconfigured", async () => {
    const client = new ByokAiClient({ openaiApiKey: "", muxgateApiKey: "", ollamaBaseUrl: "" });
    expect(client.hasLiveCredentials("openai")).toBe(false);
    expect(client.hasLiveCredentials("muxgate")).toBe(false);
    expect(client.hasLiveCredentials("ollama")).toBe(false);
    const res = await client.invoke({ kind: "chat", prompt: "hi", params: { provider: "openai" } });
    expect(res).toBeNull();

    const configured = new ByokAiClient({
      openaiApiKey: "sk-test-only",
      muxgateApiKey: "mg-test-only",
      ollamaBaseUrl: "http://127.0.0.1:11434",
    });
    expect(configured.hasLiveCredentials("openai")).toBe(true);
    expect(configured.hasLiveCredentials("muxgate")).toBe(true);
    expect(configured.hasLiveCredentials("ollama")).toBe(true);
  });

  it("buildZipBuffer writes multi-entry PKZIP with valid EOCD entry count and UTF-8 names", () => {
    const zip = buildZipBuffer([
      { name: "manifest.json", content: '{"schema_version":"1.0"}' },
      { name: "timeline.fcpxml", content: '<fcpxml version="1.10"/>' },
      { name: "字幕.srt", content: "1\n00:00:00,000 --> 00:00:01,000\n你好\n" },
    ]);
    // Local file header PK\x03\x04
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    // EOCD signature PK\x05\x06 at tail - 22
    const eocdOffset = zip.length - 22;
    expect(zip.readUInt32LE(eocdOffset)).toBe(0x06054b50);
    expect(zip.readUInt16LE(eocdOffset + 8)).toBe(3);
    expect(zip.readUInt16LE(eocdOffset + 10)).toBe(3);
  });
});

describeFfmpeg("Additional Real FFmpeg Operations", () => {
  it("runs real video.speed (1.5x) and video.concat (2 clips) via local FFmpeg", async () => {
    const dir = makeTempDir("ff-more");
    const clipA = join(dir, "clipA.mp4");
    const clipB = join(dir, "clipB.mp4");
    await generateSampleMediaFile(clipA, { durationSec: 1.5, width: 320, height: 180, fps: 24 });
    await generateSampleMediaFile(clipB, { durationSec: 1.5, width: 320, height: 180, fps: 24 });

    const ws = new NodeReelWorkspace(join(dir, ".nodereel"));
    await ws.init();

    const wf: WorkflowDocument = {
      id: "ff-concat-speed",
      name: "Concat + Speed",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        { id: "inA", type: "input.media", position: { x: 0, y: 0 }, params: { filePath: clipA, durationSec: 1.5, width: 320, height: 180 } },
        { id: "inB", type: "input.media", position: { x: 0, y: 120 }, params: { filePath: clipB, durationSec: 1.5, width: 320, height: 180 } },
        { id: "cat", type: "video.concat", position: { x: 250, y: 60 }, params: { transition: "cut" } },
        { id: "spd", type: "video.speed", position: { x: 500, y: 60 }, params: { factor: 1.5 } },
      ],
      edges: [
        { id: "e1", source: "inA", sourcePort: "video", target: "cat", targetPort: "clips" },
        { id: "e2", source: "inB", sourcePort: "video", target: "cat", targetPort: "videoB" },
        { id: "e3", source: "cat", sourcePort: "video", target: "spd", targetPort: "video" },
      ],
    };

    const run = await ws.runWorkflow(wf, { dryRun: false });
    expect(run.status).toBe("completed");

    const catFile = run.nodeRuns.find((n) => n.nodeId === "cat")?.outputs?.video?.filePath;
    expect(catFile && existsSync(catFile)).toBe(true);
    const catProbe = await probeMediaFile(catFile!);
    expect(catProbe.durationSec).toBeGreaterThan(2.5);

    const spdFile = run.nodeRuns.find((n) => n.nodeId === "spd")?.outputs?.video?.filePath;
    expect(spdFile && existsSync(spdFile)).toBe(true);
    const spdProbe = await probeMediaFile(spdFile!);
    expect(spdProbe.durationSec).toBeLessThan(2.4);

    ws.close();
  });
});

describe("HTTP Server Error Paths & Static Security", () => {
  it("handles 400, 404, OPTIONS CORS preflight, static serving & blocks path traversal", async () => {
    const dir = makeTempDir("http-sec");
    const docsDir = join(dir, "docs");
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(docsDir, "index.html"), "<h1>NodeReel Studio OK</h1>", "utf8");
    writeFileSync(join(dir, "secret.txt"), "TOP_SECRET", "utf8");

    const srv = await createStudioServer({
      port: 0,
      host: "127.0.0.1",
      workspaceDir: join(dir, ".nodereel"),
      staticDir: docsDir,
    });

    try {
      const idx = await fetch(`${srv.url}/`);
      expect(idx.status).toBe(200);
      expect(await idx.text()).toContain("NodeReel Studio OK");

      const cors = await fetch(`${srv.url}/api/health`, {
        method: "OPTIONS",
        headers: { Origin: "http://localhost:5173" },
      });
      expect(cors.status).toBe(204);
      expect(cors.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");

      const missingWf = await fetch(`${srv.url}/api/workflows/does-not-exist`);
      expect(missingWf.status).toBe(404);

      const missingRun = await fetch(`${srv.url}/api/runs/does-not-exist`);
      expect(missingRun.status).toBe(404);

      const badPost = await fetch(`${srv.url}/api/runs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(badPost.status).toBe(400);

      // Path traversal must never leak secret.txt outside docs/
      const trav = await fetch(`${srv.url}/%2e%2e/secret.txt`);
      const travText = await trav.text();
      expect(travText).not.toContain("TOP_SECRET");
    } finally {
      await srv.close();
    }
  });
});

describe("MCP Protocol Edge Cases & Content-Length Framing", () => {
  it("handles ping, unknown method (-32601), unknown tool (isError), and notification silence", async () => {
    const dir = makeTempDir("mcp-unit");
    const ws = new NodeReelWorkspace(dir);
    await ws.init();
    try {
      expect(await handleMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, ws)).toBeNull();

      const ping = await handleMcpMessage({ jsonrpc: "2.0", id: 7, method: "ping" }, ws);
      expect(ping?.result).toEqual({});

      const unknownMethod = await handleMcpMessage({ jsonrpc: "2.0", id: 8, method: "foo/bar" }, ws);
      expect(unknownMethod?.error?.code).toBe(-32601);

      const unknownTool = await handleMcpMessage(
        { jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "nope_tool", arguments: {} } },
        ws
      );
      expect((unknownTool?.result as { isError: boolean }).isError).toBe(true);
    } finally {
      ws.close();
    }
  });

  it("supports Content-Length framed JSON-RPC over stdio", async () => {
    const dir = makeTempDir("mcp-cl");
    const child = spawn(process.execPath, [CLI_DIST, "mcp", "--workspace", dir], {
      stdio: ["pipe", "pipe", "pipe"],
    });

    try {
      const body = JSON.stringify({ jsonrpc: "2.0", id: 42, method: "ping" });
      const frame = `Content-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n${body}`;

      const rawReply = await new Promise<string>((resolveReply, rejectReply) => {
        const timer = setTimeout(() => rejectReply(new Error("Framed MCP timeout")), 8_000);
        let acc = "";
        child.stdout.on("data", (chunk: Buffer) => {
          acc += chunk.toString("utf8");
          if (acc.includes('"id":42')) {
            clearTimeout(timer);
            resolveReply(acc);
          }
        });
        child.stdin.write(frame);
      });

      expect(rawReply).toContain("Content-Length:");
      expect(rawReply).toContain('"id":42');
    } finally {
      child.stdin.end();
      child.kill();
    }
  });
});

describe("CLI Export & Failure Exit Codes", () => {
  it("exports template JSON to disk and returns exit code 1 on cyclic workflow validation", async () => {
    const dir = makeTempDir("cli-edge");
    const outTpl = join(dir, "exported.nodereel.json");
    await execFileAsync(process.execPath, [
      CLI_DIST,
      "templates",
      "--export",
      "ai-short-drama",
      outTpl,
    ]);
    expect(existsSync(outTpl)).toBe(true);
    expect(JSON.parse(readFileSync(outTpl, "utf8")).id).toBe("ai-short-drama");

    const badWfPath = join(dir, "cyclic.nodereel.json");
    writeFileSync(
      badWfPath,
      JSON.stringify({
        id: "cyc",
        name: "Cyclic",
        description: "",
        version: "1.0.0",
        schemaVersion: "1.0",
        nodes: [
          { id: "a", type: "flow.merge", position: { x: 0, y: 0 }, params: {} },
          { id: "b", type: "flow.merge", position: { x: 100, y: 0 }, params: {} },
        ],
        edges: [
          { id: "e1", source: "a", sourcePort: "out", target: "b", targetPort: "inA" },
          { id: "e2", source: "b", sourcePort: "out", target: "a", targetPort: "inA" },
        ],
      }),
      "utf8"
    );

    let failedCode = 0;
    try {
      await execFileAsync(process.execPath, [CLI_DIST, "validate", badWfPath, "--json"]);
    } catch (err) {
      failedCode = (err as { code?: number }).code ?? 1;
    }
    expect(failedCode).toBe(1);
  });
});
