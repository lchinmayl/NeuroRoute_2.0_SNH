import { NextResponse } from "next/server";
import { z } from "zod";
import { runCompetitionBenchmark } from "@/lib/benchmark/runner";
import { isAdminRequestAllowed } from "@/lib/supabase/server";

const BenchmarkRunSchema = z.object({
  datasetSize: z.number().int().min(20).max(1000).optional(),
  name: z.string().max(140).optional(),
});

export async function POST(req: Request) {
  if (!isAdminRequestAllowed(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    const body = await req.json().catch(() => ({}));
    const parsed = BenchmarkRunSchema.safeParse(body);
    const result = await runCompetitionBenchmark({
      datasetSize: parsed.success ? parsed.data.datasetSize : 120,
      name: parsed.success ? parsed.data.name : undefined,
    });
    return NextResponse.json({ ok: true, benchmark: result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Benchmark run failed" },
      { status: 500 }
    );
  }
}
