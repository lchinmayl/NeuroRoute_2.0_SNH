import { randomUUID } from "node:crypto";
import {
  DEFAULT_MODEL_CONFIG,
  type DecisionShootoutRow,
  type ModelConfig,
  type NodeExecutionTrace,
  type ReplayCandidateResult,
  type RouteRunResult,
  type StrategyScorecardRow,
} from "@/lib/types";

export interface LocalSemanticCacheEntry {
  id: string;
  queryText: string;
  normalizedTokens: string[];
  snapshotHash: string;
  cachedResponse: string;
  sourceModel: string;
  hitCount: number;
  totalCostSavedUsd: number;
  createdAt: string;
}

export interface LocalRuntimeState {
  configVersions: Array<{
    id: string;
    version_number: number;
    label: string;
    parent_version_id: string | null;
    is_active: boolean;
    created_by: string;
    change_reason: string;
    recommendation_id: string | null;
    config: ModelConfig;
    created_at: string;
  }>;
  runs: Array<Record<string, unknown>>;
  nodesByRunId: Record<string, NodeExecutionTrace[]>;
  evaluations: Array<Record<string, unknown>>;
  replays: Array<Record<string, unknown>>;
  recommendations: Array<Record<string, unknown>>;
  cases: Array<Record<string, unknown>>;
  feedback: Array<{
    id: string;
    route_run_id: string;
    rating: number | null;
    resolved: boolean | null;
    reopened: boolean;
    escalated_to_human: boolean;
    comment?: string | null;
    created_at: string;
  }>;
  benchmarks: Array<{
    id: string;
    name: string;
    dataset_size: number;
    strategies: string[];
    summary_scorecard: StrategyScorecardRow[];
    decision_shootout: DecisionShootoutRow[];
    execution_mode: string;
    created_at: string;
  }>;
  semanticCache: LocalSemanticCacheEntry[];
}

function tokenizeNormalized(text: string): string[] {
  const stop = new Set(["the", "a", "an", "is", "it", "does", "do", "to", "of", "for", "with", "in", "on", "have", "has", "come", "this", "that", "what", "how"]);
  const synonyms: Record<string, string> = {
    memory: "ram",
    gb: "gb",
    cost: "price",
    much: "price",
    pricing: "price",
    ssd: "storage",
    drive: "storage",
    available: "stock",
    refund: "return",
  };
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stop.has(w))
    .map((w) => synonyms[w] || w);
}

export function computeLocalSemanticSimilarity(aText: string, bText: string): number {
  const aNorm = aText.trim().toLowerCase().replace(/[^a-z0-9\s]/g, "");
  const bNorm = bText.trim().toLowerCase().replace(/[^a-z0-9\s]/g, "");
  if (aNorm === bNorm) return 1.0;

  const aTokens = tokenizeNormalized(aText);
  const bTokens = tokenizeNormalized(bText);
  if (aTokens.length === 0 || bTokens.length === 0) return 0;

  const aSet = new Set(aTokens);
  const bSet = new Set(bTokens);
  let overlap = 0;
  for (const t of aSet) {
    if (bSet.has(t)) overlap++;
  }
  const cosine = overlap / Math.sqrt(aSet.size * bSet.size);
  return Number(cosine.toFixed(4));
}

