import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  compareRuns, LOCAL_DELIVERY_TEMPLATE, NodeReelWorkspace, validateNodePack, type RunRecord,
} from "../../src/index.js";

const dirs: string[] = [];
function temporary() {
  const dir = mkdtempSync(join(tmpdir(), "nr-pack-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const example = resolve("examples/sample-node-pack");
const pack = JSON.parse(readFileSync(join(example, "nodereel-pack.json"), "utf8"));

describe("Declarative node pack validation", () => {
  it("checks fixtures in isolation without importing or installing the inspected pack", async () => {
    const dir = temporary();
    const marker = join(dir, "should-not-exist");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ main: "./index.cjs", scripts: { prepare: "node index.cjs" } }));
    writeFileSync(join(dir, "index.cjs"), `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran");`);
    const permissions = ["filesystem", "ffmpeg", "network"];
    writeFileSync(join(dir, "nodereel-pack.json"), JSON.stringify({ ...pack, permissions }));
    const valid = await validateNodePack(dir);
    expect(valid).toMatchObject({ valid: true, checkedNodes: 1, checkedFixtures: 2, requestedPermissions: permissions, grantedPermissions: [] });
    expect(existsSync(marker)).toBe(false);
    const run = spawnSync(process.execPath, ["dist/cli/index.js", "pack", "validate", dir, "--json"], { encoding: "utf8" });
    expect(run.status, run.stderr).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual(valid);
    expect(existsSync(marker)).toBe(false);
    const bad = structuredClone(pack);
    bad.nodes[0].fixtures[0].expected.heading = "not uppercase";
    writeFileSync(join(dir, "nodereel-pack.json"), JSON.stringify(bad));
    const rejected = spawnSync(process.execPath, ["dist/cli/index.js", "pack", "validate", dir, "--json"], { encoding: "utf8" });
    expect(rejected.status).toBe(1);
    expect(JSON.parse(rejected.stdout).errors[0]).toContain("Fixture 1");
    expect(existsSync(marker)).toBe(false);
  });

  it("rejects invalid SemVer, permissions, collisions, executable fields, wrong port types and unbounded fixtures", async () => {
    const dir = temporary();
    const node = pack.nodes[0];
    for (const change of [
      { version: "v0.2" }, { version: "0.0.1-01" }, { permissions: ["shell"] }, { permissions: ["network", "network"] },
      { timeoutMs: 0 }, { timeoutMs: 6000 }, { license: "" }, { name: "../file" }, { main: "run.js" },
      { nodes: [node, node] }, { nodes: [{ ...node, type: "video.trim" }] }, { nodes: [{ ...node, fixtures: [] }] },
      { nodes: [{ ...node, operation: "eval" }] }, { nodes: [{ ...node, script: "index.js" }] },
      { nodes: [{ ...node, inputs: { title: "video" } }] }, { nodes: [{ ...node, outputs: { heading: "unknown" } }] },
      { nodes: [{ ...node, fixtures: [{ inputs: { title: 22 }, expected: { heading: "22" } }] }] },
    ]) {
      writeFileSync(join(dir, "nodereel-pack.json"), JSON.stringify({ ...pack, ...change }));
      expect((await validateNodePack(dir)).valid, JSON.stringify(change)).toBe(false);
    }
    writeFileSync(join(dir, "nodereel-pack.json"), " ".repeat(262145));
    expect((await validateNodePack(dir)).valid).toBe(false);
    if (process.platform !== "win32") {
      rmSync(join(dir, "nodereel-pack.json"));
      symlinkSync(join(example, "nodereel-pack.json"), join(dir, "nodereel-pack.json"));
      expect((await validateNodePack(dir)).valid).toBe(false);
    }
  });
});

describe("Run vs run", () => {
  it("compares frozen settings, cache status and bytes after reopening without exposing credentials", async () => {
    const dir = temporary();
    let workspace = new NodeReelWorkspace(dir);
    try {
      const workflow = structuredClone(LOCAL_DELIVERY_TEMPLATE);
      const first = await workspace.runWorkflow(workflow, { dryRun: true });
      workflow.nodes[1]!.params.endSec = 0.5;
      workflow.nodes[1]!.params.token = "private-token";
      const second = await workspace.runWorkflow(workflow, { dryRun: true });
      workflow.nodes[1]!.params.endSec = 9;
      workspace.close();
      workspace = new NodeReelWorkspace(dir);
      await workspace.init();
      const a = workspace.sqlite.getRun(first.id)!;
      const b = workspace.sqlite.getRun(second.id)!;
      const diff = compareRuns(a, b);
      expect(diff.parameters).toEqual([{ path: "trim.endSec", before: 1, after: 0.5 }]);
      expect(diff.nodes.find(n => n.id === "src")?.after?.cacheHit).toBe(true);
      expect(diff.nodes.find(n => n.id === "trim")).toMatchObject({ after: { cacheHit: false }, outputChanged: true });
      expect(diff.durationDeltaMs).toBe(b.durationMs - a.durationMs);
      expect(JSON.stringify(diff)).not.toContain("private-token");
      const older: RunRecord = { ...a, snapshot: undefined, nodeRuns: [] };
      expect(compareRuns(older, b)).toMatchObject({ snapshotsAvailable: false, parameters: [] });
      expect(compareRuns(older, b).nodes[0]!.before).toBeUndefined();
      expect(workspace.sqlite.listRunHeaders()).toHaveLength(2);
    } finally { workspace.close(); }
  });
});
