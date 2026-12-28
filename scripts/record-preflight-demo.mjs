// Refresh the static sample after "npm run build:core". Requires FFmpeg,
// ffprobe and unzip only on the machine recording the demo, never on Pages.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { compareRuns, NodeReelWorkspace } from "../dist/index.js";

const tmp = new URL("../tmp/", import.meta.url);
const output = new URL("../web/proof/", import.meta.url);
mkdirSync(tmp, { recursive: true });
mkdirSync(output, { recursive: true });
const workspace = new NodeReelWorkspace(mkdtempSync(new URL("demo-", tmp)));
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

async function run(graph) {
  const result = await workspace.runWorkflow(graph, { dryRun: false });
  assert.equal(result.status, "completed", result.error);
  assert(result.verified && result.nodeRuns.every(node => node.verified && !node.costUsd));
  console.log(graph.id, result.cacheHits, "hits /", result.nodeRuns.length, "nodes");
  return result;
}

function receipt(graph, run) {
  const zip = run.nodeRuns.flatMap(node => Object.values(node.outputs))
    .find(artifact => artifact.mimeType === "application/zip");
  const bytes = readFileSync(zip.filePath);
  assert.equal(sha(bytes), zip.fileSha256);
  execFileSync("unzip", ["-t", zip.filePath]);
  const files = execFileSync("unzip", ["-Z", "-1", zip.filePath], { encoding: "utf8" })
    .trim().split(/\r?\n/).map(name => {
      assert.equal(basename(name), name);
      const content = execFileSync("unzip", ["-p", zip.filePath, name], { maxBuffer: 32 << 20 });
      return { name, bytes: content.length, sha256: sha(content) };
    });
  return { id: graph.id, name: graph.name, nameZh: graph.nameZh, nodes: graph.nodes.length,
    archive: basename(zip.filePath), bytes: bytes.length, sha256: sha(bytes), files };
}

try {
  const deliveries = [];
  for (const id of ["local-delivery", "podcast-chapter-cut", "social-multi-aspect-pack", "comfyui-workflow-bridge"]) {
    const graph = workspace.getTemplate(id);
    assert.equal(graph.nodes.find(node => node.id === "src").params.filePath, "sample://local-delivery");
    if (id === "comfyui-workflow-bridge") assert.equal(graph.nodes.find(n => n.id === "bridge").params.mode, "offline");
    deliveries.push(receipt(graph, await run(graph)));
  }

  // Replay actual local receipts at every slider stop. Keep only public node
  // IDs and cache decisions. Never publish paths, workspace IDs or prompts.
  const graph = workspace.getTemplate("podcast-chapter-cut");
  const trim = graph.nodes.find(node => node.id === "trim");
  assert.equal(trim.params.startSec, 0.2);
  const baseline = await run(graph);
  assert.equal(baseline.cacheHits, 12);
  const runs = [];
  for (let tick = 20; tick >= 12; tick--) {
    trim.params.startSec = tick / 100;
    const result = tick === 20 ? baseline : await run(graph);
    const diff = compareRuns(baseline, result);
    const hits = diff.nodes.filter(node => node.after.cacheHit).map(node => node.id);
    assert.equal(hits.length, result.cacheHits);
    if (tick !== 20) {
      assert.deepEqual(diff.parameters, [{ path: "trim.startSec", before: 0.2, after: tick / 100 }]);
      assert.deepEqual([...hits].sort(), ["src", "srt"]);
    }
    runs.push({ startSec: tick / 100, hits });
  }
  const fixture = { deliveries, runs };
  writeFileSync(new URL("receipts.json", output), JSON.stringify(fixture, null, 2) + "\n");
} finally {
  workspace.close();
  rmSync(workspace.workspaceDir, { recursive: true, force: true });
}