function createInitialState(): LocalRuntimeState {
  const now = Date.now();
  const isoAgo = (mins: number) => new Date(now - mins * 60_000).toISOString();

  const run1Id = "90000000-0000-0000-0000-000000000001";
  const run2Id = "90000000-0000-0000-0000-000000000002";
  const run3Id = "90000000-0000-0000-0000-000000000003";
  const run4Id = "90000000-0000-0000-0000-000000000004";
  const run5Id = "90000000-0000-0000-0000-000000000005";
  const run7Id = "90000000-0000-0000-0000-000000000007";

  const nodesByRunId: Record<string, NodeExecutionTrace[]> = {
    [run1Id]: [
      {
        nodeKey: "sql_lookup",
        nodeType: "SQL_PRODUCT_LOOKUP",
        label: "SQL Product & Variant Lookup",
        stageOrder: 1,
        parallelGroup: null,
        dependsOn: [],
        modelId: null,
        providerUsed: "Supabase PostgreSQL",
        status: "completed",
        inputSummary: { productCount: 1 },
        outputSummary: { skusLoaded: 2 },
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        latencyMs: 6,
      },
      {
        nodeKey: "synth",
        nodeType: "LLM_SYNTHESIZE",
        label: "Concise Synthesis (glm-5.3-flash)",
        stageOrder: 2,
        parallelGroup: null,
        dependsOn: ["sql_lookup"],
        modelId: "z-ai/glm-5.3-flash",
        providerUsed: "Relace (Price-Sort)",
        status: "completed",
        inputSummary: { providerSort: "price" },
        outputSummary: { chars: 215 },
        inputTokens: 210,
        outputTokens: 62,
        cachedTokens: 0,
        costUsd: 0.00001253,
        latencyMs: 378,
      },
      {
        nodeKey: "verify",
        nodeType: "EVIDENCE_VERIFIER",
        label: "Deterministic Spec Verifier",
        stageOrder: 3,
        parallelGroup: null,
        dependsOn: ["synth"],
        modelId: "deterministic",
        providerUsed: "NeuroRoute Quality Engine",
        status: "completed",
        inputSummary: {},
        outputSummary: { passed: true },
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        latencyMs: 4,
      },
    ],
    [run2Id]: [
      {
        nodeKey: "decision_gate",
        nodeType: "DECISION_ROUTER",
        label: "System-One Router (liquid/d1.2)",
        stageOrder: 1,
        parallelGroup: null,
        dependsOn: [],
        modelId: "liquid/d1.2",
        providerUsed: "Liquid",
        status: "completed",
        inputSummary: { promptChars: 75 },
        outputSummary: { taskType: "compatibility_assessment", confidence: 0.93 },
        inputTokens: 140,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0.0000028,
        latencyMs: 155,
      },
      {
        nodeKey: "sql_lookup",
        nodeType: "SQL_PRODUCT_LOOKUP",
        label: "SQL Product Specs",
        stageOrder: 2,
        parallelGroup: "stage2",
        dependsOn: ["decision_gate"],
        modelId: null,
        providerUsed: "Supabase PostgreSQL",
        status: "completed",
        inputSummary: {},
        outputSummary: { skusLoaded: 2 },
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        latencyMs: 7,
      },
      {
        nodeKey: "vec_search",
        nodeType: "VECTOR_PRODUCT_SEARCH",
        label: "pgvector Compatibility Search",
        stageOrder: 2,
        parallelGroup: "stage2",
        dependsOn: ["decision_gate"],
        modelId: "qwen/qwen3-embedding-8b",
        providerUsed: "Supabase pgvector",
        status: "completed",
        inputSummary: {},
        outputSummary: { chunksRetrieved: 3 },
        inputTokens: 42,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0.00000042,
        latencyMs: 84,
      },
      {
        nodeKey: "fetch_memory",
        nodeType: "FETCH_CUSTOMER_MEMORY",
        label: "Customer Derived Memory",
        stageOrder: 2,
        parallelGroup: "stage2",
        dependsOn: ["decision_gate"],
        modelId: null,
        providerUsed: "Supabase Memory Tables",
        status: "completed",
        inputSummary: {},
        outputSummary: { factsLoaded: 3 },
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        latencyMs: 5,
      },
      {
        nodeKey: "rerank",
        nodeType: "RERANK_EVIDENCE",
        label: "Evidence Rerank (rerank-3-lite)",
        stageOrder: 3,
        parallelGroup: null,
        dependsOn: ["sql_lookup", "vec_search", "fetch_memory"],
        modelId: "mongodb/rerank-3-lite",
        providerUsed: "MongoDB Rerank",
        status: "completed",
        inputSummary: {},
        outputSummary: { keptDocs: 2 },
        inputTokens: 180,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0.0000036,
        latencyMs: 92,
      },
      {
        nodeKey: "reason",
        nodeType: "LLM_REASONING",
        label: "Technical Reasoning (qwen3.7-flash)",
        stageOrder: 4,
        parallelGroup: null,
        dependsOn: ["rerank"],
        modelId: "qwen/qwen3.7-flash",
        providerUsed: "Alibaba",
        status: "completed",
        inputSummary: {},
        outputSummary: { chars: 318 },
        inputTokens: 620,
        outputTokens: 145,
        cachedTokens: 0,
        costUsd: 0.00003745,
        latencyMs: 510,
      },
      {
        nodeKey: "verify",
        nodeType: "EVIDENCE_VERIFIER",
        label: "3-Evaluator Verification Gate",
        stageOrder: 5,
        parallelGroup: null,
        dependsOn: ["reason"],
        modelId: "liquid/d1.2",
        providerUsed: "NeuroRoute Quality Engine",
        status: "completed",
        inputSummary: {},
        outputSummary: { passed: true },
        inputTokens: 160,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0.0000032,
        latencyMs: 128,
      },
    ],
    [run3Id]: [
      {
        nodeKey: "decision_gate",
        nodeType: "DECISION_ROUTER",
        label: "Guardrail (deterministic)",
        stageOrder: 1,
        parallelGroup: null,
        dependsOn: [],
        modelId: "deterministic_guardrail",
        providerUsed: "NeuroRoute Guardrail",
        status: "completed",
        inputSummary: {},
        outputSummary: { taskType: "order_escalation" },
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        latencyMs: 3,
      },
      {
        nodeKey: "fetch_memory",
        nodeType: "FETCH_CUSTOMER_MEMORY",
        label: "Load Customer Events & Facts",
        stageOrder: 2,
        parallelGroup: "stage2",
        dependsOn: ["decision_gate"],
        modelId: null,
        providerUsed: "Supabase Memory Tables",
        status: "completed",
        inputSummary: {},
        outputSummary: { rawEventsLoaded: 4 },
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        latencyMs: 6,
      },
      {
        nodeKey: "fetch_orders",
        nodeType: "FETCH_ORDER_LOGISTICS",
        label: "Fetch Live Order & Carrier Status",
        stageOrder: 2,
        parallelGroup: "stage2",
        dependsOn: ["decision_gate"],
        modelId: null,
        providerUsed: "Supabase Orders + OMS",
        status: "completed",
        inputSummary: {},
        outputSummary: { hasLogisticsConflict: true },
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        latencyMs: 9,
      },
      {
        nodeKey: "fetch_policy",
        nodeType: "FETCH_POLICY_RULES",
        label: "Load SLA & Refund Policy",
        stageOrder: 2,
        parallelGroup: "stage2",
        dependsOn: ["decision_gate"],
        modelId: null,
        providerUsed: "Policy Engine",
        status: "completed",
        inputSummary: {},
        outputSummary: { refundWindowDays: 30 },
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        latencyMs: 2,
      },
      {
        nodeKey: "deep_reason",
        nodeType: "LLM_REASONING",
        label: "Escalation Analysis (deepseek-v4.1)",
        stageOrder: 3,
        parallelGroup: null,
        dependsOn: ["fetch_memory", "fetch_orders", "fetch_policy"],
        modelId: "deepseek/deepseek-v4.1-flash-1017",
        providerUsed: "DeepSeek",
        status: "completed",
        inputSummary: {},
        outputSummary: { chars: 440 },
        inputTokens: 1320,
        outputTokens: 185,
        cachedTokens: 0,
        costUsd: 0.0000634,
        latencyMs: 890,
      },
      {
        nodeKey: "verify",
        nodeType: "EVIDENCE_VERIFIER",
        label: "3-Evaluator Verification Gate",
        stageOrder: 4,
        parallelGroup: null,
        dependsOn: ["deep_reason"],
        modelId: "liquid/d1.2",
        providerUsed: "NeuroRoute Quality Engine",
        status: "completed",
        inputSummary: {},
        outputSummary: { passed: true },
        inputTokens: 175,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0.0000035,
        latencyMs: 140,
      },
      {
        nodeKey: "handoff",
        nodeType: "HUMAN_HANDOFF",
        label: "Priority Human Supervisor Packet",
        stageOrder: 5,
        parallelGroup: null,
        dependsOn: ["verify"],
        modelId: null,
        providerUsed: "Support Escalation Queue",
        status: "completed",
        inputSummary: {},
        outputSummary: { handoffQueued: true },
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        latencyMs: 8,
      },
    ],
    [run4Id]: [
      {
        nodeKey: "cache_hit",
        nodeType: "CACHE_CHECK",
        label: "pgvector Semantic Cache Hit",
        stageOrder: 1,
        parallelGroup: null,
        dependsOn: [],
        modelId: "pgvector_cache",
        providerUsed: "Supabase pgvector",
        status: "completed",
        inputSummary: { snapshotHash: "snap-g16-ram-v1" },
        outputSummary: { similarity: 0.968 },
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        latencyMs: 18,
      },
    ],
  };

  return {
    configVersions: [
      {
        id: "80000000-0000-0000-0000-000000000002",
        version_number: 2,
        label: "v2.0 — NeuroRoute Cost-Optimal Stack",
        parent_version_id: "80000000-0000-0000-0000-000000000001",
        is_active: true,
        created_by: "system",
        change_reason:
          "Enabled OpenRouter provider price arbitrage (sort=price), pgvector semantic cache, and single-pass reasoning.",
        recommendation_id: null,
        config: { ...DEFAULT_MODEL_CONFIG },
        created_at: isoAgo(180),
      },
      {
        id: "80000000-0000-0000-0000-000000000001",
        version_number: 1,
        label: "v1.0 — Initial Default Routing",
        parent_version_id: null,
        is_active: false,
        created_by: "system",
        change_reason: "Baseline configuration before price-arbitrage and semantic caching.",
        recommendation_id: null,
        config: {
          ...DEFAULT_MODEL_CONFIG,
          provider_sort: "latency",
          semantic_cache_enabled: false,
          max_tokens_simple: 400,
        },
        created_at: isoAgo(360),
      },
    ],
    runs: [
      {
        id: run1Id,
        customer_id: "30000000-0000-0000-0000-000000000001",
        user_prompt: "Does the /ASUS ROG Strix G16 have 32GB RAM?",
        assistant_response:
          "The ASUS ROG Strix G16 comes in two configurations: Base ($1,599, 16GB DDR5 RAM / RTX 4070 8GB) and Pro Creator ($2,299, 32GB DDR5 RAM / RTX 4080 12GB).",
        task_type: "product_spec_lookup",
        complexity_level: "low",
        complexity_score: 0.14,
        routing_tier: "deterministic_rule",
        decision_model_used: "deterministic_fastpath",
        decision_confidence: 0.99,
        decision_probabilities: { product_spec_lookup: 0.99, compatibility_assessment: 0.01 },
        decision_explanation:
          "Deterministic fast-path matched single-product RAM inquiry with clean customer history ($0 routing overhead).",
        selected_primary_model: "z-ai/glm-5.3-flash",
        final_model_used: "z-ai/glm-5.3-flash",
        was_escalated: false,
        cache_hit: false,
        human_handoff_triggered: false,
        snapshot_hash: "snap-g16-ram-v1",
        frozen_context_snapshot: {
          customer: { name: "Maya Patel", tier: "standard" },
          products: [
            {
              name: "ASUS ROG Strix G16",
              base_price_usd: 1599,
              variants: [
                { variant_name: "Base (16GB RAM / RTX 4070 8GB)", price_usd: 1599, specs: { ram_gb: 16 } },
                { variant_name: "Pro Creator (32GB RAM / RTX 4080 12GB)", price_usd: 2299, specs: { ram_gb: 32 } },
              ],
            },
          ],
          policyWindowDays: 30,
        },
        routing_overhead_ms: 2,
        total_latency_ms: 390,
        total_input_tokens: 210,
        total_output_tokens: 62,
        total_cost_usd: 0.00001253,
        baseline_premium_cost_usd: 0.00682,
        cost_saved_usd: 0.00680747,
        savings_pct: 99.82,
        graph_plan: {
          planName: "Minimal Fast-Path DAG",
          nodes: nodesByRunId[run1Id].map((n) => ({
            key: n.nodeKey,
            type: n.nodeType,
            label: n.label,
            stageOrder: n.stageOrder,
            parallelGroup: n.parallelGroup,
            dependsOn: n.dependsOn,
            modelId: n.modelId,
            purpose: n.providerUsed || "",
          })),
        },
        created_at: isoAgo(120),
      },
      {
        id: run2Id,
        customer_id: "30000000-0000-0000-0000-000000000002",
        user_prompt: "Is the /ASUS ROG Strix G16 good for Blender Cycles, and will it run smoothly for me?",
        assistant_response:
          "For your Blender 4.2 Cycles 3D workflow within your ~$2,300 budget, the ASUS ROG Strix G16 Pro Creator ($2,299, 32GB RAM, RTX 4080 12GB) is an ideal match with full OptiX ray-tracing.",
        task_type: "compatibility_assessment",
        complexity_level: "medium",
        complexity_score: 0.56,
        routing_tier: "decisions_api",
        decision_model_used: "liquid/d1.2",
        decision_confidence: 0.93,
        decision_probabilities: { compatibility_assessment: 0.93, product_spec_lookup: 0.05, product_comparison: 0.02 },
        decision_explanation:
          "Liquid D1.2 routed to parallel SQL + pgvector + Creator Memory -> Rerank -> Single-pass Qwen3.7 Flash.",
        selected_primary_model: "qwen/qwen3.7-flash",
        final_model_used: "qwen/qwen3.7-flash",
        was_escalated: false,
        cache_hit: false,
        human_handoff_triggered: false,
        snapshot_hash: "snap-g16-blender-v1",
        frozen_context_snapshot: {
          customer: { name: "Rohan Verma", tier: "creator_pro" },
          derivedFacts: [
            { fact_key: "primary_software", fact_value: "Blender 4.2 Cycles & DaVinci Resolve 4K" },
            { fact_key: "target_budget_usd", fact_value: "2300" },
          ],
          products: [{ name: "ASUS ROG Strix G16", base_price_usd: 1599 }],
          policyWindowDays: 30,
        },
        routing_overhead_ms: 155,
        total_latency_ms: 890,
        total_input_tokens: 940,
        total_output_tokens: 145,
        total_cost_usd: 0.00004747,
        baseline_premium_cost_usd: 0.00945,
        cost_saved_usd: 0.00940253,
        savings_pct: 99.5,
        graph_plan: {
          planName: "Context-Aware Compatibility & Memory DAG",
          nodes: nodesByRunId[run2Id].map((n) => ({
            key: n.nodeKey,
            type: n.nodeType,
            label: n.label,
            stageOrder: n.stageOrder,
            parallelGroup: n.parallelGroup,
            dependsOn: n.dependsOn,
            modelId: n.modelId,
            purpose: n.providerUsed || "",
          })),
        },
        created_at: isoAgo(95),
      },
      {
        id: run3Id,
        customer_id: "30000000-0000-0000-0000-000000000003",
        user_prompt: "Where is my /ASUS ROG Strix G16 order? I have already complained three times.",
        assistant_response:
          "Confirmed logistics conflict on VIP order #ORD-9041 ($2,299): Warehouse shows DISPATCHED_MUMBAI_HUB while Delhivery Express reports DELIVERY_EXCEPTION_DAMAGED_PARCEL. Priority supervisor handoff packet queued.",
        task_type: "order_escalation",
        complexity_level: "high",
        complexity_score: 0.94,
        routing_tier: "deterministic_rule",
        decision_model_used: "deterministic_guardrail",
        decision_confidence: 0.985,
        decision_probabilities: { order_escalation: 0.985, order_status: 0.015 },
        decision_explanation:
          "Hard guardrail triggered: 3 prior complaints + confirmed warehouse/carrier conflict on $2,299 VIP order.",
        selected_primary_model: "deepseek/deepseek-v4.1-flash-1017",
        final_model_used: "deepseek/deepseek-v4.1-flash-1017",
        was_escalated: false,
        cache_hit: false,
        human_handoff_triggered: true,
        snapshot_hash: "snap-ord-9041-v1",
        frozen_context_snapshot: {
          customer: { name: "Ananya Sharma", tier: "vip" },
          orders: [
            {
              order_number: "ORD-9041",
              total_usd: 2299,
              warehouse_status: "DISPATCHED_MUMBAI_HUB",
              carrier_status: "DELIVERY_EXCEPTION_DAMAGED_PARCEL",
              has_logistics_conflict: true,
            },
          ],
          policyWindowDays: 30,
        },
        routing_overhead_ms: 3,
        total_latency_ms: 1120,
        total_input_tokens: 1320,
        total_output_tokens: 185,
        total_cost_usd: 0.0000669,
        baseline_premium_cost_usd: 0.0112,
        cost_saved_usd: 0.0111331,
        savings_pct: 99.4,
        graph_plan: {
          planName: "High-Risk Escalation & Logistics Reconciliation DAG",
          nodes: nodesByRunId[run3Id].map((n) => ({
            key: n.nodeKey,
            type: n.nodeType,
            label: n.label,
            stageOrder: n.stageOrder,
            parallelGroup: n.parallelGroup,
            dependsOn: n.dependsOn,
            modelId: n.modelId,
            purpose: n.providerUsed || "",
          })),
        },
        created_at: isoAgo(70),
      },
      {
        id: run4Id,
        customer_id: "30000000-0000-0000-0000-000000000001",
        user_prompt: "Does the ASUS ROG Strix G16 come with 32GB memory?",
        assistant_response:
          "The ASUS ROG Strix G16 comes in two configurations: Base ($1,599, 16GB DDR5 RAM / RTX 4070 8GB) and Pro Creator ($2,299, 32GB DDR5 RAM / RTX 4080 12GB).",
        task_type: "product_spec_lookup",
        complexity_level: "low",
        complexity_score: 0.12,
        routing_tier: "semantic_cache",
        decision_model_used: "pgvector_cache",
        decision_confidence: 0.968,
        decision_probabilities: { cache_similarity: 0.968 },
        decision_explanation:
          "pgvector semantic cache hit (cosine 0.968 >= 0.94) on frozen snapshot snap-g16-ram-v1. $0.000000 LLM cost.",
        selected_primary_model: "semantic_cache",
        final_model_used: "semantic_cache",
        was_escalated: false,
        cache_hit: true,
        human_handoff_triggered: false,
        snapshot_hash: "snap-g16-ram-v1",
        frozen_context_snapshot: { products: [{ name: "ASUS ROG Strix G16" }], policyWindowDays: 30 },
        routing_overhead_ms: 14,
        total_latency_ms: 18,
        total_input_tokens: 0,
        total_output_tokens: 0,
        total_cost_usd: 0,
        baseline_premium_cost_usd: 0.00682,
        cost_saved_usd: 0.00682,
        savings_pct: 100.0,
        graph_plan: {
          planName: "Semantic Cache Fast-Return",
          nodes: nodesByRunId[run4Id].map((n) => ({
            key: n.nodeKey,
            type: n.nodeType,
            label: n.label,
            stageOrder: n.stageOrder,
            parallelGroup: n.parallelGroup,
            dependsOn: n.dependsOn,
            modelId: n.modelId,
            purpose: n.providerUsed || "",
          })),
        },
        created_at: isoAgo(50),
      },
      {
        id: run5Id,
        customer_id: "30000000-0000-0000-0000-000000000002",
        user_prompt: "Compare /ASUS ROG Strix G16 and /MacBook Pro 14 M4 Pro for 3D rendering.",
        assistant_response:
          "For Blender Cycles OptiX GPU speed, ASUS ROG Strix G16 Pro ($2,299, RTX 4080 12GB) is ~2x faster; MacBook Pro 14 M4 Pro Studio ($2,599, 48GB Unified) fits larger scenes and lasts all day on battery.",
        task_type: "product_comparison",
        complexity_level: "medium",
        complexity_score: 0.62,
        routing_tier: "decisions_api",
        decision_model_used: "liquid/d1.2",
        decision_confidence: 0.91,
        decision_probabilities: { product_comparison: 0.91, compatibility_assessment: 0.07, product_spec_lookup: 0.02 },
        decision_explanation: "Liquid D1.2 routed 2-product comparison to Parallel SKU Alignment + Qwen3.7 Flash.",
        selected_primary_model: "qwen/qwen3.7-flash",
        final_model_used: "qwen/qwen3.7-flash",
        was_escalated: false,
        cache_hit: false,
        human_handoff_triggered: false,
        snapshot_hash: "snap-cmp-g16-mbp-v1",
        frozen_context_snapshot: {
          products: [{ name: "ASUS ROG Strix G16" }, { name: "MacBook Pro 14 M4 Pro" }],
          policyWindowDays: 30,
        },
        routing_overhead_ms: 142,
        total_latency_ms: 740,
        total_input_tokens: 1080,
        total_output_tokens: 162,
        total_cost_usd: 0.0000564,
        baseline_premium_cost_usd: 0.0108,
        cost_saved_usd: 0.0107436,
        savings_pct: 99.48,
        graph_plan: {
          planName: "Parallel Multi-Product Comparison DAG",
          nodes: nodesByRunId[run2Id].map((n) => ({
            key: n.nodeKey,
            type: n.nodeType,
            label: n.label,
            stageOrder: n.stageOrder,
            parallelGroup: n.parallelGroup,
            dependsOn: n.dependsOn,
            modelId: n.modelId,
            purpose: n.providerUsed || "",
          })),
        },
        created_at: isoAgo(30),
      },
      {
        id: run7Id,
        customer_id: "30000000-0000-0000-0000-000000000005",
        user_prompt: "Compare /Dell XPS 15 OLED and /Lenovo Legion Pro 7i for sustained CAD workloads.",
        assistant_response:
          "Lenovo Legion Pro 7i ($2,449, 175W RTX 4080, 32GB) dominates sustained thermal rendering; Dell XPS 15 OLED Studio ($2,199, 1.86kg) wins travel portability.",
        task_type: "product_comparison",
        complexity_level: "medium",
        complexity_score: 0.64,
        routing_tier: "qwen_fallback",
        decision_model_used: "qwen/qwen3.7-flash",
        decision_confidence: 0.87,
        decision_probabilities: { product_comparison: 0.87, compatibility_assessment: 0.13 },
        decision_explanation:
          "Tier-1 confidence dipped below threshold; escalated routing to Qwen3.7 Flash and verified via speculative cascade.",
        selected_primary_model: "z-ai/glm-5.3-flash",
        final_model_used: "qwen/qwen3.7-flash",
        was_escalated: true,
        escalation_reason: "Evaluator 1 flagged missing GPU wattage distinction; speculative retry on Qwen3.7 passed.",
        cache_hit: false,
        human_handoff_triggered: false,
        snapshot_hash: "snap-xps-legion-v1",
        frozen_context_snapshot: {
          products: [{ name: "Dell XPS 15 OLED" }, { name: "Lenovo Legion Pro 7i" }],
          policyWindowDays: 30,
        },
        routing_overhead_ms: 210,
        total_latency_ms: 1120,
        total_input_tokens: 1120,
        total_output_tokens: 175,
        total_cost_usd: 0.0000743,
        baseline_premium_cost_usd: 0.01095,
        cost_saved_usd: 0.0108757,
        savings_pct: 99.32,
        graph_plan: {
          planName: "Parallel Multi-Product Comparison DAG",
          nodes: nodesByRunId[run2Id].map((n) => ({
            key: n.nodeKey,
            type: n.nodeType,
            label: n.label,
            stageOrder: n.stageOrder,
            parallelGroup: n.parallelGroup,
            dependsOn: n.dependsOn,
            modelId: n.modelId,
            purpose: n.providerUsed || "",
          })),
        },
        created_at: isoAgo(15),
      },
    ],
    nodesByRunId,
    evaluations: [
      { id: "e1", route_run_id: run1Id, tech_correctness_passed: true, tech_correctness_score: 1, tech_violations: [], conv_quality_score: 0.95, grounding_probability: 0.96, hallucination_risk: 0.02, evaluator_model: "deterministic+liquid/d1.2", created_at: isoAgo(120) },
      { id: "e2", route_run_id: run2Id, tech_correctness_passed: true, tech_correctness_score: 1, tech_violations: [], conv_quality_score: 0.96, grounding_probability: 0.955, hallucination_risk: 0.025, evaluator_model: "deterministic+liquid/d1.2", created_at: isoAgo(95) },
      { id: "e3", route_run_id: run3Id, tech_correctness_passed: true, tech_correctness_score: 1, tech_violations: [], conv_quality_score: 0.97, grounding_probability: 0.98, hallucination_risk: 0.015, evaluator_model: "deterministic+liquid/d1.2", created_at: isoAgo(70) },
      { id: "e4", route_run_id: run4Id, tech_correctness_passed: true, tech_correctness_score: 1, tech_violations: [], conv_quality_score: 0.95, grounding_probability: 0.96, hallucination_risk: 0.02, evaluator_model: "cache_verified", created_at: isoAgo(50) },
      { id: "e5", route_run_id: run5Id, tech_correctness_passed: true, tech_correctness_score: 1, tech_violations: [], conv_quality_score: 0.955, grounding_probability: 0.95, hallucination_risk: 0.025, evaluator_model: "deterministic+liquid/d1.2", created_at: isoAgo(30) },
      { id: "e6", route_run_id: run7Id, tech_correctness_passed: true, tech_correctness_score: 1, tech_violations: [], conv_quality_score: 0.945, grounding_probability: 0.94, hallucination_risk: 0.035, evaluator_model: "deterministic+liquid/d1.2", created_at: isoAgo(15) },
    ],
    replays: [
      {
        id: "a0000000-0000-0000-0000-000000000001",
        source_route_run_id: run2Id,
        candidate_model: "z-ai/glm-5.3-flash",
        candidate_strategy: "price_sorted",
        snapshot_hash: "snap-g16-blender-v1",
        replay_output: "GLM 5.3 Flash (Relace price-sort): covers RTX 4080 OptiX support, slightly shallower VRAM advice.",
        total_cost_usd: 0.0000382,
        latency_ms: 440,
        tech_correctness_passed: true,
        tech_correctness_score: 1.0,
        conv_quality_score: 0.905,
        cost_delta_usd: -0.00000927,
        quality_delta: -0.055,
        latency_delta_ms: -450,
        is_pareto_improvement: false,
        offline_caveat_note: "Offline replay against frozen snapshot.",
        created_at: isoAgo(60),
      },
      {
        id: "a0000000-0000-0000-0000-000000000002",
        source_route_run_id: run2Id,
        candidate_model: "deepseek/deepseek-v4.1-flash-1017",
        candidate_strategy: "price_sorted",
        snapshot_hash: "snap-g16-blender-v1",
        replay_output: "DeepSeek V4.1 Flash 1017: detailed OptiX vs Metal comparison and 12GB VRAM headroom guidance within $2,300 budget.",
        total_cost_usd: 0.0000438,
        latency_ms: 680,
        tech_correctness_passed: true,
        tech_correctness_score: 1.0,
        conv_quality_score: 0.968,
        cost_delta_usd: -0.00000367,
        quality_delta: 0.008,
        latency_delta_ms: -210,
        is_pareto_improvement: true,
        offline_caveat_note: "Offline replay against frozen snapshot.",
        created_at: isoAgo(58),
      },
      {
        id: "a0000000-0000-0000-0000-000000000003",
        source_route_run_id: run5Id,
        candidate_model: "qwen/qwen3.7-flash",
        candidate_strategy: "single_pass_reasoning",
        snapshot_hash: "snap-cmp-g16-mbp-v1",
        replay_output: "Single-pass Qwen3.7 Flash skipping GLM handoff: crisp OptiX vs Metal comparison table at 24% lower cost.",
        total_cost_usd: 0.0000442,
        latency_ms: 580,
        tech_correctness_passed: true,
        tech_correctness_score: 1.0,
        conv_quality_score: 0.964,
        cost_delta_usd: -0.0000122,
        quality_delta: 0.009,
        latency_delta_ms: -160,
        is_pareto_improvement: true,
        offline_caveat_note: "Offline replay against frozen snapshot.",
        created_at: isoAgo(24),
      },
      {
        id: "a0000000-0000-0000-0000-000000000006",
        source_route_run_id: run3Id,
        candidate_model: "anthropic/claude-sonnet-5.5",
        candidate_strategy: "premium_baseline",
        snapshot_hash: "snap-ord-9041-v1",
        replay_output: "Claude Sonnet 5.5 baseline: equivalent conflict & policy coverage at 67x higher cost.",
        total_cost_usd: 0.00449,
        latency_ms: 1520,
        tech_correctness_passed: true,
        tech_correctness_score: 1.0,
        conv_quality_score: 0.975,
        cost_delta_usd: 0.0044231,
        quality_delta: 0.005,
        latency_delta_ms: 400,
        is_pareto_improvement: false,
        offline_caveat_note: "Offline replay against frozen snapshot.",
        created_at: isoAgo(18),
      },
    ],
    recommendations: [
      {
        id: "c0000000-0000-0000-0000-000000000001",
        task_type: "product_comparison",
        complexity_band: "medium",
        title: "Route medium multi-spec product comparisons directly to single-pass Qwen3.7 Flash",
        summary:
          "Counterfactual replays across comparison queries show single-pass Qwen3.7 Flash eliminates redundant GLM polishing & speculative retries, cutting cost by 28.4% and P50 latency by 320ms while raising quality (+0.011).",
        current_route: { primary_model: "z-ai/glm-5.3-flash", retry_rate: 0.22 },
        proposed_route: { primary_model: "qwen/qwen3.7-flash", reasoning_effort: "medium" },
        sample_size: 24,
        avg_cost_delta_usd: -0.0000222,
        projected_savings_pct: 28.4,
        avg_quality_delta: 0.011,
        avg_latency_delta_ms: -320,
        evidence_replay_ids: ["a0000000-0000-0000-0000-000000000003"],
        status: "pending",
        created_at: isoAgo(40),
      },
      {
        id: "c0000000-0000-0000-0000-000000000002",
        task_type: "compatibility_assessment",
        complexity_band: "medium",
        title: "Use DeepSeek V4.1 Flash 1017 when VRAM + 2+ software constraints appear",
        summary:
          "For multi-constraint creator compatibility checks, DeepSeek V4.1 Flash ($0.02/$0.20) is 12.5% cheaper than Qwen3.7 + GLM dual-stage synthesis and hits 0.968 grounded quality.",
        current_route: { primary_model: "qwen/qwen3.7-flash+glm" },
        proposed_route: { primary_model: "deepseek/deepseek-v4.1-flash-1017" },
        sample_size: 18,
        avg_cost_delta_usd: -0.0000074,
        projected_savings_pct: 12.5,
        avg_quality_delta: 0.008,
        avg_latency_delta_ms: -210,
        evidence_replay_ids: ["a0000000-0000-0000-0000-000000000002"],
        status: "pending",
        created_at: isoAgo(35),
      },
      {
        id: "c0000000-0000-0000-0000-000000000003",
        task_type: "product_spec_lookup",
        complexity_band: "low",
        title: "Tighten simple spec lookup max_tokens cap from 250 to 180",
        summary:
          "94% of clean single-product spec lookups resolve under 110 output tokens; tightening the cap saves an extra ~14% output spend with zero completeness loss.",
        current_route: { max_tokens_simple: 250 },
        proposed_route: { max_tokens_simple: 180 },
        sample_size: 42,
        avg_cost_delta_usd: -0.0000018,
        projected_savings_pct: 14.2,
        avg_quality_delta: 0.0,
        avg_latency_delta_ms: -45,
        evidence_replay_ids: [],
        status: "pending",
        created_at: isoAgo(20),
      },
    ],
    cases: [
      {
        id: "70000000-0000-0000-0000-000000000001",
        case_number: "CASE-4412",
        customer_id: "30000000-0000-0000-0000-000000000003",
        status: "escalated_pending_human",
        priority: "critical",
        reopen_count: 2,
        complaint_count: 3,
        subject: "Order #ORD-9041 logistics conflict & 3rd unresolved complaint",
        escalation_reason:
          "Warehouse shows DISPATCHED_MUMBAI_HUB while Delhivery Express reports DELIVERY_EXCEPTION_DAMAGED_PARCEL on $2,299 high-value VIP order.",
        handoff_packet: {
          customer: "Ananya Sharma (VIP)",
          order: "ORD-9041",
          value_usd: 2299,
          recommended_action: "Approve immediate replacement dispatch or full $2,299 refund",
        },
        created_at: isoAgo(90),
      },
    ],
    feedback: [
      { id: "f1", route_run_id: run1Id, rating: 5, resolved: true, reopened: false, escalated_to_human: false, created_at: isoAgo(118) },
      { id: "f2", route_run_id: run2Id, rating: 5, resolved: true, reopened: false, escalated_to_human: false, created_at: isoAgo(92) },
      { id: "f3", route_run_id: run3Id, rating: 4, resolved: false, reopened: false, escalated_to_human: true, created_at: isoAgo(65) },
      { id: "f4", route_run_id: run5Id, rating: null, resolved: null, reopened: false, escalated_to_human: false, created_at: isoAgo(30) },
      { id: "f5", route_run_id: run7Id, rating: null, resolved: null, reopened: false, escalated_to_human: false, created_at: isoAgo(15) },
    ],
    benchmarks: [
      {
        id: "d0000000-0000-0000-0000-000000000001",
        name: "SNH-AI-02 Baseline Benchmark (120 Synthetic Cases)",
        dataset_size: 120,
        strategies: [
          "premium_everywhere",
          "cheapest_everywhere",
          "simple_router",
          "context_aware_router",
          "neuroroute_full",
        ],
        summary_scorecard: [
          { strategy: "premium_everywhere", label: "Premium Everywhere (Claude Sonnet 5.5)", correctness_pct: 96.7, resolution_pct: 95.0, avg_cost_usd: 0.00894, cpcrt_usd: 0.009411, p50_latency_ms: 1420, p95_latency_ms: 2350, routing_overhead_pct: 0.0, hallucination_rate_pct: 2.5, reliability_pct: 99.2 },
          { strategy: "cheapest_everywhere", label: "Cheapest Everywhere (Gemma 4 Free / Unverified)", correctness_pct: 74.2, resolution_pct: 68.3, avg_cost_usd: 0.0, cpcrt_usd: 0.0, p50_latency_ms: 780, p95_latency_ms: 1650, routing_overhead_pct: 0.0, hallucination_rate_pct: 18.3, reliability_pct: 91.5 },
          { strategy: "simple_router", label: "Simple Model Router (Prompt-Only)", correctness_pct: 84.2, resolution_pct: 79.2, avg_cost_usd: 0.000098, cpcrt_usd: 0.000124, p50_latency_ms: 640, p95_latency_ms: 1180, routing_overhead_pct: 14.5, hallucination_rate_pct: 9.2, reliability_pct: 96.8 },
          { strategy: "context_aware_router", label: "Context-Aware Router (No Verifier/Cache)", correctness_pct: 90.8, resolution_pct: 88.3, avg_cost_usd: 0.000079, cpcrt_usd: 0.000089, p50_latency_ms: 690, p95_latency_ms: 1290, routing_overhead_pct: 12.1, hallucination_rate_pct: 5.8, reliability_pct: 97.9 },
          { strategy: "neuroroute_full", label: "NeuroRoute 2.0 Full System (7-Layer + Verifier)", correctness_pct: 97.5, resolution_pct: 95.8, avg_cost_usd: 0.000038, cpcrt_usd: 0.00004, p50_latency_ms: 485, p95_latency_ms: 1040, routing_overhead_pct: 6.4, hallucination_rate_pct: 0.8, reliability_pct: 99.8 },
        ],
        decision_shootout: [
          { model: "liquid/d1.2", routing_accuracy_pct: 94.2, calibration_ece: 0.031, p50_latency_ms: 165, cost_per_1k_routes_usd: 0.0052 },
          { model: "typesafe/jev-1.14", routing_accuracy_pct: 93.6, calibration_ece: 0.036, p50_latency_ms: 200, cost_per_1k_routes_usd: 0.0109 },
          { model: "antdigital/lingdt-decision-fast-1.0:free", routing_accuracy_pct: 87.5, calibration_ece: 0.084, p50_latency_ms: 245, cost_per_1k_routes_usd: 0.0 },
        ],
        execution_mode: "seeded_benchmark",
        created_at: isoAgo(100),
      },
    ],
    semanticCache: [],
  };
}

