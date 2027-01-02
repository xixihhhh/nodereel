/**
 * DAG Cascading Provenance & Commercial Compliance Engine (`nodereel.provenance.v1`).
 * 100% browser-safe & Node-identical (zero `node:*` imports, pure TS SHA-256).
 *
 * Traces every artifact node through the workflow DAG + CAS run receipts:
 *   - Upstream input/source asset SHA-256 fingerprints
 *   - Every AI / generative node traversed (model ID, canonical ID, provider, licenseTier,
 *     lifecycle, canonical params SHA-256, CAS key, synthetic audio/video/image flags)
 *   - Per-platform AI disclosure requirements (Douyin / TikTok / YouTube)
 *   - Commercial compliance rating (`green` | `amber` | `red`)
 *   - C2PA 2.1 semantic claim mapping (compatible with C2PA & CutBridge `verify-provenance`)
 *   - Deterministic cryptographic seal + semantic consistency verifier (`verifyProvenanceBundle`)
 */

import type {
  ArtifactValue,
  NodeDefinition,
  NodeRunRecord,
  RunRecord,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowNode,
} from "../types/graph.js";
import {
  MODEL_CATALOG_AS_OF,
  type ModelLicenseTier,
  type ModelLifecycle,
  checkModelDeprecation,
  findModelEntry,
  resolveModelLicenseTier,
} from "../nodes/model-catalog.js";
import { NODE_REGISTRY } from "../nodes/registry.js";
import {
  DEFAULT_COMFY_PROMPT,
  getComfyWorkflowPreset,
  inspectComfyWorkflow,
} from "./comfy-preflight.js";
import { collectUpstream, detectCyclesAndSchedule, expandSubgraphs } from "./dag.js";
import { canonicalStringify, sha256Hex } from "./hash.js";

export const PROVENANCE_SCHEMA = "nodereel.provenance.v1" as const;
export const PROVENANCE_SCHEMA_VERSION = "1.0" as const;
export const PROVENANCE_GENERATOR = "nodereel@0.7.1" as const;

export type ComplianceStatus = "green" | "amber" | "red";
export type DisclosureSeverity = "none" | "recommended" | "mandatory";
export type DisclosurePlatform = "douyin" | "tiktok" | "youtube";

export const C2PA_DIGITAL_SOURCE_TYPES = {
  digitalCapture: "http://cv.iptc.org/newscodes/digitalsourcetype/digitalCapture",
  computationalCapture: "http://cv.iptc.org/newscodes/digitalsourcetype/computationalCapture",
  compositeWithTrainedAlgorithmicMedia:
    "http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia",
  trainedAlgorithmicMedia:
    "http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia",
} as const;

export interface ProvenanceUpstreamInput {
  nodeId: string;
  nodeType: string;
  label: string;
  sourceKind: "media" | "text" | "table" | "external";
  fileName?: string;
  mimeType: string;
  sha256: string;
  byteSize?: number;
  verified: boolean;
}

export interface ProvenanceAiNodeRecord {
  nodeId: string;
  nodeType: string;
  nodeLabel: string;
  modelId: string;
  canonicalModelId: string;
  provider: string;
  licenseTier: ModelLicenseTier;
  lifecycle: ModelLifecycle | "unknown";
  paramsHash: string;
  cacheKey: string;
  executionMode: "real" | "simulated" | "cached" | "planned";
  verified: boolean;
  generatesSyntheticVideo: boolean;
  generatesSyntheticAudio: boolean;
  generatesSyntheticImage: boolean;
  generatesSyntheticText: boolean;
  retiredAt?: string;
  replacement?: string;
}

export interface ProvenanceOutputArtifact {
  port: string;
  type: string;
  mimeType: string;
  byteSize: number;
  fileName?: string;
  sha256: string;
  artifactHash?: string;
  verified: boolean;
  executionMode: "real" | "simulated" | "cached" | "planned";
}

export interface ProvenanceComplianceDetail {
  status: ComplianceStatus;
  commercialEligible: boolean;
  requiresReview: boolean;
  blocked: boolean;
  licenseTiers: ModelLicenseTier[];
  reasons: string[];
  reasonsZh: string[];
}

export interface PlatformDisclosureRequirement {
  platform: DisclosurePlatform;
  required: boolean;
  severity: DisclosureSeverity;
  label: string;
  labelZh: string;
  reason: string;
  reasonZh: string;
}

export interface ProvenancePlatformDisclosures {
  douyin: PlatformDisclosureRequirement;
  tiktok: PlatformDisclosureRequirement;
  youtube: PlatformDisclosureRequirement;
}

export interface ProvenanceArtifactNode {
  nodeId: string;
  nodeType: string;
  nodeLabel: string;
  isTerminal: boolean;
  lineageChain: string[];
  upstreamInputs: ProvenanceUpstreamInput[];
  aiNodes: ProvenanceAiNodeRecord[];
  outputs: ProvenanceOutputArtifact[];
  containsSyntheticVideo: boolean;
  containsSyntheticAudio: boolean;
  containsSyntheticImage: boolean;
  containsSyntheticMedia: boolean;
  compliance: ProvenanceComplianceDetail;
  lineageDigest: string;
}

export interface C2paActionClaim {
  action: "c2pa.created" | "c2pa.edited" | "c2pa.transcoded" | "c2pa.published";
  softwareAgent: string;
  digitalSourceType: string;
  nodeId: string;
  nodeType: string;
  parameters?: Record<string, unknown>;
}

export interface C2paIngredientClaim {
  title: string;
  format: string;
  relationship: "parentOf" | "componentOf";
  nodeId: string;
  hash: string;
  alg: "sha256";
}

export interface C2paSemanticEnvelope {
  specVersion: "2.1";
  claimGenerator: string;
  digitalSourceType: string;
  actions: C2paActionClaim[];
  ingredients: C2paIngredientClaim[];
  assertions: Array<{
    label: string;
    data: Record<string, unknown>;
  }>;
}

export interface ProvenanceIntegrity {
  algorithm: "sha256";
  workflowSha256: string;
  lineageRootSha256: string;
  claimsSha256: string;
  bundleSha256: string;
}

export interface ProvenanceBundleV1 {
  schema: typeof PROVENANCE_SCHEMA;
  schemaVersion: typeof PROVENANCE_SCHEMA_VERSION;
  generator: string;
  catalogAsOf: string;
  generatedAt: string;
  workflow: {
    id: string;
    name: string;
    version: string;
    nodeCount: number;
    edgeCount: number;
    workflowSha256: string;
  };
  execution: {
    runId?: string;
    mode: "local" | "browser" | "static";
    dryRun: boolean;
    status: string;
    verified: boolean;
    startedAt?: string;
    finishedAt?: string;
  };
  summary: {
    totalArtifacts: number;
    terminalArtifacts: number;
    upstreamInputCount: number;
    aiNodeCount: number;
    licenseTiers: ModelLicenseTier[];
    containsSyntheticVideo: boolean;
    containsSyntheticAudio: boolean;
    containsSyntheticImage: boolean;
    containsSyntheticMedia: boolean;
  };
  compliance: ProvenanceComplianceDetail;
  platformDisclosures: ProvenancePlatformDisclosures;
  artifacts: ProvenanceArtifactNode[];
  c2pa: C2paSemanticEnvelope;
  integrity: ProvenanceIntegrity;
}

export interface BuildProvenanceOptions {
  workflow: WorkflowDocument;
  run?: RunRecord;
  registry?: Map<string, NodeDefinition>;
  /** Optional explicit timestamp for deterministic builds (e.g. inside .nodereel.zip). */
  generatedAt?: string;
  /** Optional node ID filter (defaults to all artifact-producing / terminal & media/AI nodes). */
  targetNodeIds?: string[];
  /** Optional external artifact SHA-256 overrides (e.g. from disk files keyed by nodeId or nodeId:port). */
  artifactHashes?: Record<string, string>;
}

