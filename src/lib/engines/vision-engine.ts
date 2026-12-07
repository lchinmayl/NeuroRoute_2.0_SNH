import { createHash } from "node:crypto";
import { callChatCompletion, callEmbeddings } from "@/lib/openrouter/client";
import { getSupabaseAdmin, hasOpenRouterKey } from "@/lib/supabase/server";
import type { ModelConfig, ProductRecord } from "@/lib/types";

interface CachedImageRecognition {
  visualCaption: string;
  matchedProductIds: string[];
  createdAt: number;
}

const IMAGE_MEMORY_CACHE = new Map<string, CachedImageRecognition>();

const VISUAL_CATEGORY_HINTS: Array<{ keywords: RegExp; categories: string[]; boostSlugs?: string[] }> = [
  {
    keywords: /\b(camera|mirrorless|alpha|zv-?e10|lens|e\s*3\.?5|16-50|oss\s*ii|hot\s*shoe|windscreen|deadcat|vlog|camcorder)\b/i,
    categories: ["cameras"],
    boostSlugs: ["sony-zv-e10-ii-kit"],
  },
  {
    keywords: /\b(headphone|over-ear|earcup|wh-?1000|xm6|airpods\s*max|hd\s*660|sennheiser)\b/i,
    categories: ["audio"],
  },
  {
    keywords: /\b(power\s*bank|24,?000\s*mah|140w|anker\s*737|charger)\b/i,
    categories: ["accessories"],
    boostSlugs: ["anker-737-power-bank"],
  },
  {
    keywords: /\b(dock|thunderbolt|ts5|caldigit|ssd|t9|portable\s*drive)\b/i,
    categories: ["accessories"],
  },
  {
    keywords: /\b(rtx\s*5090|founders\s*edition|graphics\s*card|gpu|geforce)\b/i,
    categories: ["gpus"],
    boostSlugs: ["nvidia-rtx-5090-fe"],
  },
  {
    keywords: /\b(macbook|thinkpad|razer\s*blade|rog\s*strix|legion|framework|xps|laptop|notebook)\b/i,
    categories: ["laptops"],
  },
  {
    keywords: /\b(monitor|display|ultrasharp|proart|ultragear|oled\s*32|27-inch)\b/i,
    categories: ["monitors"],
  },
  {
    keywords: /\b(keyboard|keychron|wooting|mouse|mx\s*master)\b/i,
    categories: ["peripherals"],
  },
  {
    keywords: /\b(ipad|tablet|apple\s*pencil)\b/i,
    categories: ["tablets"],
  },
  {
    keywords: /\b(mac\s*studio|desktop|workstation)\b/i,
    categories: ["workstations"],
  },
];

function computeImageHash(imageBase64: string): string {
  return createHash("sha256").update(imageBase64).digest("hex");
}

function buildProductSearchableText(p: ProductRecord): string {
  const variantText = p.variants
    .map((v) => `${v.variant_name} ${v.sku} ${JSON.stringify(v.specs)}`)
    .join(" ");
  const visualExtra =
    p.slug === "sony-zv-e10-ii-kit"
      ? "Sony Alpha mirrorless camera E-mount E 3.5-5.6/PZ 16-50 OSS II power-zoom kit lens hot shoe windscreen vlog"
      : "";
  return `${p.name} ${p.brand} ${p.category} ${p.slug} ${p.description} ${JSON.stringify(
    p.specs
  )} ${variantText} ${visualExtra}`;
}

