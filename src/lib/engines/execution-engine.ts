import { randomUUID } from "node:crypto";
import {
  callChatCompletion,
  callEmbeddings,
  callRerank,
  type ChatContentPart,
  type ChatMessageInput,
} from "@/lib/openrouter/client";
import {
  computeSavingsBreakdown,
  estimateTextTokens,
  estimateTokenCostUsd,
} from "@/lib/openrouter/cost";
import { getSupabaseAdmin, hasOpenRouterKey } from "@/lib/supabase/server";
import {
  getLocalStore,
  recordRunInLocalStore,
} from "@/lib/local-store";
import { writeCustomSupabaseCache } from "@/lib/engines/cache-engine";
import {
  buildContextPacket,
  type ConversationHistoryTurn,
} from "@/lib/engines/context-engine";
import { makeRoutingDecision } from "@/lib/engines/decision-engine";
import { compileExecutionGraph } from "@/lib/engines/graph-compiler";
import { evaluateResponseQuality } from "@/lib/engines/quality-engine";
import {
  DEFAULT_MODEL_CONFIG,
  type CartContextItem,
  type ContextPacket,
  type DecisionResult,
  type ExecutionMode,
  type GraphNodeSpec,
  type InteractiveOption,
  type ModelConfig,
  type NodeExecutionTrace,
  type RouteRunResult,
} from "@/lib/types";

const CIRCUIT_BREAKER_FALLBACKS: Record<string, string[]> = {
  "z-ai/glm-5.3-flash": ["qwen/qwen3.7-flash", "google/gemma-4-26b-a4b-it:free"],
  "qwen/qwen3.7-flash": ["deepseek/deepseek-v4.1-flash-1017", "z-ai/glm-5.3-flash"],
  "deepseek/deepseek-v4.1-flash-1017": ["qwen/qwen3.7-flash", "z-ai/glm-5.3-flash"],
  "google/gemma-4-26b-a4b-it": ["qwen/qwen3.7-flash", "z-ai/glm-5.3-flash"],
};

export async function loadActiveConfig(): Promise<{
  versionId: string | null;
  versionNumber: number;
  label: string;
  config: ModelConfig;
}> {
  const admin = getSupabaseAdmin();
  if (!admin) {
    const store = getLocalStore();
    const active = store.configVersions.find((v) => v.is_active) || store.configVersions[0];
    return {
      versionId: active.id,
      versionNumber: active.version_number,
      label: active.label,
      config: { ...DEFAULT_MODEL_CONFIG, ...active.config },
    };
  }
  try {
    const { data } = await admin
      .from("model_config_versions")
      .select("*")
      .eq("is_active", true)
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!data) {
      const store = getLocalStore();
      const active = store.configVersions.find((v) => v.is_active) || store.configVersions[0];
      return {
        versionId: active.id,
        versionNumber: active.version_number,
        label: active.label,
        config: { ...DEFAULT_MODEL_CONFIG, ...active.config },
      };
    }

    return {
      versionId: data.id,
      versionNumber: Number(data.version_number),
      label: data.label,
      config: { ...DEFAULT_MODEL_CONFIG, ...(data.config || {}) },
    };
  } catch {
    return {
      versionId: null,
      versionNumber: 2,
      label: "v2.0 Default",
      config: DEFAULT_MODEL_CONFIG,
    };
  }
}

