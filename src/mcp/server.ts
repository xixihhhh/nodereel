/**
 * Zero-dependency Stdio JSON-RPC 2.0 MCP Server (`nodereel mcp`).
 * Exposes 13 composable workflow tools for AI coding & video agents (Claude Code, Codex, Cursor, OpenClaw):
 *   1. list_nodes
 *   2. list_templates
 *   3. validate_workflow
 *   4. run_workflow
 *   5. run_batch_matrix
 *   6. get_run_history
 *   7. get_cache_stats
 *   8. prune_cache
 *   9. export_shot_manifest
 *  10. export_fcpxml
 *  11. run_parameter_sweep
 *  12. export_workflow_pack
 *  13. export_provenance_bundle
 */

import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { BatchVariant, NodeCategoryId, WorkflowDocument } from "../types/graph.js";
import { validateWorkflow } from "../engine/dag.js";
import { NodeReelWorkspace } from "../engine/node-runtime.js";
import {
  MAX_SINGLE_ASSET_BYTES,
  type WorkflowPackAssetInput,
  exportWorkflowPack,
  verifyWorkflowPack,
} from "../engine/pack-export.js";
import { renderFlamegraphSvg } from "../engine/profiler.js";
import {
  buildProvenanceBundle,
  verifyProvenanceBundle,
} from "../engine/provenance.js";
import { type SweepAxis, type SweepConfig, suggestSweepAxes } from "../engine/sweep.js";
import { type UnifiedShotManifestV1, buildFcpxmlV110 } from "../nodes/ecosystem-nodes.js";
import { NODE_REGISTRY, getNodesByCategory } from "../nodes/registry.js";

export const MCP_PROTOCOL_VERSION = "2024-11-05";
export const MCP_SERVER_NAME = "nodereel";
export const MCP_SERVER_VERSION = "0.7.1";

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export interface McpToolAnnotations {
  title: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  annotations: McpToolAnnotations;
  inputSchema: Record<string, unknown>;
}

