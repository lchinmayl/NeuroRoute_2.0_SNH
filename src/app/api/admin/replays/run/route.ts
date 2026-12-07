import { NextResponse } from "next/server";
import { z } from "zod";
import { runCounterfactualReplay } from "@/lib/engines/collective-engine";
import { isAdminRequestAllowed } from "@/lib/supabase/server";

const ReplayRunSchema = z.object({
  sourceRouteRunId: z.string().uuid(),
  candidateModels: z.array(z.string()).min(1).max(6).optional(),
});

export async function POST(req: Request) {
  if (!isAdminRequestAllowed(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    const body = await req.json();
    const parsed = ReplayRunSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid replay payload", details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const results = await runCounterfactualReplay({
      sourceRunId: parsed.data.sourceRouteRunId,
      candidateModels: parsed.data.candidateModels,
    });
    return NextResponse.json({ ok: true, results });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Counterfactual replay failed" },
      { status: 500 }
    );
  }
}
