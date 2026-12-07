export const ALLOWED_NODE_TYPES = [
  "CACHE_CHECK",
  "DECISION_ROUTER",
  "SQL_PRODUCT_LOOKUP",
  "VECTOR_PRODUCT_SEARCH",
  "RERANK_EVIDENCE",
  "FETCH_CUSTOMER_MEMORY",
  "FETCH_ORDER_LOGISTICS",
  "FETCH_POLICY_RULES",
  "PARALLEL_PRODUCT_ANALYSIS",
  "LLM_SYNTHESIZE",
  "LLM_REASONING",
  "EVIDENCE_VERIFIER",
  "ESCALATE_RETRY",
  "HUMAN_HANDOFF",
] as const;

export type AllowedNodeType = (typeof ALLOWED_NODE_TYPES)[number];

export type TaskType =
  | "product_spec_lookup"
  | "compatibility_assessment"
  | "product_comparison"
  | "order_status"
  | "order_escalation"
  | "refund_policy"
  | "multimodal_inspection"
  | "multi_product_recommendation";

export type ComplexityLevel = "low" | "medium" | "high";

export type RoutingTier =
  | "semantic_cache"
  | "deterministic_rule"
  | "decisions_api"
  | "qwen_fallback";

export type ExecutionMode = "live" | "simulated_fallback";

export interface ModelConfig {
  router_model: string;
  fallback_router_model: string;
  default_model: string;
  reasoning_model: string;
  vision_model: string;
  escalation_model: string;
  embedding_model: string;
  rerank_model: string;
  provider_sort: "price" | "latency" | "throughput";
  reasoning_effort: "low" | "medium" | "high";
  max_tokens_simple: number;
  max_tokens_complex: number;
  max_cost_per_request_usd: number;
  decision_confidence_threshold: number;
  grounding_threshold: number;
  semantic_cache_enabled: boolean;
  semantic_cache_threshold: number;
  speculative_escalation_enabled: boolean;
}

export const DEFAULT_MODEL_CONFIG: ModelConfig = {
  router_model: "liquid/d1.2",
  fallback_router_model: "qwen/qwen3.7-flash",
  default_model: "z-ai/glm-5.3-flash",
  reasoning_model: "qwen/qwen3.7-flash",
  vision_model: "qwen/qwen3.7-flash",
  escalation_model: "deepseek/deepseek-v4.1-flash-1017",
  embedding_model: "qwen/qwen3-embedding-8b",
  rerank_model: "mongodb/rerank-3-lite",
  provider_sort: "price",
  reasoning_effort: "medium",
  max_tokens_simple: 250,
  max_tokens_complex: 950,
  max_cost_per_request_usd: 0.01,
  decision_confidence_threshold: 0.72,
  grounding_threshold: 0.75,
  semantic_cache_enabled: true,
  semantic_cache_threshold: 0.94,
  speculative_escalation_enabled: true,
};

export interface ProductVariantRecord {
  id: string;
  product_id: string;
  sku: string;
  variant_name: string;
  price_usd: number;
  stock_qty: number;
  specs: Record<string, unknown>;
}

export interface ProductRecord {
  id: string;
  slug: string;
  name: string;
  brand: string;
  category: string;
  description: string;
  base_price_usd: number;
  specs: Record<string, unknown>;
  compatibility_notes: Record<string, unknown>;
  review_summary: string;
  rating_avg: number;
  review_count: number;
  policy_tags: string[];
  data_version: number;
  variants: ProductVariantRecord[];
}

export interface CustomerRecord {
  id: string;
  external_key: string;
  name: string;
  email: string;
  tier: string;
  preferences: Record<string, unknown>;
}

export interface CustomerEventRecord {
  id: string;
  customer_id: string;
  event_type: string;
  source: string;
  payload: Record<string, unknown>;
  severity: string;
  occurred_at: string;
}

