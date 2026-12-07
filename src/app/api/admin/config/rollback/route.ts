import { NextResponse } from "next/server";
import { z } from "zod";
import { rollbackConfigVersion } from "@/lib/engines/collective-engine";
import { isAdminRequestAllowed } from "@/lib/supabase/server";

const RollbackSchema = z.object({
  versionId: z.string().uuid(),
});

export async function POST(req: Request) {
  if (!isAdminRequestAllowed(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    const body = await req.json();
    const parsed = RollbackSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid versionId" }, { status: 400 });
    }
    const version = await rollbackConfigVersion(parsed.data.versionId);
    return NextResponse.json({ ok: true, version });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Rollback failed" },
      { status: 500 }
    );
  }
}