export interface VerifyProvenanceOptions {
  workflow?: WorkflowDocument;
  run?: RunRecord;
  /** Expected real artifact SHA-256 digests keyed by `nodeId`, `nodeId:port`, or `fileName`. */
  artifactHashes?: Record<string, string>;
  /** Expected raw artifact bytes keyed by `nodeId`, `nodeId:port`, or `fileName`. */
  artifactBytes?: Record<string, Uint8Array>;
  registry?: Map<string, NodeDefinition>;
}

export interface ProvenanceVerificationCheck {
  id: string;
  passed: boolean;
  detail: string;
}

export interface ProvenanceVerificationResult {
  valid: boolean;
  schema: string;
  bundleSha256: string;
  computedBundleSha256?: string;
  complianceStatus?: ComplianceStatus;
  checkedArtifacts: number;
  checkedAiNodes: number;
  errors: string[];
  warnings: string[];
  checks: ProvenanceVerificationCheck[];
}

const VALID_LICENSE_TIERS = new Set<ModelLicenseTier>([
  "commercial-api",
  "open-weights-apache2",
  "open-weights-community",
  "local-original",
  "unknown",
]);

const VALID_COMPLIANCE_STATUSES = new Set<ComplianceStatus>(["green", "amber", "red"]);

const LICENSE_TIER_ORDER: Record<ModelLicenseTier, number> = {
  "local-original": 0,
  "open-weights-apache2": 1,
  "commercial-api": 2,
  "open-weights-community": 3,
  unknown: 4,
};

function sortLicenseTiers(tiers: Iterable<ModelLicenseTier>): ModelLicenseTier[] {
  return [...new Set(tiers)].sort((a, b) => LICENSE_TIER_ORDER[a] - LICENSE_TIER_ORDER[b]);
}

function basenameSafe(rawPath: string | undefined): string | undefined {
  if (!rawPath || typeof rawPath !== "string") return undefined;
  const trimmed = rawPath.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("sample://")) return trimmed;
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  const last = parts[parts.length - 1];
  return last ? last.replace(/^[0-9a-f]{64}_/, "") : undefined;
}

/** Deterministic structural fingerprint of a workflow graph (ignores canvas pan/position cosmetics). */
export function computeWorkflowDigest(workflow: WorkflowDocument): string {
  const expanded = expandSubgraphs(workflow);
  const normalizedNodes = [...expanded.nodes]
    .filter((n) => !n.disabled)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((n) => ({
      id: n.id,
      type: n.type,
      params: n.params ?? {},
    }));
  const normalizedEdges = [...expanded.edges]
    .map((e) => ({
      source: e.source,
      sourcePort: e.sourcePort,
      target: e.target,
      targetPort: e.targetPort,
    }))
    .sort((a, b) =>
      canonicalStringify(a).localeCompare(canonicalStringify(b))
    );
  return sha256Hex(
    canonicalStringify({
      id: expanded.id,
      schemaVersion: expanded.schemaVersion,
      nodes: normalizedNodes,
      edges: normalizedEdges,
    })
  );
}

function getEffectiveParams(
  node: WorkflowNode,
  def: NodeDefinition | undefined,
  run?: RunRecord
): Record<string, unknown> {
  const snapParams = run?.snapshot?.parameters?.[node.id];
  if (snapParams && typeof snapParams === "object") {
    return snapParams;
  }
  const merged: Record<string, unknown> = {};
  if (def) {
    for (const schema of def.params) {
      merged[schema.key] =
        node.params?.[schema.key] !== undefined ? node.params[schema.key] : schema.defaultValue;
    }
  }
  for (const [k, v] of Object.entries(node.params ?? {})) {
    if (merged[k] === undefined && v !== undefined) {
      merged[k] = v;
    }
  }
  return merged;
}

function computeArtifactContentSha256(artifact: ArtifactValue): string {
  if (artifact.fileSha256 && /^[a-f0-9]{64}$/i.test(artifact.fileSha256)) {
    return artifact.fileSha256.toLowerCase();
  }
  if (typeof artifact.text === "string" && artifact.text.length > 0) {
    return sha256Hex(artifact.text);
  }
  return sha256Hex(
    canonicalStringify({
      type: artifact.type,
      mimeType: artifact.mimeType,
      data: artifact.data ?? null,
    })
  );
}

function extractComfyAiInfo(
  node: WorkflowNode,
  params: Record<string, unknown>
): {
  isGenerative: boolean;
  modelId: string;
  canonicalModelId: string;
  provider: string;
  licenseTier: ModelLicenseTier;
  generatesVideo: boolean;
  generatesAudio: boolean;
  generatesImage: boolean;
} | null {
  if (node.type !== "comfyui.validate_and_run") return null;
  const presetId = typeof params.preset === "string" ? params.preset : "default";
  const preset = getComfyWorkflowPreset(presetId);
  const rawWorkflow =
    params.workflow &&
    JSON.stringify(params.workflow) !== JSON.stringify(DEFAULT_COMFY_PROMPT)
      ? params.workflow
      : preset?.prompt ?? DEFAULT_COMFY_PROMPT;

  let requiredModels: string[] = [];
  let requiredNodes: string[] = [];
  try {
    const inspected = inspectComfyWorkflow(rawWorkflow);
    requiredModels = inspected.report.requiredModels;
    requiredNodes = inspected.report.requiredNodes;
  } catch {
    requiredModels = [];
    requiredNodes = [];
  }

  if (requiredModels.length === 0 && (!preset || preset.id === "default")) {
    return null;
  }

  const primaryModel = requiredModels[0] ?? preset?.id ?? "comfyui-custom-model";
  const modelJoined = `${presetId} ${requiredModels.join(" ")}`.toLowerCase();
  const licenseTier: ModelLicenseTier =
    preset && preset.id !== "default"
      ? preset.licenseTier
      : requiredModels.length > 0
        ? sortLicenseTiers(requiredModels.map((m) => resolveModelLicenseTier(m))).at(-1) ?? "unknown"
        : "unknown";
  const provider = modelJoined.includes("ltx")
    ? "lightricks"
    : modelJoined.includes("wan")
      ? "alibaba"
      : "comfyui-local";
  const generatesVideo =
    requiredNodes.includes("SaveVideo") ||
    requiredNodes.includes("VHS_VideoCombine") ||
    requiredNodes.includes("CreateVideo") ||
    Boolean(preset && preset.id !== "default");
  const generatesAudio =
    Boolean(preset?.nativeAudio) ||
    requiredNodes.some((n) => /audio/i.test(n));
  const generatesImage =
    !generatesVideo &&
    (requiredNodes.includes("SaveImage") || requiredNodes.includes("PreviewImage"));

  return {
    isGenerative: true,
    modelId: primaryModel,
    canonicalModelId: preset && preset.id !== "default" ? `comfyui:${preset.id}` : primaryModel,
    provider,
    licenseTier,
    generatesVideo,
    generatesAudio,
    generatesImage,
  };
}

