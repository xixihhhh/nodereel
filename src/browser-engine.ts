/**
 * Browser-Safe Entry Point for NodeReel Studio (GitHub Pages Offline PWA Mode).
 * GUARANTEED ZERO `node:*` imports — safe to bundle directly with Vite in browser RAM.
 */

export * from "./types/graph.js";
export {
  COMFY_WORKFLOW_PRESETS,
  DEFAULT_COMFY_PROMPT,
  LTX25_MULTI_SHOT_AV_PROMPT,
  LTX2_4K_50FPS_AV_PROMPT,
  WAN26_LOCAL_PROMPT,
  getComfyWorkflowPreset,
  inspectComfyWorkflow,
  type ComfyPresetId,
  type ComfyPrompt,
  type ComfyReport,
  type ComfyWorkflowPreset,
} from "./engine/comfy-preflight.js";
export {
  DEFAULT_MODELS,
  DeprecatedModelError,
  MODEL_CATALOG,
  MODEL_CATALOG_AS_OF,
  assertModelNotDeprecated,
  checkModelDeprecation,
  findModelEntry,
  getActiveModelOptions,
  getModelCatalog,
  inspectWorkflowModels,
  resolveModelLicenseTier,
  type DeprecatedModelNotice,
  type ModelCatalogEntry,
  type ModelLicenseTier,
  type ModelLifecycle,
  type ModelModality,
  type WorkflowModelFinding,
} from "./nodes/model-catalog.js";
export {
  C2PA_DIGITAL_SOURCE_TYPES,
  PROVENANCE_GENERATOR,
  PROVENANCE_SCHEMA,
  PROVENANCE_SCHEMA_VERSION,
  buildProvenanceBundle,
  computeWorkflowDigest,
  derivePlatformDisclosures,
  evaluateCompliance,
  verifyProvenanceBundle,
  type BuildProvenanceOptions,
  type C2paActionClaim,
  type C2paIngredientClaim,
  type C2paSemanticEnvelope,
  type ComplianceStatus,
  type DisclosurePlatform,
  type DisclosureSeverity,
  type PlatformDisclosureRequirement,
  type ProvenanceAiNodeRecord,
  type ProvenanceArtifactNode,
  type ProvenanceBundleV1,
  type ProvenanceComplianceDetail,
  type ProvenanceIntegrity,
  type ProvenanceOutputArtifact,
  type ProvenancePlatformDisclosures,
  type ProvenanceUpstreamInput,
  type ProvenanceVerificationCheck,
  type ProvenanceVerificationResult,
  type VerifyProvenanceOptions,
} from "./engine/provenance.js";
export { compareRuns, type ArtifactSummary, type RunSide } from "./engine/run-diff.js";
export { compareWorkflow, type WorkflowChange } from "./engine/snapshots.js";
export { canonicalStringify, computeCasKey, sha256Bytes, sha256Hex } from "./engine/hash.js";
export {
  autoLayoutWorkflow,
  collectDownstream,
  collectUpstream,
  detectCyclesAndSchedule,
  expandSubgraphs,
  topologicalLayers,
  validateWorkflow,
} from "./engine/dag.js";
export {
  type CasStore,
  type MemoryCasSnapshot,
  MemoryCasStore,
  type PruneOptions,
  type PruneResult,
  estimateOutputsByteSize,
} from "./engine/cas-memory.js";
export {
  type FlamegraphSpan,
  type FlamegraphSvgOptions,
  type RunProfile,
  type SweepProfile,
  profileRun,
  profileSweep,
  renderFlamegraphSvg,
} from "./engine/profiler.js";
export {
  type RunParameterSweepOptions,
  type SweepAxis,
  type SweepCellResult,
  type SweepCombination,
  type SweepConfig,
  type SweepMatrixResult,
  type SweepNodeReuse,
  applySweepAssignments,
  expandParameterGrid,
  parseAxisSpec,
  runParameterSweep,
  suggestSweepAxes,
} from "./engine/sweep.js";
export {
  MAX_PACK_ENTRIES,
  MAX_SINGLE_ASSET_BYTES,
  MAX_TOTAL_PACK_BYTES,
  PACK_FORMAT,
  PACK_GENERATOR,
  PACK_SCHEMA_VERSION,
  type ExportWorkflowPackOptions,
  type ExportWorkflowPackResult,
  type WorkflowPackAssetInput,
  type WorkflowPackManifest,
  type WorkflowPackManifestEntry,
  type WorkflowPackVerifyResult,
  base64ToBytes,
  buildDeterministicZip,
  bytesToBase64,
  collectDefaultSampleAssets,
  crc32,
  exportWorkflowPack,
  parseZipArchive,
  validateZipEntryPath,
  verifyWorkflowPack,
} from "./engine/pack-export.js";
export {
  type BatchMatrixOptions,
  type ExecuteWorkflowOptions,
  WorkflowRunner,
  executeWorkflow,
  runBatchMatrix,
} from "./engine/runner.js";
export {
  NODE_DEFINITIONS,
  NODE_REGISTRY,
  getNodeDefinition,
  getNodesByCategory,
  listNodeDefinitions,
  listNodeMetadata,
} from "./nodes/registry.js";
export {
  buildMediaPreviewSvg,
  interpolateTemplate,
  parseCsvRows,
  seededUnitValues,
} from "./nodes/helpers.js";
export { buildFcpxmlV110, type UnifiedShotManifestV1 } from "./nodes/ecosystem-nodes.js";
export {
  AB_THUMBNAIL_COVER_FACTORY_TEMPLATE,
  AI_SHORT_DRAMA_TEMPLATE,
  LOCAL_DELIVERY_TEMPLATE,
  PODCAST_CHAPTER_TEMPLATE,
  SOCIAL_PACK_TEMPLATE,
  COMFY_BRIDGE_TEMPLATE,
  BUILTIN_TEMPLATES,
  ECOMMERCE_BATCH_ADS_TEMPLATE,
  MULTILINGUAL_DUB_BURNIN_TEMPLATE,
  PODCAST_TO_VERTICAL_REELS_TEMPLATE,
  getBuiltinTemplate,
} from "./templates/builtin.js";

