#!/usr/bin/env node
/**
 * Symlink-safe NodeReel CLI (`nodereel`).
 * Commands:
 *   nodereel studio [--port 4180] [--host 127.0.0.1] [--workspace .nodereel] [--static docs]
 *   nodereel run <workflow.json|templateId> [--batch rows.csv] [--variants variants.json] [--dry-run] [--from-node <id>] [--concurrency 4] [--workspace .nodereel] [--json]
 *   nodereel sweep <workflow.json|templateId> [--grid axes.json] [--axis k=v1,v2] [--schedule parallel|serial] [--concurrency 4] [--dry-run] [--svg out.svg] [--workspace .nodereel] [--json]
 *   nodereel profile <workflow.json|templateId|runId> [--dry-run] [--svg out.svg] [--workspace .nodereel] [--json]
 *   nodereel pack validate <dir> [--json]
 *   nodereel pack export <workflow.json|templateId> [--out file.nodereel.zip] [--sweep axes.json] [--asset file] [--include-provenance] [--run <runId>] [--json]
 *   nodereel pack verify <file.nodereel.zip> [--json]
 *   nodereel provenance <workflow.json|templateId|runId> [--run <runId>] [--dry-run] [--static] [--out provenance.json] [--workspace .nodereel] [--json]
 *   nodereel provenance verify <provenance.json> [--workflow <wf|id>] [--artifact <key=file>] [--json]
 *   nodereel validate <workflow.json|templateId> [--json]
 *   nodereel nodes [--category <cat>] [--json]
 *   nodereel cache stats|prune [--all] [--max-age-days <n>] [--max-bytes <n>] [--workspace .nodereel] [--json]
 *   nodereel templates [--json] [--export <id> <out.json>]
 *   nodereel mcp [--workspace .nodereel]
 *   nodereel --version | -v
 *   nodereel --help | -h
 */

import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { BatchVariant, NodeCategoryId, WorkflowDocument } from "../types/graph.js";
import { validateWorkflow } from "../engine/dag.js";
import { sha256Hex } from "../engine/hash.js";
import { NodeReelWorkspace } from "../engine/node-runtime.js";
import {
  MAX_SINGLE_ASSET_BYTES,
  type WorkflowPackAssetInput,
  exportWorkflowPack,
  verifyWorkflowPack,
} from "../engine/pack-export.js";
import { profileRun, renderFlamegraphSvg } from "../engine/profiler.js";
import {
  buildProvenanceBundle,
  verifyProvenanceBundle,
} from "../engine/provenance.js";
import {
  type SweepAxis,
  type SweepConfig,
  parseAxisSpec,
  suggestSweepAxes,
} from "../engine/sweep.js";
import { startMcpStdioServer } from "../mcp/server.js";
import { getComfyWorkflowPreset } from "../engine/comfy-preflight.js";
import { NODE_REGISTRY, getNodesByCategory } from "../nodes/registry.js";
import { startStudioServer } from "../server/index.js";

export const CLI_VERSION = "0.7.0";

