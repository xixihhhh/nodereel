/**
 * BYOK Multimodal AI HTTP Client supporting OpenAI-compatible APIs, Ollama (local),
 * and MuxGate routing endpoints. Zero external SDK dependencies (uses native `fetch`).
 * Only invokes live HTTP endpoints when credentials exist and caller is NOT in dry-run mode.
 */

import { createHash } from "node:crypto";
import { sha256Hex } from "./hash.js";
import { DEFAULT_MODELS, assertModelNotDeprecated } from "../nodes/model-catalog.js";
import type { AiClient, AiRequest, AiResponse } from "../types/graph.js";

interface ImageDatum { url?: string; b64_json?: string; sha256?: string }
interface ImageOrder { jobId: string; mode: string }
interface ImageOrderStore {
  getImageOrder(key: string): ImageOrder | null;
  saveImageOrder(key: string, jobId: string, mode: string): void;
}
const MAX_IMAGE_BYTES = 32 << 20;
const PNG_MAGIC = Buffer.from("89504e470d0a1a0a", "hex");
const JPEG_MAGIC = Buffer.from("ffd8ff", "hex");

export interface ByokAiClientConfig {
  openaiApiKey?: string;
  openaiBaseUrl?: string;
  muxgateApiKey?: string;
  muxgateBaseUrl?: string;
  ollamaBaseUrl?: string;
  timeoutMs?: number;
}

