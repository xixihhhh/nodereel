import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  autoLayoutWorkflow,
  canConnectPorts,
  canonicalStringify,
  collectDownstream,
  collectUpstream,
  computeCasKey,
  detectCyclesAndSchedule,
  expandSubgraphs,
  NODE_REGISTRY,
  sha256Hex,
  topologicalLayers,
  validateWorkflow,
  type WorkflowDocument,
} from "../../src/browser-engine.js";

describe("Hash & CAS Key Determinism", () => {
  it("matches Node crypto SHA-256 byte-for-byte across ASCII, UTF-8, and multi-block strings", () => {
    const samples = [
      "",
      "nodereel",
      "小加同学 / NodeReel 本地多模态工作流 🎬",
      "a".repeat(55),
      "b".repeat(56),
      "c".repeat(64),
      "d".repeat(512),
    ];
    for (const s of samples) {
      const expected = createHash("sha256").update(s, "utf8").digest("hex");
      expect(sha256Hex(s)).toBe(expected);
    }
  });

  it("canonicalStringify produces identical keys regardless of object property order", () => {
    const a = canonicalStringify({ z: 1, a: { c: 3, b: [2, { y: true, x: false }] } });
    const b = canonicalStringify({ a: { b: [2, { x: false, y: true }], c: 3 }, z: 1 });
    expect(a).toBe(b);

    const k1 = computeCasKey({
      nodeType: "video.trim",
      nodeVersion: "1.0.0",
      normalizedParams: { endSec: 8, startSec: 0 },
      upstreamArtifactHashes: { video: "abc123" },
    });
    const k2 = computeCasKey({
      nodeType: "video.trim",
      nodeVersion: "1.0.0",
      normalizedParams: { startSec: 0, endSec: 8 },
      upstreamArtifactHashes: { video: "abc123" },
    });
    expect(k1).toBe(k2);
    expect(k1).toHaveLength(64);
  });
});

describe("Typed Port Compatibility Matrix", () => {
  it("allows exact matches, wildcard any, and defined lossless coercions", () => {
    expect(canConnectPorts("video", "video")).toBe(true);
    expect(canConnectPorts("audio", "audio")).toBe(true);
    expect(canConnectPorts("image", "any")).toBe(true);
    expect(canConnectPorts("any", "subtitle")).toBe(true);
    expect(canConnectPorts("table", "json")).toBe(true);
    expect(canConnectPorts("timeline", "json")).toBe(true);
    expect(canConnectPorts("subtitle", "text")).toBe(true);
    expect(canConnectPorts("text", "subtitle")).toBe(true);
  });

  it("strictly rejects incompatible multimodal port connections", () => {
    expect(canConnectPorts("audio", "image")).toBe(false);
    expect(canConnectPorts("video", "audio")).toBe(false);
    expect(canConnectPorts("text", "video")).toBe(false);
    expect(canConnectPorts("image", "audio")).toBe(false);
    expect(canConnectPorts("video", "subtitle")).toBe(false);
  });
});