export async function runNeuroRoutePipeline(params: {
  userPrompt: string;
  customerKey?: string;
  conversationId?: string;
  imageBase64?: string | null;
  history?: ConversationHistoryTurn[];
  forceBypassCache?: boolean;
  cartItems?: CartContextItem[];
}): Promise<RouteRunResult> {
  const pipelineStart = Date.now();
  const activeCfg = await loadActiveConfig();
  const config: ModelConfig = params.forceBypassCache
    ? { ...activeCfg.config, semantic_cache_enabled: false }
    : activeCfg.config;

  const executionMode: ExecutionMode = hasOpenRouterKey() ? "live" : "simulated_fallback";

  // 1. Engine 01: Context Intelligence (supports multi-turn pronoun resolution, cart context & cached visual matching)
  const packet = await buildContextPacket({
    userPrompt: params.userPrompt,
    customerKey: params.customerKey || "maya-patel",
    imageBase64: params.imageBase64,
    history: params.history,
    config,
    cartItems: params.cartItems,
  });

  // 2. Engine 02: Decision Intelligence
  const decision = await makeRoutingDecision(packet, config);

  // 3. Engine 03A: Dynamic Execution Graph Compiler
  const graphPlan = compileExecutionGraph(packet, decision, config);

  // 4. Engine 03B: Topological DAG Execution
  const traces: NodeExecutionTrace[] = [];
  const artifacts = new Map<string, Record<string, unknown>>();
  let totalCostUsd = decision.routingCostUsd + (packet.visionCostUsd || 0);
  let totalInputTokens = decision.routingInputTokens;
  let totalOutputTokens = 0;
  let cachedTokens = 0;
  let reasoningTokens = 0;
  let finalAnswer = "";
  let finalModelUsed = decision.primaryModel;
  let wasEscalated = false;
  let escalationReason: string | null = null;
  let humanHandoffTriggered = false;
  let handoffPacket: Record<string, unknown> | null = null;

  const stageOrders = Array.from(new Set(graphPlan.nodes.map((n) => n.stageOrder))).sort(
    (a, b) => a - b
  );

  for (const stage of stageOrders) {
    const stageNodes = graphPlan.nodes.filter((n) => n.stageOrder === stage);
    const stageResults = await Promise.all(
      stageNodes.map((node) =>
        executeSingleNode({
          node,
          packet,
          decision,
          config,
          artifacts,
          currentTotalCostUsd: totalCostUsd,
          history: params.history,
        })
      )
    );

    for (const res of stageResults) {
      traces.push(res.trace);
      artifacts.set(res.trace.nodeKey, res.artifact);
      totalCostUsd += res.trace.costUsd;
      totalInputTokens += res.trace.inputTokens;
      totalOutputTokens += res.trace.outputTokens;
      cachedTokens += res.trace.cachedTokens;
      reasoningTokens += res.reasoningTokens;
      if (res.answerText) {
        finalAnswer = res.answerText;
        if (res.trace.modelId) finalModelUsed = res.trace.modelId;
      }
      if (res.handoffPacket) {
        humanHandoffTriggered = true;
        handoffPacket = res.handoffPacket;
      }
    }
  }

  // 5. Engine 04: Quality Intelligence + Speculative Cascade Escalation
  let evaluation = await evaluateResponseQuality({
    response: finalAnswer,
    packet,
    config,
    skipLlmEvaluator:
      decision.routingTier === "semantic_cache" ||
      Boolean(packet.snapshot.signals.needsOrderClarification) ||
      Boolean(packet.snapshot.signals.needsProductClarification),
  });
  totalCostUsd += evaluation.evaluatorCostUsd;

  if (
    evaluation.shouldEscalate &&
    decision.routingTier !== "semantic_cache" &&
    finalModelUsed !== config.escalation_model &&
    totalCostUsd < config.max_cost_per_request_usd
  ) {
    wasEscalated = true;
    escalationReason = evaluation.escalationReason;
    const escStart = Date.now();
    const retryRes = await synthesizeWithModel({
      model: config.escalation_model,
      packet,
      decision,
      config,
      artifacts,
      maxTokens: config.max_tokens_complex,
      reasoningEffort: "high",
      history: params.history,
      strictCorrectivePrompt: `PREVIOUS DRAFT FAILED VERIFICATION: ${escalationReason}. Fix this strictly using the authoritative context below.`,
    });

    finalAnswer = retryRes.content;
    finalModelUsed = retryRes.model;
    totalCostUsd += retryRes.costUsd;
    totalInputTokens += retryRes.inputTokens;
    totalOutputTokens += retryRes.outputTokens;
    cachedTokens += retryRes.cachedTokens;
    reasoningTokens += retryRes.reasoningTokens;

    traces.push({
      nodeKey: "speculative_escalate",
      nodeType: "ESCALATE_RETRY",
      label: `Speculative Cascade (${config.escalation_model.split("/")[1]})`,
      stageOrder: (stageOrders[stageOrders.length - 1] || 1) + 1,
      parallelGroup: null,
      dependsOn: ["verify"],
      modelId: retryRes.model,
      providerUsed: retryRes.provider,
      status: "escalated",
      inputSummary: { reason: escalationReason },
      outputSummary: { chars: finalAnswer.length },
      inputTokens: retryRes.inputTokens,
      outputTokens: retryRes.outputTokens,
      cachedTokens: retryRes.cachedTokens,
      costUsd: retryRes.costUsd,
      latencyMs: Date.now() - escStart,
    });

    evaluation = await evaluateResponseQuality({
      response: finalAnswer,
      packet,
      config,
      skipLlmEvaluator: false,
    });
    totalCostUsd += evaluation.evaluatorCostUsd;
  }

  const totalLatencyMs = Date.now() - pipelineStart;
  const savings = computeSavingsBreakdown({
    actualCostUsd: totalCostUsd,
    cacheHit: decision.routingTier === "semantic_cache",
    usedPriceArbitrage: config.provider_sort === "price",
    primaryChatModel:
      finalModelUsed === "semantic_cache" ? config.default_model : finalModelUsed,
    actualInputTokens: totalInputTokens,
    actualOutputTokens: totalOutputTokens,
    estimatedFullInputTokens: packet.estimatedFullContextTokens,
  });

  const runId = randomUUID();
  const conversationId = params.conversationId || randomUUID();
  const messageId = randomUUID();
  const createdAt = new Date().toISOString();

  const interactiveOptions = buildInteractiveOptions(packet, decision);

  const runResult: RouteRunResult = {
    runId,
    conversationId,
    messageId,
    customerId: packet.snapshot.customer.id,
    configVersionId: activeCfg.versionId,
    executionMode,
    userPrompt: params.userPrompt,
    assistantResponse: finalAnswer,
    decision,
    graphPlan,
    nodeTraces: traces,
    evaluation,
    savings,
    finalModelUsed,
    wasEscalated,
    escalationReason,
    cacheHit: decision.routingTier === "semantic_cache",
    humanHandoffTriggered,
    handoffPacket,
    interactiveOptions,
    snapshotHash: packet.snapshotHash,
    frozenSnapshot: packet.snapshot,
    totalLatencyMs,
    totalInputTokens,
    totalOutputTokens,
    cachedTokens,
    reasoningTokens,
    createdAt,
  };

  // Always record in local hybrid runtime store
  recordRunInLocalStore(runResult);

  // Persist to live Supabase + custom 3-tier Supabase semantic_cache
  await persistRunToSupabase({
    runResult,
    packet,
    config,
  });

  if (
    config.semantic_cache_enabled &&
    packet.snapshot.signals.isCacheableQuery &&
    evaluation.techCorrectnessPassed &&
    decision.routingTier !== "semantic_cache"
  ) {
    await writeCustomSupabaseCache({
      packet,
      config,
      taskType: decision.taskType,
      response: finalAnswer,
      sourceModel: finalModelUsed,
    });
  }

  return runResult;
}