export const NODEREEL_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: "list_nodes",
    description:
      "List all 46 NodeReel nodes with execution capabilities, typed input/output ports, parameter schemas, estimated USD cost, and optional category filter (input, ai, video, audio_image, data_flow, ecosystem, output).",
    annotations: {
      title: "List Workflow Nodes",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        category: { type: "string", description: "Optional category filter." },
      },
    },
  },
  {
    name: "list_templates",
    description:
      "List all 9 built-in NodeReel workflow templates (Local Delivery, Podcast Chapter Cut, Social Multi-Aspect Pack, ComfyUI Workflow Bridge, AI Short-Drama, E-Commerce Batch Ads, Podcast-to-Vertical-Reels, Multilingual Dub & Burn-In, A/B Thumbnail & Cover Factory).",
    annotations: {
      title: "List Workflow Templates",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        includeGraph: { type: "boolean", description: "Include full nodes/edges JSON (default false)." },
      },
    },
  },
  {
    name: "validate_workflow",
    description:
      "Validate a NodeReel workflow JSON (from inline object, file path, or templateId) for port type compatibility, missing ports, DAG cycles with exact cycle paths, and retired AI model preflight warnings (such as OpenAI Sora API shutdown).",
    annotations: {
      title: "Validate Workflow DAG",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        workflow: { type: "object", description: "Inline WorkflowDocument object." },
        workflowPath: { type: "string", description: "Path to a .nodereel.json workflow file." },
        templateId: { type: "string", description: "Built-in template ID." },
      },
    },
  },
  {
    name: "run_workflow",
    description:
      "Execute a NodeReel workflow DAG with SHA-256 content-addressed caching (CAS), SQLite persistence, optional partial re-execution (`fromNodeId`), and dry-run fixture mode.",
    annotations: {
      title: "Run Workflow DAG",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      properties: {
        workflow: { type: "object", description: "Inline WorkflowDocument object." },
        workflowPath: { type: "string", description: "Path to .nodereel.json file." },
        templateId: { type: "string", description: "Built-in template ID (e.g., ai-short-drama)." },
        dryRun: { type: "boolean", description: "Run without paid API calls / external media (default true)." },
        fromNodeId: { type: "string", description: "Optional node ID to invalidate and re-execute downstream from." },
        maxConcurrency: { type: "number", description: "Parallel worker pool size (default 4)." },
      },
    },
  },
  {
    name: "run_batch_matrix",
    description:
      "Execute a CSV/JSON batch matrix fan-out (rows × variants) with shared CAS deduplication and resume-from-failure support.",
    annotations: {
      title: "Run Batch Matrix",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      properties: {
        workflow: { type: "object", description: "Inline WorkflowDocument object." },
        workflowPath: { type: "string", description: "Path to .nodereel.json file." },
        templateId: { type: "string", description: "Built-in template ID (e.g., ecommerce-batch-ads)." },
        csv: { type: "string", description: "Inline CSV table string." },
        csvPath: { type: "string", description: "Path to CSV file on disk." },
        rows: { type: "array", items: { type: "object" }, description: "JSON array of row objects." },
        variants: { type: "array", items: { type: "object" }, description: "Array of { id, label, overrides } variants." },
        resumeBatchId: { type: "string", description: "Optional previous batch ID to resume failed/unrun jobs." },
        dryRun: { type: "boolean", description: "Dry-run mode (default true)." },
      },
    },
  },
  {
    name: "get_run_history",
    description:
      "Retrieve recent workflow execution runs from the local SQLite workspace database with cache hit/miss counts, latency, and USD cost saved.",
    annotations: {
      title: "Get Run History",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Max runs to return (default 20)." },
        workflowId: { type: "string", description: "Optional workflowId filter." },
      },
    },
  },
  {
    name: "get_cache_stats",
    description:
      "Inspect SHA-256 Content-Addressed Storage (CAS) statistics: artifact count, bytes used, hit rate %, cumulative USD saved, and breakdown by node type.",
    annotations: {
      title: "Get CAS Cache Stats",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "prune_cache",
    description:
      "Prune local CAS cache entries by age (`maxAgeDays`), LRU byte budget (`maxBytes`), or wipe all (`clearAll: true`).",
    annotations: {
      title: "Prune CAS Cache",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        maxAgeDays: { type: "number", description: "Remove entries not accessed in the last N days." },
        maxBytes: { type: "number", description: "Evict LRU entries until cache fits within byte cap." },
        clearAll: { type: "boolean", description: "Clear all cached artifacts." },
      },
    },
  },
  {
    name: "export_shot_manifest",
    description:
      "Run or inspect a workflow and emit a canonical `shot-manifest.json` v1.0 interoperable with xixihhhh/cutbridge, hotclip, and clipforge.",
    annotations: {
      title: "Export Shot Manifest",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        workflow: { type: "object", description: "Inline WorkflowDocument." },
        workflowPath: { type: "string", description: "Path to .nodereel.json file." },
        templateId: { type: "string", description: "Template ID (default: ai-short-drama)." },
        outputPath: { type: "string", description: "Optional disk path to write shot-manifest.json." },
        dryRun: { type: "boolean", description: "Dry-run mode (default true)." },
      },
    },
  },
  {
    name: "export_fcpxml",
    description:
      "Compile a workflow timeline or shot-manifest v1.0 into DaVinci Resolve & Final Cut Pro compliant FCPXML v1.10.",
    annotations: {
      title: "Export FCPXML Timeline",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        workflow: { type: "object", description: "Inline WorkflowDocument." },
        workflowPath: { type: "string", description: "Path to .nodereel.json file." },
        templateId: { type: "string", description: "Template ID (default: ai-short-drama)." },
        projectTitle: { type: "string", description: "Sequence/Project name in FCPXML." },
        outputPath: { type: "string", description: "Optional disk path to write .fcpxml file." },
        dryRun: { type: "boolean", description: "Dry-run mode (default true)." },
      },
    },
  },
  {
    name: "run_parameter_sweep",
    description:
      "Expand a multi-dimensional parameter grid (Cartesian product across node params or prompt vars), schedule parallel or serial DAG executions sharing SHA-256 CAS cache so common upstream nodes run once, and return structured matrix metrics + critical-path flamegraph profile.",
    annotations: {
      title: "Run Parameter Sweep",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      properties: {
        workflow: { type: "object", description: "Inline WorkflowDocument object." },
        workflowPath: { type: "string", description: "Path to .nodereel.json workflow file." },
        templateId: { type: "string", description: "Built-in template ID (default: local-delivery)." },
        axes: {
          type: "array",
          description: "Array of { key, nodeId?, label?, values } sweep axes. Defaults to template-appropriate 2x2 axes.",
          items: {
            type: "object",
            properties: {
              key: { type: "string" },
              nodeId: { type: "string" },
              label: { type: "string" },
              values: { type: "array" },
            },
            required: ["key", "values"],
          },
        },
        schedule: { type: "string", enum: ["parallel", "serial"], description: "Scheduling strategy (default: parallel)." },
        maxConcurrency: { type: "number", description: "Max parallel combinations when schedule=parallel (default 4)." },
        dryRun: { type: "boolean", description: "Dry-run fixture mode (default true)." },
        includeFlamegraphSvg: { type: "boolean", description: "Include standalone SVG flamegraph markup in result (default false)." },
      },
    },
  },
  {
    name: "export_workflow_pack",
    description:
      "Package a workflow DAG, optional parameter sweep config, optional nodereel.provenance.v1 lineage proof (`includeProvenance: true`), small sample assets, and SHA-256 checksums into a deterministic, path-traversal-safe .nodereel.zip pack and verify it.",
    annotations: {
      title: "Export Workflow Pack",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        workflow: { type: "object", description: "Inline WorkflowDocument object." },
        workflowPath: { type: "string", description: "Path to .nodereel.json file." },
        templateId: { type: "string", description: "Built-in template ID (default: local-delivery)." },
        sweep: { type: "object", description: "Optional SweepConfig { axes, schedule?, maxConcurrency? }." },
        assets: {
          type: "array",
          description: "Optional small sample assets [{ path, content?, filePath?, mimeType? }].",
          items: {
            type: "object",
            properties: {
              path: { type: "string" },
              content: { type: "string" },
              filePath: { type: "string" },
              mimeType: { type: "string" },
            },
          },
        },
        includeDefaultSamples: { type: "boolean", description: "Auto-embed workflow sample CSV/SRT/README (default true)." },
        includeProvenance: { type: "boolean", description: "Embed verified nodereel.provenance.v1 (provenance.json) inside the .nodereel.zip pack (default false)." },
        runId: { type: "string", description: "Optional persisted SQLite run ID to bind into embedded provenance.json." },
        outputPath: { type: "string", description: "Optional disk path to write the .nodereel.zip archive." },
      },
    },
  },
  {
    name: "export_provenance_bundle",
    description:
      "Trace every artifact node through the workflow DAG and CAS run receipts to emit a deterministic, C2PA-compatible `nodereel.provenance.v1` JSON bundle (interoperable with CutBridge `verify-provenance`), including upstream SHA-256 inputs, AI model license tiers, synthetic audio/video flags, Douyin/TikTok/YouTube disclosure obligations, compliance status (green/amber/red), and cryptographic verification.",
    annotations: {
      title: "Export Provenance Bundle",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        workflow: { type: "object", description: "Inline WorkflowDocument object." },
        workflowPath: { type: "string", description: "Path to .nodereel.json file." },
        templateId: { type: "string", description: "Built-in template ID (default: local-delivery)." },
        runId: { type: "string", description: "Optional persisted SQLite run ID to inspect instead of executing." },
        dryRun: { type: "boolean", description: "Dry-run mode when executing a workflow to populate CAS hashes (default true)." },
        staticOnly: { type: "boolean", description: "Analyze workflow graph without running nodes (default false)." },
        outputPath: { type: "string", description: "Optional disk path to write provenance.json." },
      },
    },
  },
] as const;

