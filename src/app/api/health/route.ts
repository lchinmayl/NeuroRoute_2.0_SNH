import { NextResponse } from "next/server";
import { hasOpenRouterKey, hasSupabaseAdminKey } from "@/lib/supabase/server";

export async function GET() {
  const openrouterConfigured = hasOpenRouterKey();
  const supabaseAdminConfigured = hasSupabaseAdminKey();
  return NextResponse.json({
    ok: true,
    service: "NeuroRoute 2.0",
    openrouterConfigured,
    supabaseAdminConfigured,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL || "https://glzgeftmmhzfbrvjdvpq.supabase.co",
    executionMode: openrouterConfigured && supabaseAdminConfigured ? "live" : "simulated_fallback",
    timestamp: new Date().toISOString(),
  });
}
