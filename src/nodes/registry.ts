/**
 * Central Production Node Registry (42 typed nodes across 7 categories).
 * 100% browser-safe.
 */

import type {
  NodeCategoryId,
  NodeDefinition,
  NodeDefinitionMetadata,
} from "../types/graph.js";
import { AI_NODES } from "./ai-nodes.js";
import { DATA_FLOW_NODES } from "./data-flow-nodes.js";
import { ECOSYSTEM_NODES } from "./ecosystem-nodes.js";
import { MEDIA_NODES } from "./media-nodes.js";

export const NODE_DEFINITIONS: readonly NodeDefinition[] = [
  ...DATA_FLOW_NODES.filter((n) => n.category === "input"),
  ...AI_NODES,
  ...MEDIA_NODES,
  ...DATA_FLOW_NODES.filter((n) => n.category === "data_flow"),
  ...ECOSYSTEM_NODES,
  ...DATA_FLOW_NODES.filter((n) => n.category === "output"),
];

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
