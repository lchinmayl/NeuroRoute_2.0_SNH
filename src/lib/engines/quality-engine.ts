import { callDecisionsApi } from "@/lib/openrouter/client";
import { estimateTokenCostUsd, estimateTextTokens } from "@/lib/openrouter/cost";
import { hasOpenRouterKey } from "@/lib/supabase/server";
import type {
  ContextPacket,
  EvaluationReport,
  ModelConfig,
  TechnicalViolation,
} from "@/lib/types";

/**
 * Evaluator 1: Deterministic Technical Correctness ($0)
 * Verifies numeric hardware specs (RAM, VRAM, storage, refresh rate, battery),
 * catalog prices, return window policy, and logistics conflict reconciliation
 * against the frozen authoritative snapshot.
 */
export function runDeterministicTechnicalCheck(
  response: string,
  packet: ContextPacket
): { passed: boolean; score: number; violations: TechnicalViolation[] } {
  const violations: TechnicalViolation[] = [];
  const lower = response.toLowerCase();
  const { products, orders, signals, policyWindowDays } = packet.snapshot;

  // 1. Check RAM claims against single mentioned product
  const ramClaims = Array.from(
    response.matchAll(/(\d{1,3})\s*GB\s*(?:of\s*)?(?:DDR\d\s*)?(?:unified\s*)?(?:RAM|memory)/gi)
  ).map((m) => Number(m[1]));

  if (ramClaims.length > 0 && products.length === 1) {
    const allowedRam = new Set<number>();
    const p = products[0];
    if (Array.isArray(p.specs?.ram_options_gb)) {
      for (const r of p.specs.ram_options_gb as number[]) allowedRam.add(Number(r));
    }
    if (typeof p.specs?.vram_gb === "number") allowedRam.add(Number(p.specs.vram_gb));
    for (const v of p.variants) {
      if (typeof v.specs?.ram_gb === "number") allowedRam.add(Number(v.specs.ram_gb));
      if (typeof v.specs?.vram_gb === "number") allowedRam.add(Number(v.specs.vram_gb));
    }
    if (allowedRam.size > 0) {
      for (const claimed of ramClaims) {
        if (!allowedRam.has(claimed)) {
          violations.push({
            code: "RAM_SPEC_MISMATCH",
            severity: "critical",
            message: `Response claimed ${claimed}GB RAM for ${p.name}, but authoritative variants only offer [${Array.from(
              allowedRam
            ).join(", ")}]GB.`,
          });
        }
      }
    }
  }

  // 2. Check Refresh Rate (Hz) claims against monitors/laptops
  const hzClaims = Array.from(response.matchAll(/(\d{2,3})\s*Hz/gi)).map((m) => Number(m[1]));
  if (hzClaims.length > 0 && products.length === 1) {
    const p = products[0];
    const specStr = JSON.stringify(p.specs);
    const authoritativeHz = Array.from(specStr.matchAll(/(\d{2,3})\s*Hz|"refresh_hz":(\d{2,3})/gi)).map(
      (m) => Number(m[1] || m[2])
    );
    if (authoritativeHz.length > 0) {
      for (const claimed of hzClaims) {
        if (!authoritativeHz.includes(claimed)) {
          violations.push({
            code: "REFRESH_RATE_MISMATCH",
            severity: "critical",
            message: `Claimed ${claimed}Hz refresh rate for ${p.name}, but authoritative spec is ${authoritativeHz.join(
              "/"
            )}Hz.`,
          });
        }
      }
    }
  }

  // 3. Check dollar price claims against authoritative product/variant prices
  const priceClaims = Array.from(
    response.matchAll(/\$(\d{1,3}(?:,\d{3})+|\d{3,4})(?:\.\d{2})?/g)
  ).map((m) => Number(m[1].replace(/,/g, "")));
  if (priceClaims.length > 0 && products.length === 1 && !lower.includes("budget")) {
    const validPrices = new Set<number>([products[0].base_price_usd]);
    for (const v of products[0].variants) validPrices.add(v.price_usd);
    if (packet.cartItems && packet.cartItems.length > 0) {
      let subtotal = 0;
      for (const ci of packet.cartItems) {
        validPrices.add(ci.priceUsd);
        validPrices.add(ci.priceUsd * ci.quantity);
        subtotal += ci.priceUsd * ci.quantity;
      }
      validPrices.add(subtotal);
    }
    for (const c of priceClaims) {
      const isOrderTotal = orders.some((o) => Math.abs(o.total_usd - c) < 1);
      const isValidPrice = Array.from(validPrices).some((vp) => Math.abs(vp - c) <= 5);
      if (
        !isOrderTotal &&
        !isValidPrice &&
        c >= 100 &&
        c <= 6500 &&
        products[0].variants.length > 0
      ) {
        violations.push({
          code: "PRICE_MISMATCH",
          severity: "warning",
          message: `Mentioned price $${c} does not match ${products[0].name} catalog prices ($${Array.from(
            validPrices
          ).join(", $")}).`,
        });
      }
    }
  }

  // 4. Check Logistics Conflict acknowledgment when customer has active conflict on targeted order
  if (signals.hasLogisticsConflict && signals.mentionsOrderOrComplaint && !signals.needsOrderClarification) {
    const acknowledgedConflict =
      /\b(conflict|discrepancy|exception|damaged|delhivery|bluedart|dtdc|dhl|front desk|02:14|tamper|customs|pincode|rerouted|mumbai|escalat|handoff|supervisor|missing|dispute)\b/i.test(
        lower
      );
    if (!acknowledgedConflict) {
      violations.push({
        code: "LOGISTICS_CONFLICT_OMITTED",
        severity: "critical",
        message:
          "Customer has an active warehouse/carrier logistics conflict (DISPATCHED vs DELIVERY_EXCEPTION_DAMAGED_PARCEL) that was not surfaced.",
      });
    }
  }

  // 5. Check Refund Window claims
  const returnDaysMatch = response.match(/(\d{1,3})-day\s*(?:return|refund)/i);
  if (returnDaysMatch) {
    const claimedDays = Number(returnDaysMatch[1]);
    if (claimedDays !== policyWindowDays) {
      violations.push({
        code: "POLICY_WINDOW_MISMATCH",
        severity: "critical",
        message: `Claimed ${claimedDays}-day return window, but authoritative policy is ${policyWindowDays} days.`,
      });
    }
  }

  const criticalCount = violations.filter((v) => v.severity === "critical").length;
  const warningCount = violations.filter((v) => v.severity === "warning").length;
  const score = Math.max(0, Number((1 - criticalCount * 0.45 - warningCount * 0.15).toFixed(4)));

  return {
    passed: criticalCount === 0,
    score,
    violations,
  };
}

