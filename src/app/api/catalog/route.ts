import { NextResponse } from "next/server";
import { loadCatalogWithVariants, loadCustomerContext } from "@/lib/engines/context-engine";
import { FALLBACK_CUSTOMERS } from "@/lib/demo-fallback";
import { getSupabaseAdmin } from "@/lib/supabase/server";

export async function GET() {
  const products = await loadCatalogWithVariants();
  let customers = FALLBACK_CUSTOMERS;

  const admin = getSupabaseAdmin();
  if (admin) {
    const { data } = await admin
      .from("customers")
      .select("id, external_key, name, email, tier, preferences")
      .order("created_at");
    if (data && data.length > 0) {
      customers = data;
    }
  }

  const enrichedCustomers = await Promise.all(
    customers.map(async (c) => {
      const ctx = await loadCustomerContext(c.external_key);
      return {
        ...c,
        factCount: ctx.derivedFacts.length,
        facts: ctx.derivedFacts.map((f) => `${f.fact_key}: ${f.fact_value}`),
        orderCount: ctx.orders.length,
        hasConflict: ctx.orders.some((o) => o.has_logistics_conflict),
        openCases: ctx.supportCases.length,
      };
    })
  );

  return NextResponse.json({
    products,
    customers: enrichedCustomers,
    totalProducts: products.length,
    totalVariants: products.reduce((s, p) => s + p.variants.length, 0),
  });
}
