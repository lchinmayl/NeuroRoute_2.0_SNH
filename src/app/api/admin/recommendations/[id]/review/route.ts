import { NextResponse } from "next/server";
import { z } from "zod";
import { reviewRecommendation } from "@/lib/engines/collective-engine";
import { isAdminRequestAllowed } from "@/lib/supabase/server";

const ReviewSchema = z.object({
  action: z.enum(["approve", "reject"]),
  reviewedBy: z.string().max(120).optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isAdminRequestAllowed(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    const { id } = await context.params;
    const body = await req.json();
    const parsed = ReviewSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid review action" }, { status: 400 });
    }
    const result = await reviewRecommendation({
      recommendationId: id,
      action: parsed.data.action,
      reviewedBy: parsed.data.reviewedBy || "admin",
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Recommendation review failed" },
      { status: 500 }
    );
  }
}
