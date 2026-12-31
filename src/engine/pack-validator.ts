import { constants, readFileSync } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { Ajv } from "ajv";
import type { WorkflowDocument } from "../types/graph.js";
import {
  MODEL_CATALOG_AS_OF,
  type WorkflowModelFinding,
  checkModelDeprecation,
  inspectWorkflowModels,
} from "../nodes/model-catalog.js";
import { NODE_REGISTRY } from "../nodes/registry.js";

interface PackNode {
  type: string;
  operation: "identity" | "uppercase" | "concat";
  inputs: Record<string, string>;
  outputs: Record<string, string>;
  fixtures: { inputs: Record<string, unknown>; expected: Record<string, unknown> }[];
}
interface Pack {
  name: string;
  version: string;
  timeoutMs: number;
  license: string;
  permissions: string[];
  nodes: PackNode[];
}
export interface PackReport {
  valid: boolean;
  name?: string;
  version?: string;
  requestedPermissions: string[];
  grantedPermissions: string[];
  checkedNodes: number;
  checkedFixtures: number;
  errors: string[];
  warnings?: string[];
}

export interface WorkflowModelPreflightReport {
  valid: boolean;
  blocked: boolean;
  asOf: typeof MODEL_CATALOG_AS_OF;
  deprecatedModels: WorkflowModelFinding[];
  legacyModels: WorkflowModelFinding[];
  warnings: string[];
  errors: string[];
}

/**
 * Preflights a workflow document against the declarative 2026-12-31 AI model catalog.
 * By default, retired models (such as `sora-2` / `sora-2-pro`) emit warnings while keeping
 * historical workflow JSON loadable and dry-run compatible; pass `{ blockDeprecated: true }`
 * to block live/production submission before execution.
 */
export function preflightWorkflowModels(
  workflow: WorkflowDocument,
  options: { blockDeprecated?: boolean } = {}
): WorkflowModelPreflightReport {
  const { deprecated, legacy } = inspectWorkflowModels(workflow);
  const warnings = deprecated.map((item) => item.message);
  const blocked = Boolean(options.blockDeprecated && deprecated.length > 0);
  const errors = blocked ? [...warnings] : [];
  return {
    valid: !blocked,
    blocked,
    asOf: MODEL_CATALOG_AS_OF,
    deprecatedModels: deprecated,
    legacyModels: legacy,
    warnings,
    errors,
  };
}

const limit = 256 * 1024;
const schemaURL = new URL("../../schemas/nodereel-pack.schema.json", import.meta.url);
const validator = new Ajv({ ownProperties: true, strict: true }).compile<Pack>(
  JSON.parse(readFileSync(schemaURL, "utf8")),
);

async function readManifest(dir: string): Promise<unknown> {
  const root = resolve(dir);
  if (!(await lstat(root)).isDirectory()) throw new Error("Choose a directory, not a symlink.");
  const file = join(root, "nodereel-pack.json");
  const info = await lstat(file);
  if (!info.isFile() || info.size > limit) throw new Error("Use a regular nodereel-pack.json file up to 256 KiB.");
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.ino !== info.ino || stat.dev !== info.dev || stat.size !== info.size) {
      throw new Error("The manifest changed while being read.");
    }
    const buffer = Buffer.alloc(limit + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== info.size) throw new Error("The manifest changed while being read.");
    try {
      return JSON.parse(buffer.toString("utf8", 0, bytesRead), (key, value) => {
        if (["__proto__", "prototype", "constructor"].includes(key)) throw new Error("Reserved property.");
        return value;
      });
    } catch { throw new Error("Invalid JSON or a reserved property in nodereel-pack.json."); }
  } finally { await handle.close(); }
}

async function checkContract(node: PackNode, timeoutMs: number) {
  const worker = new Worker(new URL("../../schemas/check-contract.mjs", import.meta.url), {
    workerData: node, env: {}, execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8, stackSizeMb: 2 },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolveCheck, reject) => {
      timer = setTimeout(() => reject(new Error("Contract check timed out.")), timeoutMs);
      worker.once("message", result => result?.ok === true ? resolveCheck() : reject(new Error(result?.error ?? "Contract mismatch.")));
      worker.once("error", reject);
      worker.once("exit", () => reject(new Error("Contract worker exited before returning a result.")));
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

/** Pack contents are treated as data. Never import a module, run a package
 * script or load a schema from the directory being inspected. */
export async function validateNodePack(directory: string): Promise<PackReport> {
  const report: PackReport = {
    valid: false, requestedPermissions: [], grantedPermissions: [], checkedNodes: 0, checkedFixtures: 0, errors: [],
  };
  try {
    const manifest = await readManifest(directory);
    if (!validator(manifest)) {
      report.errors = (validator.errors ?? []).map(e => `${e.instancePath || "/"} ${e.message}`);
      return report;
    }
    report.name = manifest.name;
    report.version = manifest.version;
    report.requestedPermissions = manifest.permissions;
    const names = new Set<string>();
    for (const { type } of manifest.nodes) {
      if (names.has(type) || NODE_REGISTRY.has(type)) throw new Error(`Duplicate or built-in node type: ${type}.`);
      names.add(type);
    }
    for (const node of manifest.nodes) {
      try { await checkContract(node, manifest.timeoutMs); }
      catch (error) { throw new Error(`${node.type}: ${(error as Error).message}`); }
      for (const fixture of node.fixtures) {
        for (const val of [...Object.values(fixture.inputs), ...Object.values(fixture.expected)]) {
          const notice = checkModelDeprecation(val);
          if (notice) {
            report.warnings = report.warnings ?? [];
            const msg = `${node.type}: ${notice.message}`;
            if (!report.warnings.includes(msg)) report.warnings.push(msg);
          }
        }
      }
      report.checkedNodes++;
      report.checkedFixtures += node.fixtures.length;
    }
    report.valid = true;
  } catch (error) { report.errors.push((error as Error).message); }
  return report;
}
