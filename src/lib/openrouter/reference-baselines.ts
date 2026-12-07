export interface ReferenceBaselineModel {
  id: string;
  name: string;
  provider: string;
  typicalUseCase: string;
  inputPerM: number;
  outputPerM: number;
  sourceUrl: string;
}

// Live OpenRouter API pricing verified Dec 4, 2026
export const GENERIC_REFERENCE_MODELS: ReferenceBaselineModel[] = [
  {
    id: "openai/gpt-5.2",
    name: "GPT-5.2",
    provider: "OpenAI",
    typicalUseCase: "General customer support chat & tool calls",
    inputPerM: 1.75,
    outputPerM: 14.0,
    sourceUrl: "https://openrouter.ai/openai/gpt-5.2",
  },
  {
    id: "anthropic/claude-sonnet-5.5",
    name: "Claude Sonnet 5.5",
    provider: "Anthropic",
    typicalUseCase: "Default enterprise support & product Q&A",
    inputPerM: 2.0,
    outputPerM: 10.0,
    sourceUrl: "https://openrouter.ai/anthropic/claude-sonnet-5.5",
  },
  {
    id: "google/gemini-3.1-pro-preview",
    name: "Gemini 3.1 Pro",
    provider: "Google",
    typicalUseCase: "Multimodal & long-context customer tickets",
    inputPerM: 2.0,
    outputPerM: 12.0,
    sourceUrl: "https://openrouter.ai/google/gemini-3.1-pro-preview",
  },
  {
    id: "openai/gpt-5.4",
    name: "GPT-5.4",
    provider: "OpenAI",
    typicalUseCase: "Complex reasoning & policy enforcement",
    inputPerM: 2.5,
    outputPerM: 15.0,
    sourceUrl: "https://openrouter.ai/openai/gpt-5.4",
  },
  {
    id: "anthropic/claude-opus-5.5",
    name: "Claude Opus 5.5",
    provider: "Anthropic",
    typicalUseCase: "High-accuracy escalation & VIP concierge",
    inputPerM: 4.0,
    outputPerM: 20.0,
    sourceUrl: "https://openrouter.ai/anthropic/claude-opus-5.5",
  },
];

export async function fetchLiveReferenceBaselines(): Promise<{
  models: ReferenceBaselineModel[];
  syncedLive: boolean;
  checkedAt: string;
}> {
  const checkedAt = new Date().toISOString();
  try {
    const res = await fetch("https://openrouter.ai/api/v1/models", {
      next: { revalidate: 300 },
    });
    if (!res.ok) {
      return { models: GENERIC_REFERENCE_MODELS, syncedLive: false, checkedAt };
    }
    const json = await res.json();
    const byId = new Map<string, { pricing?: { prompt?: string; completion?: string } }>();
    for (const m of json?.data || []) {
      if (m?.id) byId.set(m.id, m);
    }

    const updated = GENERIC_REFERENCE_MODELS.map((ref) => {
      const live = byId.get(ref.id);
      if (!live?.pricing) return ref;
      const inM = Number(live.pricing.prompt ?? 0) * 1_000_000;
      const outM = Number(live.pricing.completion ?? 0) * 1_000_000;
      return {
        ...ref,
        inputPerM: inM > 0 ? Number(inM.toFixed(4)) : ref.inputPerM,
        outputPerM: outM > 0 ? Number(outM.toFixed(4)) : ref.outputPerM,
      };
    });

    return { models: updated, syncedLive: true, checkedAt };
  } catch {
    return { models: GENERIC_REFERENCE_MODELS, syncedLive: false, checkedAt };
  }
}

export function computeReferenceCostForTokens(
  model: ReferenceBaselineModel,
  inputTokens: number,
  outputTokens: number
): number {
  return Number(
    ((inputTokens * model.inputPerM + outputTokens * model.outputPerM) / 1_000_000).toFixed(8)
  );
}