async function executeSingleNode(params: {
  node: GraphNodeSpec;
  packet: ContextPacket;
  decision: DecisionResult;
  config: ModelConfig;
  artifacts: Map<string, Record<string, unknown>>;
  currentTotalCostUsd: number;
  history?: ConversationHistoryTurn[];
}): Promise<{
  trace: NodeExecutionTrace;
  artifact: Record<string, unknown>;
  answerText?: string;
  handoffPacket?: Record<string, unknown>;
  reasoningTokens: number;
}> {
  const start = Date.now();
  const { node, packet, decision, config, artifacts } = params;

  switch (node.type) {
    case "CACHE_CHECK": {
      const hit = decision.cacheMatch!;
      return {
        trace: {
          nodeKey: node.key,
          nodeType: node.type,
          label: node.label,
          stageOrder: node.stageOrder,
          parallelGroup: node.parallelGroup,
          dependsOn: node.dependsOn,
          modelId: "pgvector_cache",
          providerUsed: "NeuroRoute Semantic Cache",
          status: "completed",
          inputSummary: { snapshotHash: packet.snapshotHash },
          outputSummary: { similarity: hit.similarity, sourceModel: hit.sourceModel },
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          costUsd: 0,
          latencyMs: Math.max(2, Date.now() - start),
        },
        artifact: { cacheHit: true, similarity: hit.similarity },
        answerText: hit.cachedResponse,
        reasoningTokens: 0,
      };
    }

    case "DECISION_ROUTER": {
      return {
        trace: {
          nodeKey: node.key,
          nodeType: node.type,
          label: node.label,
          stageOrder: node.stageOrder,
          parallelGroup: node.parallelGroup,
          dependsOn: node.dependsOn,
          modelId: decision.decisionModelUsed,
          providerUsed: "OpenRouter Decisions",
          status: "completed",
          inputSummary: { promptChars: packet.userPrompt.length },
          outputSummary: {
            taskType: decision.taskType,
            complexity: decision.complexityLevel,
            confidence: decision.confidence,
          },
          inputTokens: decision.routingInputTokens,
          outputTokens: 0,
          cachedTokens: 0,
          costUsd: 0,
          latencyMs: decision.routingOverheadMs,
        },
        artifact: { taskType: decision.taskType, confidence: decision.confidence },
        reasoningTokens: 0,
      };
    }

    case "SQL_PRODUCT_LOOKUP": {
      const products = packet.snapshot.products.map((p) => ({
        name: p.name,
        base_price_usd: p.base_price_usd,
        specs: p.specs,
        variants: p.variants.map((v) => ({
          sku: v.sku,
          variant_name: v.variant_name,
          price_usd: v.price_usd,
          stock_qty: v.stock_qty,
          specs: v.specs,
        })),
      }));
      return {
        trace: {
          nodeKey: node.key,
          nodeType: node.type,
          label: node.label,
          stageOrder: node.stageOrder,
          parallelGroup: node.parallelGroup,
          dependsOn: node.dependsOn,
          modelId: null,
          providerUsed: "Supabase PostgreSQL",
          status: "completed",
          inputSummary: { productCount: products.length },
          outputSummary: { skusLoaded: products.reduce((s, p) => s + p.variants.length, 0) },
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          costUsd: 0,
          latencyMs: Math.max(4, Date.now() - start),
        },
        artifact: { products },
        reasoningTokens: 0,
      };
    }

    case "VECTOR_PRODUCT_SEARCH": {
      let snippets = packet.snapshot.products.map(
        (p) =>
          `${p.name}: Compatibility=${JSON.stringify(p.compatibility_notes)} | Reviews=${p.review_summary}`
      );
      let costUsd = 0;
      let inputTokens = 0;
      if (hasOpenRouterKey()) {
        try {
          const vectorQuery = packet.visualDescription
            ? `${packet.visualDescription} ${packet.userPrompt}`
            : packet.userPrompt;
          const emb = await callEmbeddings({
            model: config.embedding_model,
            input: vectorQuery,
          });
          costUsd = emb.costUsd;
          inputTokens = emb.inputTokens;
          const admin = getSupabaseAdmin();
          if (admin) {
            const { data: vecMatches } = await admin.rpc("match_product_embeddings", {
              query_embedding: emb.embedding,
              match_count: 5,
              filter_product_ids:
                packet.snapshot.signals.mentionedProductCount > 0
                  ? packet.snapshot.products.map((p) => p.id)
                  : null,
            });
            if (Array.isArray(vecMatches) && vecMatches.length > 0) {
              snippets = vecMatches.map((m: { content: string }) => m.content);
            }
          }
        } catch {
          // Structured fallback
        }
      }
      return {
        trace: {
          nodeKey: node.key,
          nodeType: node.type,
          label: node.label,
          stageOrder: node.stageOrder,
          parallelGroup: node.parallelGroup,
          dependsOn: node.dependsOn,
          modelId: config.embedding_model,
          providerUsed: "OpenRouter Embeddings + pgvector",
          status: "completed",
          inputSummary: { queryChars: packet.userPrompt.length },
          outputSummary: { chunksRetrieved: snippets.length },
          inputTokens,
          outputTokens: 0,
          cachedTokens: 0,
          costUsd,
          latencyMs: Math.max(8, Date.now() - start),
        },
        artifact: { snippets },
        reasoningTokens: 0,
      };
    }

    case "RERANK_EVIDENCE": {
      const vecArtifact = artifacts.get("vec_search");
      const rawSnippets = (vecArtifact?.snippets as string[]) || [packet.trimmedProductContext];
      let topSnippets = rawSnippets.slice(0, 3);
      let costUsd = 0;
      let inputTokens = 0;

      if (hasOpenRouterKey() && rawSnippets.length > 1) {
        try {
          const rr = await callRerank({
            model: config.rerank_model,
            query: packet.userPrompt,
            documents: rawSnippets,
            topN: 3,
          });
          costUsd = rr.costUsd;
          inputTokens = rr.inputTokens;
          if (rr.results.length > 0) {
            topSnippets = rr.results.map((r) => rawSnippets[r.index]).filter(Boolean);
          }
        } catch {
          // Keep top snippets
        }
      }
      return {
        trace: {
          nodeKey: node.key,
          nodeType: node.type,
          label: node.label,
          stageOrder: node.stageOrder,
          parallelGroup: node.parallelGroup,
          dependsOn: node.dependsOn,
          modelId: config.rerank_model,
          providerUsed: "OpenRouter Rerank",
          status: "completed",
          inputSummary: { candidateDocs: rawSnippets.length },
          outputSummary: { keptDocs: topSnippets.length },
          inputTokens,
          outputTokens: 0,
          cachedTokens: 0,
          costUsd,
          latencyMs: Math.max(6, Date.now() - start),
        },
        artifact: { rerankedSnippets: topSnippets },
        reasoningTokens: 0,
      };
    }

    case "FETCH_CUSTOMER_MEMORY": {
      return {
        trace: {
          nodeKey: node.key,
          nodeType: node.type,
          label: node.label,
          stageOrder: node.stageOrder,
          parallelGroup: node.parallelGroup,
          dependsOn: node.dependsOn,
          modelId: null,
          providerUsed: "Supabase Memory Tables",
          status: "completed",
          inputSummary: { customerTier: packet.snapshot.customer.tier },
          outputSummary: {
            factsLoaded: packet.snapshot.derivedFacts.length,
            rawEventsLoaded: packet.snapshot.rawEvents.length,
          },
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          costUsd: 0,
          latencyMs: Math.max(4, Date.now() - start),
        },
        artifact: { memory: packet.trimmedMemoryContext },
        reasoningTokens: 0,
      };
    }

    case "FETCH_ORDER_LOGISTICS": {
      return {
        trace: {
          nodeKey: node.key,
          nodeType: node.type,
          label: node.label,
          stageOrder: node.stageOrder,
          parallelGroup: node.parallelGroup,
          dependsOn: node.dependsOn,
          modelId: null,
          providerUsed: "Supabase Orders + OMS",
          status: "completed",
          inputSummary: { customerId: packet.snapshot.customer.external_key },
          outputSummary: {
            ordersFound: packet.snapshot.orders.length,
            hasLogisticsConflict: packet.snapshot.signals.hasLogisticsConflict,
          },
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          costUsd: 0,
          latencyMs: Math.max(5, Date.now() - start),
        },
        artifact: { orders: packet.trimmedOrderContext },
        reasoningTokens: 0,
      };
    }

    case "FETCH_POLICY_RULES": {
      const policyText = `Return policy: ${packet.snapshot.policyWindowDays}-day return window on hardware. Damaged-in-transit VIP orders with confirmed carrier exception qualify for immediate replacement dispatch or full refund.`;
      return {
        trace: {
          nodeKey: node.key,
          nodeType: node.type,
          label: node.label,
          stageOrder: node.stageOrder,
          parallelGroup: node.parallelGroup,
          dependsOn: node.dependsOn,
          modelId: null,
          providerUsed: "Policy Engine",
          status: "completed",
          inputSummary: {},
          outputSummary: { refundWindowDays: packet.snapshot.policyWindowDays },
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          costUsd: 0,
          latencyMs: Math.max(2, Date.now() - start),
        },
        artifact: { policyText },
        reasoningTokens: 0,
      };
    }

    case "PARALLEL_PRODUCT_ANALYSIS": {
      const alignment = packet.snapshot.products.map((p) => ({
        name: p.name,
        basePrice: p.base_price_usd,
        variants: p.variants.map((v) => `${v.variant_name} ($${v.price_usd})`),
        notes: p.compatibility_notes,
      }));
      return {
        trace: {
          nodeKey: node.key,
          nodeType: node.type,
          label: node.label,
          stageOrder: node.stageOrder,
          parallelGroup: node.parallelGroup,
          dependsOn: node.dependsOn,
          modelId: null,
          providerUsed: "NeuroRoute Spec Matrix",
          status: "completed",
          inputSummary: { productsCompared: alignment.length },
          outputSummary: { aligned: true },
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          costUsd: 0,
          latencyMs: Math.max(3, Date.now() - start),
        },
        artifact: { alignment },
        reasoningTokens: 0,
      };
    }

    case "LLM_REASONING":
    case "LLM_SYNTHESIZE": {
      if (packet.snapshot.signals.needsOrderClarification || packet.snapshot.signals.needsProductClarification) {
        const chooserText = buildDeterministicInteractivePrompt(packet);
        return {
          trace: {
            nodeKey: node.key,
            nodeType: node.type,
            label: `${node.label} (Interactive Chooser)`,
            stageOrder: node.stageOrder,
            parallelGroup: node.parallelGroup,
            dependsOn: node.dependsOn,
            modelId: "deterministic_interactive_chooser",
            providerUsed: "NeuroRoute Interactive Selector",
            status: "completed",
            inputSummary: {
              orders: packet.snapshot.orders.length,
              products: packet.snapshot.products.length,
            },
            outputSummary: { chars: chooserText.length },
            inputTokens: 0,
            outputTokens: 0,
            cachedTokens: 0,
            costUsd: 0,
            latencyMs: Math.max(3, Date.now() - start),
          },
          artifact: { text: chooserText },
          answerText: chooserText,
          reasoningTokens: 0,
        };
      }

      if (params.currentTotalCostUsd >= config.max_cost_per_request_usd) {
        const fallback = buildDeterministicGroundedAnswer(packet, decision);
        return {
          trace: {
            nodeKey: node.key,
            nodeType: node.type,
            label: `${node.label} (Budget Cap Guard)`,
            stageOrder: node.stageOrder,
            parallelGroup: node.parallelGroup,
            dependsOn: node.dependsOn,
            modelId: "deterministic_budget_guard",
            providerUsed: "NeuroRoute Budget Guard",
            status: "completed",
            inputSummary: { reason: "max_cost_per_request_usd reached" },
            outputSummary: { chars: fallback.length },
            inputTokens: 0,
            outputTokens: 0,
            cachedTokens: 0,
            costUsd: 0,
            latencyMs: Date.now() - start,
          },
          artifact: { text: fallback },
          answerText: fallback,
          reasoningTokens: 0,
        };
      }

      const modelToRun = node.modelId || config.default_model;
      const synthRes = await synthesizeWithModel({
        model: modelToRun,
        packet,
        decision,
        config,
        artifacts,
        maxTokens: node.maxTokens ?? config.max_tokens_simple,
        reasoningEffort: node.reasoningEffort ?? "low",
        history: params.history,
      });

      return {
        trace: {
          nodeKey: node.key,
          nodeType: node.type,
          label: node.label,
          stageOrder: node.stageOrder,
          parallelGroup: node.parallelGroup,
          dependsOn: node.dependsOn,
          modelId: synthRes.model,
          providerUsed: synthRes.provider,
          status: "completed",
          inputSummary: { maxTokens: node.maxTokens, providerSort: config.provider_sort },
          outputSummary: { chars: synthRes.content.length },
          inputTokens: synthRes.inputTokens,
          outputTokens: synthRes.outputTokens,
          cachedTokens: synthRes.cachedTokens,
          costUsd: synthRes.costUsd,
          latencyMs: synthRes.latencyMs,
        },
        artifact: { text: synthRes.content },
        answerText: synthRes.content,
        reasoningTokens: synthRes.reasoningTokens,
      };
    }

    case "EVIDENCE_VERIFIER": {
      return {
        trace: {
          nodeKey: node.key,
          nodeType: node.type,
          label: node.label,
          stageOrder: node.stageOrder,
          parallelGroup: node.parallelGroup,
          dependsOn: node.dependsOn,
          modelId: node.modelId,
          providerUsed: "NeuroRoute Quality Engine",
          status: "completed",
          inputSummary: { policyWindowDays: packet.snapshot.policyWindowDays },
          outputSummary: { verifiedPostExecution: true },
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          costUsd: 0,
          latencyMs: Math.max(3, Date.now() - start),
        },
        artifact: { verified: true },
        reasoningTokens: 0,
      };
    }

    case "HUMAN_HANDOFF": {
      const handoff = {
        customerName: packet.snapshot.customer.name,
        customerTier: packet.snapshot.customer.tier,
        orders: packet.snapshot.orders.map((o) => ({
          orderNumber: o.order_number,
          totalUsd: o.total_usd,
          warehouseStatus: o.warehouse_status,
          carrierStatus: o.carrier_status,
          hasLogisticsConflict: o.has_logistics_conflict,
        })),
        openCases: packet.snapshot.supportCases.map((c) => c.case_number),
        repeatComplaintCount: packet.snapshot.signals.repeatComplaintCount,
        recommendedSupervisorAction:
          "Immediate priority replacement dispatch or full refund authorization under damaged-in-transit SLA.",
        createdAt: new Date().toISOString(),
      };
      return {
        trace: {
          nodeKey: node.key,
          nodeType: node.type,
          label: node.label,
          stageOrder: node.stageOrder,
          parallelGroup: node.parallelGroup,
          dependsOn: node.dependsOn,
          modelId: null,
          providerUsed: "Support Escalation Queue",
          status: "completed",
          inputSummary: { repeatComplaints: packet.snapshot.signals.repeatComplaintCount },
          outputSummary: { handoffQueued: true },
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          costUsd: 0,
          latencyMs: Math.max(4, Date.now() - start),
        },
        artifact: { handoff },
        handoffPacket: handoff,
        reasoningTokens: 0,
      };
    }

    default:
      return {
        trace: {
          nodeKey: node.key,
          nodeType: node.type,
          label: node.label,
          stageOrder: node.stageOrder,
          parallelGroup: node.parallelGroup,
          dependsOn: node.dependsOn,
          modelId: null,
          providerUsed: "noop",
          status: "skipped",
          inputSummary: {},
          outputSummary: {},
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          costUsd: 0,
          latencyMs: 0,
        },
        artifact: {},
        reasoningTokens: 0,
      };
  }
}

