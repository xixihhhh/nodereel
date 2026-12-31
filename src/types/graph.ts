/**
 * Core typed multimodal graph, artifact, CAS cache, execution, and batch matrix types.
 * 100% browser-safe (zero Node built-in imports).
 */

export const PORT_TYPES = [
  "text",
  "image",
  "video",
  "audio",
  "subtitle",
  "timeline",
  "table",
  "json",
  "any",
] as const;

export type PortDataType = (typeof PORT_TYPES)[number];

/** Precision-instrument type-coded wire palette (zero violet/rainbow slop). */
export const PORT_COLORS: Record<PortDataType, string> = {
  text: "#F59E0B",
  image: "#3B82F6",
  video: "#FF4D2E",
  audio: "#10B981",
  subtitle: "#EAB308",
  timeline: "#EAB308",
  table: "#94A3B8",
  json: "#94A3B8",
  any: "#CBD5E1",
};

/**
 * Deterministic port compatibility matrix.
 * Allows exact matches, wildcard `any`, and lossless structured coercions.
 */
const COMPATIBLE_COERCIONS: Record<PortDataType, readonly PortDataType[]> = {
  text: ["text", "subtitle", "any"],
  image: ["image", "any"],
  video: ["video", "any"],
  audio: ["audio", "any"],
  subtitle: ["subtitle", "text", "any"],
  timeline: ["timeline", "json", "any"],
  table: ["table", "json", "any"],
  json: ["json", "text", "any"],
  any: ["text", "image", "video", "audio", "subtitle", "timeline", "table", "json", "any"],
};

export function canConnectPorts(fromType: PortDataType, toType: PortDataType): boolean {
  if (fromType === "any" || toType === "any") return true;
  if (fromType === toType) return true;
  return COMPATIBLE_COERCIONS[fromType]?.includes(toType) ?? false;
}

export type NodeCategoryId =
  | "input"
  | "ai"
  | "video"
  | "audio_image"
  | "data_flow"
  | "ecosystem"
  | "output";

export interface NodeCategoryMeta {
  id: NodeCategoryId;
  labelEn: string;
  labelZh: string;
  descriptionEn: string;
  descriptionZh: string;
  accentColor: string;
  order: number;
}

export const NODE_CATEGORIES: readonly NodeCategoryMeta[] = [
  {
    id: "input",
    labelEn: "Inputs",
    labelZh: "输入源",
    descriptionEn: "Text prompts, local media assets, and CSV batch tables",
    descriptionZh: "文本输入、本地音视频素材与 CSV 批量表格",
    accentColor: "#F59E0B",
    order: 1,
  },
  {
    id: "ai",
    labelEn: "AI and previews",
    labelZh: "多模态 AI 与预览",
    descriptionEn: "BYOK OpenAI-compatible, Ollama, and MuxGate multimodal nodes",
    descriptionZh: "自带密钥 OpenAI 兼容 / Ollama / MuxGate 多模态生成节点",
    accentColor: "#3B82F6",
    order: 2,
  },
  {
    id: "video",
    labelEn: "Video FFmpeg",
    labelZh: "本地视频处理",
    descriptionEn: "Real local FFmpeg trim, concat, reframe, speed, burn-in, PiP, chroma key",
    descriptionZh: "本地 FFmpeg 剪辑、拼接、裁切、变速、烧录字幕、画中画与抠像",
    accentColor: "#FF4D2E",
    order: 3,
  },
  {
    id: "audio_image",
    labelEn: "Audio & Image",
    labelZh: "音频与图像",
    descriptionEn: "LUFS loudness normalization, ducking mix, silence cut, grids & watermarks",
    descriptionZh: "LUFS 响度标准化、避让混音、静音切除、宫格拼图与水印",
    accentColor: "#10B981",
    order: 4,
  },
  {
    id: "data_flow",
    labelEn: "Data & Flow",
    labelZh: "数据与控制流",
    descriptionEn: "JSON mapping, templating, filtering, conditional branching, and subgraphs",
    descriptionZh: "JSON 映射、模板渲染、过滤、条件分支、路由与子图复用",
    accentColor: "#94A3B8",
    order: 5,
  },
  {
    id: "ecosystem",
    labelEn: "Ecosystem Interop",
    labelZh: "生态互操作",
    descriptionEn: "Native shot-manifest v1.0, CutBridge FCPXML v1.10, ThumbLab & HotClip bridges",
    descriptionZh: "原生 shot-manifest v1.0、CutBridge FCPXML v1.10、ThumbLab 审计与 HotClip 评分",
    accentColor: "#EAB308",
    order: 6,
  },
  {
    id: "output",
    labelEn: "Outputs",
    labelZh: "产物导出",
    descriptionEn: "Save final artifacts locally or package deliverables into ZIP bundles",
    descriptionZh: "本地保存成片或打包为 ZIP 交付物",
    accentColor: "#CBD5E1",
    order: 7,
  },
] as const;

