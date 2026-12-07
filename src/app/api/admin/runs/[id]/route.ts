import { NextResponse } from "next/server";
import { getLocalStore } from "@/lib/local-store";
import { getSupabaseAdmin, isAdminRequestAllowed } from "@/lib/supabase/server";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isAdminRequestAllowed(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { id } = await context.params;
  const admin = getSupabaseAdmin();

  if (admin) {
    const [{ data: run }, { data: nodes }, { data: evaluation }, { data: replays }] =
      await Promise.all([
        admin.from("route_runs").select("*, customers(name, email, tier)").eq("id", id).maybeSingle(),
        admin.from("route_nodes").select("*").eq("route_run_id", id).order("stage_order"),
        admin.from("model_evaluations").select("*").eq("route_run_id", id),
        admin
          .from("route_replays")
          .select("*")
          .eq("source_route_run_id", id)
          .order("created_at", { ascending: false }),
      ]);

    if (run) {
      return NextResponse.json({
        run,
        nodes: nodes || [],
        evaluations: evaluation || [],
        replays: replays || [],
      });
    }
  }

  // Fallback to hybrid local store
  const store = getLocalStore();
  const localRun = store.runs.find((r) => String(r.id) === id);
  if (!localRun) {
    return NextResponse.json({ error: "Run not found" }, { status: 404 });
  }

  const localNodes = (store.nodesByRunId[id] || []).map((t) => ({
    node_key: t.nodeKey,
    node_type: t.nodeType,
    label: t.label,
    stage_order: t.stageOrder,
    parallel_group: t.parallelGroup,
    depends_on: t.dependsOn,
    model_id: t.modelId,
    provider_used: t.providerUsed,
    status: t.status,
    input_summary: t.inputSummary,
    output_summary: t.outputSummary,
    input_tokens: t.inputTokens,
    output_tokens: t.outputTokens,
    cached_tokens: t.cachedTokens,
    cost_usd: t.costUsd,
    latency_ms: t.latencyMs,
  }));

  return NextResponse.json({
    run: localRun,
    nodes: localNodes,
    evaluations: store.evaluations.filter((e) => String(e.route_run_id) === id),
    replays: store.replays.filter((rp) => String(rp.source_route_run_id) === id),
  });
}
