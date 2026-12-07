import { NextResponse } from "next/server";
import { getSupabaseAdmin, isAdminRequestAllowed } from "@/lib/supabase/server";

export async function GET(req: Request) {
  if (!isAdminRequestAllowed(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ benchmarks: [] });
  const { data } = await admin
    .from("benchmark_runs")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(10);
  return NextResponse.json({ benchmarks: data || [] });
}