describe("DAG Compiler: Layers, Cycles, Slicing, Subgraphs & Auto-Layout", () => {
  const diamondWorkflow: WorkflowDocument = {
    id: "diamond",
    name: "Diamond DAG",
    description: "Parallel diamond",
    version: "1.0.0",
    schemaVersion: "1.0",
    nodes: [
      { id: "n1", type: "input.text", position: { x: 0, y: 0 }, params: { text: "hi" } },
      { id: "n2", type: "prompt.expand", position: { x: 0, y: 0 }, params: {} },
      { id: "n3", type: "llm.prompt", position: { x: 0, y: 0 }, params: {} },
      { id: "n4", type: "flow.merge", position: { x: 0, y: 0 }, params: {} },
    ],
    edges: [
      { id: "e1", source: "n1", sourcePort: "text", target: "n2", targetPort: "brief" },
      { id: "e2", source: "n1", sourcePort: "text", target: "n3", targetPort: "prompt" },
      { id: "e3", source: "n2", sourcePort: "prompt", target: "n4", targetPort: "inA" },
      { id: "e4", source: "n3", sourcePort: "text", target: "n4", targetPort: "inB" },
    ],
  };

  it("schedules parallel sibling nodes in the same topological layer", () => {
    const layers = topologicalLayers(diamondWorkflow);
    expect(layers).toEqual([["n1"], ["n2", "n3"], ["n4"]]);
  });

  it("detects cycles with Kahn + DFS exact cycle path reporting", () => {
    const cyclic: WorkflowDocument = {
      ...diamondWorkflow,
      edges: [
        ...diamondWorkflow.edges,
        { id: "back", source: "n4", sourcePort: "out", target: "n2", targetPort: "brief" },
      ],
    };
    const res = detectCyclesAndSchedule(cyclic);
    expect(res.hasCycle).toBe(true);
    expect(res.cyclePath.length).toBeGreaterThanOrEqual(3);
    expect(res.cyclePath[0]).toBe(res.cyclePath[res.cyclePath.length - 1]);

    const validation = validateWorkflow(cyclic, NODE_REGISTRY);
    expect(validation.valid).toBe(false);
    expect(validation.issues.some((i) => i.code === "CYCLE_DETECTED")).toBe(true);
  });

  it("rejects incompatible port types and unknown nodes during validation", () => {
    const invalid: WorkflowDocument = {
      id: "bad-wires",
      name: "Bad Wires",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        { id: "t", type: "input.text", position: { x: 0, y: 0 }, params: { text: "hello" } },
        { id: "v", type: "video.trim", position: { x: 300, y: 0 }, params: {} },
      ],
      edges: [{ id: "bad", source: "t", sourcePort: "text", target: "v", targetPort: "video" }],
    };
    const res = validateWorkflow(invalid, NODE_REGISTRY);
    expect(res.valid).toBe(false);
    expect(res.issues.some((i) => i.code === "INCOMPATIBLE_PORT_TYPES")).toBe(true);
  });

  it("slices upstream and downstream subgraphs accurately for partial re-execution", () => {
    expect([...collectDownstream(diamondWorkflow, "n2")].sort()).toEqual(["n2", "n4"]);
    expect([...collectUpstream(diamondWorkflow, ["n3"])].sort()).toEqual(["n1", "n3"]);
  });

  it("expands flow.subgraph nodes into a flat namespaced DAG", () => {
    const sub: WorkflowDocument = {
      id: "sub_polish",
      name: "Sub Polish",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        { id: "s1", type: "prompt.expand", position: { x: 0, y: 0 }, params: {} },
        { id: "s2", type: "llm.prompt", position: { x: 200, y: 0 }, params: {} },
      ],
      edges: [{ id: "se1", source: "s1", sourcePort: "prompt", target: "s2", targetPort: "prompt" }],
    };
    const parent: WorkflowDocument = {
      id: "parent",
      name: "Parent",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        { id: "in1", type: "input.text", position: { x: 0, y: 0 }, params: { text: "seed" } },
        {
          id: "sg1",
          type: "flow.subgraph",
          position: { x: 300, y: 0 },
          params: { subgraphId: "sub_polish", entryPort: "brief", exitPort: "text" },
        },
        { id: "out1", type: "output.save_asset", position: { x: 600, y: 0 }, params: { filename: "out.txt" } },
      ],
      edges: [
        { id: "pe1", source: "in1", sourcePort: "text", target: "sg1", targetPort: "in" },
        { id: "pe2", source: "sg1", sourcePort: "out", target: "out1", targetPort: "asset" },
      ],
    };

    const expanded = expandSubgraphs(parent, { sub_polish: sub });
    expect(expanded.nodes.map((n) => n.id)).toEqual(["in1", "sg1__s1", "sg1__s2", "out1"]);
    const val = validateWorkflow(expanded, NODE_REGISTRY);
    expect(val.valid).toBe(true);
  });

  it("autoLayoutWorkflow assigns progressive x columns per topological layer", () => {
    const laidOut = autoLayoutWorkflow(diamondWorkflow);
    const byId = new Map(laidOut.nodes.map((n) => [n.id, n.position]));
    expect(byId.get("n1")!.x).toBeLessThan(byId.get("n2")!.x);
    expect(byId.get("n2")!.x).toBe(byId.get("n3")!.x);
    expect(byId.get("n2")!.y).not.toBe(byId.get("n3")!.y);
    expect(byId.get("n2")!.x).toBeLessThan(byId.get("n4")!.x);
  });

  it("browser-engine.ts and all its transitive imports have ZERO node:* or sql.js imports", () => {
    const visited = new Set<string>();
    const violations: string[] = [];

    function walk(tsPath: string) {
      const abs = resolve(tsPath);
      if (visited.has(abs)) return;
      visited.add(abs);
      const src = readFileSync(abs, "utf8");
      const importRegex = /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
      let match: RegExpExecArray | null;
      while ((match = importRegex.exec(src)) !== null) {
        const spec = match[1]!;
        if (spec.startsWith("node:") || spec === "sql.js") {
          violations.push(`${abs} -> ${spec}`);
        } else if (spec.startsWith(".")) {
          const next = resolve(dirname(abs), spec.replace(/\.js$/, ".ts"));
          walk(next);
        }
      }
    }

    walk(resolve("src/browser-engine.ts"));
    expect(visited.size).toBeGreaterThanOrEqual(8);
    expect(violations).toEqual([]);
  });
});