export interface CustomerFactRecord {
  id: string;
  customer_id: string;
  fact_key: string;
  fact_value: string;
  confidence: number;
  source_event_id?: string | null;
  is_active: boolean;
}

export interface OrderRecord {
  id: string;
  order_number: string;
  customer_id: string;
  product_id: string;
  variant_id?: string | null;
  total_usd: number;
  order_status: string;
  warehouse_status: string;
  carrier_name: string;
  carrier_status: string;
  tracking_number: string;
  has_logistics_conflict: boolean;
  promised_delivery_date: string | null;
  ordered_at: string;
}

export interface SupportCaseRecord {
  id: string;
  case_number: string;
  customer_id: string;
  order_id?: string | null;
  status: string;
  priority: string;
  reopen_count: number;
  complaint_count: number;
  subject: string;
  escalation_reason?: string | null;
  handoff_packet?: Record<string, unknown> | null;
}

export interface HistoricalMessageItem {
  id: string;
  conversationId: string;
  conversationTitle: string;
  conversationStatus: string;
  customerId: string;
  customerName?: string;
  role: "user" | "assistant" | "system";
  content: string;
  mentionedProductIds: string[];
  createdAt: string;
}

export interface InteractiveOption {
  id: string;
  kind: "order" | "product" | "conversation";
  label: string;
  subtitle: string;
  badge?: string;
  badgeTone?: "emerald" | "amber" | "rose" | "blue";
  promptToSend: string;
}

export interface CartContextItem {
  productId: string;
  productName: string;
  variantName: string;
  sku?: string;
  priceUsd: number;
  quantity: number;
}

export interface ContextSignals {
  mentionedProductCount: number;
  explicitOrderNumbers: string[];
  hasImageAttachment: boolean;
  repeatComplaintCount: number;
  reopenCount: number;
  hasLogisticsConflict: boolean;
  highValueOrder: boolean;
  hasCreatorMemory: boolean;
  profileRelevant?: boolean;
  mentionsCart?: boolean;
  needsOrderClarification?: boolean;
  needsProductClarification?: boolean;
  isCacheableQuery: boolean;
  mentionsOrderOrComplaint: boolean;
}

export interface FrozenContextSnapshot {
  snapshotVersion: number;
  customer: CustomerRecord;
  products: ProductRecord[];
  orders: OrderRecord[];
  supportCases: SupportCaseRecord[];
  rawEvents: CustomerEventRecord[];
  derivedFacts: CustomerFactRecord[];
  signals: ContextSignals;
  policyWindowDays: number;
  capturedAt: string;
}

export interface ContextPacket {
  userPrompt: string;
  imageBase64?: string | null;
  cartItems?: CartContextItem[];
  historicalMessages?: HistoricalMessageItem[];
  visualDescription?: string;
  visualCacheHit?: boolean;
  visionCostUsd?: number;
  snapshot: FrozenContextSnapshot;
  snapshotHash: string;
  trimmedProductContext: string;
  trimmedMemoryContext: string;
  trimmedOrderContext: string;
  estimatedFullContextTokens: number;
  trimmedContextTokens: number;
}

export interface DecisionResult {
  routingTier: RoutingTier;
  decisionModelUsed: string;
  taskType: TaskType;
  complexityLevel: ComplexityLevel;
  complexityScore: number;
  confidence: number;
  probabilities: Record<string, number>;
  needsSemanticRetrieval: boolean;
  needsOrderHistory: boolean;
  needsCustomerMemory: boolean;
  escalationRisk: number;
  primaryModel: string;
  synthesisModel: string;
  reasoningEffort: "low" | "medium" | "high";
  maxTokens: number;
  explanation: string;
  routingOverheadMs: number;
  routingCostUsd: number;
  routingInputTokens: number;
  cacheMatch?: {
    id: string;
    cachedResponse: string;
    sourceModel: string;
    similarity: number;
  };
}