function buildAiNodeRecord(
  node: WorkflowNode,
  def: NodeDefinition | undefined,
  params: Record<string, unknown>,
  nodeRun: NodeRunRecord | undefined,
  workflowSha256: string
): ProvenanceAiNodeRecord | null {
  const paramsHash = sha256Hex(canonicalStringify(params));
  const nodeLabel = node.label || def?.labelEn || node.type;
  const executionMode: ProvenanceAiNodeRecord["executionMode"] = nodeRun
    ? nodeRun.executionMode
    : "planned";
  const verified = Boolean(nodeRun?.verified);
  const cacheKey =
    nodeRun?.cacheKey ||
    sha256Hex(canonicalStringify({ workflowSha256, nodeId: node.id, nodeType: node.type, paramsHash }));

  if (node.type === "comfyui.validate_and_run") {
    const comfy = extractComfyAiInfo(node, params);
    if (!comfy) return null;
    return {
      nodeId: node.id,
      nodeType: node.type,
      nodeLabel,
      modelId: comfy.modelId,
      canonicalModelId: comfy.canonicalModelId,
      provider: comfy.provider,
      licenseTier: comfy.licenseTier,
      lifecycle: "active",
      paramsHash,
      cacheKey,
      executionMode,
      verified,
      generatesSyntheticVideo: comfy.generatesVideo,
      generatesSyntheticAudio: comfy.generatesAudio,
      generatesSyntheticImage: comfy.generatesImage,
      generatesSyntheticText: false,
    };
  }

  const isAiNode = def?.category === "ai" || typeof params.model === "string";
  if (!isAiNode) return null;

  const rawModel = typeof params.model === "string" && params.model.trim()
    ? params.model.trim()
    : "unspecified";
  const entry = findModelEntry(rawModel);
  const deprecation = checkModelDeprecation(rawModel);
  const licenseTier = resolveModelLicenseTier(rawModel);
  const provider =
    entry?.provider ??
    (typeof params.provider === "string" && params.provider.trim()
      ? params.provider.trim()
      : "custom");
  const lifecycle: ModelLifecycle | "unknown" = entry?.lifecycle ?? "unknown";

  const generatesSyntheticVideo = node.type === "video.generate";
  const generatesSyntheticAudio =
    node.type === "tts.synthesize" ||
    (node.type === "video.generate" &&
      Boolean(
        entry?.capabilities?.includes("native-audio") ||
          entry?.capabilities?.includes("30+-langs-native-audio") ||
          entry?.capabilities?.includes("audio-to-video")
      ));
  const generatesSyntheticImage =
    node.type === "image.generate" || node.type === "image.edit";
  const generatesSyntheticText =
    node.type === "llm.prompt" ||
    node.type === "llm.structured_json" ||
    node.type === "llm.script_writer" ||
    node.type === "prompt.expand";

  return {
    nodeId: node.id,
    nodeType: node.type,
    nodeLabel,
    modelId: rawModel,
    canonicalModelId: entry?.id ?? rawModel,
    provider,
    licenseTier,
    lifecycle,
    paramsHash,
    cacheKey,
    executionMode,
    verified,
    generatesSyntheticVideo,
    generatesSyntheticAudio,
    generatesSyntheticImage,
    generatesSyntheticText,
    ...(deprecation ? { retiredAt: deprecation.retiredAt, replacement: deprecation.replacement } : {}),
    ...(!deprecation && entry?.replacement ? { replacement: entry.replacement } : {}),
  };
}

export function derivePlatformDisclosures(flags: {
  containsSyntheticVideo: boolean;
  containsSyntheticAudio: boolean;
  containsSyntheticImage: boolean;
  containsAiText: boolean;
}): ProvenancePlatformDisclosures {
  const anySyntheticAv = flags.containsSyntheticVideo || flags.containsSyntheticAudio;
  const anySyntheticMedia = anySyntheticAv || flags.containsSyntheticImage;

  const douyin: PlatformDisclosureRequirement = anySyntheticMedia
    ? {
        platform: "douyin",
        required: true,
        severity: "mandatory",
        label: "AIGC visible + implicit metadata label (Douyin / CAC)",
        labelZh: "必须添加「AI 生成」显式标识与隐式元数据（抖音 / 人工智能生成合成内容标识办法）",
        reason: "Lineage contains synthetic audiovisual or visual media generated by AI models.",
        reasonZh: "血统链包含 AI 生成的合成视频、音频或图像内容，发布前须启用平台 AI 生成标识。",
      }
    : flags.containsAiText
      ? {
          platform: "douyin",
          required: false,
          severity: "recommended",
          label: "Optional AI-assisted script note",
          labelZh: "建议标注「AI 辅助文案」（非强制）",
          reason: "Only AI text/script assistance was used; final media is local-original.",
          reasonZh: "仅使用 AI 辅助脚本/文案，未包含合成音视频画面。",
        }
      : {
          platform: "douyin",
          required: false,
          severity: "none",
          label: "No AI disclosure required",
          labelZh: "无需 AI 生成标识",
          reason: "Pure local-original media pipeline with no synthetic AI assets.",
          reasonZh: "纯本地原创素材与 FFmpeg 确定性处理，不含 AI 合成内容。",
        };

  const tiktok: PlatformDisclosureRequirement = anySyntheticMedia
    ? {
        platform: "tiktok",
        required: true,
        severity: "mandatory",
        label: "AI-generated content toggle + C2PA Content Credentials",
        labelZh: "必须开启 TikTok「AI-generated content」标签并保留 C2PA 凭证",
        reason: "TikTok requires AIGC disclosure for realistic synthetic video, audio, or imagery.",
        reasonZh: "TikTok 要求对 AI 生成或深度合成的音视频/画面开启 AIGC 披露开关并附带 C2PA 元数据。",
      }
    : {
        platform: "tiktok",
        required: false,
        severity: "none",
        label: "No AI disclosure required",
        labelZh: "无需 AIGC 披露",
        reason: "No synthetic AI media in lineage.",
        reasonZh: "血统链中未包含 AI 合成音视频或图像。",
      };

  const youtube: PlatformDisclosureRequirement = anySyntheticAv
    ? {
        platform: "youtube",
        required: true,
        severity: "mandatory",
        label: "Altered or synthetic content disclosure (YouTube Studio)",
        labelZh: "必须在 YouTube Studio 勾选「经过修改或合成的内容」披露",
        reason: "YouTube requires creator disclosure when video or audio includes realistic AI synthesis.",
        reasonZh: "血统链包含 AI 合成视频或语音，按 YouTube 政策须在上传时勾选合成内容披露。",
      }
    : flags.containsSyntheticImage
      ? {
          platform: "youtube",
          required: false,
          severity: "recommended",
          label: "Review realistic synthetic thumbnail / still imagery",
          labelZh: "含 AI 合成图像/封面，若呈写实人物或场景建议披露",
          reason: "Lineage contains AI-generated imagery without synthetic video/audio.",
          reasonZh: "包含 AI 生成图像，若用于写实场景建议在 YouTube Studio 开启披露。",
        }
      : {
          platform: "youtube",
          required: false,
          severity: "none",
          label: "No synthetic disclosure required",
          labelZh: "无需合成内容披露",
          reason: "No synthetic video, audio, or realistic imagery in lineage.",
          reasonZh: "血统链无合成音视频或图像。",
        };

  return { douyin, tiktok, youtube };
}