const globalForStore = globalThis as unknown as { __neurorouteStore?: LocalRuntimeState };

export function getLocalStore(): LocalRuntimeState {
  if (!globalForStore.__neurorouteStore) {
    globalForStore.__neurorouteStore = createInitialState();
  }
  return globalForStore.__neurorouteStore;
}

export function recordRunInLocalStore(run: RouteRunResult): void {
  const store = getLocalStore();
  store.runs.unshift({
    id: run.runId,
    conversation_id: run.conversationId,
    customer_id: run.customerId,
    config_version_id: run.configVersionId,
    execution_mode: run.executionMode,
    user_prompt: run.userPrompt,
    assistant_response: run.assistantResponse,
    task_type: run.decision.taskType,
    complexity_level: run.decision.complexityLevel,
    complexity_score: run.decision.complexityScore,
    routing_tier: run.decision.routingTier,
    decision_model_used: run.decision.decisionModelUsed,
    decision_confidence: run.decision.confidence,
    decision_probabilities: run.decision.probabilities,
    decision_explanation: run.decision.explanation,
    selected_primary_model: run.decision.primaryModel,
    final_model_used: run.finalModelUsed,
    was_escalated: run.wasEscalated,
    escalation_reason: run.escalationReason,
    cache_hit: run.cacheHit,
    human_handoff_triggered: run.humanHandoffTriggered,
    graph_plan: run.graphPlan,
    frozen_context_snapshot: run.frozenSnapshot,
    snapshot_hash: run.snapshotHash,
    routing_overhead_ms: run.decision.routingOverheadMs,
    total_latency_ms: run.totalLatencyMs,
    total_input_tokens: run.totalInputTokens,
    total_output_tokens: run.totalOutputTokens,
    cached_tokens: run.cachedTokens,
    reasoning_tokens: run.reasoningTokens,
    total_cost_usd: run.savings.actualCostUsd,
    baseline_premium_cost_usd: run.savings.baselinePremiumCostUsd,
    cost_saved_usd: run.savings.costSavedUsd,
    savings_pct: run.savings.savingsPct,
    status: "completed",
    created_at: run.createdAt,
  });
  if (store.runs.length > 100) store.runs.length = 100;

  store.nodesByRunId[run.runId] = run.nodeTraces;

  store.evaluations.unshift({
    id: randomUUID(),
    route_run_id: run.runId,
    eval_scope: "live_run",
    tech_correctness_passed: run.evaluation.techCorrectnessPassed,
    tech_correctness_score: run.evaluation.techCorrectnessScore,
    tech_violations: run.evaluation.techViolations,
    conv_quality_score: run.evaluation.convQualityScore,
    grounding_probability: run.evaluation.groundingProbability,
    hallucination_risk: run.evaluation.hallucinationRisk,
    completeness_score: run.evaluation.completenessScore,
    evaluator_model: run.evaluation.evaluatorModel,
    evaluator_cost_usd: run.evaluation.evaluatorCostUsd,
    created_at: run.createdAt,
  });

  store.feedback.unshift({
    id: randomUUID(),
    route_run_id: run.runId,
    rating: null,
    resolved: null,
    reopened: false,
    escalated_to_human: run.humanHandoffTriggered,
    created_at: run.createdAt,
  });

  if (run.humanHandoffTriggered && run.handoffPacket) {
    store.cases.unshift({
      id: randomUUID(),
      case_number: `CASE-${Date.now().toString().slice(-4)}`,
      customer_id: run.customerId,
      status: "escalated_pending_human",
      priority: "critical",
      reopen_count: run.frozenSnapshot.signals.reopenCount,
      complaint_count: Math.max(1, run.frozenSnapshot.signals.repeatComplaintCount),
      subject: `Auto-escalated: ${run.userPrompt.slice(0, 80)}`,
      escalation_reason: "High-risk logistics conflict / repeat complaint threshold exceeded.",
      handoff_packet: run.handoffPacket,
      created_at: run.createdAt,
    });
  }
}