export async function synthesizeWithModel(params: {
  model: string;
  packet: ContextPacket;
  decision: DecisionResult;
  config: ModelConfig;
  artifacts: Map<string, Record<string, unknown>>;
  maxTokens: number;
  reasoningEffort: "low" | "medium" | "high";
  history?: ConversationHistoryTurn[];
  strictCorrectivePrompt?: string;
}): Promise<{
  model: string;
  provider: string;
  content: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
  costUsd: number;
  latencyMs: number;
}> {
  const { packet, decision, config } = params;
  const reranked = params.artifacts.get("rerank")?.rerankedSnippets as string[] | undefined;

  const systemPrompt = [
    "You are NeuroShop Shopping Assistant. Answer the customer's question directly and concisely from the verified catalog, order, and conversation evidence below. Never invent RAM, VRAM, prices, refresh rates, stock, or order statuses.",
    "IMPORTANT PROFILE RULE: Any customer profile/workflow preferences (e.g., Blender, DaVinci Resolve, PyTorch, or budget target) are strictly optional background context. Do NOT mention or force their saved workflow software or target budget unless they explicitly ask about compatibility, setup recommendations, options, or budget fit.",
    "HISTORY & ORDER RULE: When historical conversation threads or weird carrier/support events exist for the product or order the user asked about, clearly summarize what happened in those prior conversations alongside the verified answer.",
    "FORMATTING RULE: If you output a Markdown table, keep all table lines consecutive with NO blank lines between the header, separator (`|---|---|`), and body rows.",
    `Policy: ${packet.snapshot.policyWindowDays}-day return window.`,
    params.strictCorrectivePrompt || "",
  ]
    .filter(Boolean)
    .join("\n");

  const contextSections = [
    `Customer: ${packet.snapshot.customer.name} (Tier: ${packet.snapshot.customer.tier})`,
    `Product Evidence:\n${packet.trimmedProductContext}`,
  ];

  // Include prior conversations linked to the discussed product(s) or order(s) when relevant
  const histMsgs = packet.historicalMessages || [];
  const discussedProdIds = new Set(packet.snapshot.products.map((p) => p.id));
  const targetedOrdNums = packet.snapshot.signals.explicitOrderNumbers;
  const relevantHist = histMsgs.filter(
    (m) =>
      m.mentionedProductIds.some((pid) => discussedProdIds.has(pid)) ||
      (targetedOrdNums.length > 0 && targetedOrdNums.some((ord) => m.content.includes(ord) || m.conversationTitle.includes(ord))) ||
      (packet.snapshot.signals.mentionsOrderOrComplaint && m.customerId === packet.snapshot.customer.id)
  );
  const asksPureHardwareSpec =
    packet.snapshot.signals.isCacheableQuery &&
    !/\b(history|conversation|chat|previous|past|order|issue|problem|complaint|story)\b/i.test(
      packet.userPrompt
    );
  if (relevantHist.length > 0 && !asksPureHardwareSpec) {
    const convLines = relevantHist
      .slice(-12)
      .map(
        (m) =>
          `[${m.conversationTitle} · ${m.conversationStatus}] ${
            m.role === "user" ? m.customerName || "Customer" : "Support AI"
          }: ${m.content}`
      )
      .join("\n");
    contextSections.push(`Previous Conversations & Support Transcripts on This Product/Order:\n${convLines}`);
  }

  if (packet.visualDescription) {
    contextSections.push(
      `Photo Recognition & Embedding Match (from uploaded image): ${packet.visualDescription}`
    );
  }
  if (
    packet.snapshot.signals.mentionsCart ||
    (packet.cartItems &&
      packet.cartItems.length > 0 &&
      /\b(cart|checkout|compat|pair|accessory|go with|goes with|my items)\b/i.test(
        packet.userPrompt
      ))
  ) {
    const items = packet.cartItems || [];
    if (items.length === 0) {
      contextSections.push("Live Shopping Cart: Empty (0 items currently in shopper's cart).");
    } else {
      const subtotal = items.reduce((s, it) => s + it.priceUsd * it.quantity, 0);
      const totalQty = items.reduce((s, it) => s + it.quantity, 0);
      const cartLines = items
        .map(
          (it) =>
            `- ${it.productName} (${it.variantName}${it.sku ? `, SKU:${it.sku}` : ""}) | Qty: ${
              it.quantity
            } | Unit: $${it.priceUsd} | Line Total: $${(it.priceUsd * it.quantity).toFixed(2)}`
        )
        .join("\n");
      contextSections.push(
        `Live Shopping Cart (${totalQty} item(s), Subtotal $${subtotal.toFixed(2)}):\n${cartLines}`
      );
    }
  }
  if (
    packet.snapshot.signals.profileRelevant &&
    decision.needsCustomerMemory &&
    packet.snapshot.derivedFacts.length > 0
  ) {
    contextSections.push(
      `Optional Customer Profile Context (use ONLY if relevant to question):\n${packet.trimmedMemoryContext}`
    );
  }
  if (decision.needsOrderHistory || packet.snapshot.signals.mentionsOrderOrComplaint) {
    const filteredOrderText =
      targetedOrdNums.length > 0
        ? packet.snapshot.orders
            .filter((o) => targetedOrdNums.includes(o.order_number))
            .map(
              (o) =>
                `Order #${o.order_number} ($${o.total_usd}) | Status: ${o.order_status} | Warehouse: ${o.warehouse_status} | Carrier (${o.carrier_name}): ${o.carrier_status} | LogisticsConflict: ${o.has_logistics_conflict} | Tracking: ${o.tracking_number}`
            )
            .join("\n") || packet.trimmedOrderContext
        : packet.trimmedOrderContext;
    contextSections.push(`Authoritative Orders & Cases:\n${filteredOrderText}`);
  }
  if (reranked && reranked.length > 0) {
    contextSections.push(`Top Reranked Compatibility Notes:\n${reranked.join("\n")}`);
  }

  const userText = `${contextSections.join("\n\n")}\n\nCustomer Question: ${packet.userPrompt}`;

  // Circuit-breaker fallback chain across live OpenRouter models
  if (hasOpenRouterKey()) {
    const candidates = [params.model, ...(CIRCUIT_BREAKER_FALLBACKS[params.model] || [])];
    const recentHistory: ChatMessageInput[] = (params.history || [])
      .slice(-4)
      .map((h) => ({ role: h.role, content: h.content.slice(0, 500) }));

    for (const candidateModel of candidates) {
      try {
        const contentParts: ChatContentPart[] | string =
          packet.imageBase64 && packet.imageBase64.startsWith("data:image/")
            ? [
                { type: "text", text: userText },
                { type: "image_url", image_url: { url: packet.imageBase64 } },
              ]
            : userText;

        const res = await callChatCompletion({
          model: candidateModel,
          providerSort: config.provider_sort,
          maxTokens: params.maxTokens,
          temperature: 0.2,
          reasoningEffort: params.reasoningEffort,
          messages: [
            { role: "system", content: systemPrompt },
            ...recentHistory,
            { role: "user", content: contentParts },
          ],
        });

        if (res.content.trim().length > 0) {
          return res;
        }
      } catch {
        // Circuit-breaker automatically tries next candidate model
      }
    }
  }

  const simStart = Date.now();
  const simAnswer = buildDeterministicGroundedAnswer(packet, decision, params.model);
  const inTok = estimateTextTokens(userText);
  const outTok = estimateTextTokens(simAnswer);
  const costUsd = estimateTokenCostUsd(
    params.model,
    inTok,
    outTok,
    config.provider_sort === "price"
  );

  return {
    model: params.model,
    provider: config.provider_sort === "price" ? "Relace (Simulated Price-Sort)" : "Simulated",
    content: simAnswer,
    inputTokens: inTok,
    outputTokens: outTok,
    cachedTokens: 0,
    reasoningTokens: params.reasoningEffort === "high" ? 90 : 0,
    costUsd,
    latencyMs: Math.max(40, Date.now() - simStart),
  };
}

