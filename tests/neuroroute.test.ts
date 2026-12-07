import { describe, expect, it } from "vitest";
import { buildContextPacket, computeDeterministicSnapshotHash } from "@/lib/engines/context-engine";
import { makeRoutingDecision, isTrivialSpecLookup } from "@/lib/engines/decision-engine";
import { compileExecutionGraph, validateExecutionGraphPlan } from "@/lib/engines/graph-compiler";
import { runNeuroRoutePipeline } from "@/lib/engines/execution-engine";
import {
  createNewConfigVersion,
  reviewRecommendation,
  rollbackConfigVersion,
  runCounterfactualReplay,
} from "@/lib/engines/collective-engine";
import {
  aggregateOutcomeMetrics,
  runDeterministicTechnicalCheck,
} from "@/lib/engines/quality-engine";
import {
  computeCpcrt,
  computeSavingsBreakdown,
  estimateTokenCostUsd,
} from "@/lib/openrouter/cost";
import { runCompetitionBenchmark } from "@/lib/benchmark/runner";
import { DEFAULT_MODEL_CONFIG } from "@/lib/types";

describe("NeuroRoute 2.1 Ultimate Cost-Optimal Routing Pipeline", () => {
  it("routes clean simple lookup via deterministic fast-path and hits $0 semantic cache on paraphrase", async () => {
    const first = await runNeuroRoutePipeline({
      userPrompt: "Does the /ASUS ROG Strix G16 have 32GB RAM?",
      customerKey: "maya-patel",
    });

    expect(first.decision.routingTier).toBe("deterministic_rule");
    expect(first.finalModelUsed).toBe("z-ai/glm-5.3-flash");
    expect(first.cacheHit).toBe(false);
    expect(first.savings.savingsPct).toBeGreaterThan(99);

    // Repeat paraphrased query must hit semantic cache at $0.000000
    const second = await runNeuroRoutePipeline({
      userPrompt: "Does ASUS ROG Strix G16 come with 32GB memory?",
      customerKey: "maya-patel",
    });

    expect(second.cacheHit).toBe(true);
    expect(second.decision.routingTier).toBe("semantic_cache");
    expect(second.savings.actualCostUsd).toBe(0);
    expect(second.savings.savingsPct).toBe(100);
    expect(second.nodeTraces.length).toBe(1);
  });

  it("enforces context-scoped guardrail precision (no false escalation on unrelated product)", async () => {
    // Ananya has an open conflict on #ORD-9041 (ASUS ROG Strix G16),
    // but asking about unrelated Sony WH-1000XM6 should NOT falsely escalate!
    const unrelatedPacket = await buildContextPacket({
      userPrompt: "What is the battery life of /Sony WH-1000XM6?",
      customerKey: "ananya-sharma",
    });
    expect(unrelatedPacket.snapshot.signals.hasLogisticsConflict).toBe(false);
    expect(isTrivialSpecLookup(unrelatedPacket)).toBe(true);

    // Asking about her disputed product / order MUST escalate cleanly!
    const disputedPacket = await buildContextPacket({
      userPrompt: "Where is my /ASUS ROG Strix G16 order? I have already complained three times.",
      customerKey: "ananya-sharma",
    });
    expect(disputedPacket.snapshot.signals.hasLogisticsConflict).toBe(true);
    expect(disputedPacket.snapshot.signals.isCacheableQuery).toBe(false);

    const decision = await makeRoutingDecision(disputedPacket, DEFAULT_MODEL_CONFIG);
    expect(decision.taskType).toBe("order_escalation");
    expect(decision.primaryModel).toBe("deepseek/deepseek-v4.1-flash-1017");
  });

  it("compiles 3 visibly different execution DAGs for ONE IDENTICAL PROMPT across 3 personas", async () => {
    const identicalPrompt = "Tell me about the /ASUS ROG Strix G16 and my options.";

    const [rMaya, rRohan, rAnanya] = await Promise.all([
      runNeuroRoutePipeline({
        userPrompt: identicalPrompt,
        customerKey: "maya-patel",
        forceBypassCache: true,
      }),
      runNeuroRoutePipeline({
        userPrompt: identicalPrompt,
        customerKey: "rohan-verma",
        forceBypassCache: true,
      }),
      runNeuroRoutePipeline({
        userPrompt: identicalPrompt,
        customerKey: "ananya-sharma",
        forceBypassCache: true,
      }),
    ]);

    expect(rMaya.graphPlan.planName).toBe("Minimal Fast-Path DAG");
    expect(rMaya.nodeTraces.length).toBe(3);
    expect(rMaya.finalModelUsed).toBe("z-ai/glm-5.3-flash");

    expect(rRohan.graphPlan.planName).toBe("Context-Aware Compatibility & Memory DAG");
    expect(rRohan.finalModelUsed).toBe("qwen/qwen3.7-flash");
    expect(rRohan.assistantResponse.toLowerCase()).toContain("blender");

    expect(rAnanya.graphPlan.planName).toBe("High-Risk Escalation & Logistics Reconciliation DAG");
    expect(rAnanya.finalModelUsed).toBe("deepseek/deepseek-v4.1-flash-1017");
    expect(rAnanya.humanHandoffTriggered).toBe(true);
  });

  it("supports multi-turn pronoun resolution across conversation history", async () => {
    const packet = await buildContextPacket({
      userPrompt: "How much does it weigh?",
      customerKey: "maya-patel",
      history: [
        { role: "user", content: "Tell me about /MacBook Pro 14 M4 Pro" },
        { role: "assistant", content: "MacBook Pro 14 M4 Pro starts at $1,999." },
      ],
    });
    expect(packet.snapshot.products.some((p) => p.slug === "macbook-pro-14-m4")).toBe(true);
  });

  it("rejects unauthorized node types in the DAG graph compiler", () => {
    expect(() =>
      validateExecutionGraphPlan({
        planName: "Unsafe Plan",
        rationale: "test",
        expectedMaxCostUsd: 0.01,
        nodes: [
          {
            key: "evil",
            type: "ARBITRARY_SHELL_EXEC" as never,
            label: "Bad Node",
            stageOrder: 1,
            parallelGroup: null,
            dependsOn: [],
            modelId: null,
            purpose: "should fail",
          },
        ],
      })
    ).toThrow(/Unauthorized execution graph node type/);
  });

  it("Evaluator 1 catches RAM, Refresh Rate (Hz), Policy Window, and Logistics Conflict violations at $0", async () => {
    const packet1 = await buildContextPacket({
      userPrompt: "Does /ASUS ROG Strix G16 have 64GB RAM?",
      customerKey: "maya-patel",
    });
    const checkBad = runDeterministicTechnicalCheck(
      "Yes, the ASUS ROG Strix G16 comes with 64GB RAM, a 60Hz display, and a 14-day return policy.",
      packet1
    );
    expect(checkBad.passed).toBe(false);
    expect(checkBad.violations.some((v) => v.code === "RAM_SPEC_MISMATCH")).toBe(true);
    expect(checkBad.violations.some((v) => v.code === "REFRESH_RATE_MISMATCH")).toBe(true);
    expect(checkBad.violations.some((v) => v.code === "POLICY_WINDOW_MISMATCH")).toBe(true);

    const packetConflict = await buildContextPacket({
      userPrompt: "Where is my order #ORD-9041?",
      customerKey: "ananya-sharma",
    });
    const checkOmitted = runDeterministicTechnicalCheck(
      "Your package is on the way and arriving safely tomorrow.",
      packetConflict
    );
    expect(checkOmitted.passed).toBe(false);
    expect(checkOmitted.violations.some((v) => v.code === "LOGISTICS_CONFLICT_OMITTED")).toBe(
      true
    );
  });

  it("supports counterfactual replay, config versioning, rollback, and recommendation approval", async () => {
    const replays = await runCounterfactualReplay({
      sourceRunId: "90000000-0000-0000-0000-000000000002",
      candidateModels: ["z-ai/glm-5.3-flash", "deepseek/deepseek-v4.1-flash-1017"],
    });
    expect(replays.length).toBe(2);

    const created = await createNewConfigVersion({
      label: "Test v3",
      changeReason: "Automated test version",
      configPatch: { max_tokens_simple: 190 },
    });
    expect(Number(created.version_number)).toBeGreaterThanOrEqual(3);

    const rolled = await rollbackConfigVersion("80000000-0000-0000-0000-000000000002");
    expect(rolled.is_active).toBe(true);

    const reviewed = await reviewRecommendation({
      recommendationId: "c0000000-0000-0000-0000-000000000003",
      action: "reject",
    });
    expect(reviewed.recommendation.status).toBe("rejected");
  });

  it("computes provider arbitrage savings, CPCRT, deterministic snapshot hash, and NULL outcomes", async () => {
    const p1 = await buildContextPacket({
      userPrompt: "Tell me about /ASUS ROG Strix G16",
      customerKey: "rohan-verma",
    });
    expect(computeDeterministicSnapshotHash(p1.snapshot)).toBe(p1.snapshotHash);

    const defaultGlm = estimateTokenCostUsd("z-ai/glm-5.3-flash", 1000, 200, false);
    const arbitrageGlm = estimateTokenCostUsd("z-ai/glm-5.3-flash", 1000, 200, true);
    expect(arbitrageGlm).toBeLessThan(defaultGlm);

    const savings = computeSavingsBreakdown({
      actualCostUsd: arbitrageGlm,
      cacheHit: false,
      usedPriceArbitrage: true,
      primaryChatModel: "z-ai/glm-5.3-flash",
      actualInputTokens: 250,
      actualOutputTokens: 70,
      estimatedFullInputTokens: 1800,
    });
    expect(savings.savingsPct).toBeGreaterThan(95);
    expect(computeCpcrt(0.01, 10)).toBeCloseTo(0.001, 6);

    const outcomes = aggregateOutcomeMetrics([
      { rating: 5, resolved: true, reopened: false, escalated_to_human: false },
      { rating: null, resolved: null, reopened: false, escalated_to_human: false },
    ]);
    expect(outcomes.answeredCount).toBe(1);
    expect(outcomes.pendingSurveyCount).toBe(1);
    expect(outcomes.measuredResolutionRatePct).toBe(100);

    const bench = await runCompetitionBenchmark({ datasetSize: 60 });
    expect(bench.scorecard.length).toBe(5);
    const nr = bench.scorecard.find((s) => s.strategy === "neuroroute_full")!;
    const prem = bench.scorecard.find((s) => s.strategy === "premium_everywhere")!;
    expect(nr.cpcrt_usd).toBeLessThan(prem.cpcrt_usd * 0.05);
  });

  it("keeps factual camera queries unforced by creator profile while recognizing ZV-E10 II", async () => {
    const factual = await buildContextPacket({
      userPrompt: "What is the price of /Sony ZV-E10 II Creator Camera?",
      customerKey: "rohan-verma",
    });
    expect(factual.snapshot.products[0]?.slug).toBe("sony-zv-e10-ii-kit");
    expect(factual.snapshot.signals.profileRelevant).toBe(false);
    expect(isTrivialSpecLookup(factual)).toBe(true);

    const personalized = await buildContextPacket({
      userPrompt: "Is /Sony ZV-E10 II Creator Camera good for my workflow and budget?",
      customerKey: "rohan-verma",
    });
    expect(personalized.snapshot.signals.profileRelevant).toBe(true);
    expect(isTrivialSpecLookup(personalized)).toBe(false);
  });

  it("answers live shopping cart queries accurately without caching private cart state", async () => {
    const withCart = await runNeuroRoutePipeline({
      userPrompt: "whats in my cart",
      customerKey: "maya-patel",
      cartItems: [
        {
          productId: "10000000-0000-0000-0000-000000000008",
          productName: "Anker 737 Power Bank",
          variantName: "140W 24K mAh Single Unit",
          priceUsd: 129,
          quantity: 2,
        },
      ],
    });
    expect(withCart.cacheHit).toBe(false);
    expect(withCart.finalModelUsed).toBe("z-ai/glm-5.3-flash");
    expect(withCart.assistantResponse.toLowerCase()).toContain("anker 737");
    expect(withCart.assistantResponse).toContain("258");
  });

  it("prompts interactive order picker for ambiguous multi-order queries and resolves picked order", async () => {
    const ambiguous = await runNeuroRoutePipeline({
      userPrompt: "Where is my order?",
      customerKey: "maya-patel",
    });
    expect(ambiguous.frozenSnapshot.signals.needsOrderClarification).toBe(true);
    expect(ambiguous.interactiveOptions?.length).toBeGreaterThanOrEqual(3);
    expect(ambiguous.interactiveOptions?.some((o) => o.label.includes("ORD-7188"))).toBe(true);

    const specificWeird = await runNeuroRoutePipeline({
      userPrompt: "Tell me about Order #ORD-7188 (Anker 737 Power Bank)",
      customerKey: "maya-patel",
    });
    expect(specificWeird.frozenSnapshot.signals.needsOrderClarification).toBe(false);
    expect(specificWeird.frozenSnapshot.signals.hasLogisticsConflict).toBe(true);
    expect(specificWeird.assistantResponse).toContain("ORD-7188");
  });
});
