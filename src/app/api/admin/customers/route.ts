import { NextResponse } from "next/server";
import {
  FALLBACK_CASES,
  FALLBACK_CUSTOMERS,
  FALLBACK_EVENTS,
  FALLBACK_FACTS,
  FALLBACK_ORDERS,
  FALLBACK_PRODUCTS,
} from "@/lib/demo-fallback";
import { getLocalStore } from "@/lib/local-store";
import { getSupabaseAdmin } from "@/lib/supabase/server";

export async function GET() {
  const admin = getSupabaseAdmin();

  if (!admin) {
    const store = getLocalStore();
    const prodById = new Map(FALLBACK_PRODUCTS.map((p) => [p.id, p]));
    const customers = FALLBACK_CUSTOMERS.map((cust) => {
      const custOrders = FALLBACK_ORDERS.filter((o) => o.customer_id === cust.id).map((o) => {
        const prod = prodById.get(o.product_id);
        const variant = prod?.variants.find((v) => v.id === o.variant_id);
        return {
          ...o,
          product_name: prod?.name || "Hardware Product",
          product_slug: prod?.slug || "",
          variant_name: variant?.variant_name || null,
          sku: variant?.sku || null,
        };
      });
      return {
        ...cust,
        orders: custOrders,
        support_cases: FALLBACK_CASES.filter((c) => c.customer_id === cust.id),
        derived_facts: FALLBACK_FACTS.filter((f) => f.customer_id === cust.id),
        events: FALLBACK_EVENTS.filter((e) => e.customer_id === cust.id),
        conversations: [],
        recent_runs: store.runs.filter((r) => r.customer_id === cust.id),
      };
    });

    return NextResponse.json({ mode: "fallback", customers });
  }

  try {
    const [
      { data: customers },
      { data: products },
      { data: variants },
      { data: orders },
      { data: cases },
      { data: facts },
      { data: events },
      { data: conversations },
      { data: messages },
      { data: runs },
    ] = await Promise.all([
      admin.from("customers").select("*").order("name"),
      admin.from("products").select("id, name, slug, brand, category"),
      admin.from("product_variants").select("id, sku, variant_name"),
      admin.from("orders").select("*").order("ordered_at", { ascending: false }),
      admin.from("support_cases").select("*").order("created_at", { ascending: false }),
      admin.from("customer_facts").select("*").order("created_at", { ascending: false }),
      admin.from("customer_events").select("*").order("occurred_at", { ascending: false }),
      admin.from("conversations").select("*").order("updated_at", { ascending: false }),
      admin.from("messages").select("*").order("created_at", { ascending: true }),
      admin
        .from("route_runs")
        .select(
          "id, customer_id, user_prompt, assistant_response, task_type, routing_tier, final_model_used, total_cost_usd, savings_pct, cache_hit, human_handoff_triggered, frozen_context_snapshot, created_at"
        )
        .order("created_at", { ascending: false })
        .limit(100),
    ]);

    const prodById = new Map((products || []).map((p) => [p.id, p]));
    const varById = new Map((variants || []).map((v) => [v.id, v]));

    const enrichedCustomers = (customers || []).map((cust) => {
      const custOrders = (orders || [])
        .filter((o) => o.customer_id === cust.id)
        .map((o) => {
          const prod = prodById.get(o.product_id);
          const v = o.variant_id ? varById.get(o.variant_id) : undefined;
          return {
            ...o,
            total_usd: Number(o.total_usd),
            product_name: prod?.name || "Catalog Product",
            product_slug: prod?.slug || "",
            product_brand: prod?.brand || "",
            variant_name: v?.variant_name || null,
            sku: v?.sku || null,
          };
        });

      const custConvs = (conversations || [])
        .filter((cv) => cv.customer_id === cust.id)
        .map((cv) => {
          const convMsgs = (messages || [])
            .filter((m) => m.conversation_id === cv.id)
            .map((m) => ({
              ...m,
              mentioned_products: ((m.mentioned_product_ids as string[]) || [])
                .map((pid) => prodById.get(pid)?.name)
                .filter(Boolean),
            }));
          return {
            ...cv,
            messages: convMsgs,
          };
        })
        .filter((cv) => cv.messages.length > 0 || cv.title);

      return {
        ...cust,
        orders: custOrders,
        support_cases: (cases || []).filter((c) => c.customer_id === cust.id),
        derived_facts: (facts || []).filter((f) => f.customer_id === cust.id),
        events: (events || []).filter((e) => e.customer_id === cust.id),
        conversations: custConvs,
        recent_runs: (runs || []).filter((r) => r.customer_id === cust.id).slice(0, 20),
      };
    });

    return NextResponse.json({
      mode: "live_supabase",
      customers: enrichedCustomers,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load customer records" },
      { status: 500 }
    );
  }
}