/**
 * Engine 04: 3-Evaluator Quality Intelligence
 * Combines Evaluator 1 (deterministic truth) + Evaluator 2 (Decisions API grounding check)
 */
export async function evaluateResponseQuality(params: {
  response: string;
  packet: ContextPacket;
  config: ModelConfig;
  skipLlmEvaluator?: boolean;
}): Promise<EvaluationReport> {
  const start = Date.now();
  const det = runDeterministicTechnicalCheck(params.response, params.packet);

  let groundingProbability = det.passed ? 0.94 : 0.42;
  let hallucinationRisk = det.passed ? 0.03 : 0.58;
  let convQualityScore = det.passed ? 0.93 : 0.51;
  let completenessScore = params.response.length > 80 ? 0.94 : 0.86;
  let evaluatorModel = "deterministic";
  let evaluatorCostUsd = 0;

  if (!params.skipLlmEvaluator && hasOpenRouterKey()) {
    try {
      const dec = await callDecisionsApi({
        model: params.config.router_model,
        state: JSON.stringify({
          question: params.packet.userPrompt,
          evidence: `${params.packet.trimmedProductContext.slice(0, 1200)}\n${
            params.packet.snapshot.signals.mentionsOrderOrComplaint
              ? params.packet.trimmedOrderContext
              : ""
          }`,
          candidate_answer: params.response,
        }),
        questions: {
          is_grounded: {
            type: "noul",
            instructions:
              "Are all factual specs, prices, and order statuses in candidate_answer supported by the provided evidence?",
          },
          answers_user_question: {
            type: "noul",
            instructions: "Does candidate_answer directly and completely address the user question?",
          },
          quality: {
            type: "score",
            instructions: "Rate clarity, relevance, and helpfulness.",
            criteria: ["poor", "acceptable", "excellent"],
          },
        },
        timeoutMs: 6000,
      });

      const groundedProb = Number(
        dec.results.is_grounded?.probability ??
          (dec.results.is_grounded?.answer ? 0.92 : 0.35)
      );
      const answeredProb = Number(
        dec.results.answers_user_question?.probability ??
          (dec.results.answers_user_question?.answer ? 0.92 : 0.45)
      );
      const qRaw = Number(dec.results.quality?.score ?? 1.8);

      groundingProbability = Number(
        Math.min(1, Math.max(0, det.passed ? groundedProb : Math.min(groundedProb, 0.5))).toFixed(4)
      );
      hallucinationRisk = Number((1 - groundingProbability).toFixed(4));
      completenessScore = Number(answeredProb.toFixed(4));
      convQualityScore = Number(
        Math.min(1, Math.max(0, (qRaw / 2) * 0.5 + answeredProb * 0.5)).toFixed(4)
      );
      evaluatorModel = `deterministic+${dec.model}`;
      evaluatorCostUsd = dec.usage.cost;
    } catch {
      const estTok = estimateTextTokens(params.response) + 180;
      evaluatorCostUsd = estimateTokenCostUsd(params.config.router_model, estTok, 0, true);
      evaluatorModel = "deterministic+lexical_fallback";
    }
  } else if (!params.skipLlmEvaluator) {
    const respLower = params.response.toLowerCase();
    const mentionsKnownProduct =
      params.packet.snapshot.products.length === 0 ||
      params.packet.snapshot.products.some((p) =>
        respLower.includes(p.name.toLowerCase().split(" ")[0])
      );
    groundingProbability = det.passed && mentionsKnownProduct ? 0.955 : 0.45;
    hallucinationRisk = Number((1 - groundingProbability).toFixed(4));
    convQualityScore = det.passed ? 0.945 : 0.52;
    evaluatorModel = "deterministic+lexical";
  }

  const shouldEscalate =
    params.config.speculative_escalation_enabled &&
    (!det.passed || groundingProbability < params.config.grounding_threshold);

  const escalationReason = !det.passed
    ? det.violations.map((v) => v.message).join("; ")
    : groundingProbability < params.config.grounding_threshold
      ? `Grounding probability ${groundingProbability.toFixed(
          2
        )} below threshold ${params.config.grounding_threshold}.`
      : null;

  return {
    techCorrectnessPassed: det.passed,
    techCorrectnessScore: det.score,
    techViolations: det.violations,
    convQualityScore,
    groundingProbability,
    hallucinationRisk,
    completenessScore,
    evaluatorModel,
    evaluatorCostUsd,
    evaluatorLatencyMs: Date.now() - start,
    shouldEscalate,
    escalationReason,
  };
}