export interface GraphNodeSpec {
  key: string;
  type: AllowedNodeType;
  label: string;
  stageOrder: number;
  parallelGroup: string | null;
  dependsOn: string[];
  modelId: string | null;
  maxTokens?: number;
  reasoningEffort?: "low" | "medium" | "high";
  purpose: string;
}

export interface ExecutionGraphPlan {
  planName: string;
  nodes: GraphNodeSpec[];
  expectedMaxCostUsd: number;
  rationale: string;
}

export interface NodeExecutionTrace {
  nodeKey: string;
  nodeType: AllowedNodeType;
  label: string;
  stageOrder: number;
  parallelGroup: string | null;
  dependsOn: string[];
  modelId: string | null;
  providerUsed: string | null;
  status: "completed" | "skipped" | "failed" | "escalated";
  inputSummary: Record<string, unknown>;
  outputSummary: Record<string, unknown>;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
  latencyMs: number;
}

export interface TechnicalViolation {
  code: string;
  severity: "warning" | "critical";
  message: string;
}

export interface EvaluationReport {
  techCorrectnessPassed: boolean;
  techCorrectnessScore: number;
  techViolations: TechnicalViolation[];
  convQualityScore: number;
  groundingProbability: number;
  hallucinationRisk: number;
  completenessScore: number;
  evaluatorModel: string;
  evaluatorCostUsd: number;
  evaluatorLatencyMs: number;
  shouldEscalate: boolean;
  escalationReason: string | null;
}

export interface SavingsBreakdown {
  baselinePremiumCostUsd: number;
  actualCostUsd: number;
  costSavedUsd: number;
  savingsPct: number;
  cacheSavingsUsd: number;
  providerArbitrageSavingsUsd: number;
  modelTierSavingsUsd: number;
  contextTrimmingSavingsUsd: number;
}

export interface RouteRunResult {
  runId: string;
  conversationId: string;
  messageId: string;
  customerId: string;
  configVersionId: string | null;
  executionMode: ExecutionMode;
  userPrompt: string;
  assistantResponse: string;
  decision: DecisionResult;
  graphPlan: ExecutionGraphPlan;
  nodeTraces: NodeExecutionTrace[];
  evaluation: EvaluationReport;
  savings: SavingsBreakdown;
  finalModelUsed: string;
  wasEscalated: boolean;
  escalationReason: string | null;
  cacheHit: boolean;
  humanHandoffTriggered: boolean;
  handoffPacket?: Record<string, unknown> | null;
  interactiveOptions?: InteractiveOption[];
  snapshotHash: string;
  frozenSnapshot: FrozenContextSnapshot;
  totalLatencyMs: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
  createdAt: string;
}

export interface ReplayCandidateResult {
  id: string;
  sourceRouteRunId: string;
  batchId: string;
  candidateModel: string;
  candidateStrategy: string;
  snapshotHash: string;
  replayOutput: string;
  totalCostUsd: number;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  techCorrectnessPassed: boolean;
  techCorrectnessScore: number;
  convQualityScore: number;
  costDeltaUsd: number;
  qualityDelta: number;
  latencyDeltaMs: number;
  isParetoImprovement: boolean;
  offlineCaveatNote: string;
}

export interface StrategyScorecardRow {
  strategy:
    | "premium_everywhere"
    | "cheapest_everywhere"
    | "simple_router"
    | "context_aware_router"
    | "neuroroute_full";
  label: string;
  correctness_pct: number;
  resolution_pct: number;
  avg_cost_usd: number;
  cpcrt_usd: number;
  p50_latency_ms: number;
  p95_latency_ms: number;
  routing_overhead_pct: number;
  hallucination_rate_pct: number;
  reliability_pct: number;
}

export interface DecisionShootoutRow {
  model: string;
  routing_accuracy_pct: number;
  calibration_ece: number;
  p50_latency_ms: number;
  cost_per_1k_routes_usd: number;
}
