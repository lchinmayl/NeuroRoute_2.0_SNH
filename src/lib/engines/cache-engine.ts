import { createHash } from "node:crypto";
import { callEmbeddings, normalizeTo1536 } from "@/lib/openrouter/client";
import {
  lookupLocalSemanticCache,
  putLocalSemanticCache,
} from "@/lib/local-store";
import { getSupabaseAdmin, hasOpenRouterKey } from "@/lib/supabase/server";
import type { ContextPacket, ModelConfig } from "@/lib/types";

const STOP_WORDS = new Set([
  "the",
  "a",
  "an",
  "is",
  "are",
  "it",
  "its",
  "does",
  "do",
  "did",
  "can",
  "will",
  "to",
  "of",
  "for",
  "with",
  "in",
  "on",
  "at",
  "by",
  "have",
  "has",
  "come",
  "this",
  "that",
  "what",
  "whats",
  "how",
  "much",
  "tell",
  "me",
  "about",
  "please",
  "okk",
  "ok",
  "hey",
  "hi",
]);

const SYNONYMS: Record<string, string> = {
  memory: "ram",
  cost: "price",
  pricing: "price",
  ssd: "storage",
  drive: "storage",
  available: "stock",
  availability: "stock",
  refund: "return",
  returns: "return",
  wt: "weight",
  heavy: "weight",
  hz: "refresh",
  refresh: "refresh",
  charging: "charge",
  wattage: "watt",
  watts: "watt",
};

/**
 * Generates both an exact query hash and a canonical normalized hash
 * so paraphrased product questions hit Supabase semantic_cache in ~15ms at $0
 * without needing an embedding API round-trip first.
 */
export function computeCacheKeys(packet: ContextPacket): {
  exactHash: string;
  canonicalHash: string;
} {
  const exactHash = createHash("sha256")
    .update(packet.userPrompt.trim().toLowerCase())
    .digest("hex");

  const tokens = packet.userPrompt
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w))
    .map((w) => SYNONYMS[w] || w);

  const uniqueSorted = Array.from(new Set(tokens)).sort();
  const productSlugs = packet.snapshot.products
    .map((p) => p.slug)
    .sort()
    .join(",");

  const canonicalHash = createHash("sha256")
    .update(`v2:${productSlugs}:${uniqueSorted.join("+")}`)
    .digest("hex");

  return { exactHash, canonicalHash };
}

/**
 * Deterministic normalized 1536-dim sparse token vector fallback when an embedding
 * API call isn't needed or errors, ensuring pgvector NOT NULL column always stores cleanly.
 */
function buildDeterministicVector1536(text: string): number[] {
  const vec = new Array<number>(1536).fill(0);
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  for (const w of words) {
    const h = createHash("md5").update(w).digest();
    const idx = ((h[0] << 8) | h[1]) % 1536;
    vec[idx] += 1;
  }
  return normalizeTo1536(vec);
}

export interface CacheLookupHit {
  id: string;
  cachedResponse: string;
  sourceModel: string;
  similarity: number;
  tier: "l1_memory" | "l2_supabase_canonical" | "l3_supabase_pgvector";
}

