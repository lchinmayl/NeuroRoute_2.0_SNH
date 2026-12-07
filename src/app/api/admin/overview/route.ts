import { NextResponse } from "next/server";
import { getAdminOverviewPayload } from "@/lib/admin-data";
import { isAdminRequestAllowed } from "@/lib/supabase/server";

export async function GET(req: Request) {
  if (!isAdminRequestAllowed(req)) {
    return NextResponse.json({ error: "Admin access restricted to localhost or valid ADMIN_ACCESS_TOKEN" }, { status: 403 });
  }
  const payload = await getAdminOverviewPayload();
  return NextResponse.json(payload);
}
