import type { SavingsBreakdown } from "@/lib/types";

export interface ModelPricingSpec {
  inputPerM: number;
  outputPerM: number;
  bestInputPerM?: number;
  bestOutputPerM?: number;
}

// Live OpenRouter catalog rates verified Dec 4, 2026 (USD per 1M tokens)
export const VERIFIED_MODEL_PRICING: Record<string, ModelPricingSpec> = {
  "liquid/d1.2": { inputPerM: 0.02, outputPerM: 0.0 },
  "typesafe/jev-1.14": { inputPerM: 0.042, outputPerM: 0.0 },
  "antdigital/lingdt-decision-fast-1.0:free": { inputPerM: 0.0, outputPerM: 0.0 },
  "z-ai/glm-5.3-flash": {
    inputPerM: 0.15,
    outputPerM: 0.5,
    bestInputPerM: 0.0356,
    bestOutputPerM: 0.0815,
  },
  "qwen/qwen3.7-flash": { inputPerM: 0.03, outputPerM: 0.13 },
  "deepseek/deepseek-v4.1-flash-1017": { inputPerM: 0.02, outputPerM: 0.2 },
  "google/gemma-4-26b-a4b-it": { inputPerM: 0.09, outputPerM: 0.3 },
  "google/gemma-4-26b-a4b-it:free": { inputPerM: 0.0, outputPerM: 0.0 },
  "qwen/qwen3-embedding-8b": { inputPerM: 0.01, outputPerM: 0.0 },
  "mongodb/rerank-3-lite": { inputPerM: 0.02, outputPerM: 0.0 },
  "anthropic/claude-sonnet-5.5": { inputPerM: 2.0, outputPerM: 10.0 },
  "openai/gpt-5.4": { inputPerM: 2.5, outputPerM: 15.0 },
};

export function estimateTokenCostUsd(
  modelId: string,
  inputTokens: number,
  outputTokens: number,
  useBestProvider = true
): number {
  const spec = VERIFIED_MODEL_PRICING[modelId];
  if (!spec) {
    return (inputTokens * 0.1 + outputTokens * 0.3) / 1_000_000;
  }
  const inRate =
    useBestProvider && spec.bestInputPerM !== undefined
      ? spec.bestInputPerM
      : spec.inputPerM;
  const outRate =
    useBestProvider && spec.bestOutputPerM !== undefined
      ? spec.bestOutputPerM
      : spec.outputPerM;
  return Number(((inputTokens * inRate + outputTokens * outRate) / 1_000_000).toFixed(8));
}

export function estimatePremiumBaselineCostUsd(
  estimatedFullInputTokens: number,
  outputTokens: number,
  baselineModel = "anthropic/claude-sonnet-5.5"
): number {
  const safeOut = Math.max(outputTokens, 160);
  const safeIn = Math.max(estimatedFullInputTokens, 1400);
  return estimateTokenCostUsd(baselineModel, safeIn, safeOut, false);
}

/**
 * Attributes NeuroRoute's cost savings into the 4 engineering levers:
 * 1. Semantic Cache
 * 2. OpenRouter Provider Price Arbitrage (e.g. GLM Relace $0.0356 vs default $0.15)
 * 3. Context Trimming (only loading required slices instead of full dump)
 * 4. System-One + Right-Sized Model Tiering
 */
export function computeSavingsBreakdown(params: {
  actualCostUsd: number;
  cacheHit: boolean;
  usedPriceArbitrage: boolean;
  primaryChatModel: string;
  actualInputTokens: number;
  actualOutputTokens: number;
  estimatedFullInputTokens: number;
}): SavingsBreakdown {
  const baselinePremiumCostUsd = estimatePremiumBaselineCostUsd(
    params.estimatedFullInputTokens,
    params.actualOutputTokens
  );

  const costSavedUsd = Math.max(
    0,
    Number((baselinePremiumCostUsd - params.actualCostUsd).toFixed(8))
  );
  const savingsPct =
    baselinePremiumCostUsd > 0
      ? Number(((costSavedUsd / baselinePremiumCostUsd) * 100).toFixed(2))
      : 0;

  if (params.cacheHit) {
    return {
      baselinePremiumCostUsd,
      actualCostUsd: params.actualCostUsd,
      costSavedUsd,
      savingsPct,
      cacheSavingsUsd: costSavedUsd,
      providerArbitrageSavingsUsd: 0,
      modelTierSavingsUsd: 0,
      contextTrimmingSavingsUsd: 0,
    };
  }

  // How much provider sort="price" saved compared to default provider on same model
  const defaultProviderCost = estimateTokenCostUsd(
    params.primaryChatModel,
    params.actualInputTokens,
    params.actualOutputTokens,
    false
  );
  const priceSortedCost = estimateTokenCostUsd(
    params.primaryChatModel,
    params.actualInputTokens,
    params.actualOutputTokens,
    true
  );
  const providerArbitrageSavingsUsd = params.usedPriceArbitrage
    ? Math.max(0, Number((defaultProviderCost - priceSortedCost).toFixed(8)))
    : 0;

  // Context trimming savings on the premium baseline scale
  const savedInputTokens = Math.max(0, params.estimatedFullInputTokens - params.actualInputTokens);
  const contextTrimmingSavingsUsd = Number(
    ((savedInputTokens * 2.0) / 1_000_000).toFixed(8)
  );

  const modelTierSavingsUsd = Math.max(
    0,
    Number(
      (costSavedUsd - providerArbitrageSavingsUsd - contextTrimmingSavingsUsd).toFixed(8)
    )
  );

  return {
    baselinePremiumCostUsd,
    actualCostUsd: Number(params.actualCostUsd.toFixed(8)),
    costSavedUsd,
    savingsPct,
    cacheSavingsUsd: 0,
    providerArbitrageSavingsUsd,
    modelTierSavingsUsd,
    contextTrimmingSavingsUsd,
  };
}

/**
 * Cost Per Correctly Resolved Task (CPCRT) — key competition metric.
 */
export function computeCpcrt(totalCostUsd: number, correctlyResolvedCount: number): number {
  if (correctlyResolvedCount <= 0) return totalCostUsd;
  return Number((totalCostUsd / correctlyResolvedCount).toFixed(8));
}

export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}
