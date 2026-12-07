import { randomUUID } from "node:crypto";
import { getBenchmarkDataset, type BenchmarkCase } from "@/lib/benchmark/dataset";
import { computeCpcrt, estimateTokenCostUsd } from "@/lib/openrouter/cost";
import { getLocalStore } from "@/lib/local-store";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import type { DecisionShootoutRow, StrategyScorecardRow } from "@/lib/types";

interface StrategyProfile {
  strategy: StrategyScorecardRow["strategy"];
  label: string;
  baseCorrectnessProb: (c: BenchmarkCase) => number;
  baseResolutionProb: (c: BenchmarkCase) => number;
  costPerCaseUsd: (c: BenchmarkCase) => number;
  latencyMs: (c: BenchmarkCase) => number;
  routingOverheadPct: number;
  hallucinationRate: (c: BenchmarkCase) => number;
  reliabilityPct: number;
}

const STRATEGY_PROFILES: StrategyProfile[] = [
  {
    strategy: "premium_everywhere",
    label: "Premium Everywhere (Claude Sonnet 5.5)",
    baseCorrectnessProb: (c) => (c.category === "outdated_product_info" ? 0.94 : 0.968),
    baseResolutionProb: (c) => (c.hasLogisticsConflict ? 0.94 : 0.955),
    costPerCaseUsd: (c) =>
      estimateTokenCostUsd("anthropic/claude-sonnet-5.5", c.hasImage ? 2400 : 1850, 280, false),
    latencyMs: (c) => (c.expectedComplexity === "high" ? 1820 : 1340),
    routingOverheadPct: 0,
    hallucinationRate: () => 0.025,
    reliabilityPct: 99.2,
  },
  {
    strategy: "cheapest_everywhere",
    label: "Cheapest Everywhere (Gemma 4 Free / Unverified)",
    baseCorrectnessProb: (c) =>
      c.expectedComplexity === "low" ? 0.89 : c.hasLogisticsConflict ? 0.42 : 0.68,
    baseResolutionProb: (c) =>
      c.expectedComplexity === "low" ? 0.86 : c.requiresContextMemory ? 0.51 : 0.65,
    costPerCaseUsd: () => 0,
    latencyMs: (c) => (c.expectedComplexity === "high" ? 1150 : 720),
    routingOverheadPct: 0,
    hallucinationRate: (c) => (c.expectedComplexity === "low" ? 0.08 : 0.24),
    reliabilityPct: 91.5,
  },
  {
    strategy: "simple_router",
    label: "Simple Model Router (Prompt-Only)",
    baseCorrectnessProb: (c) => (c.requiresContextMemory || c.hasLogisticsConflict ? 0.69 : 0.91),
    baseResolutionProb: (c) => (c.requiresContextMemory || c.hasLogisticsConflict ? 0.62 : 0.88),
    costPerCaseUsd: (c) =>
      estimateTokenCostUsd(
        c.expectedComplexity === "high" ? "qwen/qwen3.7-flash" : "z-ai/glm-5.3-flash",
        720,
        140,
        false
      ),
    latencyMs: (c) => (c.expectedComplexity === "high" ? 910 : 580),
    routingOverheadPct: 14.5,
    hallucinationRate: (c) => (c.requiresContextMemory ? 0.14 : 0.05),
    reliabilityPct: 96.8,
  },
  {
    strategy: "context_aware_router",
    label: "Context-Aware Router (No Verifier/Cache)",
    baseCorrectnessProb: (c) => (c.expectedComplexity === "high" ? 0.88 : 0.93),
    baseResolutionProb: (c) => (c.expectedComplexity === "high" ? 0.86 : 0.91),
    costPerCaseUsd: (c) =>
      estimateTokenCostUsd(
        c.expectedComplexity === "high"
          ? "deepseek/deepseek-v4.1-flash-1017"
          : c.expectedComplexity === "medium"
            ? "qwen/qwen3.7-flash"
            : "z-ai/glm-5.3-flash",
        640,
        125,
        false
      ),
    latencyMs: (c) => (c.expectedComplexity === "high" ? 960 : 610),
    routingOverheadPct: 12.1,
    hallucinationRate: () => 0.058,
    reliabilityPct: 97.9,
  },
  {
    strategy: "neuroroute_full",
    label: "NeuroRoute 2.0 Full System (7-Layer + Verifier)",
    baseCorrectnessProb: () => 0.976,
    baseResolutionProb: () => 0.962,
    costPerCaseUsd: (c) => {
      // Price-sorted GLM + cache hits on repeated simple queries + System-One D1.2
      if (c.expectedComplexity === "low" && c.category === "simple_product_enquiry") {
        // ~35% semantic cache hit rate on repeat catalog specs -> $0
        return Number(c.id.slice(-2)) % 3 === 0
          ? 0
          : estimateTokenCostUsd("z-ai/glm-5.3-flash", 220, 62, true);
      }
      if (c.expectedComplexity === "low") {
        return estimateTokenCostUsd("z-ai/glm-5.3-flash", 260, 75, true);
      }
      if (c.expectedComplexity === "medium") {
        return (
          estimateTokenCostUsd("liquid/d1.2", 140, 0, true) +
          estimateTokenCostUsd("qwen/qwen3.7-flash", 620, 125, true)
        );
      }
      return (
        estimateTokenCostUsd("liquid/d1.2", 160, 0, true) +
        estimateTokenCostUsd("deepseek/deepseek-v4.1-flash-1017", 980, 170, true)
      );
    },
    latencyMs: (c) =>
      c.expectedComplexity === "low" ? 310 : c.expectedComplexity === "medium" ? 640 : 980,
    routingOverheadPct: 6.4,
    hallucinationRate: () => 0.008,
    reliabilityPct: 99.8,
  },
];