export function lookupLocalSemanticCache(
  queryText: string,
  snapshotHash: string,
  threshold: number
): { id: string; cachedResponse: string; sourceModel: string; similarity: number } | null {
  const store = getLocalStore();
  let best: { entry: LocalSemanticCacheEntry; sim: number } | null = null;
  for (const entry of store.semanticCache) {
    if (entry.snapshotHash !== snapshotHash) continue;
    const sim = computeLocalSemanticSimilarity(queryText, entry.queryText);
    if (sim >= threshold && (!best || sim > best.sim)) {
      best = { entry, sim };
    }
  }
  if (!best) return null;
  best.entry.hitCount += 1;
  return {
    id: best.entry.id,
    cachedResponse: best.entry.cachedResponse,
    sourceModel: best.entry.sourceModel,
    similarity: best.sim,
  };
}

export function putLocalSemanticCache(params: {
  queryText: string;
  snapshotHash: string;
  cachedResponse: string;
  sourceModel: string;
}): void {
  const store = getLocalStore();
  const exists = store.semanticCache.some(
    (e) =>
      e.snapshotHash === params.snapshotHash &&
      computeLocalSemanticSimilarity(e.queryText, params.queryText) >= 0.98
  );
  if (exists) return;
  store.semanticCache.unshift({
    id: randomUUID(),
    queryText: params.queryText,
    normalizedTokens: tokenizeNormalized(params.queryText),
    snapshotHash: params.snapshotHash,
    cachedResponse: params.cachedResponse,
    sourceModel: params.sourceModel,
    hitCount: 0,
    totalCostSavedUsd: 0,
    createdAt: new Date().toISOString(),
  });
  if (store.semanticCache.length > 200) store.semanticCache.length = 200;
}