const HELP_TEXT = `NodeReel v${CLI_VERSION} — Local-First Multimodal Node Workflow OS

Usage:
  nodereel studio [options]                   Start Local Studio HTTP + SSE server (default :4180)
  nodereel run <workflow.json|id> [options]   Execute workflow DAG or CSV batch matrix
  nodereel sweep <workflow.json|id> [options] Run multi-dimensional parameter sweep with shared CAS
  nodereel profile <wf|id|runId> [options]    Profile DAG execution, critical path & SVG flamegraph
  nodereel provenance <wf|id|runId> [options] Export nodereel.provenance.v1 DAG lineage & compliance JSON
  nodereel provenance verify <file.json>      Verify provenance SHA-256 seal, AI license claims & artifacts
  nodereel validate <workflow.json|id>        Validate port types and detect graph cycles
  nodereel pack validate <dir> [--json]       Check a declarative node pack and its fixtures
  nodereel pack export <wf|id> [options]      Export self-contained .nodereel.zip workflow pack
  nodereel pack verify <file.nodereel.zip>    Verify SHA-256 checksums, provenance, safety & DAG of a pack
  nodereel nodes [--category <cat>] [--json]  List 46 nodes and execution capabilities
  nodereel cache stats [--json]               Inspect SHA-256 CAS cache analytics & $ saved
  nodereel cache prune [--all|--max-age-days N|--max-bytes N]
  nodereel templates [--export <id> <out>]    List or export 9 example workflows
  nodereel mcp [--workspace .nodereel]        Start 13-tool stdio MCP JSON-RPC 2.0 server
  nodereel --version                          Print version (${CLI_VERSION})
  nodereel --help                             Show this help message

Run / Sweep / Profile / Pack / Provenance Options:
  --batch <rows.csv>        Run CSV batch matrix fan-out
  --variants <file.json>    Optional JSON array of variant overrides
  --grid <axes.json>        JSON file or inline JSON defining sweep axes or SweepConfig
  --axis <k=v1,v2,...>      Repeatable sweep axis shorthand (e.g. --axis trim.endSec=0.6,1.0)
  --schedule <mode>         Sweep scheduling: parallel (default) or serial
  --svg <out.svg>           Write interactive SVG flamegraph to disk
  --out <file>              Output path for pack export (.nodereel.zip) or provenance (.json)
  --asset <file>            Repeatable small sample asset file to embed in .nodereel.zip
  --include-provenance      Embed deterministic nodereel.provenance.v1 (provenance.json) in .nodereel.zip
  --run <runId>             Bind provenance or pack export to a persisted SQLite run ID
  --static                  Compute static DAG provenance without executing nodes
  --workflow <wf|id>        Verify provenance against a specific workflow JSON or template ID
  --artifact <k=file>       Repeatable artifact byte check (e.g. --artifact save=master.mp4)
  --comfy-preset <id>       Use a built-in ComfyUI preset (default, ltx-2.5-multi-shot-av, ltx-2-4k-50fps-av, wan-2.6-local)
  --comfy-workflow <file>   Use a ComfyUI API graph or editor JSON in the bridge
  --comfy-inventory <file>  Compare against a saved object_info JSON offline
  --comfy-mode <mode>       offline (default), preflight or run
  --comfy-endpoint <url>    ComfyUI on local loopback (default http://127.0.0.1:8188)
  --dry-run                 Execute with deterministic fixtures (zero paid API calls)
  --from-node <nodeId>      Partial re-execution invalidating <nodeId> and downstream
  --concurrency <n>         Parallel worker pool limit (default: 4)
  --workspace <dir>         Workspace directory for SQLite + CAS (default: .nodereel)
  --json                    Machine-readable JSON output
`;

interface ParsedArgs {
  positional: string[];
  flags: Record<string, string | boolean>;
  multiFlags: Record<string, string[]>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const multiFlags: Record<string, string[]> = {};
  const pushMulti = (key: string, val: string) => {
    const list = multiFlags[key] ?? [];
    list.push(val);
    multiFlags[key] = list;
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq >= 0) {
        const key = token.slice(2, eq);
        const val = token.slice(eq + 1);
        flags[key] = val;
        pushMulti(key, val);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith("-")) {
          flags[key] = next;
          pushMulti(key, next);
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else if (token.startsWith("-") && token.length === 2) {
      flags[token.slice(1)] = true;
    } else {
      positional.push(token);
    }
  }
  return { positional, flags, multiFlags };
}

function loadSweepConfigInput(raw: string): SweepConfig {
  const trimmed = raw.trim();
  const parsed =
    trimmed.startsWith("[") || trimmed.startsWith("{")
      ? JSON.parse(trimmed)
      : JSON.parse(readFileSync(resolve(trimmed), "utf8"));
  if (Array.isArray(parsed)) {
    return { axes: parsed as SweepAxis[] };
  }
  if (parsed && typeof parsed === "object" && Array.isArray((parsed as SweepConfig).axes)) {
    return parsed as SweepConfig;
  }
  throw new Error("Sweep config must be an array of axes or an object with an `axes` array.");
}

function loadWorkflowInput(workspace: NodeReelWorkspace, target: string): WorkflowDocument {
  const abs = resolve(target);
  if (existsSync(abs)) {
    return JSON.parse(readFileSync(abs, "utf8")) as WorkflowDocument;
  }
  const tpl = workspace.getTemplate(target);
  if (tpl) return tpl;
  throw new Error(`Workflow file or template not found: ${target}`);
}