export function evaluateCompliance(input: {
  aiNodes: ProvenanceAiNodeRecord[];
  containsSyntheticVideo: boolean;
  containsSyntheticAudio: boolean;
  containsSyntheticImage: boolean;
  hasFailedNodes?: boolean;
}): ProvenanceComplianceDetail {
  const tiers: ModelLicenseTier[] =
    input.aiNodes.length > 0
      ? sortLicenseTiers(input.aiNodes.map((n) => n.licenseTier))
      : ["local-original"];

  const reasons: string[] = [];
  const reasonsZh: string[] = [];
  let status: ComplianceStatus = "green";

  const deprecatedNodes = input.aiNodes.filter((n) => n.lifecycle === "deprecated");
  const unknownNodes = input.aiNodes.filter((n) => n.licenseTier === "unknown");
  const communityNodes = input.aiNodes.filter((n) => n.licenseTier === "open-weights-community");
  const legacyNodes = input.aiNodes.filter((n) => n.lifecycle === "legacy");
  const hasSyntheticMedia =
    input.containsSyntheticVideo || input.containsSyntheticAudio || input.containsSyntheticImage;

  if (input.hasFailedNodes) {
    status = "red";
    reasons.push("Execution contains failed nodes; artifacts cannot be cleared for release.");
    reasonsZh.push("本次运行存在失败节点，产物不能直接用于商用发布。");
  }

  if (deprecatedNodes.length > 0) {
    status = "red";
    const list = deprecatedNodes.map((n) => `${n.nodeId} (${n.modelId})`).join(", ");
    reasons.push(`Retired/deprecated model detected in lineage: ${list}. Migrate before commercial use.`);
    reasonsZh.push(`血统链包含已停服/退役模型：${list}，商用前必须迁移替换。`);
  }

  if (unknownNodes.length > 0) {
    status = "red";
    const list = unknownNodes.map((n) => `${n.nodeId} (${n.modelId})`).join(", ");
    reasons.push(`Unregistered model with unknown commercial license: ${list}.`);
    reasonsZh.push(`存在未登记且商用许可不明的模型：${list}，需法务核验或替换为已登记模型。`);
  }

  if (communityNodes.length > 0) {
    if (status === "green") status = "amber";
    const list = communityNodes.map((n) => `${n.nodeId} (${n.canonicalModelId})`).join(", ");
    reasons.push(
      `Open-weights community license requires commercial threshold & attribution review: ${list}.`
    );
    reasonsZh.push(
      `包含社区开源权重许可模型（需核验商用营收门槛与归属条款）：${list}。`
    );
  }

  if (legacyNodes.length > 0) {
    if (status === "green") status = "amber";
    const list = legacyNodes.map((n) => `${n.nodeId} (${n.modelId})`).join(", ");
    reasons.push(`Legacy model in lineage (${list}); consider upgrading to active frontline presets.`);
    reasonsZh.push(`血统链包含旧版模型（${list}），建议升级至当前主力预设。`);
  }

  if (hasSyntheticMedia) {
    if (status === "green") status = "amber";
    const kinds: string[] = [];
    const kindsZh: string[] = [];
    if (input.containsSyntheticVideo) {
      kinds.push("video");
      kindsZh.push("视频");
    }
    if (input.containsSyntheticAudio) {
      kinds.push("audio");
      kindsZh.push("音频");
    }
    if (input.containsSyntheticImage) {
      kinds.push("image");
      kindsZh.push("图像");
    }
    reasons.push(
      `Contains AI-generated synthetic ${kinds.join("/")}; mandatory platform AIGC disclosure applies (Douyin / TikTok / YouTube).`
    );
    reasonsZh.push(
      `产物含 AI 合成${kindsZh.join("、")}内容，发布至抖音 / TikTok / YouTube 时须按平台规范标注 AI 生成标识。`
    );
  }

  if (reasons.length === 0) {
    if (input.aiNodes.length === 0) {
      reasons.push("Pure local-original media and deterministic FFmpeg transforms. Ready for commercial distribution.");
      reasonsZh.push("纯本地原创素材与确定性 FFmpeg 处理，无第三方 AI 许可风险，可直接商用。");
    } else {
      reasons.push(
        `All AI nodes use cleared ${tiers.join(" / ")} text-only licenses with no synthetic audiovisual media.`
      );
      reasonsZh.push(
        `所有 AI 节点均使用已核验的 ${tiers.join(" / ")} 文本许可且无合成音视频，可直接商用。`
      );
    }
  }

  return {
    status,
    commercialEligible: status !== "red",
    requiresReview: status === "amber",
    blocked: status === "red",
    licenseTiers: tiers,
    reasons,
    reasonsZh,
  };
}

function computeLineageDigest(artifact: Omit<ProvenanceArtifactNode, "lineageDigest">): string {
  return sha256Hex(canonicalStringify(artifact));
}

function computeIntegritySeal(
  bundleWithoutIntegrity: Omit<ProvenanceBundleV1, "integrity">
): ProvenanceIntegrity {
  const workflowSha256 = bundleWithoutIntegrity.workflow.workflowSha256;
  const lineageRootSha256 = sha256Hex(
    canonicalStringify(
      bundleWithoutIntegrity.artifacts.map((a) => ({
        nodeId: a.nodeId,
        lineageDigest: a.lineageDigest,
      }))
    )
  );
  const claimsSha256 = sha256Hex(
    canonicalStringify({
      compliance: bundleWithoutIntegrity.compliance,
      platformDisclosures: bundleWithoutIntegrity.platformDisclosures,
      c2pa: bundleWithoutIntegrity.c2pa,
    })
  );
  const bundleSha256 = sha256Hex(
    canonicalStringify({
      schema: bundleWithoutIntegrity.schema,
      schemaVersion: bundleWithoutIntegrity.schemaVersion,
      generator: bundleWithoutIntegrity.generator,
      catalogAsOf: bundleWithoutIntegrity.catalogAsOf,
      generatedAt: bundleWithoutIntegrity.generatedAt,
      workflow: bundleWithoutIntegrity.workflow,
      execution: bundleWithoutIntegrity.execution,
      summary: bundleWithoutIntegrity.summary,
      compliance: bundleWithoutIntegrity.compliance,
      platformDisclosures: bundleWithoutIntegrity.platformDisclosures,
      artifacts: bundleWithoutIntegrity.artifacts,
      c2pa: bundleWithoutIntegrity.c2pa,
      workflowSha256,
      lineageRootSha256,
      claimsSha256,
    })
  );
  return {
    algorithm: "sha256",
    workflowSha256,
    lineageRootSha256,
    claimsSha256,
    bundleSha256,
  };
}

function selectArtifactNodeIds(
  workflow: WorkflowDocument,
  registry: Map<string, NodeDefinition>,
  targetNodeIds?: string[]
): { selected: string[]; terminalSet: Set<string> } {
  const activeNodes = workflow.nodes.filter((n) => !n.disabled);
  const activeIds = new Set(activeNodes.map((n) => n.id));
  const outDegree = new Map<string, number>();
  for (const n of activeNodes) outDegree.set(n.id, 0);
  for (const e of workflow.edges) {
    if (activeIds.has(e.source) && activeIds.has(e.target)) {
      outDegree.set(e.source, (outDegree.get(e.source) ?? 0) + 1);
    }
  }
  const terminalSet = new Set(
    activeNodes.filter((n) => (outDegree.get(n.id) ?? 0) === 0).map((n) => n.id)
  );

  if (targetNodeIds && targetNodeIds.length > 0) {
    const filtered = targetNodeIds.filter((id) => activeIds.has(id));
    return { selected: [...new Set(filtered)].sort(), terminalSet };
  }

  // Track every terminal node + output/ecosystem/media/AI deliverable node
  const selected = activeNodes
    .filter((n) => {
      if (terminalSet.has(n.id)) return true;
      const def = registry.get(n.type);
      return (
        def?.category === "output" ||
        def?.category === "ecosystem" ||
        n.type === "video.generate" ||
        n.type === "image.generate" ||
        n.type === "tts.synthesize" ||
        n.type === "comfyui.validate_and_run"
      );
    })
    .map((n) => n.id);

  const unique = selected.length > 0 ? [...new Set(selected)] : activeNodes.map((n) => n.id);
  return { selected: unique, terminalSet };
}