import {
  type MemoryCasSnapshot,
  MemoryCasStore,
  type PruneOptions,
  type PruneResult,
} from "./engine/cas-memory.js";
import {
  type BatchMatrixOptions,
  type ExecuteWorkflowOptions,
  executeWorkflow,
  runBatchMatrix,
} from "./engine/runner.js";
import {
  type RunParameterSweepOptions,
  type SweepConfig,
  type SweepMatrixResult,
  runParameterSweep,
} from "./engine/sweep.js";
import {
  type ExportWorkflowPackOptions,
  type ExportWorkflowPackResult,
  type WorkflowPackVerifyResult,
  exportWorkflowPack,
  verifyWorkflowPack,
} from "./engine/pack-export.js";
import {
  type BuildProvenanceOptions,
  type ProvenanceBundleV1,
  type ProvenanceVerificationResult,
  type VerifyProvenanceOptions,
  buildProvenanceBundle,
  verifyProvenanceBundle,
} from "./engine/provenance.js";
import type {
  BatchMatrixRecord,
  CacheStats,
  RunEvent,
  RunRecord,
  WorkflowDocument,
} from "./types/graph.js";

export interface BrowserStudioSnapshot {
  version: "1.0";
  cas: MemoryCasSnapshot;
  runs: RunRecord[];
  batches: BatchMatrixRecord[];
  workflows: WorkflowDocument[];
}

/**
 * Stateful Browser Studio Runtime mirroring the local HTTP/SQLite runtime contract
 * Offline previews use browser memory and do not invoke Node.js media or BYOK executors.
 */
export class BrowserStudioEngine {
  public readonly cas = new MemoryCasStore();
  private runs: RunRecord[] = [];
  private batches: BatchMatrixRecord[] = [];
  private sweeps: SweepMatrixResult[] = [];
  private workflows = new Map<string, WorkflowDocument>();

  async runWorkflow(
    workflow: WorkflowDocument,
    options: Omit<ExecuteWorkflowOptions, "cas" | "mode"> = {}
  ): Promise<RunRecord> {
    const run = await executeWorkflow(workflow, {
      ...options,
      cas: this.cas,
      mode: "browser",
      dryRun: options.dryRun ?? true,
    });
    this.runs = [run, ...this.runs].slice(0, 50);
    return run;
  }