export function buildDeterministicGroundedAnswer(
  packet: ContextPacket,
  decision: DecisionResult,
  modelId?: string
): string {
  const { customer, products, orders, supportCases, derivedFacts, signals, policyWindowDays } =
    packet.snapshot;
  const lower = packet.userPrompt.toLowerCase();

  // 1. High-risk logistics conflict / repeat complaint escalation
  if (signals.hasLogisticsConflict || decision.taskType === "order_escalation") {
    const conflictOrder =
      (signals.explicitOrderNumbers.length > 0
        ? orders.find((o) => signals.explicitOrderNumbers.includes(o.order_number))
        : orders.find((o) => o.has_logistics_conflict)) || orders[0];
    const openCase =
      (conflictOrder && supportCases.find((c) => c.order_id === conflictOrder.id)) ||
      supportCases[0];
    if (conflictOrder) {
      return `I sincerely apologize for the shipping issue on your **${customer.tier.toUpperCase()}** account, **${customer.name}**.\n\nChecking live fulfillment records for **Order #${conflictOrder.order_number}** ($${conflictOrder.total_usd}), I found a confirmed logistics conflict:\n- **Warehouse Status:** \`${conflictOrder.warehouse_status}\`\n- **Carrier (${conflictOrder.carrier_name}, ${conflictOrder.tracking_number}):** \`${conflictOrder.carrier_status}\`\n- **Open Support History:** ${signals.repeatComplaintCount} complaints logged on **${openCase?.case_number || "your support case"}**\n\nI have automatically triggered a **Priority Human Supervisor Handoff** to authorize an immediate replacement dispatch or full **$${conflictOrder.total_usd} refund**.`;
    }
  }

  // 2. Clean Order Status
  if (decision.taskType === "order_status" && orders.length > 0) {
    const o =
      (signals.explicitOrderNumbers.length > 0
        ? orders.find((ord) => signals.explicitOrderNumbers.includes(ord.order_number))
        : orders[0]) || orders[0];
    return `**Order #${o.order_number}** ($${o.total_usd}) is currently **${o.order_status}**.\n- **Carrier:** ${o.carrier_name} (Tracking: \`${o.tracking_number}\`)\n- **Live Scan:** \`${o.carrier_status}\`\n- **Promised Delivery:** ${o.promised_delivery_date || "Confirmed in transit"}`;
  }

  // 3. Multimodal Image Inspection / Visual Product Match
  if (signals.hasImageAttachment || decision.taskType === "multimodal_inspection") {
    const p = products[0];
    if (p) {
      const vars = Array.isArray(p.variants) ? p.variants : [];
      const rows = vars
        .map((v) => `| ${v.variant_name} | $${v.price_usd} | ${v.stock_qty} in stock |`)
        .join("\n");
      const specSummary = Object.entries(p.specs || {})
        .slice(0, 5)
        .map(([k, v]) => `- **${k.replace(/_/g, " ")}**: ${Array.isArray(v) ? v.join(", ") : String(v)}`)
        .join("\n");
      return `Matched **${p.name}** (${p.brand}, starting at **$${p.base_price_usd}**):\n\n${specSummary}${
        rows ? `\n\n| Variant | Price | Stock |\n|---|---|---|\n${rows}` : ""
      }\n\nCovered by our **${policyWindowDays}-day return window**.`;
    }
    return `**Visual Inspection Complete**: Could not match a specific catalog model from the photo alone — let me know the model name or share your order number if you need warranty/RMA help (**${policyWindowDays}-day return window**).`;
  }

  // 3b. Live Shopping Cart Summary
  if (signals.mentionsCart) {
    const items = packet.cartItems || [];
    if (items.length === 0) {
      return `Your shopping cart is currently empty (**0 items**). Browse the catalog or ask me for product recommendations anytime!`;
    }
    const subtotal = items.reduce((s, it) => s + it.priceUsd * it.quantity, 0);
    const totalQty = items.reduce((s, it) => s + it.quantity, 0);
    const rows = items
      .map(
        (it) =>
          `| ${it.productName} | ${it.variantName} | ${it.quantity} | $${it.priceUsd} | $${(
            it.priceUsd * it.quantity
          ).toFixed(2)} |`
      )
      .join("\n");
    return `Here is what is currently in your shopping cart (**${totalQty} item${
      totalQty === 1 ? "" : "s"
    }**, Subtotal **$${subtotal.toFixed(
      2
    )}**):\n\n| Product | Variant | Qty | Price | Total |\n|---|---|---:|---:|---:|\n${rows}`;
  }

  // 4. Multi-product recommendation / under-$ budget bundle
  if (decision.taskType === "multi_product_recommendation" && products.length >= 2) {
    const budgetMatch = packet.userPrompt.match(/under\s*\$(\d{3,5}(?:,\d{3})?)/i);
    const budget = budgetMatch ? Number(budgetMatch[1].replace(/,/g, "")) : null;
    const picks = products.slice(0, 3);
    const lines = picks.map((p) => {
      const vars = Array.isArray(p.variants) ? p.variants : [];
      const topVar = vars[0];
      return `- **${p.name}** ($${topVar?.price_usd ?? p.base_price_usd}) — ${p.description || ""}`;
    });
    return `Here are the top catalog matches${budget ? ` tailored for your **$${budget.toLocaleString()}** budget` : ""}:\n${lines.join("\n")}\n\nAll hardware includes our **${policyWindowDays}-day return policy**.`;
  }

  // 5. Product Comparison (2+ products)
  if (decision.taskType === "product_comparison" && products.length >= 2) {
    const [a, b] = products;
    const aVars = Array.isArray(a.variants) ? a.variants : [];
    const bVars = Array.isArray(b.variants) ? b.variants : [];
    const aTop = aVars[aVars.length - 1] || aVars[0];
    const bTop = bVars[bVars.length - 1] || bVars[0];
    const aNote =
      (a.compatibility_notes?.blender_cycles as string) ||
      (a.compatibility_notes?.local_llms as string) ||
      a.review_summary ||
      "";
    const bNote =
      (b.compatibility_notes?.blender_cycles as string) ||
      (b.compatibility_notes?.local_llms as string) ||
      b.review_summary ||
      "";
    return `**${a.name} vs ${b.name}**\n- **${a.name}**: Starts at **$${a.base_price_usd}**${aTop ? ` (top SKU: ${aTop.variant_name} at **$${aTop.price_usd}**)` : ""}. ${aNote}\n- **${b.name}**: Starts at **$${b.base_price_usd}**${bTop ? ` (top SKU: ${bTop.variant_name} at **$${bTop.price_usd}**)` : ""}. ${bNote}\n\nBoth models include our **${policyWindowDays}-day return window**.`;
  }

  // 6. Personalized Compatibility / Creator Memory Answer
  if (
    decision.taskType === "compatibility_assessment" ||
    (signals.hasCreatorMemory && signals.profileRelevant) ||
    /\b(blender|cycles|davinci|pytorch|llm|workflow|smoothly|right for)\b/i.test(lower)
  ) {
    const p = products[0];
    const budgetFact = derivedFacts.find((f) => f.fact_key === "target_budget_usd");
    const creatorFact = derivedFacts.find((f) => f.fact_key === "primary_software");
    if (p) {
      const vars = Array.isArray(p.variants) ? p.variants : [];
      const proVar =
        vars.find((v) => Number(v.specs?.ram_gb ?? 0) >= 32) || vars[vars.length - 1];
      const baseVar = vars[0];
      const compatText =
        (p.compatibility_notes?.blender_cycles as string) ||
        (p.compatibility_notes?.local_llms as string) ||
        (p.compatibility_notes?.laptop_pairing as string) ||
        p.description ||
        "Verified compatibility across creator workloads.";
      const memoryPrefix = creatorFact
        ? `Tailored to your saved profile (**${creatorFact.fact_value}**${
            budgetFact ? `, target budget ~$${budgetFact.fact_value}` : ""
          }):\n\n`
        : "";
      return `${memoryPrefix}**${p.name}** — ${compatText}\n- **Recommended Configuration:** ${proVar?.variant_name || "Pro Creator"} (**$${proVar?.price_usd ?? p.base_price_usd}**, ${proVar?.stock_qty ?? 6} in stock)\n- **Entry Configuration:** ${baseVar?.variant_name || "Base"} (**$${baseVar?.price_usd ?? p.base_price_usd}**)\n- Covered by our **${policyWindowDays}-day return policy**.`;
    }
  }

  // 7. Return / Refund Policy
  if (decision.taskType === "refund_policy") {
    const p = products[0];
    return `${p ? `The **${p.name}** ($${p.base_price_usd}+)` : "Eligible catalog hardware"} is covered by our **${policyWindowDays}-day return policy** from delivery${
      p?.policy_tags?.length ? ` (tags: ${p.policy_tags.join(", ")})` : ""
    }.`;
  }

  // 8. Attribute-Aware Single Product Spec Lookup
  if (products.length >= 1) {
    const p = products[0];
    const specs = p.specs || {};
    const vars = Array.isArray(p.variants) ? p.variants : [];
    const variantsList = vars
      .map((v) => `- **${v.variant_name}**: **$${v.price_usd}** (${v.stock_qty} in stock)`)
      .join("\n");

    const highlights: string[] = [];
    if (/\b(weight|heavy|light|kg|gram)\b/i.test(lower)) {
      if (specs.weight_kg) highlights.push(`Weight: **${specs.weight_kg} kg**`);
      if (specs.weight_g) highlights.push(`Weight: **${specs.weight_g} g**`);
    }
    if (/\b(battery|hours|flight|charge)\b/i.test(lower)) {
      if (specs.battery_hours) highlights.push(`Battery: **${specs.battery_hours} hours**`);
      if (specs.battery_days) highlights.push(`Battery: **${specs.battery_days} days**`);
      if (specs.capacity_mah) highlights.push(`Capacity: **${specs.capacity_mah} mAh**`);
    }
    if (/\b(refresh|hz|display|screen|panel|oled|resolution)\b/i.test(lower)) {
      if (specs.display) highlights.push(`Display: **${specs.display}**`);
      if (specs.resolution) highlights.push(`Resolution: **${specs.resolution}**`);
      if (specs.refresh_hz) highlights.push(`Refresh Rate: **${specs.refresh_hz}Hz**`);
    }
    if (/\b(port|hdmi|thunderbolt|usb)\b/i.test(lower) && specs.ports) {
      highlights.push(`Ports: **${Array.isArray(specs.ports) ? specs.ports.join(", ") : specs.ports}**`);
    }
    if (/\b(gpu|vram|graphics|cpu|processor)\b/i.test(lower)) {
      if (specs.cpu) highlights.push(`CPU: **${specs.cpu}**`);
      if (specs.gpu) highlights.push(`GPU: **${specs.gpu}**`);
      if (specs.vram_gb) highlights.push(`VRAM: **${specs.vram_gb}GB ${specs.memory_type || ""}**`);
    }

    const highlightBlock = highlights.length > 0 ? `\n${highlights.map((h) => `- ${h}`).join("\n")}\n` : "\n";
    return `**${p.name}** (${p.brand} · Rating ${p.rating_avg}/5 from ${p.review_count} reviews) starts at **$${p.base_price_usd}**.${highlightBlock}\n**Available Variants:**\n${variantsList}`;
  }

  return `Handled via ${modelId || decision.primaryModel}: mention any product with \`/\` (e.g. \`/ASUS ROG Strix G16\`, \`/NVIDIA GeForce RTX 5090 FE\`, \`/MacBook Pro 16 M4 Max\`) or an order number for exact verified details.`;
}

