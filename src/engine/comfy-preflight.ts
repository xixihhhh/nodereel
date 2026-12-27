/** Browser-safe inspection. No endpoint is contacted by validation or dry-run. */
type Dict = Record<string, unknown>;
export type ComfyPrompt = Record<string, { class_type: string; inputs: Dict }>;
export interface ComfyReport {
  format: "api" | "editor";
  nodeCount: number;
  requiredNodes: string[];
  requiredModels: string[];
  missingNodes: string[];
  missingModels: string[];
  uncheckedModels: string[];
  inventoryChecked: boolean;
  issues: string[];
  ready: boolean;
}

export const DEFAULT_COMFY_PROMPT: ComfyPrompt = {
  "1": { class_type: "LoadImage", inputs: { image: "contact-sheet.png" } },
  "2": { class_type: "ImageScale", inputs: {
    image: ["1", 0], upscale_method: "lanczos", width: 1280, height: 720, crop: "disabled",
  } },
  "3": { class_type: "SaveImage", inputs: { images: ["2", 0], filename_prefix: "NodeReel" } },
};

export function isObject(value: unknown): value is Dict {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function documentObject(input: unknown, name: string): Dict {
  let value = input;
  if (typeof input === "string") {
    if (input.length > 4_194_304) throw new Error(`${name} exceeds 4 MiB.`);
    try { value = JSON.parse(input); } catch { throw new Error(`Supply valid ${name} JSON.`); }
  }
  if (!isObject(value)) throw new Error(`Supply a ${name} JSON object.`);
  return value;
}

const modelKey = /^(?:ckpt_name|checkpoint|unet_name|vae_name|lora_name|clip_name\d*|control_net_name|model_name|diffusion_model|style_model_name|clip_vision|upscale_model_name)$/;
const modelFile = /\.(?:safetensors|ckpt|pt|pth|bin|gguf|onnx)$/i;
const safeId = /^(?!__proto__$|constructor$|prototype$)[a-zA-Z0-9_.:-]{1,100}$/;
const sorted = (values: string[]) => [...new Set(values)].sort();

export function inspectComfyWorkflow(raw: unknown, objectInfo?: unknown): {
  workflow: Dict; prompt?: ComfyPrompt; report: ComfyReport;
} {
  const document = documentObject(raw, "ComfyUI workflow");
  const api = isObject(document.prompt) ? document.prompt : document;
  const editor = Array.isArray(api.nodes);
  const graph: ComfyPrompt = Object.create(null);
  const issues: string[] = [];
  const refs = new Map<string, string[]>();
  const models: Array<{ type: string; field: string; value: string }> = [];
  const add = (id: string, type: unknown, inputs: unknown) => {
    if (!safeId.test(id) || Object.hasOwn(graph, id) || typeof type !== "string" || !type.trim() || !isObject(inputs)) {
      throw new Error("Each ComfyUI node needs a unique ID, class and input object.");
    }
    graph[id] = { class_type: type, inputs };
    refs.set(id, []);
    for (const [field, value] of Object.entries(inputs)) {
      if (typeof value === "string" && (modelKey.test(field) || modelFile.test(value)) && value !== "none") {
        models.push({ type, field, value });
      }
      if (Array.isArray(value)) {
        if (value.length !== 2 || !safeId.test(String(value[0])) || !Number.isSafeInteger(value[1]) || value[1] < 0) {
          issues.push(`Invalid connection on ${id}.${field}`);
        } else refs.get(id)!.push(String(value[0]));
      }
    }
  };
  if (editor) {
    for (const node of api.nodes as unknown[]) {
      if (!isObject(node) || (typeof node.id !== "string" && typeof node.id !== "number")) {
        throw new Error("Invalid ComfyUI editor node.");
      }
      add(String(node.id), node.type, {});
      if (Array.isArray(node.widgets_values)) {
        for (const value of node.widgets_values) {
          if (typeof value === "string" && modelFile.test(value)) models.push({ type: String(node.type), field: "", value });
        }
      }
    }
    if (Array.isArray(api.links)) for (const link of api.links) {
      const from = Array.isArray(link) ? link[1] : isObject(link) ? link.origin_id : undefined;
      const to = Array.isArray(link) ? link[3] : isObject(link) ? link.target_id : undefined;
      if (refs.has(String(to))) refs.get(String(to))!.push(String(from));
      else issues.push("Invalid editor connection.");
    }
    issues.push("Export the workflow in API format before queueing.");
  } else {
    for (const [id, node] of Object.entries(api)) {
      if (!isObject(node)) throw new Error("Expected a ComfyUI node map in API format.");
      add(id, node.class_type, node.inputs);
    }
  }
  if (!refs.size || refs.size > 1024) throw new Error("Choose a workflow with 1–1024 nodes.");
  const stack = new Set<string>(), seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    if (!refs.has(id)) { issues.push(`Missing connected node ${id}.`); return; }
    if (stack.has(id)) { issues.push(`Connection cycle at node ${id}.`); return; }
    stack.add(id);
    for (const upstream of refs.get(id)!) visit(upstream);
    stack.delete(id);
    seen.add(id);
  };
  for (const id of refs.keys()) visit(id);
  const requiredNodes = sorted(Object.values(graph).map(node => node.class_type));
  const catalog = objectInfo === undefined || objectInfo === "" ? null : documentObject(objectInfo, "object_info");
  const missingNodes = catalog ? requiredNodes.filter(type => !Object.hasOwn(catalog, type) || !isObject(catalog[type])) : [];
  const missingModels: string[] = [], uncheckedModels: string[] = [];
  for (const { type, field, value } of models) {
    const entry = catalog?.[type];
    const input = isObject(entry) && isObject(entry.input) ? entry.input : {};
    const fields = { ...(isObject(input.required) ? input.required : {}), ...(isObject(input.optional) ? input.optional : {}) };
    const choices = (field ? [fields[field]] : Object.values(fields)).flatMap(spec => {
      if (!Array.isArray(spec)) return [];
      if (Array.isArray(spec[0])) return [spec[0]];
      if (isObject(spec[1]) && Array.isArray(spec[1].options)) return [spec[1].options];
      return [];
    });
    if (!choices.length) uncheckedModels.push(value);
    else if (!choices.some(list => list.includes(value))) missingModels.push(value);
  }
  if (catalog && !editor) {
    for (const [id, { class_type, inputs }] of Object.entries(graph)) {
      const spec = catalog[class_type];
      const required = isObject(spec) && isObject(spec.input) && isObject(spec.input.required) ? spec.input.required : {};
      for (const field of Object.keys(required)) if (!Object.hasOwn(inputs, field)) issues.push(`Missing input ${id}.${field}.`);
    }
  }
  if (!requiredNodes.some(name => name === "SaveImage" || name === "PreviewImage")) issues.push("Connect a SaveImage or PreviewImage node.");
  return {
    workflow: editor ? api : graph, prompt: editor ? undefined : graph,
    report: {
      format: editor ? "editor" : "api", nodeCount: refs.size, requiredNodes,
      requiredModels: sorted(models.map(model => model.value)), missingNodes,
      missingModels: sorted(missingModels), uncheckedModels: sorted(uncheckedModels), inventoryChecked: !!catalog,
      issues: sorted(issues),
      ready: Boolean(catalog && !issues.length && !missingModels.length && !missingNodes.length && !uncheckedModels.length),
    },
  };
}
