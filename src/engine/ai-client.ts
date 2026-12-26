/**
 * BYOK Multimodal AI HTTP Client supporting OpenAI-compatible APIs, Ollama (local),
 * and MuxGate routing endpoints. Zero external SDK dependencies (uses native `fetch`).
 * Only invokes live HTTP endpoints when credentials exist and caller is NOT in dry-run mode.
 */

import type { AiClient, AiRequest, AiResponse } from "../types/graph.js";

export interface ByokAiClientConfig {
  openaiApiKey?: string;
  openaiBaseUrl?: string;
  muxgateApiKey?: string;
  muxgateBaseUrl?: string;
  ollamaBaseUrl?: string;
  timeoutMs?: number;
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
      muxgateBaseUrl: config.muxgateBaseUrl ?? process.env.MUXGATE_BASE_URL ?? "http://127.0.0.1:4100/v1",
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

  private resolveEndpoint(provider: string): { baseUrl: string; apiKey?: string } | null {
    if (provider === "ollama") {
      if (!this.cfg.ollamaBaseUrl) return null;
      const base = this.cfg.ollamaBaseUrl.replace(/\/+$/, "");
      return { baseUrl: base.endsWith("/v1") ? base : `${base}/v1` };
    }
    if (provider === "muxgate") {
      if (!this.cfg.muxgateApiKey) return null;
      return {
        baseUrl: (this.cfg.muxgateBaseUrl ?? "http://127.0.0.1:4100/v1").replace(/\/+$/, ""),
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

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.cfg.timeoutMs ?? 45_000);

    try {
      if (req.kind === "chat" || req.kind === "structured_json" || req.kind === "vision") {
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
          throw new Error(`BYOK ${provider} HTTP ${res.status}: ${await res.text()}`);
        }
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          usage?: { total_tokens?: number };
        };
        const content = data.choices?.[0]?.message?.content ?? "";
        const tokens = data.usage?.total_tokens ?? 400;
        let parsedJson: unknown;
        if (req.kind === "structured_json") {
          try {
            parsedJson = JSON.parse(content);
          } catch {
            parsedJson = { raw: content };
          }
        }
        return {
          live: true,
          provider,
          model,
          text: content,
          json: parsedJson,
          tokensUsed: tokens,
          costUsd: Number((tokens * 0.000002).toFixed(6)),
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
        const data = (await res.json()) as { data?: Array<{ url?: string }> };
        return {
          live: true,
          provider,
          model,
          mediaUrl: data.data?.[0]?.url,
          costUsd: 0.04,
        };
      }

      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
