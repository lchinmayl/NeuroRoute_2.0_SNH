import { NextResponse } from "next/server";
import { z } from "zod";
import { createNewConfigVersion } from "@/lib/engines/collective-engine";
import { loadActiveConfig } from "@/lib/engines/execution-engine";
import { getSupabaseAdmin, getSupabasePublic, isAdminRequestAllowed } from "@/lib/supabase/server";

const ConfigUpdateSchema = z.object({
  label: z.string().min(2).max(120),
  changeReason: z.string().min(2).max(500),
  configPatch: z.object({
    router_model: z.string().optional(),
    fallback_router_model: z.string().optional(),
    default_model: z.string().optional(),
    reasoning_model: z.string().optional(),
    vision_model: z.string().optional(),
    escalation_model: z.string().optional(),
    provider_sort: z.enum(["price", "latency", "throughput"]).optional(),
    reasoning_effort: z.enum(["low", "medium", "high"]).optional(),
    max_tokens_simple: z.number().int().min(64).max(2000).optional(),
    max_tokens_complex: z.number().int().min(128).max(4000).optional(),
    max_cost_per_request_usd: z.number().min(0.0001).max(1).optional(),
    decision_confidence_threshold: z.number().min(0.3).max(0.99).optional(),
    grounding_threshold: z.number().min(0.3).max(0.99).optional(),
    semantic_cache_enabled: z.boolean().optional(),
    semantic_cache_threshold: z.number().min(0.75).max(0.99).optional(),
    speculative_escalation_enabled: z.boolean().optional(),
  }),
});

export async function GET(req: Request) {
  if (!isAdminRequestAllowed(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const active = await loadActiveConfig();
  const client = getSupabaseAdmin() || getSupabasePublic();
  let versions: Record<string, unknown>[] = [];
  if (client) {
    const { data } = await client
      .from("model_config_versions")
      .select("*")
      .order("version_number", { ascending: false });
    versions = data || [];
  }
  return NextResponse.json({ active, versions });
}

export async function POST(req: Request) {
  if (!isAdminRequestAllowed(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    const body = await req.json();
    const parsed = ConfigUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid config payload", details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const created = await createNewConfigVersion({
      label: parsed.data.label,
      changeReason: parsed.data.changeReason,
      configPatch: parsed.data.configPatch,
    });
    return NextResponse.json({ ok: true, version: created });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save config" },
      { status: 500 }
    );
  }
}
