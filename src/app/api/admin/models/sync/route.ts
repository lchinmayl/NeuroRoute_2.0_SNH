import { NextResponse } from "next/server";
import { syncOpenRouterCatalogue } from "@/lib/openrouter/client";
import { getSupabaseAdmin, isAdminRequestAllowed } from "@/lib/supabase/server";

const TRACKED_OPENROUTER_MODELS = [
  "liquid/d1.2",
  "typesafe/jev-1.14",
  "antdigital/lingdt-decision-fast-1.0:free",
  "z-ai/glm-5.3-flash",
  "qwen/qwen3.7-flash",
  "deepseek/deepseek-v4.1-flash-1017",
  "google/gemma-4-26b-a4b-it",
  "google/gemma-4-26b-a4b-it:free",
  "qwen/qwen3-embedding-8b",
  "mongodb/rerank-3-lite",
  "anthropic/claude-sonnet-5.5",
  "openai/gpt-5.4",
];

export async function POST(req: Request) {
  if (!isAdminRequestAllowed(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    const synced = await syncOpenRouterCatalogue(TRACKED_OPENROUTER_MODELS);
    const admin = getSupabaseAdmin();
    if (admin && synced.length > 0) {
      for (const item of synced) {
        await admin
          .from("model_registry")
          .update({
            display_name: item.display_name,
            context_length: item.context_length,
            input_price_per_m: item.input_price_per_m,
            output_price_per_m: item.output_price_per_m,
            best_provider_name: item.best_provider_name,
            best_input_price_per_m: item.best_input_price_per_m,
            best_output_price_per_m: item.best_output_price_per_m,
            modalities: item.modalities,
            last_synced_at: item.last_synced_at,
          })
          .eq("openrouter_id", item.openrouter_id);
      }
    }
    return NextResponse.json({
      ok: true,
      syncedCount: synced.length,
      persistedToSupabase: Boolean(admin),
      models: synced,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "OpenRouter sync failed" },
      { status: 500 }
    );
  }
}
