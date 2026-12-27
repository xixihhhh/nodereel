/**
 * BYOK Multimodal AI HTTP Client supporting OpenAI-compatible APIs, Ollama (local),
 * and MuxGate routing endpoints. Zero external SDK dependencies (uses native `fetch`).
 * Only invokes live HTTP endpoints when credentials exist and caller is NOT in dry-run mode.
 */

import { sha256Hex } from "./hash.js";
import type { AiClient, AiRequest, AiResponse } from "../types/graph.js";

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

  constructor(config: ByokAiClientConfig = {}) {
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
    return endpoint ? sha256Hex(`${provider}:${endpoint.baseUrl}`) : "offline";
  }

  private resolveEndpoint(provider: string): { baseUrl: string; apiKey?: string } | null {
    if (provider === "ollama") {
      if (!this.cfg.ollamaBaseUrl) return null;
      const base = this.cfg.ollamaBaseUrl.replace(/\/+$/, "");
      return { baseUrl: base.endsWith("/v1") ? base : `${base}/v1` };
    }
    if (provider === "muxgate") {
      if (!this.cfg.muxgateApiKey) return null;
      return {
        baseUrl: (this.cfg.muxgateBaseUrl ?? "http://127.0.0.1:8787/v1").replace(/\/+$/, ""),
        apiKey: this.cfg.muxgateApiKey,
      };
    }
    if (!this.cfg.openaiApiKey) return null;
    return {
      baseUrl: (this.cfg.openaiBaseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, ""),
      apiKey: this.cfg.openaiApiKey,
    };
  }

  async invoke(req: AiRequest): Promise<AiResponse | null> {
    const provider = typeof req.params.provider === "string" ? req.params.provider : "openai";
    const endpoint = this.resolveEndpoint(provider);
    if (!endpoint) return null;

    const model = req.model || "gpt-4.1-mini";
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
        const res = await fetch(`${endpoint.baseUrl}/images/generations`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model,
            prompt: req.prompt,
            size: "1024x1024",
          }),
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`BYOK ${provider} image HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
          data?: Array<{ url?: string; b64_json?: string }>;
          cost_usd?: number;
          usage?: { cost_usd?: number };
        };
        const encoded = data.data?.[0]?.b64_json;
        return {
          live: true,
          provider,
          model,
          mediaUrl: data.data?.[0]?.url,
          imageBytes: encoded ? Buffer.from(encoded, "base64") : undefined,
          costUsd: reportedCost(data.cost_usd ?? data.usage?.cost_usd),
        };
      }

      return null;
    } finally {
      req.signal?.removeEventListener("abort", cancel);
      clearTimeout(timer);
    }
  }
}
