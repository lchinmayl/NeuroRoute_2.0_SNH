import { getSupabaseAdmin, getSupabasePublic } from "@/lib/supabase/server";
import { getLocalStore } from "@/lib/local-store";
import { computeCpcrt } from "@/lib/openrouter/cost";
import { aggregateOutcomeMetrics } from "@/lib/engines/quality-engine";
import { loadActiveConfig } from "@/lib/engines/execution-engine";

function buildKpis(
  runs: Array<Record<string, unknown>>,
  evals: Array<Record<string, unknown>>
) {
  const totalRuns = runs.length;
  const totalActualCostUsd = runs.reduce((s, r) => s + Number(r.total_cost_usd || 0), 0);
  const totalBaselineCostUsd = runs.reduce(
    (s, r) => s + Number(r.baseline_premium_cost_usd || 0),
    0
  );
  const totalSavedUsd = Math.max(0, totalBaselineCostUsd - totalActualCostUsd);
  const avgSavingsPct =
    totalBaselineCostUsd > 0 ? Number(((totalSavedUsd / totalBaselineCostUsd) * 100).toFixed(2)) : 0;

  const passedEvals = evals.filter((e) => e.tech_correctness_passed).length;
  const cpcrtUsd = computeCpcrt(totalActualCostUsd, Math.max(1, passedEvals));
  const avgRoutingOverheadPct =
    totalRuns > 0
      ? Number(
          (
            runs.reduce(
              (s, r) =>
                s +
                (Number(r.total_latency_ms || 1) > 0
                  ? (Number(r.routing_overhead_ms || 0) / Number(r.total_latency_ms || 1)) * 100
                  : 0),
              0
            ) / totalRuns
          ).toFixed(1)
        )
      : 0;
  const techCorrectnessPct =
    evals.length > 0 ? Number(((passedEvals / evals.length) * 100).toFixed(1)) : 100;
  const cacheHitRatePct =
    totalRuns > 0
      ? Number(((runs.filter((r) => r.cache_hit).length / totalRuns) * 100).toFixed(1))
      : 0;
  const escalationRatePct =
    totalRuns > 0
      ? Number(((runs.filter((r) => r.was_escalated).length / totalRuns) * 100).toFixed(1))
      : 0;

  return {
    totalRuns,
    totalActualCostUsd: Number(totalActualCostUsd.toFixed(6)),
    totalBaselineCostUsd: Number(totalBaselineCostUsd.toFixed(6)),
    totalSavedUsd: Number(totalSavedUsd.toFixed(6)),
    avgSavingsPct,
    cpcrtUsd: Number(cpcrtUsd.toFixed(6)),
    avgRoutingOverheadPct,
    techCorrectnessPct,
    cacheHitRatePct,
    escalationRatePct,
  };
}

export async function getAdminOverviewPayload() {
  const admin = getSupabaseAdmin();
  const pub = getSupabasePublic();
  const client = admin || pub;
  const activeConfig = await loadActiveConfig();

  // When SUPABASE_SERVICE_ROLE_KEY is not yet pasted, serve live public Supabase model catalog
  // merged with our full interactive hybrid local runtime telemetry store (zero empty tabs!)
  if (!admin) {
    const store = getLocalStore();
    let models: Record<string, unknown>[] = [];
    if (client) {
      const { data: m } = await client.from("model_registry").select("*").order("api_type");
      models = m || [];
    }

    return {
      mode: "hybrid_local_runtime",
      activeConfig,
      models,
      configVersions: store.configVersions,
      runs: store.runs,
      evaluations: store.evaluations,
      replays: store.replays,
      recommendations: store.recommendations,
      cases: store.cases,
      benchmarks: store.benchmarks,
      semanticCacheCount: store.semanticCache.length,
      kpis: buildKpis(store.runs, store.evaluations),
      outcomes: aggregateOutcomeMetrics(store.feedback),
    };
  }

  const [
    { data: runs },
    { data: evals },
    { data: replays },
    { data: recommendations },
    { data: cases },
    { data: models },
    { data: configVersions },
    { data: feedback },
    { data: benchmarks },
    { count: cacheCount },
  ] = await Promise.all([
    admin
      .from("route_runs")
      .select("*, customers(name, external_key, tier)")
      .order("created_at", { ascending: false })
      .limit(50),
    admin.from("model_evaluations").select("*").order("created_at", { ascending: false }).limit(60),
    admin
      .from("route_replays")
      .select("*, route_runs(user_prompt, task_type, final_model_used, total_cost_usd)")
      .order("created_at", { ascending: false })
      .limit(50),
    admin.from("route_recommendations").select("*").order("created_at", { ascending: false }),
    admin
      .from("support_cases")
      .select("*, customers(name, tier)")
      .order("created_at", { ascending: false })
      .limit(25),
    admin.from("model_registry").select("*").order("api_type"),
    admin
      .from("model_config_versions")
      .select("*")
      .order("version_number", { ascending: false }),
    admin.from("feedback_events").select("*"),
    admin.from("benchmark_runs").select("*").order("created_at", { ascending: false }).limit(10),
    admin.from("semantic_cache").select("*", { count: "exact", head: true }),
  ]);

  const safeRuns = runs || [];
  const safeEvals = evals || [];

  return {
    mode: "live_supabase",
    activeConfig,
    models: models || [],
    configVersions: configVersions || [],
    runs: safeRuns,
    evaluations: safeEvals,
    replays: replays || [],
    recommendations: recommendations || [],
    cases: cases || [],
    benchmarks: benchmarks || [],
    semanticCacheCount: cacheCount ?? 0,
    kpis: buildKpis(safeRuns, safeEvals),
    outcomes: aggregateOutcomeMetrics(feedback || []),
  };
}
