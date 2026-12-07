import { NextResponse } from "next/server";
import { getAdminOverviewPayload } from "@/lib/admin-data";
import {
  computeReferenceCostForTokens,
  fetchLiveReferenceBaselines,
} from "@/lib/openrouter/reference-baselines";
import { getSupabaseAdmin, isAdminRequestAllowed } from "@/lib/supabase/server";

export async function GET(req: Request) {
  if (!isAdminRequestAllowed(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const [overview, liveRefs] = await Promise.all([
    getAdminOverviewPayload(),
    fetchLiveReferenceBaselines(),
  ]);

  const admin = getSupabaseAdmin();
  let cacheEntries: Array<Record<string, unknown>> = [];
  if (admin) {
    const { data } = await admin
      .from("semantic_cache")
      .select("id, query_text, source_model, hit_count, total_cost_saved_usd, created_at")
      .order("hit_count", { ascending: false })
      .limit(12);
    cacheEntries = data || [];
  }

  // Pick up to 6 real representative runs to compare side-by-side against all 5 generic models
  const sampleRuns = (overview.runs || []).slice(0, 6).map((r) => {
    const inTok = Math.max(Number(r.total_input_tokens || 0), 1400);
    const outTok = Math.max(Number(r.total_output_tokens || 0), 160);
    const actualUsd = Number(r.total_cost_usd || 0);

    const perModelCosts = liveRefs.models.map((m) => {
      const refUsd = computeReferenceCostForTokens(m, inTok, outTok);
      const savedPct = refUsd > 0 ? Number((((refUsd - actualUsd) / refUsd) * 100).toFixed(2)) : 0;
      return {
        modelId: m.id,
        modelName: m.name,
        costUsd: refUsd,
        savedPct,
      };
    });

    return {
      id: String(r.id),
      prompt: String(r.user_prompt),
      taskType: String(r.task_type),
      neuroRouteModel: String(r.final_model_used),
      cacheHit: Boolean(r.cache_hit),
      actualCostUsd: actualUsd,
      actualInputTokens: Number(r.total_input_tokens || 0),
      actualOutputTokens: Number(r.total_output_tokens || 0),
      baselineInputTokens: inTok,
      baselineOutputTokens: outTok,
      perModelCosts,
    };
  });

  const avgNeuroRouteCost =
    overview.kpis.totalRuns > 0
      ? overview.kpis.totalActualCostUsd / overview.kpis.totalRuns
      : 0.000038;

  const scaleProjections = liveRefs.models.map((m) => {
    // Typical single-turn unoptimized customer support call: 1,650 full-catalog tokens in + 190 tokens out
    const perChatUsd = computeReferenceCostForTokens(m, 1650, 190);
    const savedPct =
      perChatUsd > 0
        ? Number((((perChatUsd - avgNeuroRouteCost) / perChatUsd) * 100).toFixed(2))
        : 0;
    return {
      ...m,
      perChatUsd,
      savedPct,
    };
  });

  return NextResponse.json({
    syncedLive: liveRefs.syncedLive,
    checkedAt: liveRefs.checkedAt,
    avgNeuroRouteCostUsd: Number(avgNeuroRouteCost.toFixed(6)),
    kpis: overview.kpis,
    referenceModels: scaleProjections,
    sampleRuns,
    cacheEntries,
  });
}