/**
 * Builds a deterministic `nodereel.provenance.v1` JSON bundle tracing every artifact node's
 * full upstream DAG lineage, AI model licenses, platform disclosure obligations, and C2PA claims.
 */
export function buildProvenanceBundle(options: BuildProvenanceOptions): ProvenanceBundleV1 {
  const registry = options.registry ?? NODE_REGISTRY;
  const sourceWorkflow = options.run?.snapshot?.workflow ?? options.workflow;
  const workflow = expandSubgraphs(sourceWorkflow, options.run?.snapshot?.subgraphs ?? {});
  const run = options.run;
  const workflowSha256 = computeWorkflowDigest(workflow);

  const schedule = detectCyclesAndSchedule(workflow);
  const topoOrder = schedule.hasCycle
    ? workflow.nodes.filter((n) => !n.disabled).map((n) => n.id)
    : schedule.layers.flat();
  const topoIndex = new Map<string, number>(topoOrder.map((id, idx) => [id, idx]));
  const nodeMap = new Map<string, WorkflowNode>(workflow.nodes.map((n) => [n.id, n]));
  const nodeRunMap = new Map<string, NodeRunRecord>(
    (run?.nodeRuns ?? []).map((nr) => [nr.nodeId, nr])
  );

  // Precompute incoming edges per node
  const incomingByNode = new Map<string, WorkflowEdge[]>();
  for (const edge of workflow.edges) {
    const list = incomingByNode.get(edge.target) ?? [];
    list.push(edge);
    incomingByNode.set(edge.target, list);
  }

  // Precompute AI record & upstream input descriptor for every active node
  const aiRecordByNode = new Map<string, ProvenanceAiNodeRecord>();
  const inputRecordByNode = new Map<string, ProvenanceUpstreamInput>();

  for (const node of workflow.nodes) {
    if (node.disabled) continue;
    const def = registry.get(node.type);
    const params = getEffectiveParams(node, def, run);
    const nodeRun = nodeRunMap.get(node.id);

    const aiRec = buildAiNodeRecord(node, def, params, nodeRun, workflowSha256);
    if (aiRec) {
      aiRecordByNode.set(node.id, aiRec);
    }

    const incoming = incomingByNode.get(node.id) ?? [];
    const isSourceNode = def?.category === "input" || incoming.length === 0;
    if (isSourceNode && !aiRec) {
      const firstOutput = nodeRun?.outputs ? Object.values(nodeRun.outputs)[0] : undefined;
      const explicitHash = options.artifactHashes?.[node.id];
      const filePathParam = typeof params.filePath === "string" ? params.filePath : undefined;
      const fileName =
        basenameSafe(firstOutput?.filePath) ?? basenameSafe(filePathParam);
      const sourceKind: ProvenanceUpstreamInput["sourceKind"] =
        node.type === "input.media"
          ? "media"
          : node.type === "input.csv_batch"
            ? "table"
            : node.type === "input.text"
              ? "text"
              : "external";
      const sha256 =
        explicitHash ??
        (firstOutput
          ? computeArtifactContentSha256(firstOutput)
          : sha256Hex(
              canonicalStringify({
                nodeId: node.id,
                nodeType: node.type,
                params,
              })
            ));
      inputRecordByNode.set(node.id, {
        nodeId: node.id,
        nodeType: node.type,
        label: node.label || def?.labelEn || node.type,
        sourceKind,
        ...(fileName ? { fileName } : {}),
        mimeType:
          firstOutput?.mimeType ??
          (sourceKind === "media"
            ? "video/mp4"
            : sourceKind === "table"
              ? "text/csv"
              : "text/plain"),
        sha256,
        ...(firstOutput ? { byteSize: firstOutput.byteSize } : {}),
        verified: Boolean(firstOutput?.verified),
      });
    }
  }

  const { selected, terminalSet } = selectArtifactNodeIds(
    workflow,
    registry,
    options.targetNodeIds
  );

  // Order selected artifact nodes topologically (deterministic)
  selected.sort((a, b) => (topoIndex.get(a) ?? 9999) - (topoIndex.get(b) ?? 9999) || a.localeCompare(b));

  const artifacts: ProvenanceArtifactNode[] = [];
  const allUpstreamMap = new Map<string, ProvenanceUpstreamInput>();
  const allAiMap = new Map<string, ProvenanceAiNodeRecord>();

  for (const nodeId of selected) {
    const node = nodeMap.get(nodeId);
    if (!node || node.disabled) continue;
    const def = registry.get(node.type);
    const params = getEffectiveParams(node, def, run);
    const nodeRun = nodeRunMap.get(nodeId);

    const ancestorSet = collectUpstream(workflow, [nodeId]);
    const lineageChain = [...ancestorSet]
      .filter((id) => nodeMap.has(id) && !nodeMap.get(id)!.disabled)
      .sort((a, b) => (topoIndex.get(a) ?? 9999) - (topoIndex.get(b) ?? 9999) || a.localeCompare(b));

    const upstreamInputs: ProvenanceUpstreamInput[] = [];
    const aiNodes: ProvenanceAiNodeRecord[] = [];
    for (const ancId of lineageChain) {
      const inp = inputRecordByNode.get(ancId);
      if (inp) {
        upstreamInputs.push(inp);
        allUpstreamMap.set(ancId, inp);
      }
      const ai = aiRecordByNode.get(ancId);
      if (ai) {
        aiNodes.push(ai);
        allAiMap.set(ancId, ai);
      }
    }

    // Build output artifacts list
    const outputs: ProvenanceOutputArtifact[] = [];
    if (nodeRun?.outputs && Object.keys(nodeRun.outputs).length > 0) {
      const sortedPorts = Object.keys(nodeRun.outputs).sort();
      for (const port of sortedPorts) {
        const val = nodeRun.outputs[port]!;
        const fileName = basenameSafe(val.filePath);
        const overrideHash =
          options.artifactHashes?.[`${nodeId}:${port}`] ??
          options.artifactHashes?.[nodeId] ??
          (fileName ? options.artifactHashes?.[fileName] : undefined);
        outputs.push({
          port,
          type: val.type,
          mimeType: val.mimeType,
          byteSize: val.byteSize,
          ...(fileName ? { fileName } : {}),
          sha256: overrideHash ?? computeArtifactContentSha256(val),
          ...(val.hash ? { artifactHash: val.hash } : {}),
          verified: val.verified === true,
          executionMode: val.executionMode ?? nodeRun.executionMode,
        });
      }
    } else {
      const declaredOutputs = def?.outputs ?? [{ id: "out", type: "any" }];
      for (const outDef of declaredOutputs) {
        const overrideHash =
          options.artifactHashes?.[`${nodeId}:${outDef.id}`] ??
          options.artifactHashes?.[nodeId];
        const plannedSha =
          overrideHash ??
          sha256Hex(
            canonicalStringify({
              workflowSha256,
              nodeId,
              port: outDef.id,
              params,
              lineageChain,
            })
          );
        outputs.push({
          port: outDef.id,
          type: outDef.type,
          mimeType:
            outDef.type === "video"
              ? "video/mp4"
              : outDef.type === "audio"
                ? "audio/mpeg"
                : outDef.type === "image"
                  ? "image/png"
                  : outDef.type === "subtitle"
                    ? "application/x-subrip"
                    : outDef.type === "text"
                      ? "text/plain"
                      : "application/json",
          byteSize: 0,
          sha256: plannedSha,
          verified: false,
          executionMode: "planned",
        });
      }
    }

    const containsSyntheticVideo = aiNodes.some((n) => n.generatesSyntheticVideo);
    const containsSyntheticAudio = aiNodes.some((n) => n.generatesSyntheticAudio);
    const containsSyntheticImage = aiNodes.some((n) => n.generatesSyntheticImage);
    const containsSyntheticMedia =
      containsSyntheticVideo || containsSyntheticAudio || containsSyntheticImage;
    const chainHasFailure = lineageChain.some((id) => nodeRunMap.get(id)?.status === "failed");

    const compliance = evaluateCompliance({
      aiNodes,
      containsSyntheticVideo,
      containsSyntheticAudio,
      containsSyntheticImage,
      hasFailedNodes: chainHasFailure,
    });

    const artifactWithoutDigest: Omit<ProvenanceArtifactNode, "lineageDigest"> = {
      nodeId,
      nodeType: node.type,
      nodeLabel: node.label || def?.labelEn || node.type,
      isTerminal: terminalSet.has(nodeId),
      lineageChain,
      upstreamInputs,
      aiNodes,
      outputs,
      containsSyntheticVideo,
      containsSyntheticAudio,
      containsSyntheticImage,
      containsSyntheticMedia,
      compliance,
    };

    artifacts.push({
      ...artifactWithoutDigest,
      lineageDigest: computeLineageDigest(artifactWithoutDigest),
    });
  }

  // Also capture any AI / input nodes present in workflow even if disconnected
  for (const [id, ai] of aiRecordByNode.entries()) {
    if (!allAiMap.has(id)) allAiMap.set(id, ai);
  }
  for (const [id, inp] of inputRecordByNode.entries()) {
    if (!allUpstreamMap.has(id)) allUpstreamMap.set(id, inp);
  }

  const allAiNodes = [...allAiMap.values()].sort(
    (a, b) => (topoIndex.get(a.nodeId) ?? 9999) - (topoIndex.get(b.nodeId) ?? 9999) || a.nodeId.localeCompare(b.nodeId)
  );
  const allUpstreams = [...allUpstreamMap.values()].sort(
    (a, b) => (topoIndex.get(a.nodeId) ?? 9999) - (topoIndex.get(b.nodeId) ?? 9999) || a.nodeId.localeCompare(b.nodeId)
  );

  const containsSyntheticVideo = allAiNodes.some((n) => n.generatesSyntheticVideo);
  const containsSyntheticAudio = allAiNodes.some((n) => n.generatesSyntheticAudio);
  const containsSyntheticImage = allAiNodes.some((n) => n.generatesSyntheticImage);
  const containsSyntheticMedia =
    containsSyntheticVideo || containsSyntheticAudio || containsSyntheticImage;
  const containsAiText = allAiNodes.some((n) => n.generatesSyntheticText);

  const hasFailedNodes = Boolean(
    run && (run.status === "failed" || run.nodeRuns.some((nr) => nr.status === "failed"))
  );

  const compliance = evaluateCompliance({
    aiNodes: allAiNodes,
    containsSyntheticVideo,
    containsSyntheticAudio,
    containsSyntheticImage,
    hasFailedNodes,
  });

  const platformDisclosures = derivePlatformDisclosures({
    containsSyntheticVideo,
    containsSyntheticAudio,
    containsSyntheticImage,
    containsAiText,
  });

  const digitalSourceType = !containsSyntheticMedia
    ? C2PA_DIGITAL_SOURCE_TYPES.digitalCapture
    : allUpstreams.some((u) => u.sourceKind === "media")
      ? C2PA_DIGITAL_SOURCE_TYPES.compositeWithTrainedAlgorithmicMedia
      : C2PA_DIGITAL_SOURCE_TYPES.trainedAlgorithmicMedia;

  const actions: C2paActionClaim[] = topoOrder
    .filter((id) => nodeMap.has(id) && !nodeMap.get(id)!.disabled)
    .map((id) => {
      const node = nodeMap.get(id)!;
      const def = registry.get(node.type);
      const ai = aiRecordByNode.get(id);
      const action: C2paActionClaim["action"] = ai
        ? "c2pa.created"
        : def?.category === "output"
          ? "c2pa.published"
          : def?.usesFfmpeg
            ? "c2pa.transcoded"
            : "c2pa.edited";
      return {
        action,
        softwareAgent: ai ? `${PROVENANCE_GENERATOR} (${ai.canonicalModelId})` : PROVENANCE_GENERATOR,
        digitalSourceType: ai
          ? C2PA_DIGITAL_SOURCE_TYPES.trainedAlgorithmicMedia
          : C2PA_DIGITAL_SOURCE_TYPES.digitalCapture,
        nodeId: id,
        nodeType: node.type,
        ...(ai
          ? {
              parameters: {
                modelId: ai.modelId,
                canonicalModelId: ai.canonicalModelId,
                provider: ai.provider,
                licenseTier: ai.licenseTier,
                paramsHash: ai.paramsHash,
              },
            }
          : {}),
      };
    });

  const ingredients: C2paIngredientClaim[] = allUpstreams.map((inp) => ({
    title: inp.fileName ?? inp.label,
    format: inp.mimeType,
    relationship: inp.sourceKind === "media" ? "parentOf" : "componentOf",
    nodeId: inp.nodeId,
    hash: inp.sha256,
    alg: "sha256",
  }));

  const lineageRootPreview = sha256Hex(
    canonicalStringify(
      artifacts.map((a) => ({
        nodeId: a.nodeId,
        lineageDigest: a.lineageDigest,
      }))
    )
  );

  const c2pa: C2paSemanticEnvelope = {
    specVersion: "2.1",
    claimGenerator: `NodeReel/${PROVENANCE_GENERATOR.split("@")[1] ?? "0.7.1"}`,
    digitalSourceType,
    actions,
    ingredients,
    assertions: [
      {
        label: "c2pa.actions",
        data: {
          actionCount: actions.length,
          digitalSourceType,
        },
      },
      {
        label: "nodereel.provenance.v1",
        data: {
          workflowId: workflow.id,
          workflowSha256,
          lineageRootSha256: lineageRootPreview,
          complianceStatus: compliance.status,
          licenseTiers: compliance.licenseTiers,
          containsSyntheticVideo,
          containsSyntheticAudio,
          containsSyntheticImage,
        },
      },
    ],
  };

  const generatedAt =
    options.generatedAt ??
    run?.finishedAt ??
    run?.startedAt ??
    workflow.updatedAt ??
    `${MODEL_CATALOG_AS_OF}T00:00:00.000Z`;

  const withoutIntegrity: Omit<ProvenanceBundleV1, "integrity"> = {
    schema: PROVENANCE_SCHEMA,
    schemaVersion: PROVENANCE_SCHEMA_VERSION,
    generator: PROVENANCE_GENERATOR,
    catalogAsOf: MODEL_CATALOG_AS_OF,
    generatedAt,
    workflow: {
      id: workflow.id,
      name: workflow.name,
      version: workflow.version,
      nodeCount: workflow.nodes.filter((n) => !n.disabled).length,
      edgeCount: workflow.edges.length,
      workflowSha256,
    },
    execution: {
      ...(run ? { runId: run.id } : {}),
      mode: run ? run.mode : "static",
      dryRun: run ? run.dryRun : true,
      status: run ? run.status : "static",
      verified: Boolean(run?.verified),
      ...(run?.startedAt ? { startedAt: run.startedAt } : {}),
      ...(run?.finishedAt ? { finishedAt: run.finishedAt } : {}),
    },
    summary: {
      totalArtifacts: artifacts.length,
      terminalArtifacts: artifacts.filter((a) => a.isTerminal).length,
      upstreamInputCount: allUpstreams.length,
      aiNodeCount: allAiNodes.length,
      licenseTiers: compliance.licenseTiers,
      containsSyntheticVideo,
      containsSyntheticAudio,
      containsSyntheticImage,
      containsSyntheticMedia,
    },
    compliance,
    platformDisclosures,
    artifacts,
    c2pa,
  };

  return {
    ...withoutIntegrity,
    integrity: computeIntegritySeal(withoutIntegrity),
  };
}