export interface PortDefinition {
  id: string;
  labelEn: string;
  labelZh: string;
  type: PortDataType;
  required?: boolean;
  multiple?: boolean;
}

export type NodeParamType =
  | "string"
  | "textarea"
  | "number"
  | "boolean"
  | "select"
  | "json"
  | "csv";

export interface NodeParamOption {
  value: string;
  labelEn: string;
  labelZh: string;
}

export interface NodeParamSchema {
  key: string;
  labelEn: string;
  labelZh: string;
  type: NodeParamType;
  defaultValue: unknown;
  min?: number;
  max?: number;
  step?: number;
  options?: NodeParamOption[];
  placeholder?: string;
  descriptionEn?: string;
  descriptionZh?: string;
}

export interface ArtifactPreview {
  kind:
    | "text"
    | "image"
    | "video"
    | "audio"
    | "subtitle"
    | "timeline"
    | "table"
    | "json"
    | "bundle";
  summary: string;
  /** Decoded, non-synthetic thumbnail of the output bytes. */
  thumbnailDataUrl?: string;
  svgDataUrl?: string;
  waveform?: number[];
  durationSec?: number;
  resolution?: string;
  fps?: number;
  lufs?: number;
  rowsPreview?: Array<Record<string, unknown>>;
  badge?: string;
  textSnippet?: string;
}

export interface ArtifactValue {
  type: PortDataType;
  mimeType: string;
  data: unknown;
  text?: string;
  filePath?: string;
  byteSize: number;
  hash?: string;
  /** Digest of the actual bytes, separate from the operation/port hash. */
  fileSha256?: string;
  executionMode?: ExecutionMode;
  verified?: boolean;
  preview: ArtifactPreview;
  metadata?: Record<string, unknown>;
}

export interface WorkflowNode {
  id: string;
  type: string;
  label?: string;
  position: { x: number; y: number };
  params: Record<string, unknown>;
  disabled?: boolean;
  retry?: {
    maxRetries: number;
    retryDelayMs: number;
  };
  timeoutMs?: number;
}

export interface WorkflowEdge {
  id: string;
  source: string;
  sourcePort: string;
  target: string;
  targetPort: string;
}

export interface BatchVariant {
  id: string;
  label: string;
  overrides: Record<string, unknown>;
}

export interface WorkflowDocument {
  id: string;
  name: string;
  nameZh?: string;
  description: string;
  descriptionZh?: string;
  version: string;
  schemaVersion: "1.0";
  tags?: string[];
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  viewport?: { x: number; y: number; zoom: number };
  batchSampleCsv?: string;
  batchSampleVariants?: BatchVariant[];
  createdAt?: string;
  updatedAt?: string;
}

export interface ValidationIssue {
  severity: "error" | "warning";
  code:
    | "DUPLICATE_NODE_ID"
    | "UNKNOWN_NODE_TYPE"
    | "MISSING_SOURCE_NODE"
    | "MISSING_TARGET_NODE"
    | "UNKNOWN_SOURCE_PORT"
    | "UNKNOWN_TARGET_PORT"
    | "INCOMPATIBLE_PORT_TYPES"
    | "CYCLE_DETECTED"
    | "SELF_LOOP"
    | "EMPTY_WORKFLOW"
    | "MISSING_REQUIRED_INPUT"
    | "DEPRECATED_MODEL";
  message: string;
  nodeId?: string;
  edgeId?: string;
  cyclePath?: string[];
}

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
  layers: string[][];
  cyclePath?: string[];
}