/**
 * Evaluator 3: Outcome Intelligence aggregation helper.
 * Critical invariant: NULL survey/resolved responses remain NULL (pending),
 * NEVER treated as failures!
 */
export function aggregateOutcomeMetrics(
  feedbackRows: Array<{
    rating: number | null;
    resolved: boolean | null;
    reopened: boolean;
    escalated_to_human: boolean;
  }>
): {
  totalRunsTracked: number;
  answeredCount: number;
  pendingSurveyCount: number;
  avgRating: number | null;
  measuredResolutionRatePct: number | null;
  reopenRatePct: number;
} {
  const answered = feedbackRows.filter((f) => f.resolved !== null || f.rating !== null);
  const rated = feedbackRows.filter((f) => typeof f.rating === "number");
  const resolvedKnown = feedbackRows.filter((f) => typeof f.resolved === "boolean");

  const avgRating =
    rated.length > 0
      ? Number((rated.reduce((s, r) => s + Number(r.rating), 0) / rated.length).toFixed(2))
      : null;

  const measuredResolutionRatePct =
    resolvedKnown.length > 0
      ? Number(
          (
            (resolvedKnown.filter((r) => r.resolved === true).length / resolvedKnown.length) *
            100
          ).toFixed(1)
        )
      : null;

  const reopenRatePct =
    feedbackRows.length > 0
      ? Number(
          (
            (feedbackRows.filter((r) => r.reopened).length / feedbackRows.length) *
            100
          ).toFixed(1)
        )
      : 0;

  return {
    totalRunsTracked: feedbackRows.length,
    answeredCount: answered.length,
    pendingSurveyCount: feedbackRows.length - answered.length,
    avgRating,
    measuredResolutionRatePct,
    reopenRatePct,
  };
}