  async runBatch(
    workflow: WorkflowDocument,
    options: Omit<BatchMatrixOptions, "cas" | "mode"> & { resumeBatchId?: string } = {}
  ): Promise<BatchMatrixRecord> {
    const previousBatch = options.resumeBatchId
      ? this.batches.find((b) => b.id === options.resumeBatchId)
      : options.previousBatch;
    const batch = await runBatchMatrix(workflow, {
      ...options,
      previousBatch,
      cas: this.cas,
      mode: "browser",
      dryRun: options.dryRun ?? true,
    });
    const idx = this.batches.findIndex((b) => b.id === batch.id);
    if (idx >= 0) {
      this.batches[idx] = batch;
    } else {
      this.batches = [batch, ...this.batches].slice(0, 20);
    }
    return batch;
  }

  async runSweep(
    workflow: WorkflowDocument,
    config: SweepConfig,
    options: Omit<RunParameterSweepOptions, "cas" | "mode"> = {}
  ): Promise<SweepMatrixResult> {
    const sweep = await runParameterSweep(workflow, config, {
      ...options,
      cas: this.cas,
      mode: "browser",
      dryRun: options.dryRun ?? true,
      onRunDone: (run) => {
        this.runs = [run, ...this.runs].slice(0, 50);
        options.onRunDone?.(run);
      },
    });
    this.sweeps = [sweep, ...this.sweeps].slice(0, 20);
    return sweep;
  }

  getSweeps(): SweepMatrixResult[] {
    return this.sweeps.map((s) => structuredClone(s));
  }

  exportPack(options: ExportWorkflowPackOptions): ExportWorkflowPackResult {
    return exportWorkflowPack(options);
  }

  verifyPack(zipBytes: Uint8Array): WorkflowPackVerifyResult {
    return verifyWorkflowPack(zipBytes);
  }

  buildProvenance(options: BuildProvenanceOptions): ProvenanceBundleV1 {
    return buildProvenanceBundle(options);
  }

  verifyProvenance(
    bundle: ProvenanceBundleV1 | string | unknown,
    options?: VerifyProvenanceOptions
  ): ProvenanceVerificationResult {
    return verifyProvenanceBundle(bundle, options);
  }

  getRuns(): RunRecord[] {
    return this.runs.map((r) => structuredClone(r));
  }

  getRun(id: string): RunRecord | undefined {
    const found = this.runs.find((r) => r.id === id);
    return found ? structuredClone(found) : undefined;
  }

  getBatches(): BatchMatrixRecord[] {
    return this.batches.map((b) => structuredClone(b));
  }

  saveWorkflow(wf: WorkflowDocument): WorkflowDocument {
    const now = new Date().toISOString();
    const copy: WorkflowDocument = {
      ...structuredClone(wf),
      createdAt: wf.createdAt ?? now,
      updatedAt: now,
    };
    this.workflows.set(copy.id, copy);
    return structuredClone(copy);
  }

  listWorkflows(): WorkflowDocument[] {
    return [...this.workflows.values()].map((w) => structuredClone(w));
  }

  deleteWorkflow(id: string): boolean {
    return this.workflows.delete(id);
  }

  getCacheStats(): Promise<CacheStats> {
    return this.cas.stats();
  }

  pruneCache(options: PruneOptions = {}): Promise<PruneResult> {
    return this.cas.prune(options);
  }

  clearCache(): Promise<void> {
    return this.cas.clear();
  }

  exportSnapshot(): BrowserStudioSnapshot {
    return {
      version: "1.0",
      cas: this.cas.exportSnapshot(),
      runs: this.getRuns(),
      batches: this.getBatches(),
      workflows: this.listWorkflows(),
    };
  }

  importSnapshot(snapshot: Partial<BrowserStudioSnapshot>): void {
    if (snapshot.cas) this.cas.importSnapshot(snapshot.cas);
    if (Array.isArray(snapshot.runs)) this.runs = snapshot.runs.slice(0, 50);
    if (Array.isArray(snapshot.batches)) this.batches = snapshot.batches.slice(0, 20);
    if (Array.isArray(snapshot.workflows)) {
      this.workflows.clear();
      for (const wf of snapshot.workflows) {
        this.workflows.set(wf.id, structuredClone(wf));
      }
    }
  }

  /** Helper to observe events cleanly with typed callback. */
  createEventCollector(): { events: RunEvent[]; onEvent: (ev: RunEvent) => void } {
    const events: RunEvent[] = [];
    return {
      events,
      onEvent: (ev) => events.push(ev),
    };
  }
}
