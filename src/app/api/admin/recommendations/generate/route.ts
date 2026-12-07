import { NextResponse } from "next/server";
import { generateRecommendationsFromEvidence } from "@/lib/engines/collective-engine";
import { isAdminRequestAllowed } from "@/lib/supabase/server";

export async function POST(req: Request) {
  if (!isAdminRequestAllowed(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    const generated = await generateRecommendationsFromEvidence();
    return NextResponse.json({ ok: true, generatedCount: generated.length, recommendations: generated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to generate recommendations" },
      { status: 500 }
    );
  }
}
