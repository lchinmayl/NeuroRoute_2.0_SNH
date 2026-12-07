import { createHash } from "node:crypto";
import { getSupabaseAdmin, getSupabasePublic } from "@/lib/supabase/server";
import {
  FALLBACK_CASES,
  FALLBACK_CUSTOMERS,
  FALLBACK_EVENTS,
  FALLBACK_FACTS,
  FALLBACK_ORDERS,
  FALLBACK_PRODUCTS,
} from "@/lib/demo-fallback";
import { estimateTextTokens } from "@/lib/openrouter/cost";
import { DEFAULT_MODEL_CONFIG, type CartContextItem, type ContextPacket, type ContextSignals, type CustomerEventRecord, type CustomerFactRecord, type CustomerRecord, type FrozenContextSnapshot, type HistoricalMessageItem, type ModelConfig, type OrderRecord, type ProductRecord, type SupportCaseRecord } from "@/lib/types";
import { identifyCatalogProductsFromImage } from "@/lib/engines/vision-engine";

export interface ConversationHistoryTurn {
  role: "user" | "assistant";
  content: string;
}

const SHORT_MODEL_ALIASES: Record<string, string> = {
  "5090": "nvidia-rtx-5090-fe",
  "rtx 5090": "nvidia-rtx-5090-fe",
  xm6: "sony-wh-1000xm6",
  "q1 pro": "keychron-q1-pro",
  keychron: "keychron-q1-pro",
  "737": "anker-737-power-bank",
  anker: "anker-737-power-bank",
  "mx master": "logitech-mx-master-4",
  wooting: "wooting-80he-hall",
  "80he": "wooting-80he-hall",
  caldigit: "caldigit-ts5-plus-dock",
  ts5: "caldigit-ts5-plus-dock",
  "samsung t9": "samsung-t9-ssd-4tb",
  "t9 ssd": "samsung-t9-ssd-4tb",
  "zv-e10": "sony-zv-e10-ii-kit",
  "ipad pro": "ipad-pro-13-m4-oled",
  "airpods max": "apple-airpods-max-usbc",
  hd660s2: "sennheiser-hd660s2",
  sennheiser: "sennheiser-hd660s2",
  "mac studio": "mac-studio-m4-ultra",
  thinkpad: "thinkpad-x1-carbon-g13",
  "x1 carbon": "thinkpad-x1-carbon-g13",
  framework: "framework-laptop-16",
  "razer blade": "razer-blade-16-oled",
  "strix g16": "asus-rog-strix-g16",
  "rog strix": "asus-rog-strix-g16",
  "legion pro": "lenovo-legion-pro-7i",
  "xps 15": "dell-xps-15-oled",
  ultrasharp: "dell-ultrasharp-u3225qe",
  proart: "asus-proart-pa32ucdm",
  ultragear: "lg-ultragear-27-oled",
  "m4 max": "macbook-pro-16-m4-max",
  "m4 pro": "macbook-pro-14-m4",
};

export function extractMentionedProductMatches(
  prompt: string,
  catalog: ProductRecord[]
): ProductRecord[] {
  const lower = prompt.toLowerCase();
  const matched = new Map<string, ProductRecord>();

  // 1. Explicit /ProductName mentions
  const slashMatches = prompt.match(/\/([A-Za-z0-9][A-Za-z0-9\s\-+]{1,42})/g) || [];
  for (const rawMention of slashMatches) {
    const clean = rawMention.slice(1).trim().toLowerCase();
    for (const p of catalog) {
      if (
        p.name.toLowerCase().includes(clean) ||
        clean.includes(p.name.toLowerCase()) ||
        p.slug.toLowerCase().includes(clean.replace(/\s+/g, "-"))
      ) {
        matched.set(p.id, p);
      }
    }
  }

  // 2. High-precision short aliases
  for (const [alias, slug] of Object.entries(SHORT_MODEL_ALIASES)) {
    if (lower.includes(alias)) {
      const found = catalog.find((p) => p.slug === slug);
      if (found) matched.set(found.id, found);
    }
  }

  // 3. Fuzzy token matching
  for (const p of catalog) {
    const pName = p.name.toLowerCase();
    if (lower.includes(pName)) {
      matched.set(p.id, p);
      continue;
    }
    const tokens = pName.split(/\s+/).filter((t) => t.length >= 3);
    const hits = tokens.filter((t) => lower.includes(t));
    if (hits.length >= Math.min(2, tokens.length)) {
      matched.set(p.id, p);
    }
  }

  return Array.from(matched.values());
}

