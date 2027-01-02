/**
 * Dual-Mode Studio Runtime Adapter:
 *   1) Local Runtime Mode: auto-detects `nodereel studio` via `/api/health` (`mode: "local"`),
 *      streaming live SSE events + persisting runs/workflows/CAS to real local SQLite + FFmpeg.
 *   2) Offline Browser Studio Mode: executes `@nodereel/browser`'s `BrowserStudioEngine`
 *      in browser RAM + localStorage with simulated previews.
 */

import {
  BUILTIN_TEMPLATES,
  type BatchMatrixRecord,
  type BatchVariant,
  BrowserStudioEngine,
  type BrowserStudioSnapshot,
  type CacheStats,
  type ExportWorkflowPackResult,
  type NodeDefinitionMetadata,
  type RunEvent,
  type RunRecord,
  type SweepConfig,
  type SweepMatrixResult,
  type WorkflowDocument,
  type WorkflowPackVerifyResult,
  exportWorkflowPack,
  listNodeMetadata,
  verifyWorkflowPack,
} from "../../src/browser-engine.js";

export type StudioRuntimeMode = "local" | "browser";

export interface RuntimeHealthInfo {
  mode: StudioRuntimeMode;
  version: string;
  ffmpegAvailable: boolean;
  workspaceDir?: string;
}

export interface PrivacyAuditState {
  externalRequests: number;
  sameOriginRequests: number;
}

const SNAPSHOT_KEY = "nodereel_browser_studio_snapshot_v1";

export function detectInAppWebView(
  userAgent = typeof navigator !== "undefined" ? navigator.userAgent : "",
  search = typeof window !== "undefined" ? window.location.search : ""
): boolean {
  if (/[?&]webview=1(?:&|$)/i.test(search)) return true;
  return /MicroMessenger|WeCom|wxwork|xhs|XiaoHongShu|Aweme|Douyin|BytedanceWebview|Weibo|QQ\//i.test(
    userAgent
  );
}

export class StudioRuntime {
  public mode: StudioRuntimeMode = "browser";
  public health: RuntimeHealthInfo = {
    mode: "browser",
    version: "0.7.0",
    ffmpegAvailable: false,
  };
  private browserEngine = new BrowserStudioEngine();

  constructor() {
    this.restoreBrowserSnapshot();
  }

  private restoreBrowserSnapshot(): void {
    try {
      const raw = localStorage.getItem(SNAPSHOT_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<BrowserStudioSnapshot>;
      this.browserEngine.importSnapshot(parsed);
    } catch {
      // Ignore corrupt or unavailable localStorage
    }
  }

  private persistBrowserSnapshot(): void {
    if (this.mode !== "browser") return;
    try {
      const snap = this.browserEngine.exportSnapshot();
      // Keep localStorage comfortably bounded (<2.5 MB)
      const trimmed: BrowserStudioSnapshot = {
        ...snap,
        runs: snap.runs.slice(0, 15),
        batches: snap.batches.slice(0, 8),
      };
      const encoded = JSON.stringify(trimmed);
      if (encoded.length < 3_500_000) {
        localStorage.setItem(SNAPSHOT_KEY, encoded);
      }
    } catch {
      // Ignore quota exceeded in private browsing
    }
  }

  async detectMode(): Promise<RuntimeHealthInfo> {
    if (typeof window === "undefined") {
      return this.health;
    }
    const host = window.location.hostname;
    const isLocalHost =
      host === "localhost" || host === "127.0.0.1" || host === "[::1]";
    const forceLocal = new URLSearchParams(window.location.search).get("runtime") === "local";

    // Never probe remote hosts or when browser is offline (guarantees 0 console errors & 0 external requests)
    if ((!isLocalHost && !forceLocal) || navigator.onLine === false) {
      this.mode = "browser";
      this.health = { mode: "browser", version: "0.7.0", ffmpegAvailable: false };
      return this.health;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 1400);
    try {
      const res = await fetch("./api/health", {
        method: "GET",
        cache: "no-store",
        signal: controller.signal,
      });
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          mode?: string;
          version?: string;
          ffmpegAvailable?: boolean;
          workspaceDir?: string;
        };
        if (data.ok && data.mode === "local") {
          this.mode = "local";
          this.health = {
            mode: "local",
            version: data.version ?? "0.7.0",
            ffmpegAvailable: Boolean(data.ffmpegAvailable),
            workspaceDir: data.workspaceDir,
          };
          return this.health;
        }
      }
    } catch {
      // Fall back silently to Browser Studio Mode
    } finally {
      window.clearTimeout(timer);
    }

