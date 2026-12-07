import { NextResponse } from "next/server";
import { z } from "zod";
import { recordFeedbackInLocalStore } from "@/lib/local-store";
import { getSupabaseAdmin } from "@/lib/supabase/server";

const FeedbackSchema = z.object({
  routeRunId: z.string().uuid(),
  rating: z.number().int().min(1).max(5).nullable().optional(),
  resolved: z.boolean().nullable().optional(),
  reopened: z.boolean().optional(),
  comment: z.string().max(1000).optional(),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = FeedbackSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid feedback payload", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    recordFeedbackInLocalStore({
      routeRunId: parsed.data.routeRunId,
      rating: parsed.data.rating ?? null,
      resolved: parsed.data.resolved ?? null,
      reopened: parsed.data.reopened ?? false,
      comment: parsed.data.comment ?? null,
    });

    const admin = getSupabaseAdmin();
    if (!admin) {
      return NextResponse.json({ ok: true, mode: "hybrid_local_runtime" });
    }

    const { data: existing } = await admin
      .from("feedback_events")
      .select("id")
      .eq("route_run_id", parsed.data.routeRunId)
      .limit(1)
      .maybeSingle();

    if (existing) {
      await admin
        .from("feedback_events")
        .update({
          rating: parsed.data.rating ?? null,
          resolved: parsed.data.resolved ?? null,
          reopened: parsed.data.reopened ?? false,
          comment: parsed.data.comment ?? null,
        })
        .eq("id", existing.id);
    } else {
      await admin.from("feedback_events").insert({
        route_run_id: parsed.data.routeRunId,
        rating: parsed.data.rating ?? null,
        resolved: parsed.data.resolved ?? null,
        reopened: parsed.data.reopened ?? false,
        comment: parsed.data.comment ?? null,
      });
    }

    return NextResponse.json({ ok: true, mode: "live_supabase" });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Feedback error" },
      { status: 500 }
    );
  }
}
