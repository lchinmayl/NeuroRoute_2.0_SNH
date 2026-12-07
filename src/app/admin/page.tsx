"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  Coins,
  Cpu,
  Eye,
  FlaskConical,
  GripVertical,
  KeyRound,
  Layers,
  Lightbulb,
  Maximize2,
  MessageSquareText,
  Minimize2,
  Package,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ExecutionDagViewer } from "@/components/ExecutionDagViewer";
import { RichText } from "@/components/RichText";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import type {
  DecisionShootoutRow,
  ExecutionGraphPlan,
  ModelConfig,
  NodeExecutionTrace,
  RouteRunResult,
  StrategyScorecardRow,
} from "@/lib/types";

type AdminSection = "overview" | "customers" | "savings" | "suggestions" | "settings";

interface AdminCustomerBundle {
  id: string;
  external_key: string;
  name: string;
  email: string;
  tier: string;
  preferences: Record<string, unknown>;
  orders: Array<{
    id: string;
    order_number: string;
    product_name: string;
    variant_name: string | null;
    sku: string | null;
    total_usd: number;
    order_status: string;
    warehouse_status: string;
    carrier_name: string;
    carrier_status: string;
    tracking_number: string;
    has_logistics_conflict: boolean;
    promised_delivery_date: string | null;
    ordered_at: string;
  }>;
  support_cases: Array<{
    id: string;
    case_number: string;
    order_id?: string | null;
    status: string;
    priority: string;
    complaint_count: number;
    reopen_count: number;
    subject: string;
    escalation_reason?: string | null;
    created_at: string;
  }>;
  derived_facts: Array<{
    id: string;
    fact_key: string;
    fact_value: string;
    confidence: number;
    is_active: boolean;
    created_at?: string;
  }>;
  events: Array<{
    id: string;
    event_type: string;
    source: string;
    severity: string;
    payload: Record<string, unknown>;
    occurred_at: string;
  }>;
  conversations: Array<{
    id: string;
    title: string;
    status: string;
    created_at: string;
    updated_at: string;
    messages: Array<{
      id: string;
      role: string;
      content: string;
      route_run_id?: string | null;
      mentioned_products?: string[];
      created_at: string;
    }>;
  }>;
  recent_runs: Array<{
    id: string;
    user_prompt: string;
    assistant_response: string;
    task_type: string;
    routing_tier: string;
    final_model_used: string;
    total_cost_usd: number;
    savings_pct: number;
    cache_hit: boolean;
    human_handoff_triggered: boolean;
    frozen_context_snapshot?: {
      orders?: Array<{ order_number: string; order_status: string; has_logistics_conflict: boolean }>;
      products?: Array<{ name: string }>;
      derivedFacts?: Array<{ fact_key: string; fact_value: string }>;
    };
    created_at: string;
  }>;
}

interface AdminOverviewData {
  mode: string;
  activeConfig: {
    versionId: string | null;
    versionNumber: number;
    label: string;
    config: ModelConfig;
  };
  models: Array<Record<string, unknown>>;
  configVersions: Array<Record<string, unknown>>;
  runs: Array<Record<string, unknown>>;
  evaluations: Array<Record<string, unknown>>;
  replays: Array<Record<string, unknown>>;
  recommendations: Array<Record<string, unknown>>;
  cases: Array<Record<string, unknown>>;
  benchmarks: Array<Record<string, unknown>>;
  semanticCacheCount?: number;
  kpis: {
    totalRuns: number;
    totalActualCostUsd: number;
    totalBaselineCostUsd: number;
    totalSavedUsd: number;
    avgSavingsPct: number;
    cpcrtUsd: number;
    avgRoutingOverheadPct: number;
    techCorrectnessPct: number;
    cacheHitRatePct: number;
    escalationRatePct: number;
  };
  outcomes: {
    totalRunsTracked: number;
    answeredCount: number;
    pendingSurveyCount: number;
    avgRating: number | null;
    measuredResolutionRatePct: number | null;
    reopenRatePct: number;
  };
}

interface HallucinationTestResult {
  hallucinatedDraft: string;
  initialEval: {
    techCorrectnessPassed: boolean;
    techCorrectnessScore: number;
    techViolations: Array<{ code: string; severity: string; message: string }>;
  };
  correctedResponse: string;
  verifiedEval: { techCorrectnessScore: number };
  escalationModelUsed: string;
}

interface DemoComparisonItem {
  personaTitle: string;
  contextHighlight?: string;
  customerKey: string;
  run: RouteRunResult;
}

function friendlyTierLabel(run: Record<string, unknown>): {
  label: string;
  pill: string;
} {
  if (run.cache_hit || run.routing_tier === "semantic_cache") {
    return {
      label: "Instant Cache ($0)",
      pill: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    };
  }
  if (run.human_handoff_triggered || run.task_type === "order_escalation") {
    return {
      label: "Priority Escalation",
      pill: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    };
  }
  const model = String(run.final_model_used || "");
  if (model.includes("qwen") || model.includes("deepseek")) {
    return {
      label: "Smart Reasoning",
      pill: "bg-violet-500/15 text-violet-300 border-violet-500/30",
    };
  }
  return {
    label: "Fast Budget AI",
    pill: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
  };
}

function friendlyModelName(modelId: string): string {
  if (modelId === "semantic_cache") return "Instant Cache";
  if (modelId.includes("glm-5.3")) return "GLM 5.3 Flash (Fast & Cheap)";
  if (modelId.includes("qwen3.7")) return "Qwen 3.7 Flash (Smart Reasoning)";
  if (modelId.includes("deepseek")) return "DeepSeek V4.1 (Complex Issues)";
  if (modelId.includes("gemma-4")) return "Gemma 4 26B";
  if (modelId.includes("claude-sonnet")) return "Claude Sonnet 5.5 (Expensive Baseline)";
  return modelId;
}

