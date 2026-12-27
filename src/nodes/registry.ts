/**
 * Central Production Node Registry (46 typed nodes across 7 categories).
 * 100% browser-safe.
 */

import type {
  NodeCapability,
  NodeCategoryId,
  NodeDefinition,
  NodeDefinitionMetadata,
} from "../types/graph.js";
import { AI_NODES } from "./ai-nodes.js";
import { DATA_FLOW_NODES } from "./data-flow-nodes.js";
import { ECOSYSTEM_NODES } from "./ecosystem-nodes.js";
import { COMFY_NODE } from "./comfy-node.js";
import { MEDIA_NODES } from "./media-nodes.js";

const DEMO_ONLY = new Set([
  "image.edit", "video.generate", "tts.synthesize", "asr.transcribe", "vision.analyze",
  "ecosystem.thumblab_audit", "ecosystem.hotclip_score",
]);

function withReceipt(def: NodeDefinition): NodeDefinition {
  const capability: NodeCapability = DEMO_ONLY.has(def.type)
    ? "demo"
    : def.usesFfmpeg ? "media" : def.requiresByok ? "byok" : "local";
  return {
    ...def,
    capability,
    requiresByok: capability === "byok",
    estimatedCostUsd: capability === "demo" ? 0 : def.estimatedCostUsd,
    descriptionEn: capability === "demo" ? "Offline demo only. No external model or production analysis runs." : def.descriptionEn,
    descriptionZh: capability === "demo" ? "仅供离线演示，不调用外部模型或正式分析工具。" : def.descriptionZh,
    async execute(ctx) {
      const simulatedInput = [...Object.values(ctx.inputs), ...Object.values(ctx.inputLists ?? {}).flat()]
        .some((v) => v?.verified === false);
      if (!ctx.dryRun && simulatedInput && (def.usesFfmpeg || def.category === "output")) {
        throw new Error("A preview cannot be rendered or exported. Connect a verified input.");
      }
      const preview = ctx.dryRun || simulatedInput || capability === "demo";
      const result = await def.execute(preview ? { ...ctx, dryRun: true } : ctx);
      const verified = !preview && (result.verified ?? capability !== "byok");
      const outputs = Object.fromEntries(Object.entries(result.outputs).map(([id, value]) => {
        const preview = verified ? { ...value.preview, svgDataUrl: undefined, waveform: undefined } : value.preview;
        return [id, { ...value, verified, preview, executionMode: verified ? "real" as const : "simulated" as const }];
      }));
      return {
        ...result,
        outputs,
        verified,
        executionMode: verified ? "real" : "simulated",
        costUsd: verified ? result.costUsd ?? 0 : 0,
      };
    },
  };
}

export const NODE_DEFINITIONS: readonly NodeDefinition[] = [
  ...DATA_FLOW_NODES.filter((n) => n.category === "input"),
  ...AI_NODES,
  ...MEDIA_NODES,
  ...DATA_FLOW_NODES.filter((n) => n.category === "data_flow"),
  ...ECOSYSTEM_NODES,
  COMFY_NODE,
  ...DATA_FLOW_NODES.filter((n) => n.category === "output"),
].map(withReceipt);

export const NODE_REGISTRY: Map<string, NodeDefinition> = new Map(
  NODE_DEFINITIONS.map((def) => [def.type, def])
);

export function getNodeDefinition(type: string): NodeDefinition | undefined {
  return NODE_REGISTRY.get(type);
}

export function listNodeDefinitions(): NodeDefinition[] {
  return [...NODE_DEFINITIONS];
}

export function listNodeMetadata(): NodeDefinitionMetadata[] {
  return NODE_DEFINITIONS.map(({ execute: _exec, ...meta }) => meta);
}

export function getNodesByCategory(category?: NodeCategoryId): NodeDefinitionMetadata[] {
  const all = listNodeMetadata();
  if (!category) return all;
  return all.filter((n) => n.category === category);
}
