/**
 * Real SQLite Workspace Store powered by `sql.js` (pure WASM SQLite — ZERO native node-gyp
 * compilation issues across macOS/Linux/Windows Node 20/22/24).
 * Atomically persists `.nodereel/workspace.sqlite` via write-to-temp + rename.
 *
 * Tables:
 *   1. projects
 *   2. workflows
 *   3. runs
 *   4. node_runs
 *   5. cas_artifacts
 *   6. batch_runs
 *   7. run_snapshots
 *   8. image_orders
 */

import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import initSqlJs, { type Database, type SqlJsStatic } from "sql.js";
import type {
  BatchMatrixRecord,
  CacheStats,
  CasArtifactEntry,
  NodeRunRecord,
  RunRecord,
  RunSnapshot,
  WorkflowDocument,
} from "../types/graph.js";

import { compareWorkflow } from "../engine/snapshots.js";

const require = createRequire(import.meta.url);

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    const wasmPath = require.resolve("sql.js/dist/sql-wasm.wasm");
    sqlJsPromise = initSqlJs({
      locateFile: () => wasmPath,
    });
  }
  return sqlJsPromise;
}

export interface ProjectRecord {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workflows (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT '1.0.0',
  graph_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS image_orders (
  cache_key TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS run_snapshots (
  run_id TEXT PRIMARY KEY,
  snapshot_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  workflow_name TEXT NOT NULL,
  status TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'local',
  dry_run INTEGER NOT NULL DEFAULT 0,
  from_node_id TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  total_nodes INTEGER NOT NULL DEFAULT 0,
  cache_hits INTEGER NOT NULL DEFAULT 0,
  cache_misses INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  cost_saved_usd REAL NOT NULL DEFAULT 0,
  error TEXT,
  summary_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS node_runs (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  node_type TEXT NOT NULL,
  node_label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  cache_hit INTEGER NOT NULL DEFAULT 0,
  cache_key TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL,
  finished_at TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  cost_saved_usd REAL NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  output_json TEXT,
  preview_json TEXT,
  error TEXT
);

CREATE TABLE IF NOT EXISTS cas_artifacts (
  hash TEXT PRIMARY KEY,
  node_type TEXT NOT NULL,
  node_version TEXT NOT NULL DEFAULT '1.0.0',
  mime_type TEXT NOT NULL DEFAULT 'application/json',
  byte_size INTEGER NOT NULL DEFAULT 0,
  file_path TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  cost_usd REAL NOT NULL DEFAULT 0,
  hit_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_accessed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS batch_runs (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  workflow_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  total_jobs INTEGER NOT NULL DEFAULT 0,
  completed_jobs INTEGER NOT NULL DEFAULT 0,
  failed_jobs INTEGER NOT NULL DEFAULT 0,
  cache_hits INTEGER NOT NULL DEFAULT 0,
  cache_misses INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  cost_saved_usd REAL NOT NULL DEFAULT 0,
  rows_json TEXT NOT NULL DEFAULT '[]',
  variants_json TEXT NOT NULL DEFAULT '[]',
  results_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_node_runs_run_id ON node_runs(run_id);
CREATE INDEX IF NOT EXISTS idx_runs_started_at ON runs(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_cas_last_accessed ON cas_artifacts(last_accessed_at ASC);
`;

// sql.js exports a complete database image. Share one live image inside this process,
// and refuse concurrent writers in other processes instead of overwriting their work.
interface OpenWorkspace { db: Database; refs: number; lock: string }
const workspaces = new Map<string, OpenWorkspace>();

function acquireWriter(path: string): string {
  const lock = path + ".lock";
  try {
    writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    const owner = Number(readFileSync(lock, "utf8"));
    if (Number.isSafeInteger(owner) && owner > 0) {
      try {
        process.kill(owner, 0);
      } catch (probe) {
        if ((probe as NodeJS.ErrnoException).code === "ESRCH") {
          // Only one contender may recover an abandoned writer. Recheck ownership under the guard.
          const guard = lock + ".recover";
          writeFileSync(guard, "", { flag: "wx" });
          try {
            if (readFileSync(lock, "utf8") === String(owner)) {
              rmSync(lock);
              writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
              return lock;
            }
          } finally {
            rmSync(guard, { force: true });
          }
        }
      }
    }
    throw new Error("This workspace is open in another process. Close it or choose a different --workspace.");
  }
  return lock;
}

export class SqliteWorkspaceStore {
  public readonly dbPath: string;
  private db!: Database;
  private initialized = false;
  private canonicalPath = "";

  constructor(workspaceDir: string) {
    const resolvedDir = resolve(workspaceDir);
    this.dbPath = join(resolvedDir, "workspace.sqlite");
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    mkdirSync(dirname(this.dbPath), { recursive: true });
    const SQL = await getSqlJs();
    if (this.initialized) return;
    this.canonicalPath = join(realpathSync(dirname(this.dbPath)), "workspace.sqlite");
    const shared = workspaces.get(this.canonicalPath);
    if (shared) {
      this.db = shared.db;
      shared.refs++;
      this.initialized = true;
      return;
    }
    const lock = acquireWriter(this.canonicalPath);
    try {
      if (existsSync(this.dbPath)) {
        const buf = readFileSync(this.dbPath);
        this.db = new SQL.Database(buf);
      } else {
        this.db = new SQL.Database();
      }
      this.db.run(SCHEMA_SQL);
      // v0.1 receipts do not prove execution or charges. Preserve history as unverified.
      const columns = this.db.exec("PRAGMA table_info(node_runs)")[0]!.values.map((row) => row[1]);
      if (!columns.includes("execution_mode")) {
        this.db.run("ALTER TABLE node_runs ADD COLUMN execution_mode TEXT NOT NULL DEFAULT 'simulated'");
        this.db.run("ALTER TABLE node_runs ADD COLUMN verified INTEGER NOT NULL DEFAULT 0");
      }
      if (!columns.includes("remote_job_id")) this.db.run("ALTER TABLE node_runs ADD COLUMN remote_job_id TEXT");
      // Ensure default project exists
      const now = new Date().toISOString();
      this.db.run(
        `INSERT OR IGNORE INTO projects (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
        ["default", "Default Workspace", "Local NodeReel studio workspace", now, now]
      );
      this.initialized = true;
      this.persist();
      workspaces.set(this.canonicalPath, { db: this.db, refs: 1, lock });
    } catch (error) {
      this.initialized = false;
      this.db?.close();
      rmSync(lock, { force: true });
      throw error;
    }
  }

  private ensureInit(): void {
    if (!this.initialized) {
      throw new Error("SqliteWorkspaceStore not initialized — call await store.init() first.");
    }
  }

  /** Atomically writes the SQLite binary database via temporary sibling file + rename. */
  persist(): void {
    this.ensureInit();
    mkdirSync(dirname(this.dbPath), { recursive: true });
    const data = this.db.export();
    const tmpPath = `${this.dbPath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmpPath, Buffer.from(data));
    renameSync(tmpPath, this.dbPath);
  }

  close(): void {
    if (!this.initialized) return;
    this.initialized = false;
    const shared = workspaces.get(this.canonicalPath);
    if (shared && --shared.refs === 0) {
      workspaces.delete(this.canonicalPath);
      try {
        shared.db.close();
      } finally {
        rmSync(shared.lock, { force: true });
      }
    }
  }

  private queryAll<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
    this.ensureInit();
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params as (string | number | Uint8Array | null)[]);
      const rows: T[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as T);
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  private queryOne<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): T | null {
    const rows = this.queryAll<T>(sql, params);
    return rows[0] ?? null;
  }

  // ---- Projects CRUD ----

  listProjects(): ProjectRecord[] {
    const rows = this.queryAll<Record<string, unknown>>(
      `SELECT id, name, description, created_at, updated_at FROM projects ORDER BY updated_at DESC`
    );
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      description: String(r.description ?? ""),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  upsertProject(project: { id: string; name: string; description?: string }): ProjectRecord {
    this.ensureInit();
    const now = new Date().toISOString();
    const existing = this.queryOne<{ created_at: string }>(
      `SELECT created_at FROM projects WHERE id = ?`,
      [project.id]
    );
    const createdAt = existing?.created_at ?? now;
    this.db.run(
      `INSERT OR REPLACE INTO projects (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
      [project.id, project.name, project.description ?? "", createdAt, now]
    );
    this.persist();
    return {
      id: project.id,
      name: project.name,
      description: project.description ?? "",
      createdAt,
      updatedAt: now,
    };
  }

  // ---- Workflows CRUD ----

  saveWorkflow(workflow: WorkflowDocument, projectId = "default"): WorkflowDocument {
    this.ensureInit();
    const now = new Date().toISOString();
    const existing = this.queryOne<{ created_at: string }>(
      `SELECT created_at FROM workflows WHERE id = ?`,
      [workflow.id]
    );
    const createdAt = existing?.created_at ?? workflow.createdAt ?? now;
    const doc: WorkflowDocument = {
      ...workflow,
      createdAt,
      updatedAt: now,
    };
    this.db.run(
      `INSERT OR REPLACE INTO workflows (id, project_id, name, description, version, graph_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        doc.id,
        projectId,
        doc.name,
        doc.description ?? "",
        doc.version ?? "1.0.0",
        JSON.stringify(doc),
        createdAt,
        now,
      ]
    );
    this.persist();
    return doc;
  }

  getWorkflow(id: string): WorkflowDocument | null {
    const row = this.queryOne<{ graph_json: string }>(
      `SELECT graph_json FROM workflows WHERE id = ?`,
      [id]
    );
    if (!row) return null;
    return JSON.parse(row.graph_json) as WorkflowDocument;
  }

  listWorkflows(projectId?: string): WorkflowDocument[] {
    const rows = projectId
      ? this.queryAll<{ graph_json: string }>(
          `SELECT graph_json FROM workflows WHERE project_id = ? ORDER BY updated_at DESC`,
          [projectId]
        )
      : this.queryAll<{ graph_json: string }>(
          `SELECT graph_json FROM workflows ORDER BY updated_at DESC`
        );
    return rows.map((r) => JSON.parse(r.graph_json) as WorkflowDocument);
  }

  deleteWorkflow(id: string): boolean {
    this.ensureInit();
    const exists = this.queryOne<{ id: string }>(`SELECT id FROM workflows WHERE id = ?`, [id]);
    if (!exists) return false;
    this.db.run(`DELETE FROM workflows WHERE id = ?`, [id]);
    this.persist();
    return true;
  }

  // Persist a remote acknowledgement before parsing or decoding the image.
  // The order ledger must survive a cache prune or a failed local write.
  saveImageOrder(key: string, jobId: string, mode: string): void {
    this.ensureInit();
    this.db.run("INSERT OR IGNORE INTO image_orders (cache_key,job_id,mode,created_at) VALUES (?,?,?,?)",
      [key, jobId, mode, new Date().toISOString()]);
    if (this.getImageOrder(key)?.jobId !== jobId) throw new Error("Conflicting gateway image orders. Check the original job.");
    this.persist();
  }

  getImageOrder(key: string): { jobId: string; mode: string } | null {
    return this.queryOne<{ jobId: string; mode: string }>("SELECT job_id AS jobId, mode FROM image_orders WHERE cache_key=?", [key]);
  }

  // ---- Runs & Node Runs ----

  getRunSnapshot(runId: string): RunSnapshot | null {
    const row = this.queryOne<{ snapshot_json: string }>(
      "SELECT snapshot_json FROM run_snapshots WHERE run_id = ?", [runId]);
    return row ? JSON.parse(row.snapshot_json) as RunSnapshot : null;
  }

  compareRun(runId: string, workflow: WorkflowDocument) {
    const snapshot = this.getRunSnapshot(runId);
    return snapshot ? compareWorkflow(snapshot, workflow) : null;
  }

  /** Return a detached draft. Restoring must not overwrite the current workflow. */
  restoreRun(runId: string): WorkflowDocument | null {
    return this.getRunSnapshot(runId)?.workflow ?? null;
  }

  saveRun(run: RunRecord): void {
    this.ensureInit();
    if (run.snapshot) {
      const encoded = JSON.stringify(run.snapshot);
      const existing = this.getRunSnapshot(run.id);
      if (existing && JSON.stringify(existing) !== encoded) throw new Error("This run already has a different snapshot.");
      this.db.run("INSERT OR IGNORE INTO run_snapshots (run_id, snapshot_json) VALUES (?, ?)", [run.id, encoded]);
    }
    this.db.run(
      `INSERT OR REPLACE INTO runs
        (id, workflow_id, workflow_name, status, mode, dry_run, from_node_id, started_at, finished_at,
         duration_ms, total_nodes, cache_hits, cache_misses, cost_usd, cost_saved_usd, error, summary_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        run.id,
        run.workflowId,
        run.workflowName,
        run.status,
        run.mode,
        run.dryRun ? 1 : 0,
        run.fromNodeId ?? null,
        run.startedAt,
        run.finishedAt ?? null,
        run.durationMs,
        run.totalNodes,
        run.cacheHits,
        run.cacheMisses,
        run.costUsd,
        run.costSavedUsd,
        run.error ?? null,
        JSON.stringify({
          totalNodes: run.totalNodes,
          verified: run.verified,
          nodeTimings: Object.fromEntries(
            run.nodeRuns
              .filter((nr) => nr.startOffsetMs !== undefined && nr.endOffsetMs !== undefined)
              .map((nr) => [nr.nodeId, [nr.startOffsetMs, nr.endOffsetMs]])
          ),
        }),
      ]
    );

    this.db.run(`DELETE FROM node_runs WHERE run_id = ?`, [run.id]);
    for (const nr of run.nodeRuns) {
      this.db.run(
        `INSERT INTO node_runs
          (id, run_id, node_id, node_type, node_label, status, cache_hit, cache_key, started_at,
           finished_at, duration_ms, cost_usd, cost_saved_usd, attempts, output_json, preview_json, error,
           execution_mode, verified, remote_job_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          nr.id,
          run.id,
          nr.nodeId,
          nr.nodeType,
          nr.nodeLabel,
          nr.status,
          nr.cacheHit ? 1 : 0,
          nr.cacheKey,
          nr.startedAt,
          nr.finishedAt ?? null,
          nr.durationMs,
          nr.costUsd,
          nr.costSavedUsd,
          nr.attempts,
          nr.outputs ? JSON.stringify(nr.outputs) : null,
          nr.preview ? JSON.stringify(nr.preview) : null,
          nr.error ?? null,
          nr.executionMode,
          nr.verified ? 1 : 0,
          nr.remoteJobId ?? null,
        ]
      );
    }
    this.persist();
  }

  getRun(id: string): RunRecord | null {
    const row = this.queryOne<Record<string, unknown>>(`SELECT * FROM runs WHERE id = ?`, [id]);
    if (!row) return null;
    const nodeRows = this.queryAll<Record<string, unknown>>(
      `SELECT * FROM node_runs WHERE run_id = ? ORDER BY started_at ASC`,
      [id]
    );
    return this.hydrateRun(row, nodeRows);
  }

  /** Selectors need every run, without decoding thousands of previews. */
  listRunHeaders() {
    return this.queryAll<Record<string, unknown>>(
      "SELECT id, workflow_name AS workflowName, started_at AS startedAt, duration_ms AS durationMs FROM runs ORDER BY started_at DESC, id DESC",
      [],
    );
  }

  listRuns(limit = 30, workflowId?: string): RunRecord[] {
    const rows = workflowId
      ? this.queryAll<Record<string, unknown>>(
          `SELECT * FROM runs WHERE workflow_id = ? ORDER BY started_at DESC LIMIT ?`,
          [workflowId, limit]
        )
      : this.queryAll<Record<string, unknown>>(
          `SELECT * FROM runs ORDER BY started_at DESC LIMIT ?`,
          [limit]
        );
    return rows.map((row) => {
      const nodeRows = this.queryAll<Record<string, unknown>>(
        `SELECT * FROM node_runs WHERE run_id = ? ORDER BY started_at ASC`,
        [String(row.id)]
      );
      return this.hydrateRun(row, nodeRows);
    });
  }

  private hydrateRun(row: Record<string, unknown>, nodeRows: Array<Record<string, unknown>>): RunRecord {
    const summaryMeta = JSON.parse(String(row.summary_json ?? "{}")) as {
      verified?: boolean;
      nodeTimings?: Record<string, [number, number]>;
    };
    const nodeTimings = summaryMeta.nodeTimings ?? {};
    const nodeRuns: NodeRunRecord[] = nodeRows.map((nr) => {
      const timing = nodeTimings[String(nr.node_id)];
      return {
        id: String(nr.id),
        runId: String(nr.run_id),
        nodeId: String(nr.node_id),
        remoteJobId: nr.remote_job_id ? String(nr.remote_job_id) : undefined,
        nodeType: String(nr.node_type),
        nodeLabel: String(nr.node_label ?? ""),
        status: String(nr.status) as NodeRunRecord["status"],
        executionMode: (nr.cache_hit ? "cached" : nr.execution_mode) as NodeRunRecord["executionMode"],
        verified: Number(nr.verified) === 1,
        cacheHit: Number(nr.cache_hit) === 1,
        cacheKey: String(nr.cache_key ?? ""),
        startedAt: String(nr.started_at),
        finishedAt: nr.finished_at ? String(nr.finished_at) : undefined,
        startOffsetMs: timing ? timing[0] : undefined,
        endOffsetMs: timing ? timing[1] : undefined,
        durationMs: Number(nr.duration_ms ?? 0),
        costUsd: nr.verified ? Number(nr.cost_usd ?? 0) : 0,
        costSavedUsd: nr.verified ? Number(nr.cost_saved_usd ?? 0) : 0,
        attempts: Number(nr.attempts ?? 0),
        outputs: nr.output_json ? JSON.parse(String(nr.output_json)) : undefined,
        preview: nr.preview_json ? JSON.parse(String(nr.preview_json)) : undefined,
        error: nr.error ? String(nr.error) : undefined,
      };
    });

    return {
      id: String(row.id),
      snapshot: this.getRunSnapshot(String(row.id)) ?? undefined,
      workflowId: String(row.workflow_id),
      workflowName: String(row.workflow_name),
      status: String(row.status) as RunRecord["status"],
      mode: (String(row.mode || "local") as "local" | "browser"),
      dryRun: Number(row.dry_run) === 1,
      verified: summaryMeta.verified === true,
      fromNodeId: row.from_node_id ? String(row.from_node_id) : undefined,
      startedAt: String(row.started_at),
      finishedAt: row.finished_at ? String(row.finished_at) : undefined,
      durationMs: Number(row.duration_ms ?? 0),
      totalNodes: Number(row.total_nodes ?? 0),
      cacheHits: Number(row.cache_hits ?? 0),
      cacheMisses: Number(row.cache_misses ?? 0),
      costUsd: Number(nodeRuns.reduce((sum, n) => sum + n.costUsd, 0).toFixed(6)),
      costSavedUsd: Number(nodeRuns.reduce((sum, n) => sum + n.costSavedUsd, 0).toFixed(6)),
      error: row.error ? String(row.error) : undefined,
      nodeRuns,
    };
  }

  // ---- CAS Artifacts Metadata ----

  upsertCasArtifact(entry: CasArtifactEntry): void {
    this.ensureInit();
    this.db.run(
      `INSERT OR REPLACE INTO cas_artifacts
        (hash, node_type, node_version, mime_type, byte_size, file_path, metadata_json,
         cost_usd, hit_count, created_at, last_accessed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.hash,
        entry.nodeType,
        entry.nodeVersion,
        entry.mimeType,
        entry.byteSize,
        entry.filePath ?? null,
        JSON.stringify({ outputs: entry.outputs, executionMode: entry.executionMode, verified: entry.verified }),
        entry.costUsd,
        entry.hitCount,
        entry.createdAt,
        entry.lastAccessedAt,
      ]
    );
    this.persist();
  }

  getCasArtifact(hash: string): CasArtifactEntry | null {
    const row = this.queryOne<Record<string, unknown>>(
      `SELECT * FROM cas_artifacts WHERE hash = ?`,
      [hash]
    );
    return row ? this.hydrateCasArtifact(row) : null;
  }

  incrementCasHit(hash: string): CasArtifactEntry | null {
    this.ensureInit();
    const now = new Date().toISOString();
    const existing = this.getCasArtifact(hash);
    if (!existing) return null;
    this.db.run(
      `UPDATE cas_artifacts SET hit_count = hit_count + 1, last_accessed_at = ? WHERE hash = ?`,
      [now, hash]
    );
    this.persist();
    return {
      ...existing,
      hitCount: existing.hitCount + 1,
      lastAccessedAt: now,
    };
  }

  listCasArtifacts(): CasArtifactEntry[] {
    const rows = this.queryAll<Record<string, unknown>>(
      `SELECT * FROM cas_artifacts ORDER BY last_accessed_at DESC`
    );
    return rows.map((r) => this.hydrateCasArtifact(r));
  }

  deleteCasArtifact(hash: string): boolean {
    this.ensureInit();
    const existing = this.queryOne<{ hash: string }>(
      `SELECT hash FROM cas_artifacts WHERE hash = ?`,
      [hash]
    );
    if (!existing) return false;
    this.db.run(`DELETE FROM cas_artifacts WHERE hash = ?`, [hash]);
    this.persist();
    return true;
  }

  clearCasArtifacts(): void {
    this.ensureInit();
    this.db.run(`DELETE FROM cas_artifacts`);
    this.persist();
  }

  private hydrateCasArtifact(row: Record<string, unknown>): CasArtifactEntry {
    const meta = row.metadata_json ? JSON.parse(String(row.metadata_json)) : {};
    return {
      hash: String(row.hash),
      nodeType: String(row.node_type),
      nodeVersion: String(row.node_version ?? "1.0.0"),
      mimeType: String(row.mime_type ?? "application/json"),
      byteSize: Number(row.byte_size ?? 0),
      filePath: row.file_path ? String(row.file_path) : undefined,
      outputs: meta.outputs ?? {},
      executionMode: meta.executionMode,
      verified: meta.verified === true,
      costUsd: meta.verified && meta.executionMode === "real" ? Number(row.cost_usd ?? 0) : 0,
      hitCount: Number(row.hit_count ?? 0),
      createdAt: String(row.created_at),
      lastAccessedAt: String(row.last_accessed_at),
    };
  }

  /** Computes aggregate CAS cache hit-rate & cumulative USD saved analytics from SQLite. */
  getCacheAnalytics(extraMisses = 0): CacheStats {
    const artifacts = this.listCasArtifacts();
    const runTotals = this.queryOne<{ hits: number; misses: number; saved: number }>(
      `SELECT COALESCE(SUM(cache_hits), 0) AS hits, COALESCE(SUM(cache_misses), 0) AS misses,
              (SELECT COALESCE(SUM(cost_saved_usd), 0) FROM node_runs WHERE verified = 1) AS saved FROM runs`
    );

    let totalBytes = 0;
    let artifactHitSum = 0;
    let artifactSavedSum = 0;
    const byNodeType: CacheStats["byNodeType"] = {};

    for (const a of artifacts) {
      totalBytes += a.byteSize;
      artifactHitSum += a.hitCount;
      const saved = Number((a.hitCount * a.costUsd).toFixed(6));
      artifactSavedSum += saved;
      const bucket = byNodeType[a.nodeType] ?? {
        artifacts: 0,
        hits: 0,
        bytes: 0,
        costSavedUsd: 0,
      };
      bucket.artifacts += 1;
      bucket.hits += a.hitCount;
      bucket.bytes += a.byteSize;
      bucket.costSavedUsd = Number((bucket.costSavedUsd + saved).toFixed(6));
      byNodeType[a.nodeType] = bucket;
    }

    const totalHits = Math.max(artifactHitSum, Number(runTotals?.hits ?? 0));
    const totalMisses = Math.max(artifacts.length, Number(runTotals?.misses ?? 0)) + extraMisses;
    const totalLookups = totalHits + totalMisses;
    const cumulativeCostSavedUsd = Number(
      Math.max(artifactSavedSum, Number(runTotals?.saved ?? 0)).toFixed(6)
    );

    return {
      totalArtifacts: artifacts.length,
      totalBytes,
      totalHits,
      totalMisses,
      hitRate: totalLookups > 0 ? Number((totalHits / totalLookups).toFixed(4)) : 0,
      cumulativeCostSavedUsd,
      byNodeType,
    };
  }

  // ---- Batch Runs CRUD ----

  saveBatchRun(batch: BatchMatrixRecord): void {
    this.ensureInit();
    this.db.run(
      `INSERT OR REPLACE INTO batch_runs
        (id, workflow_id, workflow_name, status, total_jobs, completed_jobs, failed_jobs,
         cache_hits, cache_misses, cost_usd, cost_saved_usd, rows_json, variants_json,
         results_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        batch.id,
        batch.workflowId,
        batch.workflowName,
        batch.status,
        batch.totalJobs,
        batch.completedJobs,
        batch.failedJobs,
        batch.cacheHits,
        batch.cacheMisses,
        batch.costUsd,
        batch.costSavedUsd,
        JSON.stringify(batch.rows),
        JSON.stringify(batch.variants),
        JSON.stringify(batch.results),
        batch.createdAt,
        batch.updatedAt,
      ]
    );
    this.persist();
  }

  getBatchRun(id: string): BatchMatrixRecord | null {
    const row = this.queryOne<Record<string, unknown>>(`SELECT * FROM batch_runs WHERE id = ?`, [id]);
    return row ? this.hydrateBatch(row) : null;
  }

  listBatchRuns(limit = 20): BatchMatrixRecord[] {
    const rows = this.queryAll<Record<string, unknown>>(
      `SELECT * FROM batch_runs ORDER BY updated_at DESC LIMIT ?`,
      [limit]
    );
    return rows.map((r) => this.hydrateBatch(r));
  }

  private hydrateBatch(row: Record<string, unknown>): BatchMatrixRecord {
    return {
      id: String(row.id),
      workflowId: String(row.workflow_id),
      workflowName: String(row.workflow_name ?? ""),
      status: String(row.status) as BatchMatrixRecord["status"],
      totalJobs: Number(row.total_jobs ?? 0),
      completedJobs: Number(row.completed_jobs ?? 0),
      failedJobs: Number(row.failed_jobs ?? 0),
      cacheHits: Number(row.cache_hits ?? 0),
      cacheMisses: Number(row.cache_misses ?? 0),
      costUsd: Number(row.cost_usd ?? 0),
      costSavedUsd: Number(row.cost_saved_usd ?? 0),
      rows: JSON.parse(String(row.rows_json ?? "[]")),
      variants: JSON.parse(String(row.variants_json ?? "[]")),
      results: JSON.parse(String(row.results_json ?? "[]")),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  /** Introspection helper verifying all 6 SQLite tables exist. */
  listTableNames(): string[] {
    const rows = this.queryAll<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC`
    );
    return rows.map((r) => r.name);
  }
}
