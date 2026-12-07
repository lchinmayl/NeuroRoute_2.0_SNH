import { NextResponse } from "next/server";
import { getSupabaseAdmin, isAdminRequestAllowed } from "@/lib/supabase/server";

export async function GET(req: Request) {
  if (!isAdminRequestAllowed(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ replays: [] });
  const { data } = await admin
    .from("route_replays")
    .select("*, route_runs(user_prompt, task_type, final_model_used, total_cost_usd)")
    .order("created_at", { ascending: false })
    .limit(60);
  return NextResponse.json({ replays: data || [] });
}