export function extractOrderNumbers(prompt: string): string[] {
  const matches = prompt.match(/#?(ORD-\d{3,8})/gi) || [];
  return Array.from(new Set(matches.map((m) => m.replace(/^#/, "").toUpperCase())));
}

export function computeDeterministicSnapshotHash(snapshot: FrozenContextSnapshot): string {
  const canonical = JSON.stringify({
    customerId: snapshot.customer.id,
    customerTier: snapshot.customer.tier,
    productIds: snapshot.products.map((p) => `${p.id}:${p.data_version}`).sort(),
    orderStates: snapshot.orders
      .map((o) => `${o.order_number}:${o.warehouse_status}:${o.carrier_status}`)
      .sort(),
    caseStates: snapshot.supportCases
      .map((c) => `${c.case_number}:${c.complaint_count}:${c.status}`)
      .sort(),
    facts: snapshot.derivedFacts.map((f) => `${f.fact_key}:${f.fact_value}`).sort(),
  });
  return createHash("sha256").update(canonical).digest("hex").slice(0, 24);
}

export async function loadCatalogWithVariants(): Promise<ProductRecord[]> {
  const client = getSupabaseAdmin() || getSupabasePublic();
  if (!client) return FALLBACK_PRODUCTS;

  try {
    const [{ data: products, error: pErr }, { data: variants, error: vErr }] = await Promise.all([
      client.from("products").select("*").order("category").order("name"),
      client.from("product_variants").select("*").order("price_usd"),
    ]);

    if (pErr || vErr || !products || products.length === 0) {
      return FALLBACK_PRODUCTS;
    }

    const varByProd = new Map<string, ProductRecord["variants"]>();
    for (const v of variants || []) {
      const arr = varByProd.get(v.product_id) || [];
      arr.push({
        id: v.id,
        product_id: v.product_id,
        sku: v.sku,
        variant_name: v.variant_name,
        price_usd: Number(v.price_usd),
        stock_qty: Number(v.stock_qty),
        specs: v.specs || {},
      });
      varByProd.set(v.product_id, arr);
    }

    return products.map((p) => ({
      id: p.id,
      slug: p.slug,
      name: p.name,
      brand: p.brand,
      category: p.category,
      description: p.description,
      base_price_usd: Number(p.base_price_usd),
      specs: p.specs || {},
      compatibility_notes: p.compatibility_notes || {},
      review_summary: p.review_summary || "",
      rating_avg: Number(p.rating_avg ?? 4.5),
      review_count: Number(p.review_count ?? 0),
      policy_tags: p.policy_tags || [],
      data_version: Number(p.data_version ?? 1),
      variants: varByProd.get(p.id) || [],
    }));
  } catch {
    return FALLBACK_PRODUCTS;
  }
}

export async function loadCustomerContext(
  customerExternalKeyOrId: string,
  mentionedProductIds: string[] = []
): Promise<{
  customer: CustomerRecord;
  orders: OrderRecord[];
  supportCases: SupportCaseRecord[];
  rawEvents: CustomerEventRecord[];
  derivedFacts: CustomerFactRecord[];
  historicalMessages: HistoricalMessageItem[];
}> {
  const admin = getSupabaseAdmin();
  if (!admin) {
    const cust =
      FALLBACK_CUSTOMERS.find(
        (c) => c.external_key === customerExternalKeyOrId || c.id === customerExternalKeyOrId
      ) || FALLBACK_CUSTOMERS[0];
    return {
      customer: cust,
      orders: FALLBACK_ORDERS.filter((o) => o.customer_id === cust.id),
      supportCases: FALLBACK_CASES.filter((c) => c.customer_id === cust.id),
      rawEvents: FALLBACK_EVENTS.filter((e) => e.customer_id === cust.id),
      derivedFacts: FALLBACK_FACTS.filter((f) => f.customer_id === cust.id && f.is_active),
      historicalMessages: [],
    };
  }

  try {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(customerExternalKeyOrId);
    const { data: customerRow } = await admin
      .from("customers")
      .select("*")
      .eq(isUuid ? "id" : "external_key", customerExternalKeyOrId)
      .maybeSingle();

    const customer: CustomerRecord = customerRow
      ? {
          id: customerRow.id,
          external_key: customerRow.external_key,
          name: customerRow.name,
          email: customerRow.email,
          tier: customerRow.tier,
          preferences: customerRow.preferences || {},
        }
      : FALLBACK_CUSTOMERS[0];

    const [{ data: orders }, { data: cases }, { data: events }, { data: facts }, { data: custConvs }, { data: custMsgs }, { data: allCusts }] =
      await Promise.all([
        admin.from("orders").select("*").eq("customer_id", customer.id).order("ordered_at", { ascending: false }),
        admin.from("support_cases").select("*").eq("customer_id", customer.id).order("created_at", { ascending: false }),
        admin.from("customer_events").select("*").eq("customer_id", customer.id).order("occurred_at", { ascending: false }).limit(20),
        admin.from("customer_facts").select("*").eq("customer_id", customer.id).eq("is_active", true),
        admin.from("conversations").select("id, title, status, customer_id").eq("customer_id", customer.id),
        admin
          .from("messages")
          .select("id, conversation_id, customer_id, role, content, mentioned_product_ids, created_at")
          .eq("customer_id", customer.id)
          .order("created_at", { ascending: true })
          .limit(60),
        admin.from("customers").select("id, name"),
      ]);

    const convMap = new Map<string, { title: string; status: string }>();
    for (const cv of custConvs || []) {
      convMap.set(cv.id, { title: cv.title || "Support Conversation", status: cv.status || "open" });
    }
    const custNameMap = new Map<string, string>();
    for (const c of allCusts || []) custNameMap.set(c.id, c.name);

    const historicalMap = new Map<string, HistoricalMessageItem>();
    for (const m of custMsgs || []) {
      const meta = convMap.get(m.conversation_id) || { title: "Past Conversation", status: "open" };
      historicalMap.set(m.id, {
        id: m.id,
        conversationId: m.conversation_id,
        conversationTitle: meta.title,
        conversationStatus: meta.status,
        customerId: m.customer_id,
        customerName: custNameMap.get(m.customer_id) || customer.name,
        role: m.role as "user" | "assistant" | "system",
        content: m.content,
        mentionedProductIds: m.mentioned_product_ids || [],
        createdAt: m.created_at,
      });
    }

    // Also load product-wide conversation threads whenever specific catalog products are discussed
    if (mentionedProductIds.length > 0) {
      const { data: prodMsgs } = await admin
        .from("messages")
        .select("id, conversation_id, customer_id, role, content, mentioned_product_ids, created_at")
        .overlaps("mentioned_product_ids", mentionedProductIds)
        .order("created_at", { ascending: true })
        .limit(40);

      if (prodMsgs && prodMsgs.length > 0) {
        const missingConvIds = Array.from(
          new Set(prodMsgs.map((m) => m.conversation_id).filter((id) => !convMap.has(id)))
        );
        if (missingConvIds.length > 0) {
          const { data: extraConvs } = await admin
            .from("conversations")
            .select("id, title, status")
            .in("id", missingConvIds);
          for (const cv of extraConvs || []) {
            convMap.set(cv.id, { title: cv.title || "Product Thread", status: cv.status || "open" });
          }
        }
        for (const m of prodMsgs) {
          if (!historicalMap.has(m.id)) {
            const meta = convMap.get(m.conversation_id) || { title: "Product Thread", status: "open" };
            historicalMap.set(m.id, {
              id: m.id,
              conversationId: m.conversation_id,
              conversationTitle: meta.title,
              conversationStatus: meta.status,
              customerId: m.customer_id,
              customerName: custNameMap.get(m.customer_id) || "Customer",
              role: m.role as "user" | "assistant" | "system",
              content: m.content,
              mentionedProductIds: m.mentioned_product_ids || [],
              createdAt: m.created_at,
            });
          }
        }
      }
    }

    return {
      customer,
      orders: (orders || []).map((o) => ({
        ...o,
        total_usd: Number(o.total_usd),
      })),
      supportCases: cases || [],
      rawEvents: events || [],
      derivedFacts: (facts || []).map((f) => ({
        ...f,
        confidence: Number(f.confidence),
      })),
      historicalMessages: Array.from(historicalMap.values()),
    };
  } catch {
    const cust = FALLBACK_CUSTOMERS[0];
    return {
      customer: cust,
      orders: FALLBACK_ORDERS.filter((o) => o.customer_id === cust.id),
      supportCases: FALLBACK_CASES.filter((c) => c.customer_id === cust.id),
      rawEvents: FALLBACK_EVENTS.filter((e) => e.customer_id === cust.id),
      derivedFacts: FALLBACK_FACTS.filter((f) => f.customer_id === cust.id),
      historicalMessages: [],
    };
  }
}

function selectRelevantCatalogSubset(
  prompt: string,
  catalog: ProductRecord[]
): ProductRecord[] {
  const lower = prompt.toLowerCase();
  const budgetMatch = prompt.match(/under\s*\$(\d{3,5}(?:,\d{3})?)/i);
  const maxBudget = budgetMatch ? Number(budgetMatch[1].replace(/,/g, "")) : null;

  let filtered = [...catalog];
  if (/\b(laptop|notebook|macbook|ultrabook|workstation)\b/i.test(lower)) {
    filtered = filtered.filter((p) => p.category === "laptops" || p.category === "workstations");
  } else if (/\b(monitor|display|oled|4k screen)\b/i.test(lower)) {
    filtered = filtered.filter((p) => p.category === "monitors");
  } else if (/\b(headphone|audio|anc|earcup|studio)\b/i.test(lower)) {
    filtered = filtered.filter((p) => p.category === "audio");
  } else if (/\b(keyboard|mouse|peripheral)\b/i.test(lower)) {
    filtered = filtered.filter((p) => p.category === "peripherals");
  } else if (/\b(gpu|graphics card|5090|local llm)\b/i.test(lower)) {
    filtered = filtered.filter(
      (p) => p.category === "gpus" || p.category === "workstations" || p.category === "laptops"
    );
  } else if (/\b(dock|ssd|charger|power bank|accessory)\b/i.test(lower)) {
    filtered = filtered.filter((p) => p.category === "accessories");
  } else if (/\b(camera|webcam|vlog|tablet|ipad)\b/i.test(lower)) {
    filtered = filtered.filter((p) => p.category === "cameras" || p.category === "tablets");
  }

  if (maxBudget !== null) {
    const within = filtered.filter((p) => p.base_price_usd <= maxBudget);
    if (within.length > 0) filtered = within;
  }

  return (filtered.length > 0 ? filtered : catalog).slice(0, 6);
}

/**
 * Engine 01: Context Intelligence Engine
 * Supports multi-turn pronoun resolution, strict raw-event vs derived-memory isolation,
 * token-compressed context slices, and immutable FrozenContextSnapshot hashing.
 */
export async function buildContextPacket(params: {
  userPrompt: string;
  customerKey: string;
  imageBase64?: string | null;
  history?: ConversationHistoryTurn[];
  config?: ModelConfig;
  cartItems?: CartContextItem[];
}): Promise<ContextPacket> {
  const catalog = await loadCatalogWithVariants();

  let mentionedProducts = extractMentionedProductMatches(params.userPrompt, catalog);
  const explicitOrders = extractOrderNumbers(params.userPrompt);
  const lower = params.userPrompt.toLowerCase();

  // Photo Understanding + Cached Embedding Catalog Match when an image is uploaded
  let visualDescription: string | undefined;
  let visualCacheHit = false;
  let visionCostUsd = 0;
  const hasImageAttachment = Boolean(params.imageBase64 && params.imageBase64.length > 20);
  if (hasImageAttachment && params.imageBase64) {
    const visionMatch = await identifyCatalogProductsFromImage({
      imageBase64: params.imageBase64,
      userPrompt: params.userPrompt,
      catalog,
      config: params.config || DEFAULT_MODEL_CONFIG,
    });
    visualDescription = visionMatch.visualCaption || undefined;
    visualCacheHit = visionMatch.visualCacheHit;
    visionCostUsd = visionMatch.visionCostUsd;
    for (const vp of visionMatch.matchedProducts) {
      if (!mentionedProducts.some((m) => m.id === vp.id)) {
        mentionedProducts.push(vp);
      }
    }
  }

  // Multi-turn pronoun carry-over: if current turn says "it/its/this laptop" without naming a product, inspect recent history
  if (
    mentionedProducts.length === 0 &&
    params.history &&
    params.history.length > 0 &&
    /\b(it|its|this one|that one|that laptop|this laptop|same one|both|them)\b/i.test(lower)
  ) {
    for (let i = params.history.length - 1; i >= 0; i--) {
      const prevMatches = extractMentionedProductMatches(params.history[i].content, catalog);
      if (prevMatches.length > 0) {
        mentionedProducts = prevMatches;
        break;
      }
    }
  }

  const custData = await loadCustomerContext(
    params.customerKey,
    mentionedProducts.map((p) => p.id)
  );

  const mentionsOrderOrComplaint =
    explicitOrders.length > 0 ||
    /\b(order|orders|delivery|shipping|shipment|tracking|refund|complaint|complained|damaged|missing|delayed|where is my|escalat|supervisor|manager|front desk|not received|didn't receive|did not receive)\b/i.test(
      lower
    );
  const mentionsCart = /\b(cart|basket|bag|checkout|cart total|my items)\b/i.test(lower);

  if (mentionsCart && params.cartItems && params.cartItems.length > 0) {
    for (const ci of params.cartItems) {
      const prod = catalog.find(
        (p) => p.id === ci.productId || p.name.toLowerCase() === ci.productName.toLowerCase()
      );
      if (prod && !mentionedProducts.some((m) => m.id === prod.id)) {
        mentionedProducts.push(prod);
      }
    }
  }

  // Match explicitly mentioned order numbers back to their product
  if (explicitOrders.length > 0) {
    for (const ordNum of explicitOrders) {
      const ord = custData.orders.find((o) => o.order_number === ordNum);
      if (ord) {
        const prod = catalog.find((p) => p.id === ord.product_id);
        if (prod && !mentionedProducts.some((m) => m.id === prod.id)) {
          mentionedProducts.push(prod);
        }
      }
    }
  }

  const targetedOrders =
    explicitOrders.length > 0
      ? custData.orders.filter((o) => explicitOrders.includes(o.order_number))
      : mentionedProducts.length > 0
        ? custData.orders.filter((o) => mentionedProducts.some((m) => m.id === o.product_id))
        : custData.orders;

  const needsOrderClarification =
    mentionsOrderOrComplaint &&
    !mentionsCart &&
    explicitOrders.length === 0 &&
    mentionedProducts.length === 0 &&
    custData.orders.length > 1;

  const needsProductClarification =
    mentionedProducts.length === 0 &&
    !mentionsOrderOrComplaint &&
    !mentionsCart &&
    !hasImageAttachment &&
    /\b(choose a product|pick a product|which product|products i bought|my products|past conversations|conversation history|show my conversations|show product options)\b/i.test(
      lower
    );

  if (mentionedProducts.length === 0 && mentionsOrderOrComplaint && custData.orders.length > 0) {
    for (const o of targetedOrders) {
      const prod = catalog.find((p) => p.id === o.product_id);
      if (prod && !mentionedProducts.some((m) => m.id === prod.id)) {
        mentionedProducts.push(prod);
      }
    }
  }

  const targetOrderIds = new Set(targetedOrders.map((o) => o.id));
  const relevantCases =
    targetedOrders.length > 0
      ? custData.supportCases.filter((c) => !c.order_id || targetOrderIds.has(c.order_id))
      : [];
  const repeatComplaintCount = Math.max(
    relevantCases.reduce((acc, c) => Math.max(acc, Number(c.complaint_count || 0)), 0),
    0
  );
  const reopenCount = relevantCases.reduce(
    (acc, c) => Math.max(acc, Number(c.reopen_count || 0)),
    0
  );

  // Scope conflict escalation cleanly to the targeted order/product (never hijacking pure shopping cart checks!)
  const touchesDisputedProduct =
    (!mentionsCart || mentionsOrderOrComplaint) &&
    mentionedProducts.some((p) =>
      custData.orders.some((o) => o.product_id === p.id && o.has_logistics_conflict)
    );
  const targetHasLogisticsConflict = targetedOrders.some((o) => o.has_logistics_conflict);
  const hasLogisticsConflict =
    !needsOrderClarification &&
    (!mentionsCart || mentionsOrderOrComplaint) &&
    targetHasLogisticsConflict &&
    (explicitOrders.length > 0 ||
      touchesDisputedProduct ||
      (mentionsOrderOrComplaint && custData.orders.length <= 1));

  const highValueOrder = targetedOrders.some((o) => Number(o.total_usd) >= 1000);
  const hasCreatorMemory = custData.derivedFacts.some(
    (f) =>
      f.fact_key.includes("software") ||
      f.fact_key.includes("gpu") ||
      f.fact_key.includes("budget") ||
      f.fact_key.includes("ecosystem")
  );
  // Only apply creator/profile facts when user asks about fit, compatibility, recommendations, budget, or their own options!
  const profileRelevant =
    mentionsOrderOrComplaint ||
    hasLogisticsConflict ||
    /\b(my|me|workflow|blender|cycles|davinci|resolve|pytorch|cad|recommend|setup|bundle|budget|under\s*\$|compatible|work with|good for|right for|options|situation|pipeline|software|edit|render)\b/i.test(
      lower
    );

  const asksAboutHistoryOrIssues =
    /\b(history|conversation|conversations|previous|past|chat|chats|transcript|issue|issues|problem|complaint|happened|experience|story|case)\b/i.test(
      lower
    );
  const customerHasOwnMsgsForMentionedProduct = custData.historicalMessages.some(
    (m) =>
      m.customerId === custData.customer.id &&
      mentionedProducts.some((p) => m.mentionedProductIds.includes(p.id))
  );

  // Privacy invariant: NEVER cache customer-specific order, complaint, cart, history, image, or personalized profile answers
  const isCacheableQuery =
    !mentionsOrderOrComplaint &&
    !mentionsCart &&
    !needsOrderClarification &&
    !needsProductClarification &&
    !asksAboutHistoryOrIssues &&
    !customerHasOwnMsgsForMentionedProduct &&
    !hasImageAttachment &&
    !hasLogisticsConflict &&
    mentionedProducts.length >= 1 &&
    !(hasCreatorMemory && profileRelevant) &&
    (!params.history || params.history.length === 0);

  const signals: ContextSignals = {
    mentionedProductCount: mentionedProducts.length,
    explicitOrderNumbers: explicitOrders,
    hasImageAttachment,
    repeatComplaintCount: hasLogisticsConflict || mentionsOrderOrComplaint ? repeatComplaintCount : 0,
    reopenCount: hasLogisticsConflict || mentionsOrderOrComplaint ? reopenCount : 0,
    hasLogisticsConflict,
    highValueOrder,
    hasCreatorMemory,
    profileRelevant,
    mentionsCart,
    needsOrderClarification,
    needsProductClarification,
    isCacheableQuery,
    mentionsOrderOrComplaint: mentionsOrderOrComplaint || hasLogisticsConflict,
  };

  const snapshotProducts =
    mentionedProducts.length > 0
      ? mentionedProducts
      : selectRelevantCatalogSubset(
          visualDescription ? `${visualDescription} ${params.userPrompt}` : params.userPrompt,
          catalog
        );

  const snapshot: FrozenContextSnapshot = {
    snapshotVersion: 2,
    customer: custData.customer,
    products: snapshotProducts,
    orders: custData.orders,
    supportCases: custData.supportCases,
    rawEvents: custData.rawEvents,
    derivedFacts: custData.derivedFacts,
    signals,
    policyWindowDays: 30,
    capturedAt: new Date().toISOString(),
  };

  const snapshotHash = computeDeterministicSnapshotHash(snapshot);

  const trimmedProductContext = snapshotProducts
    .map((p) => {
      const variantsStr = p.variants
        .map(
          (v) =>
            `${v.variant_name} [$${v.price_usd}, stock:${v.stock_qty}, ${JSON.stringify(v.specs)}]`
        )
        .join("; ");
      return `Product: ${p.name} (${p.brand}, ${p.category}) | Base $${p.base_price_usd} | Rating ${p.rating_avg}/5 (${p.review_count}) | Specs: ${JSON.stringify(
        p.specs
      )} | Variants: ${variantsStr} | Compatibility: ${JSON.stringify(
        p.compatibility_notes
      )} | Reviews: ${p.review_summary}`;
    })
    .join("\n");

  const trimmedMemoryContext =
    custData.derivedFacts.length > 0
      ? custData.derivedFacts
          .map((f) => `- ${f.fact_key}: ${f.fact_value} (conf ${f.confidence})`)
          .join("\n")
      : "No special customer profile constraints recorded.";

  const trimmedOrderContext =
    custData.orders.length > 0
      ? custData.orders
          .map(
            (o) =>
              `Order #${o.order_number} ($${o.total_usd}) | Status: ${o.order_status} | Warehouse: ${o.warehouse_status} | Carrier (${o.carrier_name}): ${o.carrier_status} | LogisticsConflict: ${o.has_logistics_conflict} | Tracking: ${o.tracking_number}`
          )
          .join("\n") +
        (custData.supportCases.length > 0
          ? `\nOpen Cases: ${custData.supportCases
              .map(
                (c) =>
                  `${c.case_number} [${c.status}, priority:${c.priority}, complaints:${c.complaint_count}, reopens:${c.reopen_count}] ${c.subject}`
              )
              .join("; ")}`
          : "")
      : "No active orders on account.";

  const fullCatalogText = JSON.stringify({ catalog, custData });
  const estimatedFullContextTokens = Math.max(1600, estimateTextTokens(fullCatalogText));
  const trimmedContextTokens = estimateTextTokens(
    `${params.userPrompt}\n${trimmedProductContext}\n${
      signals.mentionsOrderOrComplaint ? trimmedOrderContext : ""
    }`
  );

  return {
    userPrompt: params.userPrompt,
    imageBase64: params.imageBase64,
    cartItems: params.cartItems,
    historicalMessages: custData.historicalMessages,
    visualDescription,
    visualCacheHit,
    visionCostUsd,
    snapshot,
    snapshotHash,
    trimmedProductContext,
    trimmedMemoryContext,
    trimmedOrderContext,
    estimatedFullContextTokens,
    trimmedContextTokens,
  };
}