export async function runCli(argv: string[]): Promise<number> {
  const { positional, flags, multiFlags } = parseArgs(argv);
  const cmd = positional[0];

  if (flags.version || flags.v || cmd === "version") {
    process.stdout.write(`${CLI_VERSION}\n`);
    return 0;
  }

  if (!cmd || flags.help || flags.h || cmd === "help") {
    process.stdout.write(HELP_TEXT);
    return 0;
  }

  const workspaceDir = typeof flags.workspace === "string" ? flags.workspace : ".nodereel";
  const asJson = Boolean(flags.json);

  if (cmd === "provenance") {
    const sub = positional[1];
    if (sub === "verify") {
      const target = positional[2];
      if (!target) {
        process.stderr.write(
          "Usage: nodereel provenance verify <provenance.json> [--workflow <wf|id>] [--artifact <key=file>] [--json]\n"
        );
        return 1;
      }
      const rawText = readFileSync(resolve(target), "utf8");
      let wf: WorkflowDocument | undefined;
      if (typeof flags.workflow === "string") {
        const ws = new NodeReelWorkspace(workspaceDir);
        wf = loadWorkflowInput(ws, flags.workflow);
      }
      const artifactHashes: Record<string, string> = {};
      for (const spec of multiFlags.artifact ?? []) {
        const eq = spec.indexOf("=");
        if (eq <= 0) {
          throw new Error(`Invalid --artifact "${spec}". Expected key=filePath.`);
        }
        const key = spec.slice(0, eq).trim();
        const filePath = resolve(spec.slice(eq + 1).trim());
        artifactHashes[key] = sha256Hex(new Uint8Array(readFileSync(filePath)));
      }
      const report = verifyProvenanceBundle(rawText, {
        workflow: wf,
        artifactHashes: Object.keys(artifactHashes).length > 0 ? artifactHashes : undefined,
      });
      if (asJson) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      } else if (report.valid) {
        process.stdout.write(
          `VALID PROVENANCE: ${report.schema} · compliance=${String(report.complianceStatus).toUpperCase()} · ` +
            `${report.checkedArtifacts} artifacts · ${report.checkedAiNodes} AI nodes · sha256=${report.bundleSha256.slice(0, 16)}\n`
        );
      } else {
        process.stderr.write(`INVALID PROVENANCE:\n  ${report.errors.join("\n  ")}\n`);
      }
      return report.valid ? 0 : 1;
    }

    const target = positional[1];
    if (!target) {
      process.stderr.write(
        "Usage: nodereel provenance <workflow.json|templateId|runId> [--run <runId>] [--dry-run] [--static] [--out provenance.json] [--workspace .nodereel] [--json]\n"
      );
      return 1;
    }
    const workspace = new NodeReelWorkspace(workspaceDir);
    await workspace.init();
    try {
      let run =
        typeof flags.run === "string"
          ? workspace.sqlite.getRun(flags.run)
          : workspace.sqlite.getRun(target);
      let wf: WorkflowDocument | undefined;
      if (run) {
        wf =
          run.snapshot?.workflow ??
          workspace.sqlite.getWorkflow(run.workflowId) ??
          workspace.getTemplate(run.workflowId);
      }
      if (!wf) {
        wf = loadWorkflowInput(workspace, target);
      }
      if (!run && !flags.static) {
        const dryRun = flags["dry-run"] !== undefined ? Boolean(flags["dry-run"]) : false;
        const maxConcurrency =
          typeof flags.concurrency === "string" ? Math.max(1, Number(flags.concurrency) || 4) : 4;
        run = await workspace.runWorkflow(wf, { dryRun, maxConcurrency });
      }
      const bundle = buildProvenanceBundle({ workflow: wf, run: run ?? undefined });
      const verification = verifyProvenanceBundle(bundle, {
        workflow: wf,
        run: run ?? undefined,
      });
      if (!verification.valid) {
        process.stderr.write(`PROVENANCE SELF-CHECK FAILED: ${verification.errors.join("; ")}\n`);
        return 1;
      }
      let outPath: string | undefined;
      if (typeof flags.out === "string") {
        outPath = resolve(flags.out);
        writeFileSync(outPath, `${JSON.stringify(bundle, null, 2)}\n`, "utf8");
      }
      if (asJson) {
        process.stdout.write(`${JSON.stringify(bundle, null, 2)}\n`);
      } else {
        process.stdout.write(
          `PROVENANCE (${bundle.schema}) · ${bundle.workflow.name} (${bundle.workflow.id})\n` +
            `  Compliance : ${bundle.compliance.status.toUpperCase()} (${bundle.compliance.licenseTiers.join(", ")})\n` +
            `  Synthetic  : video=${bundle.summary.containsSyntheticVideo} audio=${bundle.summary.containsSyntheticAudio} image=${bundle.summary.containsSyntheticImage}\n` +
            `  Disclosure : Douyin=${bundle.platformDisclosures.douyin.required ? "REQUIRED" : "none"} · TikTok=${bundle.platformDisclosures.tiktok.required ? "REQUIRED" : "none"} · YouTube=${bundle.platformDisclosures.youtube.required ? "REQUIRED" : "none"}\n` +
            `  Bundle SHA : ${bundle.integrity.bundleSha256}\n`
        );
        if (outPath) process.stdout.write(`  Written -> ${outPath}\n`);
      }
      return 0;
    } finally {
      workspace.close();
    }
  }

  if (cmd === "pack") {
    const sub = positional[1];
    if (sub === "validate") {
      if (positional.length !== 3) {
        process.stderr.write("Usage: nodereel pack validate <dir> [--json]\n");
        return 1;
      }
      const { validateNodePack } = await import("../engine/pack-validator.js");
      const report = await validateNodePack(positional[2]!);
      if (asJson) process.stdout.write(JSON.stringify(report, null, 2) + "\n");
      else if (report.valid) process.stdout.write(`VALID: ${report.name}@${report.version} · ${report.checkedNodes} nodes · ${report.checkedFixtures} fixtures · no permissions granted\n`);
      else process.stderr.write(`INVALID: ${report.errors.join("\n")}\n`);
      return report.valid ? 0 : 1;
    }

    if (sub === "export") {
      const target = positional[2];
      if (!target) {
        process.stderr.write("Usage: nodereel pack export <workflow.json|templateId> [--out file.nodereel.zip] [--sweep axes.json] [--asset file] [--include-provenance] [--run <runId>] [--json]\n");
        return 1;
      }
      const workspace = new NodeReelWorkspace(workspaceDir);
      const includeProvenance = Boolean(flags["include-provenance"] || flags.provenance);
      let boundRun = undefined;
      if (typeof flags.run === "string") {
        await workspace.init();
        boundRun = workspace.sqlite.getRun(flags.run) ?? undefined;
        workspace.close();
        if (!boundRun) throw new Error(`Run "${flags.run}" not found in workspace.`);
      }
      const wf = loadWorkflowInput(workspace, target);
      const sweepArg = typeof flags.sweep === "string" ? flags.sweep : typeof flags.grid === "string" ? flags.grid : undefined;
      const sweep = sweepArg ? loadSweepConfigInput(sweepArg) : undefined;
      const assetFiles = multiFlags.asset ?? [];
      const assets: WorkflowPackAssetInput[] = [];
      for (const fileArg of assetFiles) {
        const abs = resolve(fileArg);
        const st = lstatSync(abs);
        if (!st.isFile() || st.isSymbolicLink()) {
          throw new Error(`Sample asset "${fileArg}" must be a regular file (symlinks rejected).`);
        }
        if (st.size > MAX_SINGLE_ASSET_BYTES) {
          throw new Error(`Sample asset "${fileArg}" exceeds ${MAX_SINGLE_ASSET_BYTES} bytes.`);
        }
        assets.push({
          path: `assets/${basename(abs)}`,
          content: new Uint8Array(readFileSync(abs)),
        });
      }
      const exported = exportWorkflowPack({
        workflow: wf,
        sweep,
        assets: assets.length > 0 ? assets : undefined,
        includeDefaultSamples: true,
        includeProvenance,
        run: boundRun,
      });
      const outPath = resolve(typeof flags.out === "string" ? flags.out : positional[3] ?? exported.filename);
      writeFileSync(outPath, exported.zipBytes);
      const summary = {
        outputPath: outPath,
        filename: exported.filename,
        packSha256: exported.packSha256,
        byteSize: exported.byteSize,
        entryCount: exported.entryCount,
        hasProvenance: Boolean(exported.provenance),
        ...(exported.provenance
          ? {
              provenanceSha256: exported.manifest.provenanceSha256,
              complianceStatus: exported.provenance.compliance.status,
            }
          : {}),
        manifest: exported.manifest,
      };
      if (asJson) {
        process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
      } else {
        process.stdout.write(
          `EXPORTED: ${outPath} (${exported.byteSize} bytes · ${exported.entryCount} entries${exported.provenance ? ` · provenance=${exported.provenance.compliance.status}` : ""})\n` +
            `  SHA-256: ${exported.packSha256}\n`
        );
      }
      return 0;
    }

    if (sub === "verify") {
      const target = positional[2];
      if (!target) {
        process.stderr.write("Usage: nodereel pack verify <file.nodereel.zip> [--json]\n");
        return 1;
      }
      const abs = resolve(target);
      const raw = new Uint8Array(readFileSync(abs));
      const report = verifyWorkflowPack(raw);
      const printable = {
        valid: report.valid,
        packSha256: report.packSha256,
        workflowId: report.workflow?.id,
        workflowName: report.workflow?.name,
        hasSweep: Boolean(report.sweep),
        sweepAxes: report.sweep?.axes.length ?? 0,
        hasProvenance: Boolean(report.provenance),
        ...(report.provenance
          ? {
              provenanceValid: report.provenanceVerification?.valid ?? false,
              complianceStatus: report.provenance.compliance.status,
              provenanceVerification: report.provenanceVerification,
            }
          : {}),
        assetCount: report.assets.length,
        assets: report.assets.map((a) => ({ path: a.path, byteSize: a.byteSize, sha256: a.sha256, mimeType: a.mimeType })),
        manifest: report.manifest,
        errors: report.errors,
        warnings: report.warnings,
      };
      if (asJson) {
        process.stdout.write(`${JSON.stringify(printable, null, 2)}\n`);
      } else if (report.valid) {
        process.stdout.write(
          `VALID PACK: ${report.workflow?.name} (${report.workflow?.id}) · ${report.manifest?.entries.length ?? 0} entries${report.provenance ? ` · provenance=${report.provenance.compliance.status}` : ""} · sha256=${report.packSha256.slice(0, 16)}\n`
        );
      } else {
        process.stderr.write(`INVALID PACK:\n  ${report.errors.join("\n  ")}\n`);
      }
      return report.valid ? 0 : 1;
    }

    process.stderr.write("Usage: nodereel pack <validate|export|verify> ...\n");
    return 1;
  }

  if (cmd === "sweep") {
    const target = positional[1];
    if (!target) {
      process.stderr.write("Usage: nodereel sweep <workflow.json|templateId> [--grid axes.json | --axis k=v1,v2] [--schedule parallel|serial] [--dry-run] [--svg out.svg] [--json]\n");
      return 1;
    }
    const workspace = new NodeReelWorkspace(workspaceDir);
    await workspace.init();
    try {
      const wf = loadWorkflowInput(workspace, target);
      const dryRun = flags["dry-run"] !== undefined ? Boolean(flags["dry-run"]) : false;
      const schedule = flags.schedule === "serial" ? "serial" : "parallel";
      const maxConcurrency =
        typeof flags.concurrency === "string" ? Math.max(1, Number(flags.concurrency) || 4) : 4;

      const gridRaw = typeof flags.grid === "string" ? flags.grid : typeof flags.axes === "string" ? flags.axes : undefined;
      const axisSpecs = multiFlags.axis ?? [];
      let config: SweepConfig;
      if (gridRaw) {
        config = loadSweepConfigInput(gridRaw);
        config.schedule = flags.schedule ? schedule : config.schedule ?? "parallel";
        config.maxConcurrency = flags.concurrency ? maxConcurrency : config.maxConcurrency ?? 4;
      } else if (axisSpecs.length > 0) {
        config = {
          axes: axisSpecs.map((spec) => parseAxisSpec(spec)),
          schedule,
          maxConcurrency,
        };
      } else {
        config = {
          axes: suggestSweepAxes(wf),
          schedule,
          maxConcurrency,
        };
      }

      const result = await workspace.runSweep(wf, config, { dryRun });
      let svgPath: string | undefined;
      if (typeof flags.svg === "string") {
        svgPath = resolve(flags.svg);
        writeFileSync(svgPath, renderFlamegraphSvg(result.profile), "utf8");
      }

      if (asJson) {
        process.stdout.write(
          `${JSON.stringify({ ...result, ...(svgPath ? { svgPath } : {}) }, null, 2)}\n`
        );
      } else {
        process.stdout.write(
          `Sweep ${result.id} [${result.status}] ${result.completedCombinations}/${result.totalCombinations} variants (${result.schedule}) · ` +
            `wall=${result.wallDurationMs}ms · CAS hit=${(result.overallCacheHitRate * 100).toFixed(1)}% (${result.totalCacheHits}H/${result.totalCacheMisses}M)\n`
        );
        for (const cell of result.cells) {
          process.stdout.write(
            `  - ${cell.cellId.padEnd(8)} [${cell.status}] ${cell.label} · ${cell.durationMs}ms · ` +
              `CAS ${(cell.cacheHitRate * 100).toFixed(0)}% (${cell.cacheHits}H/${cell.cacheMisses}M) · hash=${cell.outputHash.slice(0, 12)}\n`
          );
        }
        if (svgPath) process.stdout.write(`  Flamegraph SVG -> ${svgPath}\n`);
      }
      return result.status === "completed" ? 0 : 1;
    } finally {
      workspace.close();
    }
  }

  if (cmd === "profile") {
    const target = positional[1];
    if (!target) {
      process.stderr.write("Usage: nodereel profile <workflow.json|templateId|runId> [--dry-run] [--svg out.svg] [--json]\n");
      return 1;
    }
    const workspace = new NodeReelWorkspace(workspaceDir);
    await workspace.init();
    try {
      let run = workspace.sqlite.getRun(target);
      let wf: WorkflowDocument | undefined;
      if (!run) {
        wf = loadWorkflowInput(workspace, target);
        const dryRun = flags["dry-run"] !== undefined ? Boolean(flags["dry-run"]) : false;
        const maxConcurrency =
          typeof flags.concurrency === "string" ? Math.max(1, Number(flags.concurrency) || 4) : 4;
        run = await workspace.runWorkflow(wf, { dryRun, maxConcurrency });
      }
      const prof = profileRun(run, wf);
      let svgPath: string | undefined;
      if (typeof flags.svg === "string") {
        svgPath = resolve(flags.svg);
        writeFileSync(svgPath, renderFlamegraphSvg(prof), "utf8");
      }
      if (asJson) {
        process.stdout.write(
          `${JSON.stringify({ profile: prof, ...(svgPath ? { svgPath } : {}) }, null, 2)}\n`
        );
      } else {
        process.stdout.write(
          `Profile ${prof.runId} [${prof.status}] ${prof.workflowName} · wall=${prof.wallDurationMs}ms · ` +
            `CAS=${(prof.cacheHitRate * 100).toFixed(1)}% (${prof.cacheHits}H/${prof.cacheMisses}M) · ` +
            `critical=${prof.criticalPathDurationMs}ms (${prof.criticalPath.join(" -> ") || "—"})\n`
        );
        for (const span of prof.spans) {
          const badge = span.cacheHit ? "CAS HIT" : span.isCritical ? "CRIT" : "RUN";
          process.stdout.write(
            `  - [L${span.lane}] ${span.nodeId.padEnd(20)} ${badge.padEnd(8)} ${String(span.startMs).padStart(6)}ms..${String(span.endMs).padEnd(6)}ms (${span.durationMs}ms)\n`
          );
        }
        if (svgPath) process.stdout.write(`  Flamegraph SVG -> ${svgPath}\n`);
      }
      return run.status === "completed" ? 0 : 1;
    } finally {
      workspace.close();
    }
  }

  if (cmd === "nodes") {
    const category = typeof flags.category === "string" ? (flags.category as NodeCategoryId) : undefined;
    const nodes = getNodesByCategory(category);
    if (asJson) {
      process.stdout.write(`${JSON.stringify({ count: nodes.length, nodes }, null, 2)}\n`);
    } else {
      process.stdout.write(`NodeReel Nodes (${nodes.length})\n`);
      for (const n of nodes) {
        const costTag = n.capability === "media" ? "FFmpeg" : n.capability === "byok" ? "BYOK" : n.capability ?? "local";
        process.stdout.write(`  ${n.type.padEnd(28)} [${n.category.padEnd(11)}] ${costTag.padEnd(7)} ${n.labelEn}\n`);
      }
    }
    return 0;
  }

  if (cmd === "templates") {
    const workspace = new NodeReelWorkspace(workspaceDir);
    const templates = workspace.listTemplates();
    if (typeof flags.export === "string") {
      const tpl = workspace.getTemplate(flags.export);
      if (!tpl) {
        process.stderr.write(`Error: template "${flags.export}" not found.\n`);
        return 1;
      }
      const outPath = resolve(positional[1] ?? `${tpl.id}.nodereel.json`);
      writeFileSync(outPath, JSON.stringify(tpl, null, 2), "utf8");
      process.stdout.write(
        asJson ? `${JSON.stringify({ exported: outPath, id: tpl.id })}\n` : `Exported ${tpl.id} -> ${outPath}\n`
      );
      return 0;
    }
    if (asJson) {
      process.stdout.write(`${JSON.stringify({ count: templates.length, templates }, null, 2)}\n`);
    } else {
      process.stdout.write(`Built-in Templates (${templates.length})\n`);
      for (const t of templates) {
        process.stdout.write(`  ${t.id.padEnd(30)} (${t.nodes.length} nodes) ${t.name}\n`);
      }
    }
    return 0;
  }

  if (cmd === "validate") {
    const target = positional[1];
    if (!target) {
      process.stderr.write("Usage: nodereel validate <workflow.json|templateId> [--json]\n");
      return 1;
    }
    const workspace = new NodeReelWorkspace(workspaceDir);
    const wf = loadWorkflowInput(workspace, target);
    const result = validateWorkflow(wf, NODE_REGISTRY);
    if (asJson) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else if (result.valid) {
      process.stdout.write(
        `VALID: "${wf.name}" (${wf.nodes.length} nodes, ${wf.edges.length} wires, ${result.layers.length} topological layers)\n`
      );
      for (const issue of result.issues) {
        if (issue.severity === "warning") {
          process.stderr.write(`  [WARNING] ${issue.code}: ${issue.message}\n`);
        }
      }
    } else {
      process.stderr.write(`INVALID: "${wf.name}"\n`);
      for (const issue of result.issues) {
        process.stderr.write(`  [${issue.severity.toUpperCase()}] ${issue.code}: ${issue.message}\n`);
      }
    }
    return result.valid ? 0 : 1;
  }

  if (cmd === "run") {
    const target = positional[1];
    if (!target) {
      process.stderr.write("Usage: nodereel run <workflow.json|templateId> [--batch rows.csv] [--dry-run] [--json]\n");
      return 1;
    }
    const workspace = new NodeReelWorkspace(workspaceDir);
    await workspace.init();
    try {
      const wf = loadWorkflowInput(workspace, target);
      if (["comfy-preset", "comfy-workflow", "comfy-inventory", "comfy-endpoint", "comfy-mode"].some(k => k in flags)) {
        const bridge = wf.nodes.find(node => node.type === "comfyui.validate_and_run");
        if (!bridge) throw new Error("Choose a workflow with a ComfyUI bridge.");
        if ("comfy-preset" in flags) {
          const presetVal = flags["comfy-preset"];
          if (typeof presetVal !== "string" || !presetVal.trim()) throw new Error("Supply a value for --comfy-preset.");
          const preset = getComfyWorkflowPreset(presetVal.trim());
          if (!preset) throw new Error(`Unknown ComfyUI preset "${presetVal}". Choose default, ltx-2.5-multi-shot-av, ltx-2-4k-50fps-av, or wan-2.6-local.`);
          bridge.params.preset = preset.id;
          if (!("comfy-workflow" in flags)) bridge.params.workflow = structuredClone(preset.prompt);
        }
        for (const [key, name] of [["comfy-workflow", "workflow"], ["comfy-inventory", "objectInfo"], ["comfy-endpoint", "endpoint"], ["comfy-mode", "mode"]] as const) {
          const value = flags[key];
          if (value === undefined) continue;
          if (typeof value !== "string" || !value.trim()) throw new Error(`Supply a value for --${key}.`);
          bridge.params[name] = name === "workflow" || name === "objectInfo" ? JSON.parse(readFileSync(resolve(value), "utf8")) : value;
        }
      }
      const dryRun = flags["dry-run"] !== undefined ? Boolean(flags["dry-run"]) : false;
      const maxConcurrency =
        typeof flags.concurrency === "string" ? Math.max(1, Number(flags.concurrency) || 4) : 4;
      const fromNodeId = typeof flags["from-node"] === "string" ? flags["from-node"] : undefined;

      if (typeof flags.batch === "string") {
        const csvPath = resolve(flags.batch);
        const csv = readFileSync(csvPath, "utf8");
        let variants: BatchVariant[] | undefined;
        if (typeof flags.variants === "string") {
          variants = JSON.parse(readFileSync(resolve(flags.variants), "utf8")) as BatchVariant[];
        }
        const batch = await workspace.runBatch(wf, {
          csv,
          variants,
          dryRun,
          maxConcurrency,
        });
        if (asJson) {
          process.stdout.write(`${JSON.stringify(batch, null, 2)}\n`);
        } else {
          process.stdout.write(
            `Batch ${batch.id} [${batch.status}] ${batch.completedJobs}/${batch.totalJobs} jobs · ` +
              `CAS hits=${batch.cacheHits} misses=${batch.cacheMisses} · cost=$${batch.costUsd.toFixed(4)} saved=$${batch.costSavedUsd.toFixed(4)}\n`
          );
        }
        return batch.status === "completed" ? 0 : 1;
      }

      const run = await workspace.runWorkflow(wf, {
        dryRun,
        fromNodeId,
        maxConcurrency,
      });
      if (asJson) {
        process.stdout.write(`${JSON.stringify(run, null, 2)}\n`);
      } else {
        process.stdout.write(
          `Run ${run.id} [${run.status}] ${run.workflowName} · ${run.durationMs}ms · ` +
            `hits=${run.cacheHits} misses=${run.cacheMisses} · cost=$${run.costUsd.toFixed(4)} saved=$${run.costSavedUsd.toFixed(4)}\n`
        );
        for (const nr of run.nodeRuns) {
          const tag = `${nr.status.toUpperCase()} [${nr.executionMode}, ${nr.verified ? "verified" : "unverified"}] ${nr.durationMs}ms`;
          process.stdout.write(`  - ${nr.nodeId.padEnd(20)} ${nr.nodeType.padEnd(26)} ${tag}${nr.error ? " · " + nr.error : ""}\n`);
          if (nr.nodeType === "comfyui.validate_and_run" && nr.outputs?.report?.text) {
            process.stdout.write(nr.outputs.report.text + "\n");
          }
          for (const asset of Object.values(nr.outputs ?? {})) {
            if (asset.filePath && asset.fileSha256) process.stdout.write(`    ${asset.filePath}  sha256=${asset.fileSha256}\n`);
          }
        }
      }
      return run.status === "completed" ? 0 : 1;
    } finally {
      workspace.close();
    }
  }

  if (cmd === "cache") {
    const sub = positional[1] ?? "stats";
    const workspace = new NodeReelWorkspace(workspaceDir);
    await workspace.init();
    try {
      if (sub === "stats") {
        const stats = await workspace.getCacheStats();
        if (asJson) {
          process.stdout.write(`${JSON.stringify(stats, null, 2)}\n`);
        } else {
          process.stdout.write(
            `CAS Cache Stats (${workspace.cas.casDir})\n` +
              `  Artifacts : ${stats.totalArtifacts}\n` +
              `  Size      : ${(stats.totalBytes / 1024).toFixed(1)} KB\n` +
              `  Hits/Miss : ${stats.totalHits} / ${stats.totalMisses} (${(stats.hitRate * 100).toFixed(1)}% hit rate)\n` +
              `  USD Saved : $${stats.cumulativeCostSavedUsd.toFixed(4)}\n`
          );
        }
        return 0;
      }
      if (sub === "prune") {
        const clearAll = Boolean(flags.all);
        const maxAgeDays =
          typeof flags["max-age-days"] === "string" ? Number(flags["max-age-days"]) : undefined;
        const maxBytes =
          typeof flags["max-bytes"] === "string" ? Number(flags["max-bytes"]) : undefined;
        const result = await workspace.pruneCache({
          clearAll: clearAll || (maxAgeDays === undefined && maxBytes === undefined),
          maxAgeDays,
          maxBytes,
        });
        if (asJson) {
          process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        } else {
          process.stdout.write(
            `Pruned ${result.removedCount} artifacts (freed ${(result.freedBytes / 1024).toFixed(1)} KB). Remaining: ${result.remainingArtifacts}.\n`
          );
        }
        return 0;
      }
      process.stderr.write(`Unknown cache subcommand "${sub}". Use "stats" or "prune".\n`);
      return 1;
    } finally {
      workspace.close();
    }
  }

  if (cmd === "studio") {
    const port = typeof flags.port === "string" ? Number(flags.port) || 4180 : 4180;
    const host = typeof flags.host === "string" ? flags.host : "127.0.0.1";
    const staticDir = typeof flags.static === "string" ? resolve(flags.static) : undefined;
    const srv = await startStudioServer({ port, host, workspaceDir, staticDir });
    process.stdout.write(`NodeReel Studio v${CLI_VERSION} listening at ${srv.url}\n`);
    process.stdout.write(`Workspace: ${srv.workspace.workspaceDir}\n`);
    await new Promise<void>((resolveStop) => {
      const stop = async () => {
        await srv.close();
        resolveStop();
      };
      process.once("SIGINT", () => void stop());
      process.once("SIGTERM", () => void stop());
    });
    return 0;
  }

  if (cmd === "mcp") {
    await startMcpStdioServer(workspaceDir);
    return 0;
  }

  process.stderr.write(`Unknown command "${cmd}". Run "nodereel --help" for usage.\n`);
  return 1;
}

function isDirectCliInvocation(): boolean {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

if (isDirectCliInvocation()) {
  runCli(process.argv.slice(2))
    .then((code) => {
      if (code !== 0) process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(`Fatal error: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    });
}