function resolveWorkflowArg(
  workspace: NodeReelWorkspace,
  args: Record<string, unknown>,
  defaultTemplateId?: string
): WorkflowDocument {
  if (args.workflow && typeof args.workflow === "object") {
    return args.workflow as WorkflowDocument;
  }
  if (typeof args.workflowPath === "string" && args.workflowPath.trim()) {
    const abs = resolve(args.workflowPath);
    if (!existsSync(abs)) {
      throw new Error(`Workflow file not found: ${abs}`);
    }
    return JSON.parse(readFileSync(abs, "utf8")) as WorkflowDocument;
  }
  const tplId =
    typeof args.templateId === "string" && args.templateId.trim()
      ? args.templateId.trim()
      : defaultTemplateId;
  if (tplId) {
    const found = workspace.getTemplate(tplId) ?? workspace.sqlite.getWorkflow(tplId);
    if (!found) {
      throw new Error(`Template or workflow "${tplId}" not found.`);
    }
    return found;
  }
  throw new Error("Provide `workflow`, `workflowPath`, or `templateId`.");
}

function toolResult(
  payload: unknown,
  isError = false
): { content: Array<{ type: "text"; text: string }>; isError: boolean } {
  return {
    content: [
      {
        type: "text" as const,
        text: typeof payload === "string" ? payload : JSON.stringify(payload, null, 2),
      },
    ],
    isError,
  };
}

