import { NextResponse } from "next/server";
import { getSupabaseAdmin, getSupabasePublic, isAdminRequestAllowed } from "@/lib/supabase/server";

export async function GET(req: Request) {
  if (!isAdminRequestAllowed(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const client = getSupabaseAdmin() || getSupabasePublic();
  if (!client) {
    return NextResponse.json({ models: [] });
  }
  const { data } = await client.from("model_registry").select("*").order("api_type");
  return NextResponse.json({ models: data || [] });
}