export async function lookupCustomSupabaseCache(
  packet: ContextPacket,
  config: ModelConfig
): Promise<CacheLookupHit | null> {
  if (!config.semantic_cache_enabled || !packet.snapshot.signals.isCacheableQuery) {
    return null;
  }

  // Tier 1: L1 In-Memory Cache (<1ms, $0)
  const localHit = lookupLocalSemanticCache(
    packet.userPrompt,
    packet.snapshotHash,
    Math.min(0.86, config.semantic_cache_threshold)
  );
  if (localHit) {
    return { ...localHit, tier: "l1_memory" };
  }

  const admin = getSupabaseAdmin();
  if (!admin) return null;

  const { exactHash, canonicalHash } = computeCacheKeys(packet);
  const nowIso = new Date().toISOString();

  // Tier 2: L2 Supabase Exact OR Canonical Normalized Hash ($0, ~15ms, survives restarts)
  const { data: hashMatches } = await admin
    .from("semantic_cache")
    .select("id, cached_response, source_model, query_hash")
    .eq("data_snapshot_hash", packet.snapshotHash)
    .in("query_hash", [exactHash, canonicalHash])
    .gt("expires_at", nowIso)
    .limit(1);

  const hashHit = hashMatches?.[0];
  if (hashHit) {
    // Hydrate L1 cache for next sub-millisecond hit
    putLocalSemanticCache({
      queryText: packet.userPrompt,
      snapshotHash: packet.snapshotHash,
      cachedResponse: hashHit.cached_response,
      sourceModel: hashHit.source_model,
    });
    return {
      id: hashHit.id,
      cachedResponse: hashHit.cached_response,
      sourceModel: hashHit.source_model,
      similarity: hashHit.query_hash === exactHash ? 1.0 : 0.97,
      tier: "l2_supabase_canonical",
    };
  }

  // Tier 3: L3 Supabase pgvector Cosine Similarity via Qwen3 Embedding 8B
  if (hasOpenRouterKey()) {
    try {
      const emb = await callEmbeddings({
        model: config.embedding_model,
        input: packet.userPrompt,
      });
      const { data: vecMatches } = await admin.rpc("match_semantic_cache", {
        query_embedding: emb.embedding,
        similarity_threshold: config.semantic_cache_threshold,
        expected_snapshot_hash: packet.snapshotHash,
        expected_task_type: null,
      });
      const top = Array.isArray(vecMatches) ? vecMatches[0] : null;
      if (top) {
        putLocalSemanticCache({
          queryText: packet.userPrompt,
          snapshotHash: packet.snapshotHash,
          cachedResponse: top.cached_response,
          sourceModel: top.source_model,
        });
        return {
          id: top.id,
          cachedResponse: top.cached_response,
          sourceModel: top.source_model,
          similarity: Number(top.similarity),
          tier: "l3_supabase_pgvector",
        };
      }
    } catch {
      // Non-fatal cache miss
    }
  }

  return null;
}

export async function writeCustomSupabaseCache(params: {
  packet: ContextPacket;
  config: ModelConfig;
  taskType: string;
  response: string;
  sourceModel: string;
}): Promise<void> {
  const { packet, config, taskType, response, sourceModel } = params;
  if (
    !config.semantic_cache_enabled ||
    !packet.snapshot.signals.isCacheableQuery ||
    !response.trim()
  ) {
    return;
  }

  // Always populate L1 local cache
  putLocalSemanticCache({
    queryText: packet.userPrompt,
    snapshotHash: packet.snapshotHash,
    cachedResponse: response,
    sourceModel,
  });

  const admin = getSupabaseAdmin();
  if (!admin) return;

  try {
    const { canonicalHash } = computeCacheKeys(packet);
    let embedding: number[];

    if (hasOpenRouterKey()) {
      try {
        const emb = await callEmbeddings({
          model: config.embedding_model,
          input: packet.userPrompt,
        });
        embedding = emb.embedding;
      } catch {
        embedding = buildDeterministicVector1536(packet.userPrompt);
      }
    } else {
      embedding = buildDeterministicVector1536(packet.userPrompt);
    }

    // Avoid duplicate canonical entry for same snapshot
    const { data: existing } = await admin
      .from("semantic_cache")
      .select("id")
      .eq("query_hash", canonicalHash)
      .eq("data_snapshot_hash", packet.snapshotHash)
      .limit(1);

    if (existing && existing.length > 0) return;

    await admin.from("semantic_cache").insert({
      query_text: packet.userPrompt,
      query_hash: canonicalHash,
      product_ids: packet.snapshot.products.map((p) => p.id),
      data_snapshot_hash: packet.snapshotHash,
      task_type: taskType,
      cached_response: response,
      source_model: sourceModel,
      embedding,
    });
  } catch {
    // Best-effort cache write
  }
}