export async function executeMcpTool(
  workspace: NodeReelWorkspace,
  name: string,
  args: Record<string, unknown> = {}
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  await workspace.init();

  switch (name) {
    case "list_nodes": {
      const cat = typeof args.category === "string" ? (args.category as NodeCategoryId) : undefined;
      const nodes = getNodesByCategory(cat);
      return toolResult({ count: nodes.length, nodes });
    }

    case "list_templates": {
      const includeGraph = Boolean(args.includeGraph);
      const templates = workspace.listTemplates();
      return toolResult({
        count: templates.length,
        templates: includeGraph
          ? templates
          : templates.map((t) => ({
              id: t.id,
              name: t.name,
              nameZh: t.nameZh,
              description: t.description,
              nodeCount: t.nodes.length,
              edgeCount: t.edges.length,
              tags: t.tags ?? [],
            })),
      });
    }

    case "validate_workflow": {
      const wf = resolveWorkflowArg(workspace, args);
      const result = validateWorkflow(wf, NODE_REGISTRY);
      return toolResult(result);
    }

    case "run_workflow": {
      const wf = resolveWorkflowArg(workspace, args, "ai-short-drama");
      const run = await workspace.runWorkflow(wf, {
        dryRun: args.dryRun !== undefined ? Boolean(args.dryRun) : true,
        fromNodeId: typeof args.fromNodeId === "string" ? args.fromNodeId : undefined,
        maxConcurrency: typeof args.maxConcurrency === "number" ? args.maxConcurrency : 4,
      });
      return toolResult({
        runId: run.id,
        workflowId: run.workflowId,
        status: run.status,
        verified: run.verified,
        durationMs: run.durationMs,
        totalNodes: run.totalNodes,
        cacheHits: run.cacheHits,
        cacheMisses: run.cacheMisses,
        costUsd: run.costUsd,
        costSavedUsd: run.costSavedUsd,
        error: run.error,
        nodes: run.nodeRuns.map((n) => ({
          nodeId: n.nodeId,
          type: n.nodeType,
          status: n.status,
          executionMode: n.executionMode,
          verified: n.verified,
          error: n.error,
          files: Object.values(n.outputs ?? {}).filter((a) => a.filePath && a.fileSha256)
            .map((a) => ({ filePath: a.filePath, fileSha256: a.fileSha256, byteSize: a.byteSize })),
          cacheHit: n.cacheHit,
          durationMs: n.durationMs,
          costUsd: n.costUsd,
          costSavedUsd: n.costSavedUsd,
          summary: n.preview?.summary,
        })),
      });
    }

    case "run_batch_matrix": {
      const wf = resolveWorkflowArg(workspace, args, "ecommerce-batch-ads");
      let csv = typeof args.csv === "string" ? args.csv : undefined;
      if (!csv && typeof args.csvPath === "string" && args.csvPath.trim()) {
        csv = readFileSync(resolve(args.csvPath), "utf8");
      }
      const batch = await workspace.runBatch(wf, {
        csv,
        rows: Array.isArray(args.rows) ? (args.rows as Array<Record<string, unknown>>) : undefined,
        variants: Array.isArray(args.variants) ? (args.variants as BatchVariant[]) : undefined,
        resumeBatchId: typeof args.resumeBatchId === "string" ? args.resumeBatchId : undefined,
        dryRun: args.dryRun !== undefined ? Boolean(args.dryRun) : true,
      });
      return toolResult({
        batchId: batch.id,
        status: batch.status,
        totalJobs: batch.totalJobs,
        completedJobs: batch.completedJobs,
        failedJobs: batch.failedJobs,
        cacheHits: batch.cacheHits,
        cacheMisses: batch.cacheMisses,
        costUsd: batch.costUsd,
        costSavedUsd: batch.costSavedUsd,
        results: batch.results,
      });
    }

    case "get_run_history": {
      const limit = typeof args.limit === "number" ? args.limit : 20;
      const workflowId = typeof args.workflowId === "string" ? args.workflowId : undefined;
      const runs = workspace.sqlite.listRuns(limit, workflowId);
      return toolResult({
        count: runs.length,
        runs: runs.map((r) => ({
          id: r.id,
          workflowId: r.workflowId,
          workflowName: r.workflowName,
          status: r.status,
          verified: r.verified,
          startedAt: r.startedAt,
          durationMs: r.durationMs,
          cacheHits: r.cacheHits,
          cacheMisses: r.cacheMisses,
          costUsd: r.costUsd,
          costSavedUsd: r.costSavedUsd,
        })),
      });
    }

    case "get_cache_stats": {
      const stats = await workspace.getCacheStats();
      return toolResult(stats);
    }

    case "prune_cache": {
      const result = await workspace.pruneCache({
        clearAll: Boolean(args.clearAll),
        maxAgeDays: typeof args.maxAgeDays === "number" ? args.maxAgeDays : undefined,
        maxBytes: typeof args.maxBytes === "number" ? args.maxBytes : undefined,
      });
      return toolResult(result);
    }

    case "export_shot_manifest": {
      const wf = resolveWorkflowArg(workspace, args, "ai-short-drama");
      const run = await workspace.runWorkflow(wf, {
        dryRun: args.dryRun !== undefined ? Boolean(args.dryRun) : true,
      });
      const manifestNode = run.nodeRuns.find((n) => n.nodeType === "ecosystem.shot_manifest");
      const manifest = manifestNode?.outputs?.manifest?.data as UnifiedShotManifestV1 | undefined;
      if (!manifest || run.status !== "completed" || (!run.dryRun && !manifestNode?.verified)) {
        return toolResult(run.error ?? "No verified shot manifest was produced by this workflow.", true);
      }
      if (typeof args.outputPath === "string" && args.outputPath.trim()) {
        writeFileSync(resolve(args.outputPath), JSON.stringify(manifest, null, 2), "utf8");
      }
      return toolResult(manifest);
    }

    case "export_fcpxml": {
      const wf = resolveWorkflowArg(workspace, args, "ai-short-drama");
      const run = await workspace.runWorkflow(wf, {
        dryRun: args.dryRun !== undefined ? Boolean(args.dryRun) : true,
      });
      const fcpxmlNode = run.nodeRuns.find((n) => n.nodeType === "ecosystem.cutbridge_fcpxml");
      if (run.status !== "completed" || (!run.dryRun && fcpxmlNode && !fcpxmlNode.verified)) {
        return toolResult(run.error ?? "FCPXML export requires a verified timeline.", true);
      }
      let xml = fcpxmlNode?.outputs?.fcpxml?.text;
      if (!xml) {
        const manifestNode = run.nodeRuns.find((n) => n.nodeType === "ecosystem.shot_manifest");
        const manifest = manifestNode?.outputs?.manifest?.data as UnifiedShotManifestV1 | undefined;
        if (!manifest || (!run.dryRun && !manifestNode?.verified)) {
          return toolResult(run.error ?? "No verified shot manifest was produced by this workflow.", true);
        }
        xml = buildFcpxmlV110(
          manifest,
          typeof args.projectTitle === "string" ? args.projectTitle : wf.name
        );
      }
      if (typeof args.outputPath === "string" && args.outputPath.trim()) {
        writeFileSync(resolve(args.outputPath), xml, "utf8");
      }
      return toolResult(xml);
    }

    case "run_parameter_sweep": {
      const wf = resolveWorkflowArg(workspace, args, "local-delivery");
      const axes =
        Array.isArray(args.axes) && args.axes.length > 0
          ? (args.axes as SweepAxis[])
          : suggestSweepAxes(wf);
      const schedule = args.schedule === "serial" ? "serial" : "parallel";
      const maxConcurrency = typeof args.maxConcurrency === "number" ? args.maxConcurrency : 4;
      const dryRun = args.dryRun !== undefined ? Boolean(args.dryRun) : true;
      const sweep = await workspace.runSweep(
        wf,
        { axes, schedule, maxConcurrency },
        { dryRun }
      );
      const summary = {
        sweepId: sweep.id,
        workflowId: sweep.workflowId,
        workflowName: sweep.workflowName,
        status: sweep.status,
        schedule: sweep.schedule,
        totalCombinations: sweep.totalCombinations,
        completedCombinations: sweep.completedCombinations,
        failedCombinations: sweep.failedCombinations,
        wallDurationMs: sweep.wallDurationMs,
        totalCacheHits: sweep.totalCacheHits,
        totalCacheMisses: sweep.totalCacheMisses,
        overallCacheHitRate: sweep.overallCacheHitRate,
        costUsd: sweep.costUsd,
        costSavedUsd: sweep.costSavedUsd,
        nodeReuseSummary: sweep.nodeReuseSummary,
        criticalPath: sweep.profile.criticalPath,
        criticalPathDurationMs: sweep.profile.criticalPathDurationMs,
        cells: sweep.cells.map((c) => ({
          cellId: c.cellId,
          label: c.label,
          params: c.params,
          runId: c.runId,
          status: c.status,
          verified: c.verified,
          durationMs: c.durationMs,
          cacheHits: c.cacheHits,
          cacheMisses: c.cacheMisses,
          cacheHitRate: c.cacheHitRate,
          outputHash: c.outputHash,
          artifactHashes: c.artifactHashes,
          error: c.error,
        })),
        ...(args.includeFlamegraphSvg ? { flamegraphSvg: renderFlamegraphSvg(sweep.profile) } : {}),
      };
      return toolResult(summary, sweep.status !== "completed");
    }

    case "export_workflow_pack": {
      const wf = resolveWorkflowArg(workspace, args, "local-delivery");
      const sweep =
        args.sweep && typeof args.sweep === "object"
          ? (args.sweep as SweepConfig)
          : undefined;
      const rawAssets = Array.isArray(args.assets)
        ? (args.assets as Array<{ path?: string; content?: string; filePath?: string; mimeType?: string }>)
        : [];
      const assets: WorkflowPackAssetInput[] = [];
      for (const item of rawAssets) {
        if (typeof item.filePath === "string" && item.filePath.trim()) {
          const abs = resolve(item.filePath);
          const st = lstatSync(abs);
          if (!st.isFile() || st.isSymbolicLink()) {
            throw new Error(`Asset "${item.filePath}" must be a regular file.`);
          }
          if (st.size > MAX_SINGLE_ASSET_BYTES) {
            throw new Error(`Asset "${item.filePath}" exceeds ${MAX_SINGLE_ASSET_BYTES} bytes.`);
          }
          assets.push({
            path: item.path || `assets/${basename(abs)}`,
            content: new Uint8Array(readFileSync(abs)),
            mimeType: item.mimeType,
          });
        } else if (typeof item.path === "string" && typeof item.content === "string") {
          assets.push({
            path: item.path,
            content: item.content,
            mimeType: item.mimeType,
          });
        }
      }

      const boundRun =
        typeof args.runId === "string" && args.runId.trim()
          ? workspace.sqlite.getRun(args.runId.trim()) ?? undefined
          : undefined;
      if (typeof args.runId === "string" && args.runId.trim() && !boundRun) {
        throw new Error(`Run "${args.runId.trim()}" not found.`);
      }

      const exported = exportWorkflowPack({
        workflow: wf,
        sweep,
        assets: assets.length > 0 ? assets : undefined,
        includeDefaultSamples: args.includeDefaultSamples !== false,
        includeProvenance: Boolean(args.includeProvenance),
        run: boundRun,
      });
      const verified = verifyWorkflowPack(exported.zipBytes);
      const outPath =
        typeof args.outputPath === "string" && args.outputPath.trim()
          ? resolve(args.outputPath)
          : join(workspace.artifactWriter.outputsDir, exported.filename);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, exported.zipBytes);

      return toolResult({
        valid: verified.valid,
        outputPath: outPath,
        filename: exported.filename,
        packSha256: exported.packSha256,
        byteSize: exported.byteSize,
        entryCount: exported.entryCount,
        hasProvenance: Boolean(exported.provenance),
        ...(exported.provenance
          ? {
              complianceStatus: exported.provenance.compliance.status,
              provenanceVerification: verified.provenanceVerification,
            }
          : {}),
        manifest: exported.manifest,
        sha256Sums: exported.sha256Sums,
      }, !verified.valid);
    }

    case "export_provenance_bundle": {
      let run =
        typeof args.runId === "string" && args.runId.trim()
          ? workspace.sqlite.getRun(args.runId.trim()) ?? undefined
          : undefined;
      if (typeof args.runId === "string" && args.runId.trim() && !run) {
        throw new Error(`Run "${args.runId.trim()}" not found.`);
      }

      let wf: WorkflowDocument;
      if (run?.snapshot?.workflow) {
        wf = run.snapshot.workflow;
      } else {
        wf = resolveWorkflowArg(workspace, args, run?.workflowId ?? "local-delivery");
      }

      if (!run && !Boolean(args.staticOnly)) {
        run = await workspace.runWorkflow(wf, {
          dryRun: args.dryRun !== undefined ? Boolean(args.dryRun) : true,
        });
      }

      const provenance = buildProvenanceBundle({ workflow: wf, run });
      const verification = verifyProvenanceBundle(provenance, { workflow: wf, run });

      let outPath: string | undefined;
      if (typeof args.outputPath === "string" && args.outputPath.trim()) {
        outPath = resolve(args.outputPath);
        mkdirSync(dirname(outPath), { recursive: true });
        writeFileSync(outPath, `${JSON.stringify(provenance, null, 2)}\n`, "utf8");
      }

      return toolResult(
        {
          valid: verification.valid,
          ...(outPath ? { outputPath: outPath } : {}),
          provenance,
          verification,
        },
        !verification.valid
      );
    }

    default:
      return toolResult({ error: `Unknown MCP tool "${name}"` }, true);
  }
}