export type RunStatus = "queued" | "running" | "completed" | "failed" | "cancelled";
export type NodeRunStatus = "pending" | "running" | "cached" | "completed" | "failed" | "skipped";

export type ExecutionMode = "real" | "simulated" | "cached";
export type NodeCapability = "local" | "media" | "byok" | "demo";
export interface ExecutionReceipt {
  executionMode: ExecutionMode;
  verified: boolean;
}

export interface NodeRunRecord extends ExecutionReceipt {
  remoteJobId?: string;
  progress?: number;
  progressMessage?: string;
  id: string;
  runId: string;
  nodeId: string;
  nodeType: string;
  nodeLabel: string;
  status: NodeRunStatus;
  cacheHit: boolean;
  cacheKey: string;
  startedAt: string;
  finishedAt?: string;
  /** High-resolution relative start offset from run start (ms) for flamegraph profiling. */
  startOffsetMs?: number;
  /** High-resolution relative end offset from run start (ms) for flamegraph profiling. */
  endOffsetMs?: number;
  durationMs: number;
  costUsd: number;
  costSavedUsd: number;
  attempts: number;
  outputs?: Record<string, ArtifactValue>;
  preview?: ArtifactPreview;
  error?: string;
}

export interface RunSnapshot {
  workflow: WorkflowDocument;
  parameters: Record<string, Record<string, unknown>>;
  nodeVersions: Record<string, string>;
  batchRow?: Record<string, unknown>;
  batchVariant?: BatchVariant;
  subgraphs?: Record<string, WorkflowDocument>;
  dryRun: boolean;
  fromNodeId?: string;
}

export interface RunRecord {
  /** Runs saved before 0.3 have no snapshot. Never substitute the latest graph. */
  snapshot?: RunSnapshot;
  id: string;
  workflowId: string;
  workflowName: string;
  status: RunStatus;
  verified: boolean;
  mode: "local" | "browser";
  dryRun: boolean;
  fromNodeId?: string;
  startedAt: string;
  finishedAt?: string;
  /** High-resolution relative start offset from run start (ms) for flamegraph profiling. */
  startOffsetMs?: number;
  /** High-resolution relative end offset from run start (ms) for flamegraph profiling. */
  endOffsetMs?: number;
  durationMs: number;
  totalNodes: number;
  cacheHits: number;
  cacheMisses: number;
  costUsd: number;
  costSavedUsd: number;
  error?: string;
  nodeRuns: NodeRunRecord[];
}

export type RunEvent =
  | {
      type: "run:start";
      runId: string;
      workflowId: string;
      workflowName: string;
      totalNodes: number;
      layers: string[][];
      dryRun: boolean;
      timestamp: string;
    }
  | {
      type: "node:start";
      executionMode: ExecutionMode;
      verified: boolean;
      runId: string;
      nodeId: string;
      nodeType: string;
      attempt: number;
      cacheKey: string;
      timestamp: string;
    }
  | {
      type: "node:cache_hit";
      executionMode: ExecutionMode;
      verified: boolean;
      runId: string;
      nodeId: string;
      nodeType: string;
      cacheKey: string;
      costSavedUsd: number;
      preview?: ArtifactPreview;
      outputs: Record<string, ArtifactValue>;
      timestamp: string;
    }
  | {
      type: "node:progress";
      runId: string;
      nodeId: string;
      progress: number;
      message: string;
      timestamp: string;
    }
  | {
      type: "node:done";
      executionMode: ExecutionMode;
      verified: boolean;
      runId: string;
      nodeId: string;
      nodeType: string;
      cacheKey: string;
      durationMs: number;
      costUsd: number;
      preview?: ArtifactPreview;
      outputs: Record<string, ArtifactValue>;
      timestamp: string;
    }
  | {
      type: "node:skipped";
      executionMode: ExecutionMode;
      verified: boolean;
      runId: string;
      nodeId: string;
      nodeType: string;
      reason: string;
      timestamp: string;
    }
  | {
      type: "node:error";
      executionMode: ExecutionMode;
      verified: boolean;
      runId: string;
      nodeId: string;
      nodeType: string;
      error: string;
      attempt: number;
      timestamp: string;
    }
  | {
      type: "run:done";
      verified: boolean;
      runId: string;
      status: RunStatus;
      durationMs: number;
      cacheHits: number;
      cacheMisses: number;
      costUsd: number;
      costSavedUsd: number;
      error?: string;
      timestamp: string;
    };

