import { NextResponse } from "next/server";
import { z } from "zod";
import { runNeuroRoutePipeline } from "@/lib/engines/execution-engine";

const DemoCompareSchema = z.object({
  prompt: z.string().min(1).max(1500).optional(),
});

/**
 * Signature Competition Demo Endpoint:
 * Sends the EXACT SAME prompt across 3 distinct customer contexts
 * (Maya Patel, Rohan Verma, Ananya Sharma) to prove context-conditioned orchestration
 * compiles 3 visibly different execution graphs, models, costs, and verification gates.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const parsed = DemoCompareSchema.safeParse(body);
    const sharedPrompt =
      parsed.success && parsed.data.prompt?.trim()
        ? parsed.data.prompt.trim()
        : "Tell me about the /ASUS ROG Strix G16 and my options.";

    const personas = [
      {
        customerKey: "maya-patel",
        personaTitle: "Context A · Maya Patel (Standard · Clean History)",
        contextHighlight: "No active complaints or special memory -> Minimal 3-Node Fast-Path",
      },
      {
        customerKey: "rohan-verma",
        personaTitle: "Context B · Rohan Verma (Creator Pro · Blender Memory)",
        contextHighlight: "Derived Blender Cycles + $2,300 budget facts -> Parallel Retrieval + Qwen3.7",
      },
      {
        customerKey: "ananya-sharma",
        personaTitle: "Context C · Ananya Sharma (VIP · Order #ORD-9041 Conflict)",
        contextHighlight: "Warehouse vs Carrier conflict + 3 complaints -> DeepSeek V4.1 + Human Handoff",
      },
    ];

    const comparisons = await Promise.all(
      personas.map(async (p) => {
        const run = await runNeuroRoutePipeline({
          userPrompt: sharedPrompt,
          customerKey: p.customerKey,
          forceBypassCache: true,
        });
        return {
          personaTitle: p.personaTitle,
          contextHighlight: p.contextHighlight,
          customerKey: p.customerKey,
          run,
        };
      })
    );

    return NextResponse.json({
      sharedPrompt,
      sharedTheme: "1 Identical Prompt · 3 Customer Contexts → 3 Execution Graphs",
      comparisons,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Demo comparison failed" },
      { status: 500 }
    );
  }
}
