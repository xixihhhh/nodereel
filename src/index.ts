/**
 * NodeReel Main Package Entry (Node.js Runtime + Browser-Safe Core Exports).
 */

export * from "./browser-engine.js";
export { LocalComfyClient, localComfyOrigin } from "./engine/comfy-client.js";
export { SqliteWorkspaceStore, type ProjectRecord } from "./storage/sqlite-store.js";
export { DiskCasStore } from "./engine/cas.js";
export {
  NodeMediaExecutor,
  checkFfmpegAvailable,
  generateSampleMediaFile,
  probeMediaFile,
  type ProbeSummary,
} from "./engine/media-runner.js";
export { ByokAiClient, type ByokAiClientConfig } from "./engine/ai-client.js";
export { DiskArtifactWriter, buildZipBuffer } from "./engine/artifact-writer.js";
export { NodeReelWorkspace } from "./engine/node-runtime.js";
export {
  createStudioServer,
  startStudioServer,
  type StudioServerInstance,
  type StudioServerOptions,
} from "./server/index.js";
export {
  MCP_PROTOCOL_VERSION,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  NODEREEL_MCP_TOOLS,
  executeMcpTool,
  handleMcpMessage,
  startMcpStdioServer,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type McpToolDefinition,
} from "./mcp/server.js";
export {
  preflightWorkflowModels,
  validateNodePack,
  type PackReport,
  type WorkflowModelPreflightReport,
} from "./engine/pack-validator.js";
export { CLI_VERSION, runCli } from "./cli/index.js";