async function persistRunToSupabase(params: {
  runResult: RouteRunResult;
  packet: ContextPacket;
  config: ModelConfig;
}): Promise<void> {
  const admin = getSupabaseAdmin();
  if (!admin) return;
  const { runResult: r, packet, config } = params;

  try {
    await admin.from("conversations").upsert(
      {
        id: r.conversationId,
        customer_id: packet.snapshot.customer.id,
        title: packet.userPrompt.slice(0, 64),
        active_config_version_id: r.configVersionId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" }
    );

    const { error: runErr } = await admin.from("route_runs").insert({
      id: r.runId,
      conversation_id: r.conversationId,
      message_id: r.messageId,
      customer_id: packet.snapshot.customer.id,
      config_version_id: r.configVersionId,
      execution_mode: r.executionMode,
      user_prompt: r.userPrompt,
      assistant_response: r.assistantResponse,
      task_type: r.decision.taskType,
      complexity_level: r.decision.complexityLevel,
      complexity_score: r.decision.complexityScore,
      routing_tier: r.decision.routingTier,
      decision_model_used: r.decision.decisionModelUsed,
      decision_confidence: r.decision.confidence,
      decision_probabilities: r.decision.probabilities,
      decision_explanation: r.decision.explanation,
      selected_primary_model: r.decision.primaryModel,
      final_model_used: r.finalModelUsed,
      was_escalated: r.wasEscalated,
      escalation_reason: r.escalationReason,
      cache_hit: r.cacheHit,
      human_handoff_triggered: r.humanHandoffTriggered,
      graph_plan: r.graphPlan,
      frozen_context_snapshot: r.frozenSnapshot,
      snapshot_hash: r.snapshotHash,
      routing_overhead_ms: r.decision.routingOverheadMs,
      total_latency_ms: r.totalLatencyMs,
      total_input_tokens: r.totalInputTokens,
      total_output_tokens: r.totalOutputTokens,
      cached_tokens: r.cachedTokens,
      reasoning_tokens: r.reasoningTokens,
      total_cost_usd: r.savings.actualCostUsd,
      baseline_premium_cost_usd: r.savings.baselinePremiumCostUsd,
      cost_saved_usd: r.savings.costSavedUsd,
      savings_pct: r.savings.savingsPct,
      status: "completed",
    });

    if (runErr) return;

    await admin.from("messages").insert([
      {
        conversation_id: r.conversationId,
        customer_id: packet.snapshot.customer.id,
        role: "user",
        content: packet.userPrompt,
        mentioned_product_ids: packet.snapshot.products.map((p) => p.id),
      },
      {
        id: r.messageId,
        conversation_id: r.conversationId,
        customer_id: packet.snapshot.customer.id,
        role: "assistant",
        content: r.assistantResponse,
        route_run_id: r.runId,
      },
    ]);

    if (r.nodeTraces.length > 0) {
      await admin.from("route_nodes").insert(
        r.nodeTraces.map((t) => ({
          route_run_id: r.runId,
          node_key: t.nodeKey,
          node_type: t.nodeType,
          label: t.label,
          stage_order: t.stageOrder,
          parallel_group: t.parallelGroup,
          depends_on: t.dependsOn,
          model_id: t.modelId,
          provider_used: t.providerUsed,
          status: t.status,
          input_summary: t.inputSummary,
          output_summary: t.outputSummary,
          input_tokens: t.inputTokens,
          output_tokens: t.outputTokens,
          cached_tokens: t.cachedTokens,
          cost_usd: t.costUsd,
          latency_ms: t.latencyMs,
        }))
      );
    }

    await admin.from("model_evaluations").insert({
      route_run_id: r.runId,
      eval_scope: "live_run",
      tech_correctness_passed: r.evaluation.techCorrectnessPassed,
      tech_correctness_score: r.evaluation.techCorrectnessScore,
      tech_violations: r.evaluation.techViolations,
      conv_quality_score: r.evaluation.convQualityScore,
      grounding_probability: r.evaluation.groundingProbability,
      hallucination_risk: r.evaluation.hallucinationRisk,
      completeness_score: r.evaluation.completenessScore,
      evaluator_model: r.evaluation.evaluatorModel,
      evaluator_cost_usd: r.evaluation.evaluatorCostUsd,
    });

    await admin.from("feedback_events").insert({
      route_run_id: r.runId,
      conversation_id: r.conversationId,
      customer_id: packet.snapshot.customer.id,
      rating: null,
      resolved: null,
      reopened: false,
      escalated_to_human: r.humanHandoffTriggered,
    });

    if (r.cacheHit && r.decision.cacheMatch) {
      await admin.rpc("increment_semantic_cache_hit", {
        cache_id: r.decision.cacheMatch.id,
        saved_usd: r.savings.costSavedUsd,
      });
    }

    if (r.humanHandoffTriggered && r.handoffPacket) {
      await admin.from("support_cases").insert({
        case_number: `CASE-${Date.now().toString().slice(-4)}`,
        customer_id: packet.snapshot.customer.id,
        order_id: packet.snapshot.orders[0]?.id || null,
        conversation_id: r.conversationId,
        status: "escalated_pending_human",
        priority: "critical",
        complaint_count: Math.max(1, packet.snapshot.signals.repeatComplaintCount),
        subject: `Auto-escalated: ${packet.userPrompt.slice(0, 80)}`,
        escalation_reason: "High-risk logistics conflict / repeat complaint threshold exceeded.",
        handoff_packet: r.handoffPacket,
      });
    }
  } catch {
    // Persistence error never breaks user response
  }
}

function buildDeterministicInteractivePrompt(packet: ContextPacket): string {
  const { customer, orders, products, signals } = packet.snapshot;
  if (signals.needsOrderClarification) {
    return `Hi **${customer.name.split(" ")[0]}**, you have **${orders.length} orders** on your account. Which order are you asking about?\n\nClick an option below to inspect its live carrier tracking, any issues/disputes, and past conversation history:`;
  }
  return `Sure **${customer.name.split(" ")[0]}** — choose any product below (${products.length} loaded) to inspect verified specs, stock, and any past conversations about it:`;
}

function formatFriendlyOrderBadge(orderStatus: string, hasConflict: boolean): {
  badge: string;
  tone: "emerald" | "amber" | "rose" | "blue";
} {
  if (hasConflict || orderStatus.includes("exception") || orderStatus.includes("disputed")) {
    return { badge: "Issue / Dispute", tone: "rose" };
  }
  if (orderStatus.includes("delayed") || orderStatus.includes("hold")) {
    return { badge: "Hold / Delayed", tone: "amber" };
  }
  if (orderStatus === "delivered") {
    return { badge: "Delivered", tone: "emerald" };
  }
  return { badge: orderStatus.replace(/_/g, " "), tone: "blue" };
}

function buildInteractiveOptions(
  packet: ContextPacket,
  decision: DecisionResult
): InteractiveOption[] | undefined {
  const { signals, orders, products } = packet.snapshot;

  if (signals.needsOrderClarification && orders.length > 0) {
    return orders.slice(0, 6).map((o) => {
      const prod = products.find((p) => p.id === o.product_id);
      const { badge, tone } = formatFriendlyOrderBadge(o.order_status, o.has_logistics_conflict);
      return {
        id: `ord-${o.order_number}`,
        kind: "order",
        label: `#${o.order_number} · ${prod?.name || "Hardware Order"}`,
        subtitle: `${o.carrier_name} (${o.carrier_status.replace(/_/g, " ")}) · $${o.total_usd}`,
        badge,
        badgeTone: tone,
        promptToSend: `Tell me about Order #${o.order_number}${
          prod ? ` (${prod.name})` : ""
        } including live tracking status and any past conversation history`,
      };
    });
  }

  if (
    signals.needsProductClarification ||
    ((decision.taskType === "product_comparison" ||
      decision.taskType === "multi_product_recommendation") &&
      products.length >= 2)
  ) {
    return products.slice(0, 5).map((p) => ({
      id: `prod-${p.slug}`,
      kind: "product",
      label: `${p.name} ($${p.base_price_usd}+)`,
      subtitle: `${p.brand} · ${p.category} · Check specs & past conversations`,
      badge: `${p.rating_avg.toFixed(1)}★`,
      badgeTone: "blue" as const,
      promptToSend: `Tell me full specs, stock, and any past conversations about /${p.name}`,
    }));
  }

  return undefined;
}
