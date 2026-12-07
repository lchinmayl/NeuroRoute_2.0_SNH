import { NextResponse } from "next/server";
import { getSupabaseAdmin, isAdminRequestAllowed } from "@/lib/supabase/server";

export async function GET(req: Request) {
  if (!isAdminRequestAllowed(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ recommendations: [] });
  const { data } = await admin
    .from("route_recommendations")
    .select("*")
    .order("created_at", { ascending: false });
  return NextResponse.json({ recommendations: data || [] });
}