export default function SimpleAdminDashboard() {
  const [section, setSection] = useState<AdminSection>("overview");
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Progressive Disclosure Drawers / Accordions (Hidden until user clicks!)
  const [workflowDrawerRunId, setWorkflowDrawerRunId] = useState<string | null>(null);
  const [workflowDetail, setWorkflowDetail] = useState<{
    run: Record<string, unknown>;
    nodes: Array<Record<string, unknown>>;
  } | null>(null);
  const [showRawSnapshot, setShowRawSnapshot] = useState(false);
  const [drawerFullScreen, setDrawerFullScreen] = useState(false);
  const [drawerWidthPx, setDrawerWidthPx] = useState<number>(880);
  const [isDraggingDrawer, setIsDraggingDrawer] = useState(false);

  // Customer & Conversation History Inspector
  const [customerBundles, setCustomerBundles] = useState<AdminCustomerBundle[]>([]);
  const [selectedCustKey, setSelectedCustKey] = useState<string>("maya-patel");
  const [custSearchQuery, setCustSearchQuery] = useState<string>("");

  const [showReplayLab, setShowReplayLab] = useState(false);
  const [showBenchmarks, setShowBenchmarks] = useState(false);
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);

  // Interactive controls
  const [replaySourceRunId, setReplaySourceRunId] = useState("");
  const [selectedReplayId, setSelectedReplayId] = useState<string | null>(null);
  const [benchmarkSize, setBenchmarkSize] = useState(120);
  const [hallucinationResult, setHallucinationResult] =
    useState<HallucinationTestResult | null>(null);

  // Config editor
  const [cfgDraft, setCfgDraft] = useState<Partial<ModelConfig>>({});

  // 3-Context Demo Modal (lives in Admin now so Customer UI stays clean!)
  const [demoModalOpen, setDemoModalOpen] = useState(false);
  const [demoPrompt, setDemoPrompt] = useState(
    "Tell me about the /ASUS ROG Strix G16 and my options."
  );
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoResults, setDemoResults] = useState<DemoComparisonItem[]>([]);
  const [demoShowGraphs, setDemoShowGraphs] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const fetchOverview = useCallback(async () => {
    try {
      const [ovRes, custRes] = await Promise.all([
        fetch("/api/admin/overview"),
        fetch("/api/admin/customers"),
      ]);
      const json: AdminOverviewData = await ovRes.json();
      setData(json);
      if (json.activeConfig?.config) setCfgDraft(json.activeConfig.config);
      if (json.runs?.length > 0) {
        setReplaySourceRunId((prev) => prev || String(json.runs[0].id));
      }
      if (custRes.ok) {
        const cJson = await custRes.json();
        if (Array.isArray(cJson.customers)) setCustomerBundles(cJson.customers);
      }
    } catch {
      // Handled gracefully
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isDraggingDrawer) return;
    const onMove = (e: MouseEvent) => {
      const nextWidth = Math.max(520, Math.min(window.innerWidth - 24, window.innerWidth - e.clientX));
      setDrawerWidthPx(nextWidth);
    };
    const onUp = () => setIsDraggingDrawer(false);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [isDraggingDrawer]);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  useEffect(() => {
    const sb = getSupabaseBrowser();
    if (!sb) return;
    const channel = sb
      .channel("neuroroute-simple-admin")
      .on("postgres_changes", { event: "*", schema: "public", table: "route_runs" }, () =>
        fetchOverview()
      )
      .subscribe();
    return () => {
      sb.removeChannel(channel);
    };
  }, [fetchOverview]);

  const openWorkflowDrawer = async (runId: string) => {
    setWorkflowDrawerRunId(runId);
    setShowRawSnapshot(false);
    try {
      const res = await fetch(`/api/admin/runs/${runId}`);
      if (res.ok) setWorkflowDetail(await res.json());
    } catch {
      // ignore
    }
  };

  const runThreeContextDemo = async (customPrompt?: string) => {
    setDemoModalOpen(true);
    setDemoLoading(true);
    try {
      const res = await fetch("/api/chat/demo-compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: customPrompt ?? demoPrompt }),
      });
      const json = await res.json();
      setDemoResults(json.comparisons || []);
      await fetchOverview();
    } catch {
      setDemoResults([]);
    } finally {
      setDemoLoading(false);
    }
  };

  const saveSettings = async () => {
    setBusyAction("save-config");
    try {
      const res = await fetch("/api/admin/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: "Updated Admin Settings",
          changeReason: "Saved from simple settings panel",
          configPatch: cfgDraft,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      showToast(`Settings saved as version v${json.version.version_number}.`);
      await fetchOverview();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not save settings");
    } finally {
      setBusyAction(null);
    }
  };

  const rollbackConfig = async (versionId: string) => {
    setBusyAction("rollback");
    try {
      const res = await fetch("/api/admin/config/rollback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      showToast(`Restored settings to version v${json.version.version_number}.`);
      await fetchOverview();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Rollback failed");
    } finally {
      setBusyAction(null);
    }
  };

  const syncModels = async () => {
    setBusyAction("sync");
    try {
      const res = await fetch("/api/admin/models/sync", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      showToast(`Refreshed live pricing for ${json.syncedCount} OpenRouter models.`);
      await fetchOverview();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setBusyAction(null);
    }
  };

  const triggerReplay = async () => {
    if (!replaySourceRunId) return;
    setBusyAction("replay");
    try {
      const res = await fetch("/api/admin/replays/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceRouteRunId: replaySourceRunId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      showToast(`Tested ${json.results?.length || 0} alternative AI models on the same question.`);
      await fetchOverview();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Test failed");
    } finally {
      setBusyAction(null);
    }
  };

  const triggerBenchmark = async () => {
    setBusyAction("benchmark");
    try {
      const res = await fetch("/api/admin/benchmarks/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ datasetSize: benchmarkSize }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      showToast(`Benchmark finished across ${benchmarkSize} test conversations.`);
      await fetchOverview();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Benchmark failed");
    } finally {
      setBusyAction(null);
    }
  };

  const runHallucinationTest = async () => {
    setBusyAction("hallucination");
    try {
      const res = await fetch("/api/admin/quality/simulate-hallucination", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setHallucinationResult(json);
      const count = Array.isArray(json.initialEval?.techViolations)
        ? json.initialEval.techViolations.length
        : 0;
      showToast(`Fact-checker caught ${count} wrong product claim(s) at $0 and auto-fixed them.`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Test failed");
    } finally {
      setBusyAction(null);
    }
  };

  const generateSuggestions = async () => {
    setBusyAction("gen-recs");
    try {
      const res = await fetch("/api/admin/recommendations/generate", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      showToast(`Found ${json.generatedCount} new optimization suggestion(s).`);
      await fetchOverview();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not generate suggestions");
    } finally {
      setBusyAction(null);
    }
  };

  const reviewSuggestion = async (id: string, action: "approve" | "reject") => {
    setBusyAction(id);
    try {
      const res = await fetch(`/api/admin/recommendations/${id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      showToast(
        action === "approve"
          ? `Approved! Activated new settings version v${json.newConfigVersion?.version_number || "new"}.`
          : "Suggestion dismissed."
      );
      await fetchOverview();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusyAction(null);
    }
  };

  const pendingRecCount = (data?.recommendations || []).filter((r) => r.status === "pending").length;

  const costSeries = useMemo(() => {
    return (data?.runs || [])
      .slice(0, 10)
      .reverse()
      .map((r, idx) => ({
        name: `Chat ${idx + 1}`,
        actual: Number((Number(r.total_cost_usd || 0) * 1000).toFixed(4)),
        baseline: Number((Number(r.baseline_premium_cost_usd || 0) * 1000).toFixed(4)),
      }));
  }, [data?.runs]);

  const leverSeries = useMemo(
    () => [
      { lever: "Smart Model Choice", pct: 64 },
      { lever: "Shorter Prompts", pct: 18 },
      { lever: "Cheapest Provider", pct: 11 },
      { lever: "Instant Cache", pct: 7 },
    ],
    []
  );

  const latestBenchmark = data?.benchmarks?.[0] as
    | {
        name?: string;
        summary_scorecard?: StrategyScorecardRow[];
        decision_shootout?: DecisionShootoutRow[];
      }
    | undefined;

  const drawerRunObj =
    workflowDetail?.run || data?.runs?.find((r) => String(r.id) === workflowDrawerRunId);

  const drawerTraces: NodeExecutionTrace[] = (workflowDetail?.nodes || []).map((n) => ({
    nodeKey: String(n.node_key),
    nodeType: String(n.node_type) as NodeExecutionTrace["nodeType"],
    label: String(n.label),
    stageOrder: Number(n.stage_order),
    parallelGroup: n.parallel_group ? String(n.parallel_group) : null,
    dependsOn: (n.depends_on as string[]) || [],
    modelId: n.model_id ? String(n.model_id) : null,
    providerUsed: n.provider_used ? String(n.provider_used) : null,
    status: String(n.status) as NodeExecutionTrace["status"],
    inputSummary: (n.input_summary as Record<string, unknown>) || {},
    outputSummary: (n.output_summary as Record<string, unknown>) || {},
    inputTokens: Number(n.input_tokens || 0),
    outputTokens: Number(n.output_tokens || 0),
    cachedTokens: Number(n.cached_tokens || 0),
    costUsd: Number(n.cost_usd || 0),
    latencyMs: Number(n.latency_ms || 0),
  }));

  const selectedReplayObj = (data?.replays || []).find((rp) => String(rp.id) === selectedReplayId);
  const activeCustBundle =
    customerBundles.find((c) => c.external_key === selectedCustKey) || customerBundles[0] || null;
  const custQueryLower = custSearchQuery.trim().toLowerCase();

  const drawerFrozenOrders = Array.isArray(
    (drawerRunObj?.frozen_context_snapshot as { orders?: unknown[] } | undefined)?.orders
  )
    ? ((drawerRunObj?.frozen_context_snapshot as {
        orders: Array<{
          order_number: string;
          order_status: string;
          warehouse_status: string;
          carrier_status: string;
          has_logistics_conflict: boolean;
          total_usd: number;
        }>;
      }).orders || [])
    : [];

  const drawerFrozenProducts = Array.isArray(
    (drawerRunObj?.frozen_context_snapshot as { products?: unknown[] } | undefined)?.products
  )
    ? ((drawerRunObj?.frozen_context_snapshot as {
        products: Array<{ name: string; base_price_usd: number }>;
      }).products || [])
    : [];

  return (
    <div className="min-h-screen bg-[#07090F] text-slate-100">
      {/* Clean Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#07090F]/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-cyan-500/15 border border-cyan-500/30">
              <Cpu className="h-4 w-4 text-cyan-300" />
            </div>
            <div>
              <div className="text-sm font-semibold text-white">NeuroRoute Admin</div>
              <div className="text-[11px] text-slate-400">
                Smart AI Cost & Quality Dashboard · v{data?.activeConfig?.versionNumber ?? 2}
              </div>
            </div>
          </div>

          {/* Navigation Tabs */}
          <nav className="flex flex-wrap items-center gap-1 rounded-full border border-slate-800 bg-[#0C111D] p-1">
            {(
              [
                { id: "overview", label: "Overview" },
                { id: "customers", label: "Customers & History" },
                { id: "savings", label: "Savings & Tests" },
                { id: "suggestions", label: "Suggestions" },
                { id: "settings", label: "Settings" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                onClick={() => setSection(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                  section === item.id
                    ? "bg-cyan-500 text-slate-950 font-semibold"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                {item.label}
                {item.id === "suggestions" && pendingRecCount > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                      section === item.id
                        ? "bg-slate-950/20 text-slate-950"
                        : "bg-amber-500/20 text-amber-300"
                    }`}
                  >
                    {pendingRecCount}
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <button
              onClick={() => runThreeContextDemo()}
              className="inline-flex items-center gap-1.5 rounded-full border border-violet-500/40 bg-violet-500/15 px-3 py-1.5 text-xs font-medium text-violet-200 hover:bg-violet-500/25 cursor-pointer"
            >
              <Layers className="h-3.5 w-3.5" />
              3-Customer Demo
            </button>

            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Store
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-7 space-y-6">
        {toast && (
          <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3 text-xs font-medium text-emerald-200">
            {toast}
          </div>
        )}

        {/* ==================== SECTION 1: OVERVIEW ==================== */}
        {section === "overview" && (
          <div className="space-y-6">
            {/* Big 3 Plain-English Hero Cards */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <Link
                href="/admin/savings"
                className="group rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5 transition hover:border-emerald-500/50 hover:bg-[#101828]"
              >
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <div className="flex items-center gap-2">
                    <Coins className="h-4 w-4 text-emerald-400" />
                    <span>Avg Cost Saved</span>
                  </div>
                  <span className="text-[11px] text-emerald-300 group-hover:underline">
                    Compare 5 AI models →
                  </span>
                </div>
                <div className="mt-2 text-3xl font-bold text-emerald-400">
                  {(data?.kpis.avgSavingsPct ?? 99.4).toFixed(1)}% less
                </div>
                <p className="mt-1.5 text-xs text-slate-400">
                  Avg per solved chat:{" "}
                  <span className="font-mono text-slate-200">
                    ${(data?.kpis.cpcrtUsd ?? 0).toFixed(5)}
                  </span>{" "}
                  · Saved ${(data?.kpis.totalSavedUsd ?? 0).toFixed(4)} total
                </p>
              </Link>

              <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5">
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <ShieldCheck className="h-4 w-4 text-cyan-400" />
                  <span>Fact-Checked Answer Accuracy</span>
                </div>
                <div className="mt-2 text-3xl font-bold text-white">
                  {(data?.kpis.techCorrectnessPct ?? 100).toFixed(0)}% verified
                </div>
                <p className="mt-1.5 text-xs text-slate-400">
                  Every answer is checked against real product & order records.
                </p>
              </div>

              <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5">
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <Sparkles className="h-4 w-4 text-amber-400" />
                  <span>Conversations Handled</span>
                </div>
                <div className="mt-2 text-3xl font-bold text-white">
                  {data?.kpis.totalRuns ?? 0} chats
                </div>
                <p className="mt-1.5 text-xs text-slate-400">
                  {data?.kpis.cacheHitRatePct ?? 0}% answered instantly at $0 from cache ·{" "}
                  {(data?.cases || []).length} escalated to human
                </p>
              </div>
            </div>

            {/* Needs Human Attention (Clean Alert Box) */}
            {(data?.cases || []).length > 0 && (
              <div className="rounded-2xl border border-rose-500/30 bg-rose-500/5 p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold text-rose-200">
                    <AlertTriangle className="h-4 w-4 text-rose-400" />
                    <span>Needs Human Support ({(data?.cases || []).length})</span>
                  </div>
                  <span className="text-xs text-rose-300/80">
                    Automatically escalated for frustrated or conflicted orders
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  {(data?.cases || []).slice(0, 4).map((c) => (
                    <div
                      key={String(c.id)}
                      className="rounded-xl border border-rose-500/20 bg-[#0B101B] p-3.5 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-white">{String(c.case_number)}</span>
                        <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-medium text-rose-200">
                          {String(c.complaint_count)} complaints
                        </span>
                      </div>
                      <div className="mt-1 text-slate-200">{String(c.subject)}</div>
                      <p className="mt-1 text-slate-400 line-clamp-2">
                        {String(c.escalation_reason || "")}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Recent Conversations — Simple View + Optional "See Workflow" Button */}
            <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-white">Recent Customer Questions</h2>
                  <p className="text-xs text-slate-400">
                    Simple summary by default. Click{" "}
                    <strong className="text-cyan-300">See workflow</strong> on any chat only if you
                    want to inspect the full AI routing graph.
                  </p>
                </div>
                <button
                  onClick={fetchOverview}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:text-white cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                  Refresh
                </button>
              </div>

              <div className="divide-y divide-slate-800/80">
                {(data?.runs || []).slice(0, 12).map((r) => {
                  const id = String(r.id);
                  const tier = friendlyTierLabel(r);
                  return (
                    <div
                      key={id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${tier.pill}`}
                          >
                            {tier.label}
                          </span>
                          <span className="text-xs text-slate-400">
                            {friendlyModelName(String(r.final_model_used || ""))}
                          </span>
                        </div>
                        <div className="text-sm font-medium text-white truncate">
                          {String(r.user_prompt)}
                        </div>
                        <div className="text-xs text-slate-400 line-clamp-1">
                          {String(r.decision_explanation || "")}
                        </div>
                      </div>

                      <div className="flex items-center gap-4 shrink-0">
                        <div className="text-right">
                          <div className="font-mono text-xs font-semibold text-emerald-400">
                            ${Number(r.total_cost_usd || 0).toFixed(5)}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Saved {Number(r.savings_pct || 0).toFixed(1)}% ·{" "}
                            {String(r.total_latency_ms)}ms
                          </div>
                        </div>

                        <button
                          onClick={() => openWorkflowDrawer(id)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:border-cyan-500/50 cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          See workflow
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* ==================== SECTION 1B: CUSTOMERS, ORDERS & HISTORY ==================== */}
        {section === "customers" && (
          <div className="space-y-6">
            {/* Customer Selector Bar & Filter */}
            <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-white">
                    Customer Inspector, Live Orders &amp; Conversation Timeline
                  </h2>
                  <p className="text-xs text-slate-400">
                    Verify every customer&apos;s authoritative orders, disputes, derived memory, and
                    all past conversations sorted chronologically by date &amp; time.
                  </p>
                </div>

                <div className="relative w-full sm:w-72">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    value={custSearchQuery}
                    onChange={(e) => setCustSearchQuery(e.target.value)}
                    placeholder="Filter orders, #ORD, product, chat..."
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 pl-8 pr-3 py-1.5 text-xs text-white outline-none focus:border-cyan-500"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {customerBundles.map((c) => {
                  const conflictCount = c.orders.filter((o) => o.has_logistics_conflict).length;
                  const active = activeCustBundle?.external_key === c.external_key;
                  return (
                    <button
                      key={c.id}
                      onClick={() => setSelectedCustKey(c.external_key)}
                      className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition cursor-pointer ${
                        active
                          ? "border-cyan-400 bg-cyan-500/15 text-white"
                          : "border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700"
                      }`}
                    >
                      <UserCheck className="h-3.5 w-3.5 text-cyan-300" />
                      <span>{c.name}</span>
                      <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">
                        {c.orders.length} orders · {c.conversations.length} chats
                      </span>
                      {conflictCount > 0 && (
                        <span className="rounded-full bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
                          {conflictCount} issue{conflictCount > 1 ? "s" : ""}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {activeCustBundle && (
              <>
                {/* Profile, Derived AI Memory & Raw Event Stream */}
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                  <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-cyan-300">Customer Profile</span>
                      <span className="rounded-full border border-cyan-500/30 bg-cyan-500/15 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-cyan-200">
                        {activeCustBundle.tier}
                      </span>
                    </div>
                    <div className="text-base font-bold text-white">{activeCustBundle.name}</div>
                    <div className="text-xs text-slate-400 font-mono">{activeCustBundle.email}</div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      Key: {activeCustBundle.external_key}
                    </div>
                    <div className="pt-2 border-t border-slate-800/70 text-xs text-slate-300">
                      <span className="text-slate-400">Preferences: </span>
                      <code className="break-all text-[11px] text-cyan-200">
                        {JSON.stringify(activeCustBundle.preferences)}
                      </code>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5 space-y-2.5">
                    <div className="text-xs font-semibold text-violet-300">
                      Derived AI Memory ({activeCustBundle.derived_facts.length})
                    </div>
                    {activeCustBundle.derived_facts.length === 0 ? (
                      <div className="text-xs text-slate-500">
                        No special persona constraints saved (neutral customer).
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {activeCustBundle.derived_facts.map((f) => (
                          <div
                            key={f.id}
                            className="rounded-xl border border-slate-800 bg-slate-950/80 p-2.5 text-xs"
                          >
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-mono font-semibold text-violet-300">
                                {f.fact_key}
                              </span>
                              <span className="text-slate-400">
                                {(Number(f.confidence) * 100).toFixed(0)}% conf
                              </span>
                            </div>
                            <div className="mt-0.5 text-slate-200">{f.fact_value}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5 space-y-2.5">
                    <div className="text-xs font-semibold text-amber-300">
                      Account Events &amp; Cases ({activeCustBundle.events.length} events ·{" "}
                      {activeCustBundle.support_cases.length} cases)
                    </div>
                    <div className="max-h-44 overflow-y-auto space-y-2 pr-1">
                      {activeCustBundle.events.length === 0 ? (
                        <div className="text-xs text-slate-500">No events recorded.</div>
                      ) : (
                        activeCustBundle.events.map((ev) => (
                          <div
                            key={ev.id}
                            className="rounded-xl border border-slate-800 bg-slate-950/80 p-2 text-[11px]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-semibold text-amber-300">
                                {ev.event_type}
                              </span>
                              <span className="text-slate-500">
                                {new Date(ev.occurred_at).toLocaleString()}
                              </span>
                            </div>
                            <div className="mt-0.5 text-slate-400 truncate">
                              {JSON.stringify(ev.payload)}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>

                {/* Authoritative Orders + Model Grounding Comparison */}
                <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Package className="h-4 w-4 text-emerald-400" />
                      <h3 className="text-sm font-semibold text-white">
                        Authoritative Orders &amp; Open Cases ({activeCustBundle.orders.length})
                      </h3>
                    </div>
                    <span className="text-[11px] text-slate-400">
                      Compare directly against recent model runs below to verify order accuracy
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                    {activeCustBundle.orders
                      .filter(
                        (o) =>
                          !custQueryLower ||
                          o.order_number.toLowerCase().includes(custQueryLower) ||
                          o.product_name.toLowerCase().includes(custQueryLower) ||
                          o.carrier_status.toLowerCase().includes(custQueryLower)
                      )
                      .map((o) => {
                        const linkedCase = activeCustBundle.support_cases.find(
                          (c) => c.order_id === o.id
                        );
                        return (
                          <div
                            key={o.id}
                            className={`rounded-xl border p-4 space-y-2 ${
                              o.has_logistics_conflict
                                ? "border-rose-500/40 bg-rose-950/15"
                                : "border-slate-800 bg-slate-950/70"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs font-bold text-white">
                                  #{o.order_number}
                                </span>
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                    o.has_logistics_conflict
                                      ? "bg-rose-500/20 text-rose-300"
                                      : o.order_status === "delivered"
                                        ? "bg-emerald-500/20 text-emerald-300"
                                        : "bg-cyan-500/20 text-cyan-300"
                                  }`}
                                >
                                  {o.order_status}
                                </span>
                              </div>
                              <span className="font-mono text-xs font-bold text-emerald-300">
                                ${o.total_usd.toLocaleString()}
                              </span>
                            </div>

                            <div className="text-xs font-semibold text-slate-100">
                              {o.product_name}{" "}
                              {o.variant_name && (
                                <span className="font-normal text-slate-400">
                                  ({o.variant_name})
                                </span>
                              )}
                            </div>

                            <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-300">
                              <div>
                                <span className="text-slate-500">Warehouse: </span>
                                <code className="text-cyan-200">{o.warehouse_status}</code>
                              </div>
                              <div>
                                <span className="text-slate-500">Carrier: </span>
                                {o.carrier_name} ({o.tracking_number})
                              </div>
                              <div className="col-span-2">
                                <span className="text-slate-500">Carrier Scan: </span>
                                <code
                                  className={
                                    o.has_logistics_conflict ? "text-rose-300" : "text-emerald-300"
                                  }
                                >
                                  {o.carrier_status}
                                </code>
                              </div>
                              <div>
                                <span className="text-slate-500">Ordered: </span>
                                {new Date(o.ordered_at).toLocaleString()}
                              </div>
                              <div>
                                <span className="text-slate-500">Promised: </span>
                                {o.promised_delivery_date || "—"}
                              </div>
                            </div>

                            {linkedCase && (
                              <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-2.5 text-[11px]">
                                <div className="font-semibold text-amber-300">
                                  {linkedCase.case_number} · {linkedCase.priority.toUpperCase()} ·{" "}
                                  {linkedCase.complaint_count} complaints ({linkedCase.reopen_count}{" "}
                                  reopens)
                                </div>
                                <div className="text-slate-200 mt-0.5">{linkedCase.subject}</div>
                                {linkedCase.escalation_reason && (
                                  <div className="text-slate-400 mt-0.5">
                                    Reason: {linkedCase.escalation_reason}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </div>

                  {/* Recent Model Grounding Checks for this Customer */}
                  {activeCustBundle.recent_runs.length > 0 && (
                    <div className="pt-3 border-t border-slate-800 space-y-2.5">
                      <div className="text-xs font-semibold text-cyan-300">
                        Verify Model Grounding on Recent Runs ({activeCustBundle.recent_runs.length})
                      </div>
                      <div className="space-y-2">
                        {activeCustBundle.recent_runs.slice(0, 6).map((run) => {
                          const snapOrders = run.frozen_context_snapshot?.orders || [];
                          const snapProds = run.frozen_context_snapshot?.products || [];
                          return (
                            <div
                              key={run.id}
                              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs"
                            >
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                  <span className="text-slate-400">
                                    {new Date(run.created_at).toLocaleString()}
                                  </span>
                                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-cyan-300 font-mono">
                                    {run.task_type}
                                  </span>
                                  <span className="text-slate-500">
                                    Orders Captured:{" "}
                                    <strong className="text-emerald-300">
                                      {snapOrders.map((so) => `#${so.order_number}`).join(", ") ||
                                        "none"}
                                    </strong>
                                  </span>
                                  <span className="text-slate-500">
                                    Products:{" "}
                                    <strong className="text-slate-200">
                                      {snapProds.map((sp) => sp.name).join(", ") || "none"}
                                    </strong>
                                  </span>
                                </div>
                                <div className="font-medium text-white truncate">
                                  &ldquo;{run.user_prompt}&rdquo;
                                </div>
                              </div>
                              <button
                                onClick={() => openWorkflowDrawer(run.id)}
                                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:border-cyan-500/50 cursor-pointer"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                Inspect Workflow
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* All Past Conversations Chronologically by Date & Time */}
                <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <CalendarClock className="h-4 w-4 text-cyan-300" />
                      <h3 className="text-sm font-semibold text-white">
                        All Past Conversations by Date &amp; Time (
                        {activeCustBundle.conversations.length} threads)
                      </h3>
                    </div>
                  </div>

                  {activeCustBundle.conversations.length === 0 ? (
                    <div className="text-xs text-slate-500">
                      No past conversations recorded yet for {activeCustBundle.name}.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {activeCustBundle.conversations
                        .filter(
                          (cv) =>
                            !custQueryLower ||
                            cv.title.toLowerCase().includes(custQueryLower) ||
                            cv.messages.some(
                              (m) =>
                                m.content.toLowerCase().includes(custQueryLower) ||
                                (m.mentioned_products || []).some((p) =>
                                  p.toLowerCase().includes(custQueryLower)
                                )
                            )
                        )
                        .map((cv) => (
                          <div
                            key={cv.id}
                            className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
                              <div className="flex items-center gap-2">
                                <MessageSquareText className="h-4 w-4 text-cyan-400" />
                                <span className="text-xs font-semibold text-white">
                                  {cv.title || "Customer Conversation"}
                                </span>
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                    cv.status === "escalated"
                                      ? "bg-rose-500/20 text-rose-300"
                                      : cv.status === "resolved"
                                        ? "bg-emerald-500/20 text-emerald-300"
                                        : "bg-cyan-500/20 text-cyan-300"
                                  }`}
                                >
                                  {cv.status}
                                </span>
                              </div>
                              <div className="text-[11px] font-mono text-slate-400">
                                Started: {new Date(cv.created_at).toLocaleString()} · Updated:{" "}
                                {new Date(cv.updated_at).toLocaleString()}
                              </div>
                            </div>

                            <div className="space-y-2">
                              {cv.messages.map((m) => (
                                <div
                                  key={m.id}
                                  className={`rounded-xl border p-3 text-xs ${
                                    m.role === "user"
                                      ? "border-blue-500/30 bg-blue-950/20"
                                      : "border-slate-800 bg-slate-900/70"
                                  }`}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                                    <div className="flex items-center gap-2">
                                      <span
                                        className={`text-[10px] font-bold uppercase ${
                                          m.role === "user" ? "text-blue-300" : "text-emerald-300"
                                        }`}
                                      >
                                        {m.role === "user" ? activeCustBundle.name : "Shopping AI"}
                                      </span>
                                      {m.mentioned_products &&
                                        m.mentioned_products.length > 0 &&
                                        m.mentioned_products.map((pn) => (
                                          <span
                                            key={pn}
                                            className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-cyan-200"
                                          >
                                            {pn}
                                          </span>
                                        ))}
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <span className="font-mono text-[10px] text-slate-400">
                                        {new Date(m.created_at).toLocaleString()}
                                      </span>
                                      {m.route_run_id && (
                                        <button
                                          onClick={() => openWorkflowDrawer(m.route_run_id!)}
                                          className="text-[10px] text-cyan-300 hover:underline cursor-pointer"
                                        >
                                          See workflow
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                  <RichText text={m.content} />
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* ==================== SECTION 2: SAVINGS & TESTS ==================== */}
        {section === "savings" && (
          <div className="space-y-6">
            {/* Simple Charts */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5 lg:col-span-7">
                <h2 className="text-sm font-semibold text-white">
                  Cost Comparison: 1 Expensive AI vs. NeuroRoute
                </h2>
                <p className="text-xs text-slate-400 mb-4">
                  Each bar compares what a single premium AI (Claude Sonnet 5.5) would have cost vs.
                  what NeuroRoute actually spent (shown in millicents).
                </p>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={costSeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                      <XAxis dataKey="name" stroke="#94A3B8" fontSize={11} />
                      <YAxis stroke="#94A3B8" fontSize={11} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#0F172A",
                          borderColor: "#334155",
                          fontSize: 12,
                        }}
                      />
                      <Legend />
                      <Bar dataKey="baseline" name="1 Expensive AI (m$)" fill="#475569" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="actual" name="NeuroRoute Actual (m$)" fill="#10B981" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5 lg:col-span-5">
                <h2 className="text-sm font-semibold text-white">Where the Savings Come From</h2>
                <p className="text-xs text-slate-400 mb-4">
                  Four simple ways NeuroRoute cuts AI bills without hurting quality.
                </p>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={leverSeries} layout="vertical">
                      <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                      <XAxis type="number" stroke="#94A3B8" fontSize={11} unit="%" />
                      <YAxis dataKey="lever" type="category" width={125} stroke="#94A3B8" fontSize={11} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#0F172A",
                          borderColor: "#334155",
                          fontSize: 12,
                        }}
                      />
                      <Bar dataKey="pct" name="Share of Savings" radius={[0, 6, 6, 0]}>
                        {leverSeries.map((_, i) => (
                          <Cell key={i} fill={["#10B981", "#8B5CF6", "#06B6D4", "#F59E0B"][i]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>

            {/* Optional Expandable Replay Lab */}
            <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] overflow-hidden">
              <button
                onClick={() => setShowReplayLab((v) => !v)}
                className="flex w-full items-center justify-between p-5 text-left hover:bg-slate-900/40 cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-500/15 border border-violet-500/30">
                    <FlaskConical className="h-4 w-4 text-violet-300" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-white">
                      Test Other AI Models on Past Questions (Replay Lab)
                    </div>
                    <div className="text-xs text-slate-400">
                      Optional deep-dive: replay any past conversation through 5 different models
                      using the exact same product data to see which model wins.
                    </div>
                  </div>
                </div>
                {showReplayLab ? (
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                )}
              </button>

              {showReplayLab && (
                <div className="border-t border-slate-800 p-5 space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={replaySourceRunId}
                      onChange={(e) => setReplaySourceRunId(e.target.value)}
                      className="flex-1 min-w-[240px] rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                    >
                      {(data?.runs || []).map((r) => (
                        <option key={String(r.id)} value={String(r.id)}>
                          {String(r.user_prompt).slice(0, 72)}
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={triggerReplay}
                      disabled={busyAction === "replay"}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-50 cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {busyAction === "replay" ? "Testing..." : "Test 5 Models"}
                    </button>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-800 text-[11px] text-slate-400">
                        <tr>
                          <th className="py-2 pr-3">Model Tested</th>
                          <th className="py-2 pr-3">Cost</th>
                          <th className="py-2 pr-3">Cost Difference</th>
                          <th className="py-2 pr-3">Quality Change</th>
                          <th className="py-2">Verdict</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {(data?.replays || []).slice(0, 10).map((rp) => {
                          const id = String(rp.id);
                          const win = Boolean(rp.is_pareto_improvement);
                          return (
                            <tr
                              key={id}
                              onClick={() => setSelectedReplayId(selectedReplayId === id ? null : id)}
                              className="cursor-pointer hover:bg-slate-900/50"
                            >
                              <td className="py-2.5 pr-3 font-medium text-white">
                                {friendlyModelName(String(rp.candidate_model))}
                              </td>
                              <td className="py-2.5 pr-3 font-mono text-slate-300">
                                ${Number(rp.total_cost_usd).toFixed(6)}
                              </td>
                              <td
                                className={`py-2.5 pr-3 font-mono ${
                                  Number(rp.cost_delta_usd) <= 0 ? "text-emerald-400" : "text-rose-400"
                                }`}
                              >
                                {Number(rp.cost_delta_usd) < 0
                                  ? `-$${Math.abs(Number(rp.cost_delta_usd)).toFixed(6)}`
                                  : `+$${Number(rp.cost_delta_usd).toFixed(6)}`}
                              </td>
                              <td className="py-2.5 pr-3 font-mono text-cyan-300">
                                {Number(rp.quality_delta) >= 0 ? "+" : ""}
                                {(Number(rp.quality_delta) * 100).toFixed(1)}%
                              </td>
                              <td className="py-2.5">
                                {win ? (
                                  <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[10px] font-medium text-emerald-300">
                                    Better Value
                                  </span>
                                ) : (
                                  <span className="text-slate-500">Keep current</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {selectedReplayObj && (
                    <div className="rounded-xl border border-violet-500/30 bg-violet-500/5 p-3.5 space-y-1.5">
                      <div className="text-xs font-semibold text-violet-300">
                        Sample Answer from {friendlyModelName(String(selectedReplayObj.candidate_model))}
                      </div>
                      <RichText text={String(selectedReplayObj.replay_output)} />
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Optional Expandable 5-Strategy Benchmark */}
            <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] overflow-hidden">
              <button
                onClick={() => setShowBenchmarks((v) => !v)}
                className="flex w-full items-center justify-between p-5 text-left hover:bg-slate-900/40 cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 border border-amber-500/30">
                    <Sparkles className="h-4 w-4 text-amber-300" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-white">
                      Full Proof Benchmark (5 Strategies Side-by-Side)
                    </div>
                    <div className="text-xs text-slate-400">
                      Compare NeuroRoute against Fixed Expensive AI, Cheapest AI, and Basic Routers.
                    </div>
                  </div>
                </div>
                {showBenchmarks ? (
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                )}
              </button>

              {showBenchmarks && (
                <div className="border-t border-slate-800 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-slate-400">
                      {latestBenchmark?.name || "120 Realistic Store Test Cases"}
                    </span>
                    <div className="flex items-center gap-2">
                      <select
                        value={benchmarkSize}
                        onChange={(e) => setBenchmarkSize(Number(e.target.value))}
                        className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
                      >
                        <option value={60}>60 cases</option>
                        <option value={120}>120 cases</option>
                        <option value={500}>500 cases</option>
                      </select>
                      <button
                        onClick={triggerBenchmark}
                        disabled={busyAction === "benchmark"}
                        className="rounded-xl bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-50 cursor-pointer"
                      >
                        {busyAction === "benchmark" ? "Running..." : "Re-run Benchmark"}
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-800 text-[11px] text-slate-400">
                        <tr>
                          <th className="py-2 pr-3">Approach</th>
                          <th className="py-2 pr-3">Accuracy</th>
                          <th className="py-2 pr-3">Cost / Solved Chat</th>
                          <th className="py-2 pr-3">Speed (P50)</th>
                          <th className="py-2">Wrong Claims</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {(latestBenchmark?.summary_scorecard || []).map((row) => (
                          <tr
                            key={row.strategy}
                            className={row.strategy === "neuroroute_full" ? "bg-emerald-500/10" : ""}
                          >
                            <td className="py-2.5 pr-3 font-medium text-white">{row.label}</td>
                            <td className="py-2.5 pr-3 font-mono text-emerald-300">
                              {row.correctness_pct}%
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-white">
                              ${row.cpcrt_usd.toFixed(6)}
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-slate-300">
                              {row.p50_latency_ms}ms
                            </td>
                            <td className="py-2.5 font-mono text-amber-300">
                              {row.hallucination_rate_pct}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== SECTION 3: SUGGESTIONS ==================== */}
        {section === "suggestions" && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Lightbulb className="h-4 w-4 text-amber-400" />
                  <span>Smart Suggestions from Past Chats</span>
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  NeuroRoute learns which AI model works best for each question type.{" "}
                  <strong className="text-slate-200">
                    Nothing changes automatically without your approval.
                  </strong>
                </p>
              </div>
              <button
                onClick={generateSuggestions}
                disabled={busyAction === "gen-recs"}
                className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Check for New Suggestions
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {(data?.recommendations || []).map((rec) => {
                const status = String(rec.status);
                return (
                  <div
                    key={String(rec.id)}
                    className="rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-semibold text-white">{String(rec.title)}</h3>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase ${
                          status === "approved"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : status === "rejected"
                              ? "bg-slate-800 text-slate-400"
                              : "bg-amber-500/20 text-amber-300"
                        }`}
                      >
                        {status}
                      </span>
                    </div>

                    <p className="text-xs leading-relaxed text-slate-300">{String(rec.summary)}</p>

                    <div className="flex flex-wrap gap-4 text-xs text-slate-400 pt-1">
                      <span>
                        Est. Savings:{" "}
                        <strong className="text-emerald-400">
                          {Number(rec.projected_savings_pct || 0).toFixed(1)}%
                        </strong>
                      </span>
                      <span>
                        Tested on:{" "}
                        <strong className="text-white">{String(rec.sample_size)} chats</strong>
                      </span>
                    </div>

                    {status === "pending" && (
                      <div className="flex items-center gap-2 pt-2">
                        <button
                          onClick={() => reviewSuggestion(String(rec.id), "approve")}
                          disabled={busyAction === String(rec.id)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Approve Change
                        </button>
                        <button
                          onClick={() => reviewSuggestion(String(rec.id), "reject")}
                          disabled={busyAction === String(rec.id)}
                          className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs text-slate-300 hover:text-white cursor-pointer"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ==================== SECTION 4: SETTINGS ==================== */}
        {section === "settings" && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* Simple Settings Card */}
              <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5 lg:col-span-7 space-y-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Settings className="h-4 w-4 text-cyan-400" />
                  <span>Simple AI Routing Controls</span>
                </div>

                <div className="space-y-3 text-xs">
                  <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 cursor-pointer">
                    <div>
                      <div className="font-medium text-white">Instant $0 Answer Cache</div>
                      <div className="text-slate-400">
                        Reuse verified answers for repeat product questions instantly at zero cost.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(cfgDraft.semantic_cache_enabled)}
                      onChange={(e) =>
                        setCfgDraft({ ...cfgDraft, semantic_cache_enabled: e.target.checked })
                      }
                      className="h-4 w-4 accent-cyan-400"
                    />
                  </label>

                  <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 cursor-pointer">
                    <div>
                      <div className="font-medium text-white">Auto Fact-Check & Retry</div>
                      <div className="text-slate-400">
                        Automatically catch wrong RAM, price, or policy claims and fix them before sending.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(cfgDraft.speculative_escalation_enabled)}
                      onChange={(e) =>
                        setCfgDraft({
                          ...cfgDraft,
                          speculative_escalation_enabled: e.target.checked,
                        })
                      }
                      className="h-4 w-4 accent-cyan-400"
                    />
                  </label>

                  <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 cursor-pointer">
                    <div>
                      <div className="font-medium text-white">Auto-Pick Cheapest Provider</div>
                      <div className="text-slate-400">
                        Ask OpenRouter to route to the lowest-priced provider for the same model.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={(cfgDraft.provider_sort || "price") === "price"}
                      onChange={(e) =>
                        setCfgDraft({
                          ...cfgDraft,
                          provider_sort: e.target.checked ? "price" : "latency",
                        })
                      }
                      className="h-4 w-4 accent-cyan-400"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs pt-1">
                  <label className="space-y-1">
                    <span className="text-slate-400">Fast Budget AI</span>
                    <select
                      value={cfgDraft.default_model || "z-ai/glm-5.3-flash"}
                      onChange={(e) => setCfgDraft({ ...cfgDraft, default_model: e.target.value })}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 p-2 text-slate-100"
                    >
                      <option value="z-ai/glm-5.3-flash">GLM 5.3 Flash</option>
                      <option value="qwen/qwen3.7-flash">Qwen 3.7 Flash</option>
                      <option value="google/gemma-4-26b-a4b-it">Gemma 4 26B</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-400">Smart Reasoning AI</span>
                    <select
                      value={cfgDraft.reasoning_model || "qwen/qwen3.7-flash"}
                      onChange={(e) => setCfgDraft({ ...cfgDraft, reasoning_model: e.target.value })}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 p-2 text-slate-100"
                    >
                      <option value="qwen/qwen3.7-flash">Qwen 3.7 Flash</option>
                      <option value="deepseek/deepseek-v4.1-flash-1017">DeepSeek V4.1</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-400">Router Classifier</span>
                    <select
                      value={cfgDraft.router_model || "liquid/d1.2"}
                      onChange={(e) => setCfgDraft({ ...cfgDraft, router_model: e.target.value })}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 p-2 text-slate-100"
                    >
                      <option value="liquid/d1.2">Liquid D1.2 ($0.02/M)</option>
                      <option value="typesafe/jev-1.14">TypeSafe Jev 1.14</option>
                      <option value="antdigital/lingdt-decision-fast-1.0:free">LingDT Free</option>
                    </select>
                  </label>
                </div>

                <button
                  onClick={saveSettings}
                  disabled={busyAction === "save-config"}
                  className="rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50 cursor-pointer"
                >
                  Save Settings (New Version)
                </button>
              </div>

              {/* Version History & 1-Click Undo */}
              <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5 lg:col-span-5 space-y-3">
                <div className="text-sm font-semibold text-white">Change History & Undo</div>
                <p className="text-xs text-slate-400">
                  Every settings change is saved safely so you can undo anytime.
                </p>
                <div className="max-h-72 space-y-2 overflow-y-auto">
                  {(data?.configVersions || []).map((v) => {
                    const active = Boolean(v.is_active);
                    return (
                      <div
                        key={String(v.id)}
                        className={`rounded-xl border p-3 text-xs ${
                          active
                            ? "border-emerald-500/40 bg-emerald-500/10"
                            : "border-slate-800 bg-slate-950/60"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-white">
                            v{String(v.version_number)} · {String(v.label)}
                          </span>
                          {active ? (
                            <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                              Active
                            </span>
                          ) : (
                            <button
                              onClick={() => rollbackConfig(String(v.id))}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-cyan-300 hover:border-cyan-500/50 cursor-pointer"
                            >
                              <RotateCcw className="h-3 w-3" /> Restore
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Collapsible Advanced Technical Panel (Hidden unless clicked!) */}
            <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] overflow-hidden">
              <button
                onClick={() => setShowAdvancedSettings((v) => !v)}
                className="flex w-full items-center justify-between p-5 text-left hover:bg-slate-900/40 cursor-pointer"
              >
                <div>
                  <div className="text-sm font-semibold text-white">
                    Advanced Technical Tools (Model Pricing, Router Shootout & Fact-Check Test)
                  </div>
                  <div className="text-xs text-slate-400">
                    Click to view full OpenRouter model pricing table, sync live prices, or test the
                    hallucination blocker.
                  </div>
                </div>
                {showAdvancedSettings ? (
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                )}
              </button>

              {showAdvancedSettings && (
                <div className="border-t border-slate-800 p-5 space-y-6">
                  {/* Live Hallucination Fact-Checker Test */}
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-white">
                          Test Fact-Checker (Catch Wrong Specs at $0)
                        </div>
                        <div className="text-xs text-slate-400">
                          Sends a fake AI draft claiming &ldquo;64GB RAM &amp; 14-day return&rdquo;
                          to verify NeuroRoute blocks and fixes it automatically.
                        </div>
                      </div>
                      <button
                        onClick={runHallucinationTest}
                        disabled={busyAction === "hallucination"}
                        className="rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-50 cursor-pointer"
                      >
                        {busyAction === "hallucination" ? "Testing..." : "Run Fact-Check Test"}
                      </button>
                    </div>

                    {hallucinationResult && (
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 text-xs">
                        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 space-y-1.5">
                          <div className="font-semibold text-rose-300">
                            Blocked Wrong Draft ({hallucinationResult.initialEval.techViolations.length} issues caught)
                          </div>
                          {hallucinationResult.initialEval.techViolations.map((v, i) => (
                            <div key={i} className="text-rose-200">
                              • {v.message}
                            </div>
                          ))}
                        </div>
                        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-1.5">
                          <div className="font-semibold text-emerald-300">
                            Auto-Fixed & Verified Answer
                          </div>
                          <RichText text={hallucinationResult.correctedResponse} />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* OpenRouter Pricing Table */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-semibold text-white">
                        OpenRouter Model Catalog ({(data?.models || []).length} models)
                      </div>
                      <button
                        onClick={syncModels}
                        disabled={busyAction === "sync"}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20 cursor-pointer"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${busyAction === "sync" ? "animate-spin" : ""}`}
                        />
                        Sync Live Prices
                      </button>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-800 text-[11px] text-slate-400">
                          <tr>
                            <th className="py-2 pr-3">Model</th>
                            <th className="py-2 pr-3">Role</th>
                            <th className="py-2 pr-3">Default $/1M</th>
                            <th className="py-2">Cheapest Provider $/1M</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {(data?.models || []).map((m) => (
                            <tr key={String(m.openrouter_id)}>
                              <td className="py-2 pr-3 font-mono text-cyan-300">
                                {String(m.openrouter_id)}
                              </td>
                              <td className="py-2 pr-3 text-slate-400">{String(m.api_type)}</td>
                              <td className="py-2 pr-3 font-mono text-slate-300">
                                ${Number(m.input_price_per_m).toFixed(4)} / $
                                {Number(m.output_price_per_m).toFixed(4)}
                              </td>
                              <td className="py-2 font-mono text-emerald-300">
                                {String(m.best_provider_name || "Default")} ($
                                {Number(m.best_input_price_per_m ?? m.input_price_per_m).toFixed(4)}{" "}
                                / $
                                {Number(m.best_output_price_per_m ?? m.output_price_per_m).toFixed(4)}
                                )
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Resizable & Full-Window Workflow & Graph Drawer (Click "See workflow" or drag left border!) */}
      {workflowDrawerRunId && drawerRunObj && (
        <div
          className={`fixed inset-0 z-50 flex ${
            drawerFullScreen ? "justify-center p-2 sm:p-4" : "justify-end"
          } bg-black/80 backdrop-blur-sm`}
        >
          <div
            style={drawerFullScreen ? undefined : { width: `${drawerWidthPx}px` }}
            className={`relative flex h-full flex-col border border-slate-700 bg-[#0B101B] shadow-2xl ${
              drawerFullScreen ? "w-full rounded-2xl" : "max-w-[98vw] min-w-[460px] border-r-0"
            }`}
          >
            {/* Left-edge Drag Handle when in side-drawer mode */}
            {!drawerFullScreen && (
              <div
                onMouseDown={() => setIsDraggingDrawer(true)}
                title="Drag left edge to resize workflow window"
                className="group absolute left-0 top-0 bottom-0 z-10 flex w-2.5 cursor-col-resize items-center justify-center bg-transparent hover:bg-cyan-500/20"
              >
                <GripVertical className="h-5 w-5 text-slate-600 group-hover:text-cyan-300" />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-6 py-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-white">
                    How NeuroRoute Handled This Chat
                  </h2>
                  <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-400">
                    {drawerFullScreen ? "Full Window" : `${drawerWidthPx}px (drag left edge)`}
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-0.5 line-clamp-1">
                  &ldquo;{String(drawerRunObj.user_prompt)}&rdquo;
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => setDrawerFullScreen((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-cyan-300 hover:border-cyan-500/50 cursor-pointer"
                >
                  {drawerFullScreen ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5" />
                      Split Drawer
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5" />
                      Full Window
                    </>
                  )}
                </button>
                <button
                  onClick={() => {
                    setWorkflowDrawerRunId(null);
                    setDrawerFullScreen(false);
                  }}
                  className="rounded-lg border border-slate-700 p-1.5 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-center">
                <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                  <div className="text-[11px] text-slate-400">Model Used</div>
                  <div className="mt-1 text-xs font-semibold text-cyan-300">
                    {friendlyModelName(String(drawerRunObj.final_model_used || ""))}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                  <div className="text-[11px] text-slate-400">Actual Cost</div>
                  <div className="mt-1 font-mono text-xs font-semibold text-emerald-400">
                    ${Number(drawerRunObj.total_cost_usd || 0).toFixed(6)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                  <div className="text-[11px] text-slate-400">Saved vs Expensive AI</div>
                  <div className="mt-1 font-mono text-xs font-semibold text-emerald-300">
                    {Number(drawerRunObj.savings_pct || 0).toFixed(1)}%
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-1.5">
                  <div className="text-xs font-semibold text-amber-300">Why this route was chosen</div>
                  <p className="text-xs leading-relaxed text-slate-300">
                    {String(drawerRunObj.decision_explanation || "")}
                  </p>
                </div>

                {/* Snapshot Grounding Summary: Orders & Products Retrieved */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-2">
                  <div className="text-xs font-semibold text-emerald-300">
                    Orders &amp; Products Captured in Model Snapshot
                  </div>
                  <div className="text-xs text-slate-300 space-y-1">
                    <div>
                      <span className="text-slate-500">Products: </span>
                      {drawerFrozenProducts.length > 0
                        ? drawerFrozenProducts.map((p) => `${p.name} ($${p.base_price_usd})`).join(", ")
                        : "None"}
                    </div>
                    <div>
                      <span className="text-slate-500">Orders on Customer Account: </span>
                      {drawerFrozenOrders.length > 0 ? (
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {drawerFrozenOrders.map((ord) => (
                            <span
                              key={ord.order_number}
                              className={`rounded-md border px-2 py-0.5 font-mono text-[10px] ${
                                ord.has_logistics_conflict
                                  ? "border-rose-500/40 bg-rose-950/30 text-rose-300"
                                  : "border-slate-700 bg-slate-900 text-cyan-200"
                              }`}
                            >
                              #{ord.order_number} · {ord.order_status} · {ord.carrier_status}
                            </span>
                          ))}
                        </div>
                      ) : (
                        "No orders"
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-white">
                  Execution Workflow Graph (Click any step for details)
                </div>
                <ExecutionDagViewer
                  plan={(drawerRunObj.graph_plan as ExecutionGraphPlan) || null}
                  traces={drawerTraces}
                />
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-2">
                <div className="text-xs font-semibold text-slate-200">Answer Sent to Customer</div>
                <RichText text={String(drawerRunObj.assistant_response || "")} />
              </div>

              <div>
                <button
                  onClick={() => setShowRawSnapshot((v) => !v)}
                  className="text-xs text-slate-400 hover:text-cyan-300 underline cursor-pointer"
                >
                  {showRawSnapshot ? "Hide raw frozen data snapshot" : "Show raw frozen data snapshot"}
                </button>
                {showRawSnapshot && (
                  <pre className="mt-2 max-h-72 overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[10px] text-cyan-200">
                    {JSON.stringify(drawerRunObj.frozen_context_snapshot || {}, null, 2)}
                  </pre>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3-Customer Live Demo Modal (Admin Presentation Tool) */}
      {demoModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="max-h-[92vh] w-full max-w-6xl overflow-y-auto rounded-2xl border border-slate-700 bg-[#0B101B] p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <h2 className="text-base font-semibold text-white">
                  Live Demo: 1 Same Question → 3 Different Customers
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Watch how NeuroRoute picks a completely different AI model and cost tier based on
                  each shopper&apos;s real situation.
                </p>
              </div>
              <button
                onClick={() => setDemoModalOpen(false)}
                className="rounded-lg border border-slate-700 p-1.5 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                value={demoPrompt}
                onChange={(e) => setDemoPrompt(e.target.value)}
                className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs text-white outline-none focus:border-violet-500"
              />
              <button
                onClick={() => runThreeContextDemo(demoPrompt)}
                disabled={demoLoading}
                className="rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-50 cursor-pointer"
              >
                {demoLoading ? "Running..." : "Run Demo"}
              </button>
              <button
                onClick={() => setDemoShowGraphs((v) => !v)}
                className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-cyan-300 hover:border-cyan-500/50 cursor-pointer"
              >
                {demoShowGraphs ? "Hide Workflow Graphs" : "Show Workflow Graphs"}
              </button>
            </div>

            {demoLoading ? (
              <div className="py-12 text-center text-sm text-cyan-300">
                Running the same question across Maya, Rohan, and Ananya...
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                {demoResults.map((item) => (
                  <div
                    key={item.customerKey}
                    className="rounded-2xl border border-slate-800 bg-[#0F1524] p-4 space-y-3"
                  >
                    <div>
                      <div className="text-xs font-semibold text-cyan-300">{item.personaTitle}</div>
                      {item.contextHighlight && (
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {item.contextHighlight}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      <span className="rounded-full bg-cyan-500/15 px-2.5 py-0.5 text-cyan-200 border border-cyan-500/30">
                        {friendlyModelName(item.run.finalModelUsed)}
                      </span>
                      <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-mono text-emerald-300 border border-emerald-500/30">
                        ${item.run.savings.actualCostUsd.toFixed(5)} (-
                        {item.run.savings.savingsPct.toFixed(1)}%)
                      </span>
                    </div>

                    <div className="max-h-40 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                      <RichText text={item.run.assistantResponse} />
                    </div>

                    {demoShowGraphs && (
                      <ExecutionDagViewer
                        plan={item.run.graphPlan}
                        traces={item.run.nodeTraces}
                        compact
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

    </div>
  );
}
