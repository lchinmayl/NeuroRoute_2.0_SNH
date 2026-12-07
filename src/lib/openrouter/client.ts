import { hasOpenRouterKey } from "@/lib/supabase/server";
import { estimateTokenCostUsd } from "@/lib/openrouter/cost";

const OPENROUTER_BASE = "https://openrouter.ai/api";

function getHeaders(): Record<string, string> {
  return {
    Authorization: `Bearer ${process.env.OPENROUTER_API_KEY || ""}`,
    "Content-Type": "application/json",
    "HTTP-Referer": "http://localhost:3000",
    "X-Title": "NeuroRoute 2.0",
  };
}

export type DecisionQuestionSpec =
  | {
      type: "noul";
      instructions: string;
    }
  | {
      type: "choice";
      instructions: string;
      criteria: Record<string, string>;
    }
  | {
      type: "score";
      instructions: string;
      criteria: string[];
    };

export interface NormalizedDecisionAnswer {
  type: string;
  answer?: boolean;
  probability?: number;
  selected?: string;
  probabilities?: Record<string, number>;
  confidence?: number;
  score?: number;
}

export interface DecisionsApiResponse {
  id: string;
  model: string;
  provider: string;
  results: Record<string, NormalizedDecisionAnswer>;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    cost: number;
  };
  latencyMs: number;
}

/**
 * Calls OpenRouter's live Decisions API (POST /api/alpha/decisions).
 * Handles the live OpenRouter wire schema (`data.answers`, `noul` probability,
 * `choice` string, `usage.input_tokens`) while remaining compatible with `results`.
 */