function safeParseProvenanceInput(input: unknown): ProvenanceBundleV1 {
  if (typeof input === "string") {
    return JSON.parse(input, (key, value) => {
      if (key === "__proto__" || key === "prototype" || key === "constructor") {
        throw new Error(`Reserved JSON key "${key}" rejected in provenance bundle.`);
      }
      return value;
    }) as ProvenanceBundleV1;
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Provenance input must be a JSON object or JSON string.");
  }
  return input as ProvenanceBundleV1;
}

/**
 * Deterministic provenance verifier.
 * Detects:
 *   1. Structural/schema forgery or prototype pollution
 *   2. Per-artifact `lineageDigest` tampering (altered outputs, inputs, AI models, or paramsHash)
 *   3. Semantic forgery (e.g. downgrading `red` -> `green`, stripping AIGC disclosure, or falsifying a catalog model's licenseTier/lifecycle even if hashes were recomputed)
 *   4. Master `bundleSha256` / `lineageRootSha256` / `claimsSha256` seal mismatches
 *   5. External artifact hash / byte mismatches or workflow graph mismatch
 */
export function verifyProvenanceBundle(
  input: ProvenanceBundleV1 | string | unknown,
  options: VerifyProvenanceOptions = {}
): ProvenanceVerificationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const checks: ProvenanceVerificationCheck[] = [];

  let bundle: ProvenanceBundleV1;
  try {
    bundle = safeParseProvenanceInput(input);
  } catch (err) {
    return {
      valid: false,
      schema: "unknown",
      bundleSha256: "",
      checkedArtifacts: 0,
      checkedAiNodes: 0,
      errors: [err instanceof Error ? err.message : String(err)],
      warnings,
      checks: [{ id: "parse", passed: false, detail: "Failed to parse provenance bundle JSON." }],
    };
  }

  const claimedSha =
    typeof bundle.integrity?.bundleSha256 === "string" ? bundle.integrity.bundleSha256 : "";

  // 1. Schema check
  const schemaOk =
    bundle.schema === PROVENANCE_SCHEMA &&
    bundle.schemaVersion === PROVENANCE_SCHEMA_VERSION &&
    bundle.integrity?.algorithm === "sha256" &&
    Array.isArray(bundle.artifacts) &&
    Boolean(bundle.workflow?.workflowSha256) &&
    Boolean(bundle.compliance) &&
    Boolean(bundle.platformDisclosures) &&
    Boolean(bundle.c2pa);

  checks.push({
    id: "schema",
    passed: schemaOk,
    detail: schemaOk
      ? `Valid ${PROVENANCE_SCHEMA} structure`
      : `Invalid schema "${String(bundle.schema)}" or missing required sections.`,
  });
  if (!schemaOk) {
    errors.push(`Unsupported or malformed provenance schema "${String(bundle.schema)}".`);
    return {
      valid: false,
      schema: String(bundle.schema ?? "unknown"),
      bundleSha256: claimedSha,
      checkedArtifacts: 0,
      checkedAiNodes: 0,
      errors,
      warnings,
      checks,
    };
  }

  if (!VALID_COMPLIANCE_STATUSES.has(bundle.compliance.status)) {
    errors.push(`Invalid compliance status "${String(bundle.compliance.status)}".`);
  }

  // 2. Per-artifact lineageDigest + AI catalog license/lifecycle forgery check
  let lineageOk = true;
  let catalogConsistencyOk = true;
  let checkedAiNodes = 0;
  const seenAiNodes = new Map<string, ProvenanceAiNodeRecord>();

  for (const artifact of bundle.artifacts) {
    const { lineageDigest, ...rest } = artifact;
    const expectedLineage = computeLineageDigest(rest);
    if (lineageDigest !== expectedLineage) {
      lineageOk = false;
      errors.push(
        `LINEAGE_DIGEST_MISMATCH on node "${artifact.nodeId}" (expected ${expectedLineage.slice(0, 12)}, got ${String(lineageDigest).slice(0, 12)}).`
      );
    }

    // Check internal consistency of artifact synthetic flags & compliance
    const actualSynVid = artifact.aiNodes.some((n) => n.generatesSyntheticVideo);
    const actualSynAud = artifact.aiNodes.some((n) => n.generatesSyntheticAudio);
    const actualSynImg = artifact.aiNodes.some((n) => n.generatesSyntheticImage);
    const actualSynMed = actualSynVid || actualSynAud || actualSynImg;
    if (
      artifact.containsSyntheticVideo !== actualSynVid ||
      artifact.containsSyntheticAudio !== actualSynAud ||
      artifact.containsSyntheticImage !== actualSynImg ||
      artifact.containsSyntheticMedia !== actualSynMed
    ) {
      catalogConsistencyOk = false;
      errors.push(`FORGED_SYNTHETIC_FLAGS on artifact "${artifact.nodeId}".`);
    }

    const expectedNodeCompliance = evaluateCompliance({
      aiNodes: artifact.aiNodes,
      containsSyntheticVideo: actualSynVid,
      containsSyntheticAudio: actualSynAud,
      containsSyntheticImage: actualSynImg,
      hasFailedNodes: bundle.execution.status === "failed" && artifact.compliance.status === "red",
    });
    if (
      artifact.compliance.status !== expectedNodeCompliance.status &&
      !(artifact.compliance.status === "red" && expectedNodeCompliance.status !== "red")
    ) {
      catalogConsistencyOk = false;
      errors.push(
        `FORGED_NODE_COMPLIANCE on "${artifact.nodeId}": claimed "${artifact.compliance.status}", derived "${expectedNodeCompliance.status}".`
      );
    }

    for (const ai of artifact.aiNodes) {
      checkedAiNodes += 1;
      seenAiNodes.set(ai.nodeId, ai);
      if (!VALID_LICENSE_TIERS.has(ai.licenseTier)) {
        catalogConsistencyOk = false;
        errors.push(`Invalid licenseTier "${String(ai.licenseTier)}" on AI node "${ai.nodeId}".`);
      }
      const catalogEntry = findModelEntry(ai.modelId);
      if (catalogEntry) {
        if (ai.licenseTier !== catalogEntry.licenseTier) {
          catalogConsistencyOk = false;
          errors.push(
            `FORGED_LICENSE_TIER on node "${ai.nodeId}" (${ai.modelId}): claimed "${ai.licenseTier}", catalog mandates "${catalogEntry.licenseTier}".`
          );
        }
        if (ai.lifecycle !== catalogEntry.lifecycle) {
          catalogConsistencyOk = false;
          errors.push(
            `FORGED_MODEL_LIFECYCLE on node "${ai.nodeId}" (${ai.modelId}): claimed "${ai.lifecycle}", catalog mandates "${catalogEntry.lifecycle}".`
          );
        }
      }
    }
  }

  checks.push({
    id: "lineage_digests",
    passed: lineageOk,
    detail: lineageOk
      ? `Verified ${bundle.artifacts.length} artifact lineage digests`
      : "One or more artifact lineage digests failed verification.",
  });

  // 3. Global compliance & platform disclosure semantic consistency check (blocks recomputed forged claims)
  const uniqueAiList = [...seenAiNodes.values()];
  const derivedSynVid = uniqueAiList.some((n) => n.generatesSyntheticVideo);
  const derivedSynAud = uniqueAiList.some((n) => n.generatesSyntheticAudio);
  const derivedSynImg = uniqueAiList.some((n) => n.generatesSyntheticImage);
  const derivedAiText = uniqueAiList.some((n) => n.generatesSyntheticText);
  const derivedCompliance = evaluateCompliance({
    aiNodes: uniqueAiList,
    containsSyntheticVideo: derivedSynVid,
    containsSyntheticAudio: derivedSynAud,
    containsSyntheticImage: derivedSynImg,
    hasFailedNodes: bundle.execution.status === "failed",
  });
  const derivedDisclosures = derivePlatformDisclosures({
    containsSyntheticVideo: derivedSynVid,
    containsSyntheticAudio: derivedSynAud,
    containsSyntheticImage: derivedSynImg,
    containsAiText: derivedAiText,
  });

  const severityRank: Record<ComplianceStatus, number> = { green: 0, amber: 1, red: 2 };
  if (severityRank[bundle.compliance.status] < severityRank[derivedCompliance.status]) {
    catalogConsistencyOk = false;
    errors.push(
      `FORGED_COMPLIANCE_CLAIM: claimed "${bundle.compliance.status}", but AI lineage requires at least "${derivedCompliance.status}".`
    );
  }
  for (const platform of ["douyin", "tiktok", "youtube"] as const) {
    if (derivedDisclosures[platform].required && !bundle.platformDisclosures[platform]?.required) {
      catalogConsistencyOk = false;
      errors.push(
        `FORGED_DISCLOSURE_CLAIM: platform "${platform}" disclosure was suppressed despite synthetic media in lineage.`
      );
    }
  }

  checks.push({
    id: "compliance_semantics",
    passed: catalogConsistencyOk,
    detail: catalogConsistencyOk
      ? `Compliance (${bundle.compliance.status}) and platform disclosures match DAG lineage`
      : "Detected forged compliance tier, license claim, or suppressed platform disclosure.",
  });

  // 4. Master cryptographic seal verification (workflowSha256, lineageRootSha256, claimsSha256, bundleSha256)
  const { integrity, ...withoutIntegrity } = bundle;
  const recomputed = computeIntegritySeal(withoutIntegrity);
  let sealOk = true;

  if (integrity.workflowSha256 !== bundle.workflow.workflowSha256) {
    sealOk = false;
    errors.push("WORKFLOW_SHA256_MISMATCH between workflow header and integrity seal.");
  }
  if (integrity.lineageRootSha256 !== recomputed.lineageRootSha256) {
    sealOk = false;
    errors.push("LINEAGE_ROOT_MISMATCH: artifact lineage tree was modified after sealing.");
  }
  if (integrity.claimsSha256 !== recomputed.claimsSha256) {
    sealOk = false;
    errors.push("CLAIMS_SHA256_MISMATCH: compliance, disclosure, or C2PA claims were tampered with.");
  }
  if (integrity.bundleSha256 !== recomputed.bundleSha256) {
    sealOk = false;
    errors.push(
      `BUNDLE_SHA256_MISMATCH (tampering detected: expected ${recomputed.bundleSha256.slice(0, 12)}, got ${String(integrity.bundleSha256).slice(0, 12)}).`
    );
  }

  checks.push({
    id: "cryptographic_seal",
    passed: sealOk,
    detail: sealOk
      ? `SHA-256 bundle seal verified (${recomputed.bundleSha256.slice(0, 16)})`
      : "Cryptographic SHA-256 seal mismatch (bundle tampering detected).",
  });

  // 5. Optional workflow cross-check
  if (options.workflow) {
    const actualWfSha = computeWorkflowDigest(options.workflow);
    const wfOk = actualWfSha === bundle.workflow.workflowSha256;
    checks.push({
      id: "workflow_binding",
      passed: wfOk,
      detail: wfOk
        ? `Workflow digest matches (${actualWfSha.slice(0, 16)})`
        : "WORKFLOW_MISMATCH: provenance bundle belongs to a different workflow graph.",
    });
    if (!wfOk) {
      errors.push(
        `WORKFLOW_MISMATCH: bundle workflowSha256 (${bundle.workflow.workflowSha256.slice(0, 12)}) does not match provided workflow (${actualWfSha.slice(0, 12)}).`
      );
    }
  }

  // 6. Optional RunRecord cross-check
  if (options.run) {
    let runOk = true;
    const runNodeMap = new Map(options.run.nodeRuns.map((nr) => [nr.nodeId, nr]));
    for (const artifact of bundle.artifacts) {
      const nr = runNodeMap.get(artifact.nodeId);
      if (!nr) continue;
      for (const out of artifact.outputs) {
        const runArt = nr.outputs?.[out.port];
        if (!runArt) continue;
        const actualSha = computeArtifactContentSha256(runArt);
        if (actualSha !== out.sha256) {
          runOk = false;
          errors.push(
            `ARTIFACT_HASH_MISMATCH on "${artifact.nodeId}:${out.port}" against run record (bundle=${out.sha256.slice(0, 12)}, run=${actualSha.slice(0, 12)}).`
          );
        }
      }
    }
    checks.push({
      id: "run_receipt_binding",
      passed: runOk,
      detail: runOk
        ? `Run receipt hashes match (${options.run.id})`
        : "Run receipt artifact hash mismatch.",
    });
  }

  // 7. Optional external artifact hashes / raw bytes verification (catches post-export media file tampering!)
  const expectedHashes: Record<string, string> = { ...(options.artifactHashes ?? {}) };
  if (options.artifactBytes) {
    for (const [key, bytes] of Object.entries(options.artifactBytes)) {
      expectedHashes[key] = sha256Hex(bytes);
    }
  }
  const expectedEntries = Object.entries(expectedHashes);
  if (expectedEntries.length > 0) {
    let mediaHashOk = true;
    for (const [targetKey, actualHash] of expectedEntries) {
      const normActual = actualHash.trim().toLowerCase();
      let matchedOutput: ProvenanceOutputArtifact | undefined;
      for (const art of bundle.artifacts) {
        for (const out of art.outputs) {
          if (
            `${art.nodeId}:${out.port}` === targetKey ||
            art.nodeId === targetKey ||
            (out.fileName && out.fileName === targetKey)
          ) {
            matchedOutput = out;
            break;
          }
        }
        if (matchedOutput) break;
      }
      if (!matchedOutput) {
        mediaHashOk = false;
        errors.push(`ARTIFACT_NOT_FOUND: no provenance entry found for "${targetKey}".`);
      } else if (matchedOutput.sha256.toLowerCase() !== normActual) {
        mediaHashOk = false;
        errors.push(
          `ARTIFACT_HASH_MISMATCH for "${targetKey}" (provenance=${matchedOutput.sha256.slice(0, 12)}, actual=${normActual.slice(0, 12)}).`
        );
      }
    }
    checks.push({
      id: "artifact_hashes",
      passed: mediaHashOk,
      detail: mediaHashOk
        ? `Verified ${expectedEntries.length} external artifact SHA-256 digest(s)`
        : "External artifact hash mismatch detected (media file tampered).",
    });
  }

  if (bundle.execution.dryRun && bundle.execution.mode !== "static") {
    warnings.push(
      "Provenance was generated from a dry-run preview; run in Local Studio or CLI without --dry-run to bind real file bytes."
    );
  }

  return {
    valid: errors.length === 0,
    schema: bundle.schema,
    bundleSha256: claimedSha,
    computedBundleSha256: recomputed.bundleSha256,
    complianceStatus: bundle.compliance.status,
    checkedArtifacts: bundle.artifacts.length,
    checkedAiNodes,
    errors,
    warnings,
    checks,
  };
}
