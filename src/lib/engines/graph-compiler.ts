import {
  ALLOWED_NODE_TYPES,
  type AllowedNodeType,
  type ContextPacket,
  type DecisionResult,
  type ExecutionGraphPlan,
  type GraphNodeSpec,
  type ModelConfig,
} from "@/lib/types";

const ALLOWED_SET = new Set<string>(ALLOWED_NODE_TYPES);

/**
 * Validates that every node in a compiled execution graph belongs to the
 * strict vetted operational whitelist. Never allows arbitrary LLM-generated ops.
 */
export function validateExecutionGraphPlan(plan: ExecutionGraphPlan): ExecutionGraphPlan {
  const keys = new Set<string>();
  for (const node of plan.nodes) {
    if (!ALLOWED_SET.has(node.type as AllowedNodeType)) {
      throw new Error(`Unauthorized execution graph node type rejected: ${node.type}`);
    }
    if (keys.has(node.key)) {
      throw new Error(`Duplicate execution graph node key: ${node.key}`);
    }
    keys.add(node.key);
  }
  for (const node of plan.nodes) {
    for (const dep of node.dependsOn) {
      if (!keys.has(dep)) {
        throw new Error(`Graph node "${node.key}" depends on unknown node "${dep}"`);
      }
    }
  }
  return plan;
}

/**
 * Engine 03A: Dynamic AI Workflow Compiler (v2.1 Cost-Optimal Single-Pass)
 * Eliminates wasteful double-LLM polish hops: selects the exact right-sized model
 * and shortest valid DAG for the customer context.
 */