export async function callDecisionsApi(params: {
  model: string;
  state: string | Record<string, unknown>;
  questions: Record<string, DecisionQuestionSpec>;
  assets?: Record<string, string>;
  timeoutMs?: number;
}): Promise<DecisionsApiResponse> {
  if (!hasOpenRouterKey()) {
    throw new Error("OPENROUTER_API_KEY is missing");
  }

  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 8000);

  try {
    const body: Record<string, unknown> = {
      model: params.model,
      state: params.state,
      questions: params.questions,
    };
    if (params.assets && Object.keys(params.assets).length > 0) {
      body.assets = params.assets;
    }

    const res = await fetch(`${OPENROUTER_BASE}/alpha/decisions`, {
      method: "POST",
      headers: getHeaders(),
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Decisions API ${res.status}: ${errText.slice(0, 240)}`);
    }

    const data = await res.json();
    const latencyMs = Date.now() - start;

    const rawUsage = data?.usage || {};
    const promptTokens = Number(rawUsage.input_tokens ?? rawUsage.prompt_tokens ?? 0);
    const completionTokens = Number(rawUsage.output_tokens ?? rawUsage.completion_tokens ?? 0);
    const cost =
      typeof rawUsage.cost === "number"
        ? rawUsage.cost
        : estimateTokenCostUsd(params.model, promptTokens, completionTokens, true);

    // Live OpenRouter Decisions API returns `data.answers`
    const rawMap: Record<string, Record<string, unknown>> =
      data?.answers || data?.results || {};
    const normalized: Record<string, NormalizedDecisionAnswer> = {};

    for (const [key, val] of Object.entries(rawMap)) {
      if (!val || typeof val !== "object") continue;
      const t = String(val.type || "noul");
      if (t === "noul") {
        const prob =
          typeof val.noul === "number"
            ? val.noul
            : typeof val.probability === "number"
              ? val.probability
              : val.answer === true
                ? 0.92
                : 0.35;
        normalized[key] = {
          type: "noul",
          probability: prob,
          answer: typeof val.answer === "boolean" ? val.answer : prob >= 0.5,
        };
      } else if (t === "choice") {
        const probs = (val.probabilities as Record<string, number>) || {};
        const selected =
          typeof val.choice === "string"
            ? val.choice
            : typeof val.selected === "string"
              ? val.selected
              : undefined;
        normalized[key] = {
          type: "choice",
          selected,
          probabilities: probs,
          confidence:
            typeof val.confidence === "number"
              ? val.confidence
              : selected && typeof probs[selected] === "number"
                ? probs[selected]
                : undefined,
        };
      } else if (t === "score") {
        normalized[key] = {
          type: "score",
          score: typeof val.score === "number" ? val.score : 1,
          probabilities: (val.probabilities as Record<string, number>) || {},
          confidence: typeof val.confidence === "number" ? val.confidence : undefined,
        };
      }
    }

    return {
      id: data.id || `dec-${Date.now()}`,
      model: data.model || params.model,
      provider: data.provider || "Liquid",
      results: normalized,
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: Number(rawUsage.total_tokens ?? promptTokens + completionTokens),
        cost,
      },
      latencyMs,
    };
  } finally {
    clearTimeout(timer);
  }
}

export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface ChatMessageInput {
  role: "system" | "user" | "assistant";
  content: string | ChatContentPart[];
}

export interface ChatCompletionResult {
  id: string;
  model: string;
  provider: string;
  content: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
  costUsd: number;
  latencyMs: number;
}

export async function callChatCompletion(params: {
  model: string;
  messages: ChatMessageInput[];
  providerSort?: "price" | "latency" | "throughput";
  maxTokens?: number;
  temperature?: number;
  reasoningEffort?: "low" | "medium" | "high";
  responseFormat?: { type: "json_object" };
  timeoutMs?: number;
}): Promise<ChatCompletionResult> {
  if (!hasOpenRouterKey()) {
    throw new Error("OPENROUTER_API_KEY is missing");
  }

  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 25000);

  try {
    const isGlm = params.model.includes("glm-5.3");
    const isQwen = params.model.includes("qwen3.7");
    const isDeepSeekOrGemma =
      params.model.includes("deepseek") || params.model.includes("gemma-4");

    // Prevent thinking models from spending all max_tokens on hidden reasoning and returning empty content!
    // Note: GLM 5.3 Flash (Relace) requires reasoning enabled; Qwen3.7 supports reasoning.enabled=false.
    const effectiveMaxTokens = isGlm
      ? Math.max(params.maxTokens ?? 400, 1200)
      : isQwen && params.reasoningEffort === "high"
        ? Math.max(params.maxTokens ?? 400, 2200)
        : params.maxTokens ?? 400;

    const body: Record<string, unknown> = {
      model: params.model,
      messages: params.messages,
      max_tokens: effectiveMaxTokens,
      temperature: params.temperature ?? 0.2,
      usage: { include: true },
      provider: {
        sort: params.providerSort ?? "price",
        allow_fallbacks: true,
      },
    };

    if (params.responseFormat) {
      body.response_format = params.responseFormat;
    }

    if (isGlm) {
      body.reasoning = { effort: params.reasoningEffort || "low" };
    } else if (isQwen) {
      if (params.reasoningEffort !== "high") {
        body.reasoning = { enabled: false };
      } else {
        body.reasoning = { effort: "low" };
      }
    } else if (isDeepSeekOrGemma && params.reasoningEffort) {
      body.reasoning = { effort: params.reasoningEffort };
    }

    const res = await fetch(`${OPENROUTER_BASE}/v1/chat/completions`, {
      method: "POST",
      headers: getHeaders(),
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Chat Completions ${res.status}: ${errText.slice(0, 260)}`);
    }

    const data = await res.json();
    const latencyMs = Date.now() - start;
    const choice = data?.choices?.[0];
    const content =
      typeof choice?.message?.content === "string"
        ? choice.message.content
        : Array.isArray(choice?.message?.content)
          ? choice.message.content.map((c: { text?: string }) => c?.text || "").join("")
          : "";

    const usage = data?.usage || {};
    const inputTokens = Number(usage.prompt_tokens ?? 0);
    const outputTokens = Number(usage.completion_tokens ?? 0);
    const cachedTokens = Number(usage.prompt_tokens_details?.cached_tokens ?? 0);
    const reasoningTokens = Number(usage.completion_tokens_details?.reasoning_tokens ?? 0);
    const costUsd =
      typeof usage.cost === "number"
        ? usage.cost
        : estimateTokenCostUsd(
            params.model,
            inputTokens,
            outputTokens,
            (params.providerSort ?? "price") === "price"
          );

    return {
      id: data.id || `chat-${Date.now()}`,
      model: data.model || params.model,
      provider: data.provider || "OpenRouter",
      content,
      inputTokens,
      outputTokens,
      cachedTokens,
      reasoningTokens,
      costUsd,
      latencyMs,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function normalizeTo1536(rawVector: number[]): number[] {
  const sliced = rawVector.slice(0, 1536);
  while (sliced.length < 1536) sliced.push(0);
  let norm = 0;
  for (let i = 0; i < sliced.length; i++) {
    norm += sliced[i] * sliced[i];
  }
  norm = Math.sqrt(norm) || 1;
  return sliced.map((v) => Number((v / norm).toFixed(6)));
}

export async function callEmbeddings(params: {
  model?: string;
  input: string;
}): Promise<{
  embedding: number[];
  inputTokens: number;
  costUsd: number;
  latencyMs: number;
}> {
  if (!hasOpenRouterKey()) {
    throw new Error("OPENROUTER_API_KEY is missing");
  }
  const model = params.model || "qwen/qwen3-embedding-8b";
  const start = Date.now();
  const res = await fetch(`${OPENROUTER_BASE}/v1/embeddings`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({
      model,
      input: params.input,
      encoding_format: "float",
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Embeddings API ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const latencyMs = Date.now() - start;
  const rawVec: number[] = data?.data?.[0]?.embedding || [];
  const inputTokens = Number(data?.usage?.prompt_tokens ?? 0);
  const costUsd =
    typeof data?.usage?.cost === "number"
      ? data.usage.cost
      : estimateTokenCostUsd(model, inputTokens, 0, true);

  return {
    embedding: normalizeTo1536(rawVec),
    inputTokens,
    costUsd,
    latencyMs,
  };
}

export async function callRerank(params: {
  model?: string;
  query: string;
  documents: string[];
  topN?: number;
}): Promise<{
  results: Array<{ index: number; relevanceScore: number }>;
  inputTokens: number;
  costUsd: number;
  latencyMs: number;
}> {
  if (!hasOpenRouterKey()) {
    throw new Error("OPENROUTER_API_KEY is missing");
  }
  const model = params.model || "mongodb/rerank-3-lite";
  const start = Date.now();
  const res = await fetch(`${OPENROUTER_BASE}/v1/rerank`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({
      model,
      query: params.query,
      documents: params.documents,
      top_n: params.topN ?? Math.min(4, params.documents.length),
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Rerank API ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const latencyMs = Date.now() - start;
  const results = Array.isArray(data?.results)
    ? data.results.map((r: { index: number; relevance_score?: number; score?: number }) => ({
        index: r.index,
        relevanceScore: Number(r.relevance_score ?? r.score ?? 0),
      }))
    : [];
  const inputTokens = Number(data?.usage?.total_tokens ?? data?.usage?.prompt_tokens ?? 0);
  const costUsd =
    typeof data?.usage?.cost === "number"
      ? data.usage.cost
      : estimateTokenCostUsd(model, inputTokens, 0, true);

  return { results, inputTokens, costUsd, latencyMs };
}

export interface SyncedModelInfo {
  openrouter_id: string;
  display_name: string;
  context_length: number;
  input_price_per_m: number;
  output_price_per_m: number;
  best_provider_name: string | null;
  best_input_price_per_m: number | null;
  best_output_price_per_m: number | null;
  modalities: string[];
  last_synced_at: string;
}

export async function syncOpenRouterCatalogue(
  targetModelIds: string[]
): Promise<SyncedModelInfo[]> {
  const [modelsRes, embRes, rerankRes] = await Promise.all([
    fetch(`${OPENROUTER_BASE}/v1/models`).then((r) => (r.ok ? r.json() : { data: [] })),
    fetch(`${OPENROUTER_BASE}/v1/embeddings/models`).then((r) => (r.ok ? r.json() : { data: [] })),
    fetch(`${OPENROUTER_BASE}/v1/rerank/models`).then((r) => (r.ok ? r.json() : { data: [] })),
  ]);

  const allModels = [
    ...(modelsRes.data || []),
    ...(embRes.data || []),
    ...(rerankRes.data || []),
  ];

  const byId = new Map<string, Record<string, unknown>>();
  for (const m of allModels) {
    if (m?.id) byId.set(m.id, m);
  }

  const results: SyncedModelInfo[] = [];
  const now = new Date().toISOString();

  for (const id of targetModelIds) {
    const m = byId.get(id) as
      | {
          id: string;
          name?: string;
          context_length?: number;
          pricing?: { prompt?: string; completion?: string };
          architecture?: { input_modalities?: string[]; output_modalities?: string[] };
        }
      | undefined;
    if (!m) continue;

    const inPerM = Number(m.pricing?.prompt ?? 0) * 1_000_000;
    const outPerM = Number(m.pricing?.completion ?? 0) * 1_000_000;
    let bestProvider: string | null = null;
    let bestIn: number | null = inPerM;
    let bestOut: number | null = outPerM;

    try {
      const epRes = await fetch(`${OPENROUTER_BASE}/v1/models/${id}/endpoints`);
      if (epRes.ok) {
        const epJson = await epRes.json();
        const eps = epJson?.data?.endpoints || [];
        let lowestScore = Number.POSITIVE_INFINITY;
        for (const ep of eps) {
          const epIn = Number(ep?.pricing?.prompt ?? 0) * 1_000_000;
          const epOut = Number(ep?.pricing?.completion ?? 0) * 1_000_000;
          const blended = epIn + epOut;
          if (blended >= 0 && blended < lowestScore) {
            lowestScore = blended;
            bestProvider = ep.provider_name || null;
            bestIn = Number(epIn.toFixed(6));
            bestOut = Number(epOut.toFixed(6));
          }
        }
      }
    } catch {
      // Non-fatal
    }

    results.push({
      openrouter_id: id,
      display_name: m.name || id,
      context_length: Number(m.context_length ?? 32768),
      input_price_per_m: Number(inPerM.toFixed(6)),
      output_price_per_m: Number(outPerM.toFixed(6)),
      best_provider_name: bestProvider,
      best_input_price_per_m: bestIn,
      best_output_price_per_m: bestOut,
      modalities: [
        ...(m.architecture?.input_modalities || ["text"]),
        ...(m.architecture?.output_modalities || []),
      ],
      last_synced_at: now,
    });
  }

  return results;
}