export interface CasArtifactEntry {
  executionMode?: "real" | "simulated";
  verified?: boolean;
  hash: string;
  nodeType: string;
  nodeVersion: string;
  mimeType: string;
  byteSize: number;
  filePath?: string;
  outputs: Record<string, ArtifactValue>;
  costUsd: number;
  hitCount: number;
  createdAt: string;
  lastAccessedAt: string;
}

export interface CacheStats {
  totalArtifacts: number;
  totalBytes: number;
  totalHits: number;
  totalMisses: number;
  hitRate: number;
  cumulativeCostSavedUsd: number;
  byNodeType: Record<
    string,
    { artifacts: number; hits: number; bytes: number; costSavedUsd: number }
  >;
}

export interface BatchMatrixJobResult {
  /** Stable across row reordering. Older records without a digest are rerun. */
  inputHash?: string;
  verified?: boolean;
  files?: Array<{ filePath: string; fileSha256: string }>;
  jobKey: string;
  rowIndex: number;
  variantId: string;
  variantLabel: string;
  row: Record<string, unknown>;
  status: "completed" | "failed" | "skipped";
  runId?: string;
  cacheHits: number;
  cacheMisses: number;
  costUsd: number;
  costSavedUsd: number;
  durationMs: number;
  error?: string;
  outputsSummary?: Record<string, string>;
}

export interface BatchMatrixRecord {
  id: string;
  workflowId: string;
  workflowName: string;
  status: RunStatus;
  totalJobs: number;
  completedJobs: number;
  failedJobs: number;
  cacheHits: number;
  cacheMisses: number;
  costUsd: number;
  costSavedUsd: number;
  rows: Array<Record<string, unknown>>;
  variants: BatchVariant[];
  results: BatchMatrixJobResult[];
  createdAt: string;
  updatedAt: string;
}

export interface MediaOperationRequest {
  reportProgress?: (progress: number, message: string) => void;
  signal?: AbortSignal;
  operation:
    | "video.mux_audio"
    | "video.contact_sheet"
    | "video.watermark"
    | "video.trim"
    | "video.concat"
    | "video.resize_crop"
    | "video.speed"
    | "video.burn_subtitles"
    | "video.overlay_pip"
    | "video.chroma_key"
    | "video.extract_audio"
    | "video.probe"
    | "audio.normalize_lufs"
    | "audio.mix_duck"
    | "audio.silence_cut"
    | "image.compose_grid"
    | "image.watermark";
  inputs: Record<string, ArtifactValue | ArtifactValue[] | undefined>;
  params: Record<string, unknown>;
  cacheKey: string;
}

