import { NextResponse } from "next/server";
import { z } from "zod";
import { runNeuroRoutePipeline } from "@/lib/engines/execution-engine";

const ChatRequestSchema = z.object({
  prompt: z.string().min(1).max(4000),
  customerKey: z.string().min(1).max(120).optional(),
  conversationId: z.string().uuid().optional(),
  imageBase64: z.string().max(4_000_000).nullable().optional(),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(4000),
      })
    )
    .max(10)
    .optional(),
  forceBypassCache: z.boolean().optional(),
  cartItems: z
    .array(
      z.object({
        productId: z.string().max(120),
        productName: z.string().max(240),
        variantName: z.string().max(240),
        sku: z.string().max(120).optional(),
        priceUsd: z.number().nonnegative(),
        quantity: z.number().int().positive(),
      })
    )
    .max(50)
    .optional(),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = ChatRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid chat request", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const result = await runNeuroRoutePipeline({
      userPrompt: parsed.data.prompt,
      customerKey: parsed.data.customerKey || "maya-patel",
      conversationId: parsed.data.conversationId,
      imageBase64: parsed.data.imageBase64,
      history: parsed.data.history,
      forceBypassCache: parsed.data.forceBypassCache,
      cartItems: parsed.data.cartItems,
    });

    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Execution pipeline error" },
      { status: 500 }
    );
  }
}