export async function handleMcpMessage(
  msg: JsonRpcRequest,
  workspace: NodeReelWorkspace
): Promise<JsonRpcResponse | null> {
  const id = msg.id ?? null;
  const method = msg.method ?? "";

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return null;
  }

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: {
          name: MCP_SERVER_NAME,
          version: MCP_SERVER_VERSION,
        },
      },
    };
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: NODEREEL_MCP_TOOLS },
    };
  }

  if (method === "tools/call") {
    const params = msg.params ?? {};
    const toolName = typeof params.name === "string" ? params.name : "";
    const toolArgs =
      params.arguments && typeof params.arguments === "object"
        ? (params.arguments as Record<string, unknown>)
        : {};
    try {
      const result = await executeMcpTool(workspace, toolName, toolArgs);
      return { jsonrpc: "2.0", id, result };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        jsonrpc: "2.0",
        id,
        result: toolResult({ error: message }, true),
      };
    }
  }

  if (id === null) return null;
  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

/**
 * Starts the stdio MCP JSON-RPC 2.0 server supporting BOTH newline-delimited JSON
 * AND Content-Length framed messages seamlessly.
 */
export async function startMcpStdioServer(workspaceDir = ".nodereel"): Promise<void> {
  const workspace = new NodeReelWorkspace(workspaceDir);
  await workspace.init();

  let buffer = Buffer.alloc(0);

  const respond = (response: JsonRpcResponse, framed: boolean) => {
    const payload = JSON.stringify(response);
    if (framed) {
      const bytes = Buffer.byteLength(payload, "utf8");
      process.stdout.write(`Content-Length: ${bytes}\r\n\r\n${payload}`);
    } else {
      process.stdout.write(`${payload}\n`);
    }
  };

  const processBuffer = async () => {
    while (buffer.length > 0) {
      // Check for Content-Length header framing
      const headerStr = buffer.subarray(0, Math.min(buffer.length, 64)).toString("utf8");
      if (/^Content-Length:\s*\d+/i.test(headerStr)) {
        const sepIdx = buffer.indexOf("\r\n\r\n");
        if (sepIdx === -1) return;
        const headerBlock = buffer.subarray(0, sepIdx).toString("utf8");
        const lenMatch = headerBlock.match(/Content-Length:\s*(\d+)/i);
        const contentLength = lenMatch ? Number(lenMatch[1]) : 0;
        const bodyStart = sepIdx + 4;
        if (buffer.length < bodyStart + contentLength) return;
        const body = buffer.subarray(bodyStart, bodyStart + contentLength).toString("utf8");
        buffer = buffer.subarray(bodyStart + contentLength);
        try {
          const parsed = JSON.parse(body) as JsonRpcRequest;
          const reply = await handleMcpMessage(parsed, workspace);
          if (reply) respond(reply, true);
        } catch {
          respond({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, true);
        }
        continue;
      }

      // Otherwise parse newline-delimited JSON-RPC
      const nlIdx = buffer.indexOf("\n");
      if (nlIdx === -1) return;
      const line = buffer.subarray(0, nlIdx).toString("utf8").trim();
      buffer = buffer.subarray(nlIdx + 1);
      if (!line) continue;
      try {
        const parsed = JSON.parse(line) as JsonRpcRequest;
        const reply = await handleMcpMessage(parsed, workspace);
        if (reply) respond(reply, false);
      } catch {
        respond({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, false);
      }
    }
  };

  process.stdin.on("data", (chunk: Buffer | string) => {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
    buffer = Buffer.concat([buffer, buf]);
    void processBuffer();
  });

  process.stdin.on("end", () => {
    workspace.close();
  });
}