export interface MediaOperationResult {
  executedRealFfmpeg: boolean;
  outputPath?: string;
  mimeType: string;
  byteSize: number;
  durationSec?: number;
  width?: number;
  height?: number;
  fps?: number;
  codec?: string;
  lufs?: number;
  ffmpegArgs?: string[];
  probe?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface FileFingerprint {
  sha256: string;
  byteSize: number;
}
export type FileHasher = (path: string) => Promise<FileFingerprint>;

export interface SourceInfo {
  kind: "video" | "audio" | "image";
  mimeType: string;
  width?: number;
  height?: number;
  durationSec?: number;
  fps?: number;
  codec?: string;
  hasAudio: boolean;
  byteSize: number;
  filePath: string;
}

export interface MediaExecutor {
  resolveSource?(filePath: string, signal?: AbortSignal): Promise<string>;
  previewFile?(path: string, kind: "video" | "audio" | "image", signal?: AbortSignal): Promise<Pick<ArtifactPreview, "thumbnailDataUrl" | "waveform">>;
  fingerprintFile?: FileHasher;
  inspectSource?(filePath: string, signal?: AbortSignal): Promise<SourceInfo>;
  isAvailable(): Promise<boolean>;
  execute(req: MediaOperationRequest): Promise<MediaOperationResult | null>;
}

export interface AiRequest {
  cacheKey?: string;
  onRemoteJob?: (jobId: string) => void;
  signal?: AbortSignal;
  kind:
    | "chat"
    | "structured_json"
    | "image_generate"
    | "image_edit"
    | "video_generate"
    | "tts"
    | "asr"
    | "vision";
  model?: string;
  prompt: string;
  systemPrompt?: string;
  params: Record<string, unknown>;
  inputs?: Record<string, unknown>;
}

export interface AiResponse {
  jobId?: string;
  gatewayMode?: string;
  live: boolean;
  provider: string;
  model: string;
  text?: string;
  json?: unknown;
  mediaUrl?: string;
  imageBytes?: Uint8Array;
  costUsd: number;
  tokensUsed?: number;
}

export interface AiClient {
  gatewayMode?(signal?: AbortSignal): Promise<string>;
  /** Non-secret identity for separating provider backends. */
  cacheScope?(provider: string): string;
  hasLiveCredentials(provider?: string): boolean;
  invoke(req: AiRequest): Promise<AiResponse | null>;
}

export type ArtifactContent = string | Uint8Array | { filePath: string; fileSha256?: string };
export interface ArtifactWriter {
  fingerprintFile?: FileHasher;
  saveAsset(filename: string, data: ArtifactContent, mimeType: string, scope?: string, signal?: AbortSignal): Promise<{
    filePath: string;
    byteSize: number;
  }>;
  createZipBundle(
    bundleName: string,
    entries: Array<{ name: string; content: ArtifactContent }>,
    scope?: string,
    signal?: AbortSignal
  ): Promise<{
    filePath: string;
    byteSize: number;
    entryCount: number;
  }>;
}

export interface ComfyClient {
  inventory(endpoint: string, signal?: AbortSignal): Promise<unknown>;
  generate(endpoint: string, prompt: import("../engine/comfy-preflight.js").ComfyPrompt,
    reference?: ArtifactValue, signal?: AbortSignal, onJob?: (id: string) => void): Promise<{ promptId: string; png: Uint8Array }>;
}

export interface NodeExecutionContext {
  comfyClient?: ComfyClient;
  onRemoteJob?: (jobId: string) => void;
  runId: string;
  node: WorkflowNode;
  inputs: Record<string, ArtifactValue>;
  inputLists: Record<string, ArtifactValue[]>;
  params: Record<string, unknown>;
  dryRun: boolean;
  cacheKey: string;
  batchRow?: Record<string, unknown>;
  batchVariant?: BatchVariant;
  mediaExecutor?: MediaExecutor;
  aiClient?: AiClient;
  artifactWriter?: ArtifactWriter;
  subgraphs?: Record<string, WorkflowDocument>;
  executeSubgraph?: (
    subgraph: WorkflowDocument,
    injectedInputs: Record<string, ArtifactValue>
  ) => Promise<Record<string, ArtifactValue>>;
  reportProgress: (progress: number, message: string) => void;
  signal?: AbortSignal;
}

export interface NodeExecutionOutput {
  /** Optional for externally supplied definitions. Built-ins always return a receipt. */
  executionMode?: "real" | "simulated";
  verified?: boolean;
  outputs: Record<string, ArtifactValue>;
  costUsd?: number;
  /** Optional active output port list for conditional routing nodes (branch_if / switch). */
  activePorts?: string[];
  metadata?: Record<string, unknown>;
}

export interface NodeDefinitionMetadata {
  capability?: NodeCapability;
  type: string;
  version: string;
  category: NodeCategoryId;
  labelEn: string;
  labelZh: string;
  descriptionEn: string;
  descriptionZh: string;
  estimatedCostUsd: number;
  requiresByok?: boolean;
  usesFfmpeg?: boolean;
  inputs: PortDefinition[];
  outputs: PortDefinition[];
  params: NodeParamSchema[];
}

export interface NodeDefinition extends NodeDefinitionMetadata {
  execute(ctx: NodeExecutionContext): Promise<NodeExecutionOutput>;
}
