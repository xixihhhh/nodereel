/**
 * High-level Node.js Workspace Orchestrator (`NodeReelWorkspace`) combining:
 * - Real SQLite persistence (`SqliteWorkspaceStore` -> `.nodereel/workspace.sqlite`)
 * - Disk Content-Addressed Artifact Cache (`DiskCasStore` -> `.nodereel/cas/`)
 * - Real Local FFmpeg Executor (`NodeMediaExecutor`)
 * - BYOK AI Client (`ByokAiClient`)
 * - Local Asset & ZIP Writer (`DiskArtifactWriter`)
 * - Parallel DAG + Batch Matrix Engine (`executeWorkflow`, `runBatchMatrix`)
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  BatchMatrixRecord,
  CacheStats,
  RunRecord,
  WorkflowDocument,
} from "../types/graph.js";
import { LocalComfyClient } from "./comfy-client.js";
import { ByokAiClient } from "./ai-client.js";
import { DiskArtifactWriter } from "./artifact-writer.js";
import { DiskCasStore } from "./cas.js";
import type { PruneOptions, PruneResult } from "./cas-memory.js";
import { NodeMediaExecutor } from "./media-runner.js";
import {
  type BatchMatrixOptions,
  type ExecuteWorkflowOptions,
  executeWorkflow,
  runBatchMatrix,
} from "./runner.js";
import {
  type RunParameterSweepOptions,
  type SweepConfig,
  type SweepMatrixResult,
  runParameterSweep,
} from "./sweep.js";
import { SqliteWorkspaceStore } from "../storage/sqlite-store.js";
import { BUILTIN_TEMPLATES } from "../templates/builtin.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(__dirname, "../..");

export class NodeReelWorkspace {
  public readonly workspaceDir: string;
  public readonly sqlite: SqliteWorkspaceStore;
  public readonly cas: DiskCasStore;
  public readonly mediaExecutor: NodeMediaExecutor;
  public readonly aiClient: ByokAiClient;
  public readonly artifactWriter: DiskArtifactWriter;
  private initialized = false;

  constructor(workspaceDir = ".nodereel") {
    this.workspaceDir = resolve(workspaceDir);
    this.sqlite = new SqliteWorkspaceStore(this.workspaceDir);
    this.cas = new DiskCasStore(this.workspaceDir, this.sqlite);
    this.mediaExecutor = new NodeMediaExecutor(this.workspaceDir);
    this.aiClient = new ByokAiClient({}, this.sqlite);
    this.artifactWriter = new DiskArtifactWriter(this.workspaceDir);
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    await this.sqlite.init();
    this.initialized = true;
  }

  close(): void {
    this.sqlite.close();
    this.initialized = false;
  }

  listTemplates(): WorkflowDocument[] {
    const dir = join(PACKAGE_ROOT, "templates");
    if (existsSync(dir)) {
      const files = readdirSync(dir)
        .filter((f) => f.endsWith(".nodereel.json"))
        .sort();
      if (files.length > 0) {
        const loaded: WorkflowDocument[] = [];
        for (const file of files) {
          try {
            loaded.push(JSON.parse(readFileSync(join(dir, file), "utf8")) as WorkflowDocument);
          } catch {
            // Skip malformed file and rely on builtin fallback below if needed
          }
        }
        if (loaded.length > 0) {
          // Match the Studio picker even when the files are sorted alphabetically.
          const order = new Map(BUILTIN_TEMPLATES.map((template, index) => [template.id, index]));
          return loaded.sort((a, b) =>
            (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size) || a.id.localeCompare(b.id));
        }
      }
    }
    return BUILTIN_TEMPLATES.map((t) => structuredClone(t));
  }

  getTemplate(id: string): WorkflowDocument | undefined {
    return this.listTemplates().find((t) => t.id === id);
  }

  async runWorkflow(
    workflow: WorkflowDocument,
    options: Omit<
      ExecuteWorkflowOptions,
      "cas" | "mode" | "mediaExecutor" | "aiClient" | "artifactWriter"
    > = {}
  ): Promise<RunRecord> {
    await this.init();
    const run = await executeWorkflow(workflow, {
      ...options,
      cas: this.cas,
      mode: "local",
      mediaExecutor: this.mediaExecutor,
      aiClient: this.aiClient,
      comfyClient: new LocalComfyClient(),
      artifactWriter: this.artifactWriter,
    });
    this.sqlite.saveRun(run);
    return run;
  }

  async runBatch(
    workflow: WorkflowDocument,
    options: Omit<
      BatchMatrixOptions,
      "cas" | "mode" | "mediaExecutor" | "aiClient" | "artifactWriter"
    > & { resumeBatchId?: string } = {}
  ): Promise<BatchMatrixRecord> {
    await this.init();
    const previousBatch = options.resumeBatchId
      ? this.sqlite.getBatchRun(options.resumeBatchId) ?? undefined
      : options.previousBatch;

    const batch = await runBatchMatrix(workflow, {
      ...options,
      previousBatch,
      onRunDone: (run) => {
        this.sqlite.saveRun(run);
        options.onRunDone?.(run);
      },
      onJobDone: (job, progress) => {
        this.sqlite.saveBatchRun(progress);
        options.onJobDone?.(job, progress);
      },
      cas: this.cas,
      mode: "local",
      mediaExecutor: this.mediaExecutor,
      aiClient: this.aiClient,
      comfyClient: new LocalComfyClient(),
      artifactWriter: this.artifactWriter,
    });
    this.sqlite.saveBatchRun(batch);
    return batch;
  }

  async runSweep(
    workflow: WorkflowDocument,
    config: SweepConfig,
    options: Omit<
      RunParameterSweepOptions,
      "cas" | "mode" | "mediaExecutor" | "aiClient" | "artifactWriter"
    > = {}
  ): Promise<SweepMatrixResult> {
    await this.init();
    return runParameterSweep(workflow, config, {
      ...options,
      onRunDone: (run) => {
        this.sqlite.saveRun(run);
        options.onRunDone?.(run);
      },
      cas: this.cas,
      mode: "local",
      mediaExecutor: this.mediaExecutor,
      aiClient: this.aiClient,
      comfyClient: new LocalComfyClient(),
      artifactWriter: this.artifactWriter,
    });
  }

  async getCacheStats(): Promise<CacheStats> {
    await this.init();
    return this.cas.stats();
  }

  async pruneCache(options: PruneOptions = {}): Promise<PruneResult> {
    await this.init();
    return this.cas.prune(options);
  }
}
