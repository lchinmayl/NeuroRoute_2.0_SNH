"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Coins,
  Database,
  ExternalLink,
  RefreshCw,
  TrendingDown,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

interface ReferenceModelRow {
  id: string;
  name: string;
  provider: string;
  typicalUseCase: string;
  inputPerM: number;
  outputPerM: number;
  sourceUrl: string;
  perChatUsd: number;
  savedPct: number;
}

interface SampleRunComparison {
  id: string;
  prompt: string;
  taskType: string;
  neuroRouteModel: string;
  cacheHit: boolean;
  actualCostUsd: number;
  baselineInputTokens: number;
  baselineOutputTokens: number;
  perModelCosts: Array<{
    modelId: string;
    modelName: string;
    costUsd: number;
    savedPct: number;
  }>;
}

interface ComparisonPayload {
  syncedLive: boolean;
  checkedAt: string;
  avgNeuroRouteCostUsd: number;
  referenceModels: ReferenceModelRow[];
  sampleRuns: SampleRunComparison[];
  cacheEntries: Array<{
    id: string;
    query_text: string;
    source_model: string;
    hit_count: number;
    total_cost_saved_usd: number;
  }>;
}

export default function SavingsReferenceComparisonPage() {
  const [data, setData] = useState<ComparisonPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [monthlyVolume, setMonthlyVolume] = useState<number>(10000);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/reference-comparison");
      if (res.ok) setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const chartData = [
    {
      name: "NeuroRoute 2.0",
      monthlyUsd: Number(((data?.avgNeuroRouteCostUsd ?? 0.000038) * monthlyVolume).toFixed(2)),
      isOurs: true,
    },
    ...(data?.referenceModels || []).map((m) => ({
      name: m.name,
      monthlyUsd: Number((m.perChatUsd * monthlyVolume).toFixed(2)),
      isOurs: false,
    })),
  ];

  return (
    <div className="min-h-screen bg-[#07090F] text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#07090F]/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="flex items-center gap-3">
            <Link
              href="/admin"
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Admin
            </Link>
            <div>
              <h1 className="text-sm font-semibold text-white">
                Cost Savings Proof: NeuroRoute vs. 5 Generic AI Models
              </h1>
              <p className="text-[11px] text-slate-400">
                Real OpenRouter API pricing ({data?.syncedLive ? "Live Synced" : "Verified Baseline"})
              </p>
            </div>
          </div>

          <button
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/40 bg-cyan-500/10 px-3.5 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh Live OpenRouter Rates
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-7 space-y-6">
        {/* Monthly Scale Simulator */}
        <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <TrendingDown className="h-4 w-4 text-emerald-400" />
                <span>Monthly Bill Comparison at Your Traffic Volume</span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Pick a monthly support volume to see what 5 popular single-model setups cost vs.
                NeuroRoute 2.0.
              </p>
            </div>

            <div className="flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-950 p-1">
              {[
                { label: "1K chats", val: 1000 },
                { label: "10K chats", val: 10000 },
                { label: "100K chats", val: 100000 },
                { label: "1M chats", val: 1000000 },
              ].map((opt) => (
                <button
                  key={opt.val}
                  onClick={() => setMonthlyVolume(opt.val)}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer ${
                    monthlyVolume === opt.val
                      ? "bg-emerald-500 text-slate-950 font-semibold"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="name" stroke="#94A3B8" fontSize={11} />
                <YAxis stroke="#94A3B8" fontSize={11} unit="$" />
                <Tooltip
                  cursor={{ fill: "rgba(148, 163, 184, 0.08)" }}
                  formatter={(v: number) => [`$${v.toLocaleString()} / mo`, "Estimated Cost"]}
                  contentStyle={{
                    backgroundColor: "#0F172A",
                    borderColor: "#334155",
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="monthlyUsd" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                  {chartData.map((entry, idx) => (
                    <Cell key={idx} fill={entry.isOurs ? "#10B981" : "#475569"} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 5 Generic Customer-Service Reference Models Table */}
        <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Coins className="h-4 w-4 text-amber-400" />
            <span>The 5 Generic Reference Models (Standard Single-Model Approach)</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-[11px] text-slate-400">
                <tr>
                  <th className="py-2.5 pr-3">Reference Model</th>
                  <th className="py-2.5 pr-3">OpenRouter Price (In / Out per 1M)</th>
                  <th className="py-2.5 pr-3">Avg Cost / Chat</th>
                  <th className="py-2.5 pr-3">
                    Bill at {monthlyVolume.toLocaleString()} chats/mo
                  </th>
                  <th className="py-2.5">Saved with NeuroRoute</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                <tr className="bg-emerald-500/10">
                  <td className="py-3 pr-3 font-semibold text-emerald-300">
                    NeuroRoute 2.0 (Our Adaptive Pipeline)
                  </td>
                  <td className="py-3 pr-3 font-mono text-slate-300">
                    $0.00 – $0.0356 / $0.0815 – $0.20
                  </td>
                  <td className="py-3 pr-3 font-mono text-emerald-300">
                    ${(data?.avgNeuroRouteCostUsd ?? 0.000038).toFixed(6)}
                  </td>
                  <td className="py-3 pr-3 font-mono font-bold text-emerald-300">
                    ${((data?.avgNeuroRouteCostUsd ?? 0.000038) * monthlyVolume).toFixed(2)}
                  </td>
                  <td className="py-3 font-semibold text-emerald-300">Baseline (Ours)</td>
                </tr>

                {(data?.referenceModels || []).map((m) => (
                  <tr key={m.id}>
                    <td className="py-3 pr-3">
                      <div className="flex items-center gap-1.5 font-medium text-white">
                        <span>
                          {m.provider} {m.name}
                        </span>
                        <a
                          href={m.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-slate-500 hover:text-cyan-300"
                          title="Verify on OpenRouter"
                        >
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                      <div className="text-[11px] text-slate-400">{m.typicalUseCase}</div>
                    </td>
                    <td className="py-3 pr-3 font-mono text-slate-300">
                      ${m.inputPerM.toFixed(2)} / ${m.outputPerM.toFixed(2)}
                    </td>
                    <td className="py-3 pr-3 font-mono text-slate-200">
                      ${m.perChatUsd.toFixed(6)}
                    </td>
                    <td className="py-3 pr-3 font-mono text-rose-300">
                      ${(m.perChatUsd * monthlyVolume).toFixed(2)}
                    </td>
                    <td className="py-3 font-mono font-semibold text-emerald-400">
                      {m.savedPct.toFixed(2)}% saved
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Real Examples from Actual Store Conversations */}
        <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-white">
              Real Examples from Your Recent Conversations
            </h2>
            <p className="text-xs text-slate-400">
              Actual cost NeuroRoute paid vs. what each of the 5 generic models would have charged
              for that exact question.
            </p>
          </div>

          <div className="space-y-3">
            {(data?.sampleRuns || []).map((run) => (
              <div
                key={run.id}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-white">{run.prompt}</div>
                  <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300">
                    NeuroRoute ({run.cacheHit ? "Supabase Cache" : run.neuroRouteModel}): $
                    {run.actualCostUsd.toFixed(6)}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5 text-[11px]">
                  {run.perModelCosts.map((c) => (
                    <div
                      key={c.modelId}
                      className="rounded-lg border border-slate-800 bg-[#0D1322] p-2"
                    >
                      <div className="text-slate-400 truncate">{c.modelName}</div>
                      <div className="mt-0.5 font-mono text-slate-200">
                        ${c.costUsd.toFixed(5)}
                      </div>
                      <div className="font-mono text-[10px] text-emerald-400">
                        -{c.savedPct.toFixed(1)}%
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Custom Supabase Cache Ledger */}
        <div className="rounded-2xl border border-slate-800/90 bg-[#0C111D] p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Database className="h-4 w-4 text-emerald-400" />
            <span>Custom Supabase Semantic Cache (Instant $0 Repeat Answers)</span>
          </div>
          {(data?.cacheEntries || []).length === 0 ? (
            <p className="text-xs text-slate-400">
              Ask any product spec question twice (even phrased differently) in the Store to see
              Supabase cache entries and $0 hits accumulate here.
            </p>
          ) : (
            <div className="divide-y divide-slate-800 text-xs">
              {data!.cacheEntries.map((c) => (
                <div key={c.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <div className="text-white font-medium">{c.query_text}</div>
                    <div className="text-[11px] text-slate-400">
                      Original model: {c.source_model}
                    </div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="text-emerald-300">{c.hit_count} cache hits</div>
                    <div className="text-[11px] text-slate-400">
                      Saved ${Number(c.total_cost_saved_usd || 0).toFixed(5)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