    this.mode = "browser";
    this.health = { mode: "browser", version: "0.7.0", ffmpegAvailable: false };
    return this.health;
  }

  async listNodes(): Promise<NodeDefinitionMetadata[]> {
    if (this.mode === "local") {
      try {
        const res = await fetch("./api/nodes", { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json()) as { nodes?: NodeDefinitionMetadata[] };
          if (Array.isArray(data.nodes) && data.nodes.length > 0) return data.nodes;
        }
      } catch {
        // fallback to bundled registry
      }
    }
    return listNodeMetadata();
  }

  async listTemplates(): Promise<WorkflowDocument[]> {
    if (this.mode === "local") {
      try {
        const res = await fetch("./api/templates", { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json()) as { templates?: WorkflowDocument[] };
          if (Array.isArray(data.templates) && data.templates.length > 0) return data.templates;
        }
      } catch {
        // fallback
      }
    }
    return BUILTIN_TEMPLATES.map((t) => structuredClone(t));
  }

  async getRuns(): Promise<RunRecord[]> {
    if (this.mode === "local") {
      try {
        const res = await fetch("./api/runs?limit=30", { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json()) as { runs?: RunRecord[] };
          if (Array.isArray(data.runs)) return data.runs;
        }
      } catch {
        // fallback
      }
    }
    return this.browserEngine.getRuns();
  }

  async getBatches(): Promise<BatchMatrixRecord[]> {
    if (this.mode === "local") {
      try {
        const res = await fetch("./api/batch", { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json()) as { batches?: BatchMatrixRecord[] };
          if (Array.isArray(data.batches)) return data.batches;
        }
      } catch {
        // fallback
      }
    }
    return this.browserEngine.getBatches();
  }

  async getCacheStats(): Promise<CacheStats> {
    if (this.mode === "local") {
      try {
        const res = await fetch("./api/cache/stats", { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json()) as { stats?: CacheStats };
          if (data.stats) return data.stats;
        }
      } catch {
        // fallback
      }
    }
    return this.browserEngine.getCacheStats();
  }

  async clearCache(): Promise<CacheStats> {
    if (this.mode === "local") {
      const res = await fetch("./api/cache/prune", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clearAll: true }),
      });
      if (res.ok) {
        const data = (await res.json()) as { stats: CacheStats };
        return data.stats;
      }
    }
    await this.browserEngine.clearCache();
    this.persistBrowserSnapshot();
    return this.browserEngine.getCacheStats();
  }

  async saveWorkflow(workflow: WorkflowDocument): Promise<void> {
    if (this.mode === "local") {
      try {
        await fetch(`./api/workflows/${encodeURIComponent(workflow.id)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workflow }),
        });
        return;
      } catch {
        // ignore
      }
    }
    this.browserEngine.saveWorkflow(workflow);
    this.persistBrowserSnapshot();
  }

  async runWorkflow(
    workflow: WorkflowDocument,
    options: {
      fromNodeId?: string;
      simulatedNodeDelayMs?: number;
      onEvent?: (ev: RunEvent) => void;
    } = {}
  ): Promise<RunRecord> {
    if (this.mode === "local") {
      const res = await fetch("./api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workflow,
          dryRun: false,
          fromNodeId: options.fromNodeId,
          simulatedNodeDelayMs: options.simulatedNodeDelayMs ?? 0,
          async: true,
        }),
      });
      if (!res.ok) {
        throw new Error(`Local Studio run failed (${res.status})`);
      }
      const { runId, streamUrl } = (await res.json()) as {
        runId: string;
        streamUrl: string;
      };

      await new Promise<void>((resolveStream) => {
        const src = new EventSource(streamUrl);
        const eventTypes: RunEvent["type"][] = [
          "run:start",
          "node:start",
          "node:cache_hit",
          "node:progress",
          "node:done",
          "node:skipped",
          "node:error",
          "run:done",
        ];
        for (const evType of eventTypes) {
          src.addEventListener(evType, (e) => {
            try {
              const parsed = JSON.parse((e as MessageEvent<string>).data) as RunEvent;
              options.onEvent?.(parsed);
              if (evType === "run:done") {
                src.close();
                resolveStream();
              }
            } catch {
              // ignore malformed event
            }
          });
        }
        src.onerror = () => {
          src.close();
          resolveStream();
        };
      });

      // If SSE disconnects, re-read the same run. Never resubmit the graph.
      for (let attempt = 0; attempt < 180; attempt++) {
        const runRes = await fetch(`./api/runs/${encodeURIComponent(runId)}`, { cache: "no-store" });
        if (runRes.status === 202 || (runRes.status === 404 && attempt < 3)) {
          await new Promise((resolve) => setTimeout(resolve, Math.min(2000, 150 * (attempt + 1))));
          continue;
        }
        if (!runRes.ok) break;
        const data = (await runRes.json()) as { run: RunRecord };
        return data.run;
      }
      throw new Error(`Check run ${runId} in History before starting another run.`);
    }

    const run = await this.browserEngine.runWorkflow(workflow, {
      dryRun: true,
      fromNodeId: options.fromNodeId,
      simulatedNodeDelayMs: options.simulatedNodeDelayMs ?? 55,
      onEvent: options.onEvent,
    });
    this.persistBrowserSnapshot();
    return run;
  }

  async runBatch(
    workflow: WorkflowDocument,
    options: {
      csv?: string;
      variants?: BatchVariant[];
      resumeBatchId?: string;
      onJobDone?: (completed: number, total: number) => void;
    }
  ): Promise<BatchMatrixRecord> {
    if (this.mode === "local") {
      const res = await fetch("./api/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workflow,
          csv: options.csv,
          variants: options.variants,
          resumeBatchId: options.resumeBatchId,
          dryRun: false,
        }),
      });
      if (!res.ok) {
        throw new Error(`Local batch failed (${res.status})`);
      }
      const data = (await res.json()) as { batch: BatchMatrixRecord };
      return data.batch;
    }

    const batch = await this.browserEngine.runBatch(workflow, {
      csv: options.csv,
      variants: options.variants,
      resumeBatchId: options.resumeBatchId,
      dryRun: true,
      onJobDone: (_job, batch) => options.onJobDone?.(batch.completedJobs, batch.totalJobs),
    });
    this.persistBrowserSnapshot();
    return batch;
  }

  async runSweep(
    workflow: WorkflowDocument,
    config: SweepConfig,
    options: {
      dryRun?: boolean;
      onCellDone?: (completed: number, total: number) => void;
    } = {}
  ): Promise<SweepMatrixResult> {
    if (this.mode === "local") {
      const res = await fetch("./api/sweep", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workflow,
          axes: config.axes,
          schedule: config.schedule ?? "parallel",
          maxConcurrency: config.maxConcurrency ?? 4,
          dryRun: options.dryRun ?? false,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || `Local parameter sweep failed (${res.status})`);
      }
      const data = (await res.json()) as { sweep: SweepMatrixResult };
      return data.sweep;
    }

    const sweep = await this.browserEngine.runSweep(workflow, config, {
      dryRun: true,
      simulatedNodeDelayMs: 22,
      onCellDone: (_cell, completed, total) => options.onCellDone?.(completed, total),
    });
    this.persistBrowserSnapshot();
    return sweep;
  }

  exportPack(
    workflow: WorkflowDocument,
    sweep?: SweepConfig,
    options?: { includeProvenance?: boolean; run?: RunRecord }
  ): ExportWorkflowPackResult {
    return exportWorkflowPack({
      workflow,
      sweep,
      includeDefaultSamples: true,
      includeProvenance: options?.includeProvenance,
      run: options?.run,
    });
  }

  verifyPack(zipBytes: Uint8Array): WorkflowPackVerifyResult {
    return verifyWorkflowPack(zipBytes);
  }
}

/**
 * Browser Resource Timing cannot measure upload bytes or server-side provider calls.
 */
export function startPrivacyObserver(onUpdate: (audit: PrivacyAuditState) => void): () => void {
  if (typeof window === "undefined" || typeof performance === "undefined") {
    return () => {};
  }
  const currentOrigin = window.location.origin;

  const compute = () => {
    const entries = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    let externalRequests = 0;
    let sameOriginRequests = 0;
    for (const entry of entries) {
      try {
        const u = new URL(entry.name, currentOrigin);
        if (u.origin === currentOrigin || u.protocol === "data:" || u.protocol === "blob:") {
          sameOriginRequests += 1;
        } else {
          externalRequests += 1;
        }
      } catch {
        // ignore
      }
    }
    onUpdate({
      externalRequests,
      sameOriginRequests,
    });
  };

  compute();

  if (typeof PerformanceObserver === "undefined") {
    return () => {};
  }
  try {
    const observer = new PerformanceObserver(() => compute());
    observer.observe({ type: "resource", buffered: true });
    return () => observer.disconnect();
  } catch {
    return () => {};
  }
}
