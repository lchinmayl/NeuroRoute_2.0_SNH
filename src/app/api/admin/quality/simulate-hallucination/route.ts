import { NextResponse } from "next/server";
import { buildContextPacket } from "@/lib/engines/context-engine";
import { evaluateResponseQuality } from "@/lib/engines/quality-engine";
import { buildDeterministicGroundedAnswer, loadActiveConfig } from "@/lib/engines/execution-engine";
import { isAdminRequestAllowed } from "@/lib/supabase/server";
import type { DecisionResult } from "@/lib/types";

/**
 * Interactive Hallucination-Catch Live Demo Endpoint:
 * Feeds a deliberately hallucinated draft ("64GB RAM, 14-day return, $899") for ASUS ROG Strix G16
 * into Evaluator 1 + Evaluator 2, proving $0 deterministic violation detection and corrective recovery.
 */
export async function POST(req: Request) {
  if (!isAdminRequestAllowed(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const activeCfg = await loadActiveConfig();
  const packet = await buildContextPacket({
    userPrompt: "Does the /ASUS ROG Strix G16 have 64GB RAM and what is the return window?",
    customerKey: "maya-patel",
  });

  const hallucinatedDraft =
    "Yes! The ASUS ROG Strix G16 comes standard with 64GB RAM, starts at $899, and includes a 14-day return policy.";

  const initialEval = await evaluateResponseQuality({
    response: hallucinatedDraft,
    packet,
    config: activeCfg.config,
    skipLlmEvaluator: true,
  });

  const correctedResponse = buildDeterministicGroundedAnswer(
    packet,
    {
      taskType: "product_spec_lookup",
      primaryModel: activeCfg.config.escalation_model,
    } as DecisionResult,
    activeCfg.config.escalation_model
  );

  const verifiedEval = await evaluateResponseQuality({
    response: correctedResponse,
    packet,
    config: activeCfg.config,
    skipLlmEvaluator: true,
  });

  return NextResponse.json({
    ok: true,
    hallucinatedDraft,
    initialEval,
    correctedResponse,
    verifiedEval,
    escalationModelUsed: activeCfg.config.escalation_model,
  });
}