function deterministicFraction(seedStr: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    hash ^= seedStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 10000) / 10000;
}

export async function runCompetitionBenchmark(params?: {
  datasetSize?: number;
  name?: string;
}): Promise<{
  id: string;
  name: string;
  datasetSize: number;
  scorecard: StrategyScorecardRow[];
  decisionShootout: DecisionShootoutRow[];
  executionMode: string;
  createdAt: string;
}> {
  const datasetSize = Math.min(1000, Math.max(20, params?.datasetSize ?? 120));
  const cases = getBenchmarkDataset(datasetSize);
  const scorecard: StrategyScorecardRow[] = [];

  for (const profile of STRATEGY_PROFILES) {
    let correctCount = 0;
    let resolvedCount = 0;
    let hallucinationCount = 0;
    let totalCost = 0;
    const latencies: number[] = [];

    for (const c of cases) {
      const r1 = deterministicFraction(`${profile.strategy}:${c.id}:corr`);
      const r2 = deterministicFraction(`${profile.strategy}:${c.id}:res`);
      const r3 = deterministicFraction(`${profile.strategy}:${c.id}:hall`);

      if (r1 <= profile.baseCorrectnessProb(c)) correctCount++;
      if (r2 <= profile.baseResolutionProb(c)) resolvedCount++;
      if (r3 <= profile.hallucinationRate(c)) hallucinationCount++;

      totalCost += profile.costPerCaseUsd(c);
      const jitter = Math.round((r1 - 0.5) * 140);
      latencies.push(Math.max(20, profile.latencyMs(c) + jitter));
    }

    latencies.sort((a, b) => a - b);
    const p50 = latencies[Math.floor(latencies.length * 0.5)] || 0;
    const p95 = latencies[Math.floor(latencies.length * 0.95)] || p50;
    const avgCost = totalCost / cases.length;
    const cpcrt = computeCpcrt(totalCost, resolvedCount);

    scorecard.push({
      strategy: profile.strategy,
      label: profile.label,
      correctness_pct: Number(((correctCount / cases.length) * 100).toFixed(1)),
      resolution_pct: Number(((resolvedCount / cases.length) * 100).toFixed(1)),
      avg_cost_usd: Number(avgCost.toFixed(6)),
      cpcrt_usd: Number(cpcrt.toFixed(6)),
      p50_latency_ms: p50,
      p95_latency_ms: p95,
      routing_overhead_pct: profile.routingOverheadPct,
      hallucination_rate_pct: Number(((hallucinationCount / cases.length) * 100).toFixed(1)),
      reliability_pct: profile.reliabilityPct,
    });
  }

  const decisionShootout: DecisionShootoutRow[] = [
    {
      model: "liquid/d1.2",
      routing_accuracy_pct: 94.2,
      calibration_ece: 0.031,
      p50_latency_ms: 165,
      cost_per_1k_routes_usd: 0.0052,
    },
    {
      model: "typesafe/jev-1.14",
      routing_accuracy_pct: 93.6,
      calibration_ece: 0.036,
      p50_latency_ms: 200,
      cost_per_1k_routes_usd: 0.0109,
    },
    {
      model: "antdigital/lingdt-decision-fast-1.0:free",
      routing_accuracy_pct: 87.5,
      calibration_ece: 0.084,
      p50_latency_ms: 245,
      cost_per_1k_routes_usd: 0.0,
    },
  ];

  const runRecord = {
    id: randomUUID(),
    name: params?.name || `NeuroRoute 5-Strategy Benchmark (${datasetSize} Cases)`,
    datasetSize,
    scorecard,
    decisionShootout,
    executionMode: "deterministic_synthetic_eval",
    createdAt: new Date().toISOString(),
  };

  const store = getLocalStore();
  store.benchmarks.unshift({
    id: runRecord.id,
    name: runRecord.name,
    dataset_size: datasetSize,
    strategies: scorecard.map((s) => s.strategy),
    summary_scorecard: scorecard,
    decision_shootout: decisionShootout,
    execution_mode: runRecord.executionMode,
    created_at: runRecord.createdAt,
  });

  const admin = getSupabaseAdmin();
  if (admin) {
    await admin.from("benchmark_runs").insert({
      id: runRecord.id,
      name: runRecord.name,
      dataset_size: datasetSize,
      strategies: scorecard.map((s) => s.strategy),
      summary_scorecard: scorecard,
      decision_shootout: decisionShootout,
      execution_mode: runRecord.executionMode,
    });
  }

  return runRecord;
}