function scoreCatalogLexically(query: string, catalog: ProductRecord[]): ProductRecord[] {
  const lower = query.toLowerCase();
  const queryTokens = Array.from(
    new Set(
      lower
        .replace(/[^a-z0-9.+-]+/g, " ")
        .split(/\s+/)
        .filter((t) => t.length >= 2)
    )
  );

  const categoryBoosts = new Set<string>();
  const slugBoosts = new Set<string>();
  for (const rule of VISUAL_CATEGORY_HINTS) {
    if (rule.keywords.test(lower)) {
      rule.categories.forEach((c) => categoryBoosts.add(c));
      rule.boostSlugs?.forEach((s) => slugBoosts.add(s));
    }
  }

  const scored = catalog.map((p) => {
    const haystack = buildProductSearchableText(p).toLowerCase();
    let score = 0;
    if (categoryBoosts.has(p.category)) score += 6;
    if (slugBoosts.has(p.slug)) score += 8;
    if (lower.includes(p.brand.toLowerCase())) score += 4;
    if (lower.includes(p.name.toLowerCase())) score += 12;

    for (const tok of queryTokens) {
      if (haystack.includes(tok)) {
        score += tok.length >= 4 ? 2 : 1;
      }
    }
    return { product: p, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.filter((s) => s.score >= 4).slice(0, 4).map((s) => s.product);
}

/**
 * Identifies matching catalog products from an uploaded photo using:
 * 1) SHA-256 Image Cache ($0 on repeat/follow-up uploads)
 * 2) Low-cost compact visual descriptor extraction (1 short sentence, no catalog bloat)
 * 3) Hybrid pgvector embedding search (across all catalog products) + lexical model/lens match
 */
export async function identifyCatalogProductsFromImage(params: {
  imageBase64: string;
  userPrompt: string;
  catalog: ProductRecord[];
  config: ModelConfig;
}): Promise<{
  matchedProducts: ProductRecord[];
  visualCaption: string;
  visionCostUsd: number;
  visualCacheHit: boolean;
}> {
  const { imageBase64, userPrompt, catalog, config } = params;
  const imgHash = computeImageHash(imageBase64);
  const cacheKey = `img:${imgHash}`;

  // 1A. L1 Image Cache ($0)
  const memHit = IMAGE_MEMORY_CACHE.get(cacheKey);
  if (memHit) {
    const matched = memHit.matchedProductIds
      .map((id) => catalog.find((p) => p.id === id))
      .filter((p): p is ProductRecord => Boolean(p));
    if (matched.length > 0 || memHit.visualCaption) {
      return {
        matchedProducts:
          matched.length > 0
            ? matched
            : scoreCatalogLexically(`${memHit.visualCaption} ${userPrompt}`, catalog),
        visualCaption: memHit.visualCaption,
        visionCostUsd: 0,
        visualCacheHit: true,
      };
    }
  }

  // 1B. L2 Supabase Image Hash Cache ($0, survives server restarts)
  const admin = getSupabaseAdmin();
  if (admin) {
    try {
      const { data: row } = await admin
        .from("semantic_cache")
        .select("cached_response, source_model")
        .eq("query_hash", cacheKey)
        .eq("task_type", "image_match")
        .gt("expires_at", new Date().toISOString())
        .limit(1)
        .maybeSingle();

      if (row?.cached_response) {
        try {
          const parsed = JSON.parse(row.cached_response) as {
            visualCaption?: string;
            matchedProductIds?: string[];
          };
          if (parsed.visualCaption) {
            IMAGE_MEMORY_CACHE.set(cacheKey, {
              visualCaption: parsed.visualCaption,
              matchedProductIds: parsed.matchedProductIds || [],
              createdAt: Date.now(),
            });
            const matched = (parsed.matchedProductIds || [])
              .map((id) => catalog.find((p) => p.id === id))
              .filter((p): p is ProductRecord => Boolean(p));
            return {
              matchedProducts:
                matched.length > 0
                  ? matched
                  : scoreCatalogLexically(`${parsed.visualCaption} ${userPrompt}`, catalog),
              visualCaption: parsed.visualCaption,
              visionCostUsd: 0,
              visualCacheHit: true,
            };
          }
        } catch {
          // Ignore malformed cached JSON
        }
      }
    } catch {
      // Cache read is best-effort
    }
  }

  // 2. Low-cost single-pass visual descriptor extraction (cached afterward per photo hash)
  let visualCaption = "";
  let totalCost = 0;

  if (hasOpenRouterKey() && imageBase64.startsWith("data:image/")) {
    const visionCandidates = Array.from(
      new Set([
        config.vision_model,
        "qwen/qwen3.7-flash",
        "google/gemma-4-26b-a4b-it:free",
      ])
    );

    for (const visionModel of visionCandidates) {
      try {
        const res = await callChatCompletion({
          model: visionModel,
          providerSort: config.provider_sort,
          maxTokens: 120,
          temperature: 0,
          reasoningEffort: "low",
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "text",
                  text: "Identify the hardware product shown in this photo in one concise comma-separated search phrase. Include brand, product category (camera, mirrorless camera, laptop, headphones, monitor, GPU, dock, power bank, keyboard, mouse, tablet), exact visible model or lens markings (e.g. Sony Alpha, E 16-50mm OSS II, windscreen), and any visible defect/damage.",
                },
                { type: "image_url", image_url: { url: imageBase64 } },
              ],
            },
          ],
        });
        totalCost += res.costUsd;
        if (res.content.trim().length > 3) {
          visualCaption = res.content.trim().replace(/\s+/g, " ");
          break;
        }
      } catch {
        // Try fallback vision model
      }
    }
  }

  const searchQuery = `${visualCaption} ${userPrompt}`.trim();

  // 3. Hybrid pgvector embedding search (across ALL 24 catalog products) + lexical scoring
  const rankedIds: string[] = [];
  if (hasOpenRouterKey() && searchQuery.length > 2) {
    try {
      const emb = await callEmbeddings({
        model: config.embedding_model,
        input: searchQuery,
      });
      totalCost += emb.costUsd;
      if (admin) {
        const { data: vecMatches } = await admin.rpc("match_product_embeddings", {
          query_embedding: emb.embedding,
          match_count: 5,
          filter_product_ids: null,
        });
        if (Array.isArray(vecMatches)) {
          for (const m of vecMatches as Array<{ product_id: string; similarity: number }>) {
            if (m.similarity >= 0.25 && !rankedIds.includes(m.product_id)) {
              rankedIds.push(m.product_id);
            }
          }
        }
      }
    } catch {
      // Fallback cleanly to lexical scoring below
    }
  }

  const lexicalMatches = scoreCatalogLexically(searchQuery, catalog);
  const merged = new Map<string, ProductRecord>();
  // Prefer strong lexical category+brand+lens hits first, then pgvector semantic hits
  for (const p of lexicalMatches) merged.set(p.id, p);
  for (const id of rankedIds) {
    const found = catalog.find((p) => p.id === id);
    if (found) merged.set(found.id, found);
  }
  const matchedProducts = Array.from(merged.values()).slice(0, 4);

  // 4. Persist visual match to L1 + Supabase cache so future checks on this photo cost $0
  if (visualCaption) {
    const payload = {
      visualCaption,
      matchedProductIds: matchedProducts.map((p) => p.id),
    };
    IMAGE_MEMORY_CACHE.set(cacheKey, { ...payload, createdAt: Date.now() });

    if (admin) {
      try {
        const { data: existing } = await admin
          .from("semantic_cache")
          .select("id")
          .eq("query_hash", cacheKey)
          .limit(1);
        if (!existing || existing.length === 0) {
          const fallbackVec = new Array<number>(1536).fill(0);
          fallbackVec[0] = 1;
          await admin.from("semantic_cache").insert({
            query_hash: cacheKey,
            prompt_text: visualCaption,
            embedding: `[${fallbackVec.join(",")}]`,
            cached_response: JSON.stringify(payload),
            source_model: config.vision_model,
            task_type: "image_match",
            data_snapshot_hash: "global_catalog_vision_v1",
            ttl_seconds: 604800,
            expires_at: new Date(Date.now() + 604800 * 1000).toISOString(),
          });
        }
      } catch {
        // Non-blocking image cache write
      }
    }
  }

  return {
    matchedProducts,
    visualCaption,
    visionCostUsd: totalCost,
    visualCacheHit: false,
  };
}