export function compileExecutionGraph(
  packet: ContextPacket,
  decision: DecisionResult,
  config: ModelConfig
): ExecutionGraphPlan {
  const { signals } = packet.snapshot;

  // Scenario 0: Semantic Cache Hit -> 1-node immediate return ($0)
  if (decision.routingTier === "semantic_cache" && decision.cacheMatch) {
    return validateExecutionGraphPlan({
      planName: "Semantic Cache Fast-Return",
      rationale: "Exact snapshot + semantic similarity match >= threshold; zero LLM tokens spent.",
      expectedMaxCostUsd: 0,
      nodes: [
        {
          key: "cache_hit",
          type: "CACHE_CHECK",
          label: "Semantic Cache Hit ($0)",
          stageOrder: 1,
          parallelGroup: null,
          dependsOn: [],
          modelId: "pgvector_cache",
          purpose: "Return verified cached response for identical catalog snapshot.",
        },
      ],
    });
  }

  // Scenario C: Complex Unresolved Order / Logistics Conflict / Repeat Complaint
  if (
    decision.taskType === "order_escalation" ||
    signals.hasLogisticsConflict ||
    signals.repeatComplaintCount >= 3
  ) {
    const nodes: GraphNodeSpec[] = [
      {
        key: "decision_gate",
        type: "DECISION_ROUTER",
        label: `Guardrail (${decision.decisionModelUsed})`,
        stageOrder: 1,
        parallelGroup: null,
        dependsOn: [],
        modelId: decision.decisionModelUsed,
        purpose: "Confirm repeat complaint & high-value logistics escalation risk.",
      },
      {
        key: "fetch_memory",
        type: "FETCH_CUSTOMER_MEMORY",
        label: "Load Customer Events & Facts",
        stageOrder: 2,
        parallelGroup: "stage2_parallel",
        dependsOn: ["decision_gate"],
        modelId: null,
        purpose: "Retrieve immutable complaint logs and derived memory.",
      },
      {
        key: "fetch_orders",
        type: "FETCH_ORDER_LOGISTICS",
        label: "Fetch Live Order & Carrier Status",
        stageOrder: 2,
        parallelGroup: "stage2_parallel",
        dependsOn: ["decision_gate"],
        modelId: null,
        purpose: "Compare warehouse dispatch vs carrier exception feeds.",
      },
      {
        key: "fetch_policy",
        type: "FETCH_POLICY_RULES",
        label: "Load SLA & Refund Policy",
        stageOrder: 2,
        parallelGroup: "stage2_parallel",
        dependsOn: ["decision_gate"],
        modelId: null,
        purpose: "Fetch damaged-parcel SLA and 30-day return policy rules.",
      },
      {
        key: "deep_reason",
        type: "LLM_REASONING",
        label: `Escalation Analysis (${config.escalation_model.split("/")[1]})`,
        stageOrder: 3,
        parallelGroup: null,
        dependsOn: ["fetch_memory", "fetch_orders", "fetch_policy"],
        modelId: config.escalation_model,
        maxTokens: config.max_tokens_complex,
        reasoningEffort: "high",
        purpose: "Reconcile logistics conflict and draft policy-compliant resolution.",
      },
      {
        key: "verify",
        type: "EVIDENCE_VERIFIER",
        label: "3-Evaluator Verification Gate",
        stageOrder: 4,
        parallelGroup: null,
        dependsOn: ["deep_reason"],
        modelId: config.router_model,
        purpose: "Verify order numbers, carrier conflict acknowledgment, and policy compliance.",
      },
      {
        key: "handoff",
        type: "HUMAN_HANDOFF",
        label: "Priority Human Supervisor Packet",
        stageOrder: 5,
        parallelGroup: null,
        dependsOn: ["verify"],
        modelId: null,
        purpose: "Attach structured escalation dossier to support_cases queue.",
      },
    ];

    return validateExecutionGraphPlan({
      planName: "High-Risk Escalation & Logistics Reconciliation DAG",
      rationale:
        "Parallel retrieval of immutable customer events, live warehouse/carrier status, and SLA policy -> DeepSeek V4.1 reasoning -> Evidence verification -> Human handoff packet.",
      expectedMaxCostUsd: config.max_cost_per_request_usd,
      nodes,
    });
  }

  // Scenario A: Simple Product Lookup / Policy / Clean Order Status (Shortest 3-Node Graph)
  if (
    decision.complexityLevel === "low" &&
    !decision.needsSemanticRetrieval &&
    !signals.hasImageAttachment &&
    !signals.hasCreatorMemory
  ) {
    const lookupNode: GraphNodeSpec =
      decision.taskType === "order_status"
        ? {
            key: "order_lookup",
            type: "FETCH_ORDER_LOGISTICS",
            label: "SQL Order & Tracking Lookup",
            stageOrder: 1,
            parallelGroup: null,
            dependsOn: [],
            modelId: null,
            purpose: "Fetch authoritative tracking state from orders table.",
          }
        : decision.taskType === "refund_policy"
          ? {
              key: "policy_lookup",
              type: "FETCH_POLICY_RULES",
              label: "SQL Policy & Product Lookup",
              stageOrder: 1,
              parallelGroup: null,
              dependsOn: [],
              modelId: null,
              purpose: "Load 30-day return window and SKU warranty tags.",
            }
          : {
              key: "sql_lookup",
              type: "SQL_PRODUCT_LOOKUP",
              label: "SQL Product & Variant Lookup",
              stageOrder: 1,
              parallelGroup: null,
              dependsOn: [],
              modelId: null,
              purpose: "Fetch exact authoritative SKU specs, RAM, and stock.",
            };

    const nodes: GraphNodeSpec[] = [
      lookupNode,
      {
        key: "synth",
        type: "LLM_SYNTHESIZE",
        label: `Concise Synthesis (${config.default_model.split("/")[1]})`,
        stageOrder: 2,
        parallelGroup: null,
        dependsOn: [lookupNode.key],
        modelId: config.default_model,
        maxTokens: config.max_tokens_simple,
        reasoningEffort: "low",
        purpose: "Generate concise, grounded answer via cheapest OpenRouter provider.",
      },
      {
        key: "verify",
        type: "EVIDENCE_VERIFIER",
        label: "Deterministic Spec Verifier ($0)",
        stageOrder: 3,
        parallelGroup: null,
        dependsOn: ["synth"],
        modelId: "deterministic",
        purpose: "Validate numeric specs and pricing against SQL truth at $0.",
      },
    ];

    return validateExecutionGraphPlan({
      planName: "Minimal Fast-Path DAG",
      rationale:
        "Clean context & low complexity: bypassed vector search and reasoning, using SQL lookup + price-sorted GLM 5.3 Flash + deterministic verifier.",
      expectedMaxCostUsd: 0.0004,
      nodes,
    });
  }

  // Multimodal Inspection DAG
  if (signals.hasImageAttachment || decision.taskType === "multimodal_inspection") {
    return validateExecutionGraphPlan({
      planName: "Multimodal Visual Inspection DAG",
      rationale:
        "Image input detected: routes directly to vision-capable Qwen3.7 Flash with policy + product evidence verification.",
      expectedMaxCostUsd: config.max_cost_per_request_usd,
      nodes: [
        {
          key: "decision_gate",
          type: "DECISION_ROUTER",
          label: `Vision Router (${decision.decisionModelUsed})`,
          stageOrder: 1,
          parallelGroup: null,
          dependsOn: [],
          modelId: decision.decisionModelUsed,
          purpose: "Confirm multimodal warranty/product analysis intent.",
        },
        {
          key: "sql_lookup",
          type: "SQL_PRODUCT_LOOKUP",
          label: "SQL Product Specs",
          stageOrder: 2,
          parallelGroup: "stage2_parallel",
          dependsOn: ["decision_gate"],
          modelId: null,
          purpose: "Retrieve product specs.",
        },
        {
          key: "fetch_policy",
          type: "FETCH_POLICY_RULES",
          label: "Warranty & Return Rules",
          stageOrder: 2,
          parallelGroup: "stage2_parallel",
          dependsOn: ["decision_gate"],
          modelId: null,
          purpose: "Check return vs physical damage warranty coverage.",
        },
        {
          key: "vision_reason",
          type: "LLM_REASONING",
          label: `Multimodal Vision (${config.vision_model.split("/")[1]})`,
          stageOrder: 3,
          parallelGroup: null,
          dependsOn: ["sql_lookup", "fetch_policy"],
          modelId: config.vision_model,
          maxTokens: config.max_tokens_complex,
          reasoningEffort: "medium",
          purpose: "Inspect attached image against warranty & product records.",
        },
        {
          key: "verify",
          type: "EVIDENCE_VERIFIER",
          label: "3-Evaluator Verification Gate",
          stageOrder: 4,
          parallelGroup: null,
          dependsOn: ["vision_reason"],
          modelId: config.router_model,
          purpose: "Verify claims against retrieved policy evidence.",
        },
      ],
    });
  }

  // Scenario B: Single-Pass Cost-Optimal Compatibility, Comparison, or Bundle DAG (7 nodes, no redundant 2nd LLM)
  const isComparison =
    decision.taskType === "product_comparison" || signals.mentionedProductCount >= 2;
  const stage2Deps = ["sql_lookup", "vec_search", "fetch_memory"];
  const selectedReasoner =
    decision.taskType === "multi_product_recommendation"
      ? config.escalation_model
      : config.reasoning_model;

  const nodes: GraphNodeSpec[] = [
    {
      key: "decision_gate",
      type: "DECISION_ROUTER",
      label: `System-One Router (${decision.decisionModelUsed})`,
      stageOrder: 1,
      parallelGroup: null,
      dependsOn: [],
      modelId: decision.decisionModelUsed,
      purpose: "Calibrate task complexity and retrieval needs.",
    },
    {
      key: "sql_lookup",
      type: "SQL_PRODUCT_LOOKUP",
      label: "SQL Product & Variant Specs",
      stageOrder: 2,
      parallelGroup: "stage2_parallel",
      dependsOn: ["decision_gate"],
      modelId: null,
      purpose: "Fetch exact GPU, RAM, pricing, and stock variants.",
    },
    {
      key: "vec_search",
      type: "VECTOR_PRODUCT_SEARCH",
      label: "pgvector Compatibility & Reviews",
      stageOrder: 2,
      parallelGroup: "stage2_parallel",
      dependsOn: ["decision_gate"],
      modelId: config.embedding_model,
      purpose: "Retrieve compatibility notes and review summaries.",
    },
    {
      key: "fetch_memory",
      type: "FETCH_CUSTOMER_MEMORY",
      label: "Customer Derived Facts & Budget",
      stageOrder: 2,
      parallelGroup: "stage2_parallel",
      dependsOn: ["decision_gate"],
      modelId: null,
      purpose: "Load creator workload, GPU preference, and budget memory.",
    },
  ];

  if (isComparison) {
    nodes.push({
      key: "parallel_analysis",
      type: "PARALLEL_PRODUCT_ANALYSIS",
      label: "Parallel SKU Spec Alignment",
      stageOrder: 3,
      parallelGroup: null,
      dependsOn: stage2Deps,
      modelId: null,
      purpose: "Align competing variants side by side before reasoning.",
    });
  } else {
    nodes.push({
      key: "rerank",
      type: "RERANK_EVIDENCE",
      label: `Evidence Rerank (${config.rerank_model.split("/")[1]})`,
      stageOrder: 3,
      parallelGroup: null,
      dependsOn: stage2Deps,
      modelId: config.rerank_model,
      purpose: "Score and compress top evidence snippets to cut input tokens.",
    });
  }

  const stage3Key = isComparison ? "parallel_analysis" : "rerank";

  nodes.push(
    {
      key: "reason",
      type: "LLM_REASONING",
      label: `Single-Pass Synthesis (${selectedReasoner.split("/")[1]})`,
      stageOrder: 4,
      parallelGroup: null,
      dependsOn: [stage3Key],
      modelId: selectedReasoner,
      maxTokens: config.max_tokens_complex,
      reasoningEffort: decision.reasoningEffort,
      purpose: "Single-pass grounded technical reasoning & customer response (no wasted 2nd LLM hop).",
    },
    {
      key: "verify",
      type: "EVIDENCE_VERIFIER",
      label: "3-Evaluator Verification Gate",
      stageOrder: 5,
      parallelGroup: null,
      dependsOn: ["reason"],
      modelId: config.router_model,
      purpose: "Run deterministic spec check + Decisions API grounding verifier.",
    }
  );

  return validateExecutionGraphPlan({
    planName: isComparison
      ? "Parallel Multi-Product Comparison DAG"
      : "Context-Aware Compatibility & Memory DAG",
    rationale:
      "Parallel product + pgvector + memory retrieval -> evidence compression -> single-pass reasoning synthesis -> 3-Evaluator gate.",
    expectedMaxCostUsd: config.max_cost_per_request_usd,
    nodes,
  });
}