function reportedCost(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

export class ByokAiClient implements AiClient {
  private readonly cfg: ByokAiClientConfig;

  private readonly sessionOrders = new Map<string, ImageOrder>();

  constructor(config: ByokAiClientConfig = {}, private readonly orders?: ImageOrderStore) {
    this.cfg = {
      openaiApiKey: config.openaiApiKey ?? process.env.NODEREEL_API_KEY ?? process.env.OPENAI_API_KEY,
      openaiBaseUrl:
        config.openaiBaseUrl ??
        process.env.NODEREEL_BASE_URL ??
        process.env.OPENAI_BASE_URL ??
        "https://api.openai.com/v1",
      muxgateApiKey: config.muxgateApiKey ?? process.env.MUXGATE_API_KEY,
      muxgateBaseUrl: config.muxgateBaseUrl ?? process.env.MUXGATE_BASE_URL ?? "http://127.0.0.1:8787/v1",
      ollamaBaseUrl: config.ollamaBaseUrl ?? process.env.OLLAMA_HOST,
      timeoutMs: config.timeoutMs ?? 45_000,
    };
  }

  hasLiveCredentials(provider = "openai"): boolean {
    if (provider === "ollama") {
      return Boolean(this.cfg.ollamaBaseUrl);
    }
    if (provider === "muxgate") {
      return Boolean(this.cfg.muxgateApiKey);
    }
    return Boolean(this.cfg.openaiApiKey);
  }

  cacheScope(provider: string): string {
    const endpoint = this.resolveEndpoint(provider);
    return endpoint ? sha256Hex(JSON.stringify([provider, endpoint.baseUrl, endpoint.apiKey])) : "offline";
  }

  private resolveEndpoint(provider: string): { baseUrl: string; apiKey?: string } | null {
    if (provider === "ollama") {
      if (!this.cfg.ollamaBaseUrl) return null;
      const base = this.cfg.ollamaBaseUrl.replace(/\/+$/, "");
      return { baseUrl: base.endsWith("/v1") ? base : `${base}/v1` };
    }
    if (provider === "muxgate") {
      if (!this.cfg.muxgateApiKey) return null;
      const base = (this.cfg.muxgateBaseUrl ?? "http://127.0.0.1:8787/v1").replace(/\/+$/, "");
      return {
        baseUrl: base.endsWith("/v1") ? base : `${base}/v1`,
        apiKey: this.cfg.muxgateApiKey,
      };
    }
    if (!this.cfg.openaiApiKey) return null;
    return {
      baseUrl: (this.cfg.openaiBaseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, ""),
      apiKey: this.cfg.openaiApiKey,
    };
  }

  /** Include the remote mode when looking up a real CAS entry. A gateway may
   * restart in dry-run at the very same URL with the same credentials. */
  async gatewayMode(signal?: AbortSignal): Promise<string> {
    const endpoint = this.resolveEndpoint("muxgate");
    if (!endpoint) return "offline";
    signal?.throwIfAborted();
    const controller = new AbortController();
    const cancel = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(cancel, this.cfg.timeoutMs ?? 45_000);
    try {
      const res = await fetch(`${endpoint.baseUrl}/capabilities`, {
        headers: { Authorization: `Bearer ${endpoint.apiKey}` }, signal: controller.signal, redirect: "error",
      });
      if (res.status === 404 || res.status === 405) return "unknown";
      if (!res.ok) throw new Error(`Cannot check the gateway mode (HTTP ${res.status}).`);
      const caps = await res.json() as { mode?: string };
      const header = res.headers.get("X-MuxGate-Mode");
      if (header && caps.mode && header !== caps.mode) throw new Error("The gateway reported conflicting modes.");
      return header || caps.mode || "unknown";
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }
  }

  private async generateImage(
    req: AiRequest, provider: string, model: string, baseUrl: string, headers: Record<string, string>, signal: AbortSignal,
  ): Promise<AiResponse> {
    const gateway = provider === "muxgate";
    const key = req.cacheKey ?? sha256Hex(JSON.stringify([this.cacheScope(provider), model, req.prompt, req.params]));
    const existing = gateway ? this.orders?.getImageOrder(key) ?? this.sessionOrders.get(key) : undefined;
    const remember = (jobId: string | undefined, mode: string) => {
      if (!jobId) return;
      if (!/^[A-Za-z0-9_-]{1,160}$/.test(jobId)) throw new Error("Invalid image job ID.");
      req.onRemoteJob?.(jobId);
      if (this.orders) this.orders.saveImageOrder(key, jobId, mode);
      else this.sessionOrders.set(key, { jobId, mode });
    };

    // A failed local decode must only re-read the existing order, even after
    // restart or cache pruning. Never follow arbitrary asset URLs with a key.
    if (existing) {
      req.onRemoteJob?.(existing.jobId);
      const jobRes = await fetch(`${baseUrl}/media/jobs/${encodeURIComponent(existing.jobId)}`, { headers, signal, redirect: "error" });
      if (!jobRes.ok) throw new Error(`Cannot retrieve image job ${existing.jobId}. Check this order before retrying.`);
      const job = await jobRes.json() as { id: string; mode?: string; status: string; provider?: string; assets?: ImageDatum[] };
      if (job.id !== existing.jobId || job.status !== "succeeded" || !job.assets?.[0]) {
        throw new Error(`Image job ${existing.jobId} has no completed image yet. Check the original order.`);
      }
      const mode = jobRes.headers.get("X-MuxGate-Mode") ?? "unknown";
      const imageBytes = await this.readImage(job.assets[0], baseUrl, headers, signal);
      return {
        live: existing.mode === "live" && mode === "live" && job.mode === "live" && job.provider !== "mock" && model !== "mock-image",
        provider, model, imageBytes, jobId: existing.jobId, gatewayMode: mode, costUsd: 0,
      };
    }
    if (gateway) headers["Idempotency-Key"] = `nodereel-${key}`;
    const res = await fetch(`${baseUrl}/images/generations`, {
      method: "POST", headers, signal, redirect: "error",
      body: JSON.stringify({
        model, prompt: req.prompt, size: "1024x1024",
        ...(gateway && { response_format: "b64_json", seed: req.params.seed }),
      }),
    });
    const mode = res.headers.get("X-MuxGate-Mode") ?? "unknown";
    const headerId = res.headers.get("X-MuxGate-Job-Id") || undefined;
    if (gateway) remember(headerId, mode);
    if (!res.ok) throw new Error(`BYOK ${provider} image HTTP ${res.status}`);
    const data = (await res.json()) as {
      data?: ImageDatum[]; job_id?: string; provider?: string; mode?: string;
      cost_usd?: number; usage?: { cost_usd?: number };
    };
    const jobId = headerId ?? data.job_id;
    if (gateway && !headerId) remember(jobId, mode);
    if (headerId && data.job_id && headerId !== data.job_id) throw new Error("The image job IDs do not match.");
    if (gateway && !jobId) throw new Error("The gateway returned no job ID. Check the order before retrying.");
    const item = data.data?.[0];
    if (!item) throw new Error("The provider returned no image.");
    const routed = gateway || res.headers.has("X-MuxGate-Mode");
    const live = !routed || (mode === "live" && (!data.mode || data.mode === "live") &&
      data.provider !== "mock" && res.headers.get("X-MuxGate-Provider") !== "mock" && model !== "mock-image");
    const imageBytes = await this.readImage(item, gateway ? baseUrl : undefined, headers, signal);
    return {
      live, provider, model, jobId, gatewayMode: routed ? mode : undefined, imageBytes,
      costUsd: live ? reportedCost(data.cost_usd ?? data.usage?.cost_usd) : 0,
    };
  }

  private async readImage(item: ImageDatum, baseUrl: string | undefined, headers: Record<string, string>, signal: AbortSignal) {
    let bytes: Buffer;
    if (item.b64_json) {
      const encoded = item.b64_json;
      if (encoded.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(encoded)) throw new Error("Invalid inline image data.");
      bytes = Buffer.from(encoded, "base64");
    } else {
      if (!baseUrl || !item.url) throw new Error("The provider did not return inline image data.");
      const url = new URL(item.url, baseUrl);
      if (url.origin !== new URL(baseUrl).origin || url.username || url.password || url.search || url.hash ||
          !/^\/assets\/[A-Za-z0-9_-]+(?:\.(?:png|jpe?g))?$/i.test(url.pathname)) {
        throw new Error("The image must come from the configured gateway vault.");
      }
      const res = await fetch(url, { headers, signal, redirect: "error" });
      if (!res.ok || !res.body) throw new Error("The gateway image is unavailable. Check the original order.");
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > MAX_IMAGE_BYTES) {
          await reader.cancel();
          throw new Error("The image exceeds 32 MiB.");
        }
        chunks.push(value);
      }
      bytes = Buffer.concat(chunks);
    }
    if (bytes.length > MAX_IMAGE_BYTES || (!bytes.subarray(0, 8).equals(PNG_MAGIC) && !bytes.subarray(0, 3).equals(JPEG_MAGIC))) {
      throw new Error("Expected a PNG or JPEG image.");
    }
    if (item.sha256 && createHash("sha256").update(bytes).digest("hex") !== item.sha256) {
      throw new Error("Downloaded image does not match the gateway receipt.");
    }
    return bytes;
  }

  async invoke(req: AiRequest): Promise<AiResponse | null> {
    const requestedModel =
      req.model || (typeof req.params.model === "string" ? req.params.model : "");
    assertModelNotDeprecated(requestedModel);

    const provider = typeof req.params.provider === "string" ? req.params.provider : "openai";
    const endpoint = this.resolveEndpoint(provider);
    if (!endpoint) return null;

    const model = requestedModel || DEFAULT_MODELS.text;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (endpoint.apiKey) {
      headers.Authorization = `Bearer ${endpoint.apiKey}`;
    }

    req.signal?.throwIfAborted();
    const controller = new AbortController();
    const cancel = () => controller.abort(req.signal?.reason);
    req.signal?.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(() => controller.abort(), this.cfg.timeoutMs ?? 45_000);

    try {
      if (req.kind === "chat" || req.kind === "structured_json") {
        const body: Record<string, unknown> = {
          model,
          messages: [
            ...(req.systemPrompt ? [{ role: "system", content: req.systemPrompt }] : []),
            { role: "user", content: req.prompt },
          ],
          temperature: typeof req.params.temperature === "number" ? req.params.temperature : 0.7,
        };
        if (req.kind === "structured_json") {
          body.response_format = { type: "json_object" };
        }
        const res = await fetch(`${endpoint.baseUrl}/chat/completions`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`BYOK ${provider} request failed (HTTP ${res.status}).`);
        }
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          usage?: { total_tokens?: number; cost_usd?: number };
          cost_usd?: number;
        };
        const content = data.choices?.[0]?.message?.content ?? "";
        if (typeof content !== "string" || !content.trim()) throw new Error("The model returned no text.");
        const tokens = data.usage?.total_tokens;
        let parsedJson: unknown;
        if (req.kind === "structured_json") {
          try {
            parsedJson = JSON.parse(content);
          } catch {
            throw new Error("The model did not return valid JSON.");
          }
        }
        return {
          live: true,
          provider,
          model,
          text: content,
          json: parsedJson,
          tokensUsed: tokens,
          costUsd: reportedCost(data.cost_usd ?? data.usage?.cost_usd),
        };
      }

      if (req.kind === "image_generate") {
        return await this.generateImage(req, provider, model, endpoint.baseUrl, headers, controller.signal);
      }

      return null;
    } finally {
      req.signal?.removeEventListener("abort", cancel);
      clearTimeout(timer);
    }
  }
}