export function recordReplaysInLocalStore(replays: ReplayCandidateResult[]): void {
  const store = getLocalStore();
  for (const r of replays) {
    store.replays.unshift({
      id: r.id,
      source_route_run_id: r.sourceRouteRunId,
      batch_id: r.batchId,
      candidate_model: r.candidateModel,
      candidate_strategy: r.candidateStrategy,
      snapshot_hash: r.snapshotHash,
      replay_output: r.replayOutput,
      total_cost_usd: r.totalCostUsd,
      latency_ms: r.latencyMs,
      input_tokens: r.inputTokens,
      output_tokens: r.outputTokens,
      tech_correctness_passed: r.techCorrectnessPassed,
      tech_correctness_score: r.techCorrectnessScore,
      conv_quality_score: r.convQualityScore,
      cost_delta_usd: r.costDeltaUsd,
      quality_delta: r.qualityDelta,
      latency_delta_ms: r.latencyDeltaMs,
      is_pareto_improvement: r.isParetoImprovement,
      offline_caveat_note: r.offlineCaveatNote,
      created_at: new Date().toISOString(),
    });
  }
}

export function recordFeedbackInLocalStore(params: {
  routeRunId: string;
  rating: number | null;
  resolved: boolean | null;
  reopened?: boolean;
  comment?: string | null;
}): void {
  const store = getLocalStore();
  const existing = store.feedback.find((f) => f.route_run_id === params.routeRunId);
  if (existing) {
    existing.rating = params.rating;
    existing.resolved = params.resolved;
    if (params.reopened !== undefined) existing.reopened = params.reopened;
    if (params.comment !== undefined) existing.comment = params.comment;
  } else {
    store.feedback.unshift({
      id: randomUUID(),
      route_run_id: params.routeRunId,
      rating: params.rating,
      resolved: params.resolved,
      reopened: Boolean(params.reopened),
      escalated_to_human: false,
      comment: params.comment ?? null,
      created_at: new Date().toISOString(),
    });
  }
}
