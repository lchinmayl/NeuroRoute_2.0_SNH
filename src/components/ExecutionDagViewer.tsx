"use client";

import React, { useState } from "react";
import type { ExecutionGraphPlan, NodeExecutionTrace } from "@/lib/types";

interface ExecutionDagViewerProps {
  plan?: ExecutionGraphPlan | null;
  traces?: NodeExecutionTrace[];
  compact?: boolean;
}

const NODE_COLORS: Record<string, { border: string; bg: string }> = {
  CACHE_CHECK: { border: "#10B981", bg: "rgba(16,185,129,0.14)" },
  DECISION_ROUTER: { border: "#F59E0B", bg: "rgba(245,158,11,0.12)" },
  LLM_SYNTHESIZE: { border: "#06B6D4", bg: "rgba(6,182,212,0.12)" },
  LLM_REASONING: { border: "#8B5CF6", bg: "rgba(139,92,246,0.14)" },
  ESCALATE_RETRY: { border: "#EC4899", bg: "rgba(236,72,153,0.15)" },
  HUMAN_HANDOFF: { border: "#F43F5E", bg: "rgba(244,63,94,0.15)" },
  EVIDENCE_VERIFIER: { border: "#22C55E", bg: "rgba(34,197,94,0.12)" },
};

export function ExecutionDagViewer({
  plan,
  traces = [],
  compact = false,
}: ExecutionDagViewerProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const traceByKey = new Map(traces.map((t) => [t.nodeKey, t]));
  const rawNodes =
    plan?.nodes && plan.nodes.length > 0
      ? plan.nodes.map((n, idx) => ({
          key: n.key || `node_${idx}`,
          type: n.type || "SQL_PRODUCT_LOOKUP",
          label: n.label || n.type || `Step ${idx + 1}`,
          stageOrder: Number.isFinite(Number(n.stageOrder)) ? Number(n.stageOrder) : idx + 1,
          parallelGroup: n.parallelGroup || null,
          dependsOn: Array.isArray(n.dependsOn)
            ? n.dependsOn
            : idx > 0
              ? [plan.nodes[idx - 1].key || `node_${idx - 1}`]
              : [],
          modelId: n.modelId || null,
          purpose: n.purpose || "",
        }))
      : traces.map((t, idx) => ({
          key: t.nodeKey,
          type: t.nodeType,
          label: t.label,
          stageOrder: Number.isFinite(Number(t.stageOrder)) ? Number(t.stageOrder) : idx + 1,
          parallelGroup: t.parallelGroup,
          dependsOn: Array.isArray(t.dependsOn) ? t.dependsOn : [],
          modelId: t.modelId,
          purpose: t.providerUsed || "",
        }));

  const extraTraces = traces.filter((t) => !rawNodes.some((n) => n.key === t.nodeKey));
  const maxStage = rawNodes.reduce((m, n) => Math.max(m, n.stageOrder), 1);
  const allNodes = [
    ...rawNodes,
    ...extraTraces.map((t, idx) => ({
      key: t.nodeKey,
      type: t.nodeType,
      label: t.label,
      stageOrder: Number.isFinite(Number(t.stageOrder))
        ? Number(t.stageOrder)
        : maxStage + idx + 1,
      parallelGroup: t.parallelGroup,
      dependsOn: Array.isArray(t.dependsOn) ? t.dependsOn : [],
      modelId: t.modelId,
      purpose: "Speculative verification escalation",
    })),
  ];

  if (allNodes.length === 0) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-400">
        No execution graph nodes recorded for this request.
      </div>
    );
  }

  const stageOrders = Array.from(new Set(allNodes.map((n) => n.stageOrder))).sort((a, b) => a - b);
  const nodeW = compact ? 156 : 182;
  const nodeH = compact ? 54 : 64;
  const colGap = compact ? 34 : 44;
  const rowGap = compact ? 14 : 18;
  const padX = 16;
  const padY = 18;

  const maxRows = Math.max(
    1,
    ...stageOrders.map((s) => allNodes.filter((n) => n.stageOrder === s).length)
  );
  const svgW = Math.max(
    360,
    padX * 2 + stageOrders.length * nodeW + Math.max(0, stageOrders.length - 1) * colGap
  );
  const svgH = Math.max(118, padY * 2 + maxRows * nodeH + Math.max(0, maxRows - 1) * rowGap);

  const positions = new Map<string, { x: number; y: number }>();
  stageOrders.forEach((stage, colIdx) => {
    const colNodes = allNodes.filter((n) => n.stageOrder === stage);
    const totalColH = colNodes.length * nodeH + Math.max(0, colNodes.length - 1) * rowGap;
    const startY = (svgH - totalColH) / 2;
    colNodes.forEach((n, rowIdx) => {
      positions.set(n.key, {
        x: padX + colIdx * (nodeW + colGap),
        y: startY + rowIdx * (nodeH + rowGap),
      });
    });
  });

  const activeTrace = selectedKey ? traceByKey.get(selectedKey) : null;
  const activeNode = selectedKey ? allNodes.find((n) => n.key === selectedKey) : null;

  return (
    <div className="space-y-2.5">
      <div className="overflow-x-auto rounded-xl border border-slate-800/90 bg-[#05080F] p-2">
        <svg width={svgW} height={svgH} viewBox={`0 0 ${svgW} ${svgH}`} className="mx-auto block">
          <defs>
            <marker id="dag-arrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
              <polygon points="0 0, 7 3.5, 0 7" fill="#38BDF8" fillOpacity="0.75" />
            </marker>
          </defs>

          {allNodes.map((n) =>
            n.dependsOn.map((dep) => {
              const from = positions.get(dep);
              const to = positions.get(n.key);
              if (!from || !to) return null;
              const x1 = from.x + nodeW;
              const y1 = from.y + nodeH / 2;
              const x2 = to.x;
              const y2 = to.y + nodeH / 2;
              const mx = (x1 + x2) / 2;
              return (
                <path
                  key={`${dep}->${n.key}`}
                  d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke="#38BDF8"
                  strokeOpacity="0.48"
                  strokeWidth="1.6"
                  className="dag-edge-animated"
                  markerEnd="url(#dag-arrow)"
                />
              );
            })
          )}

          {allNodes.map((n) => {
            const pos = positions.get(n.key);
            if (!pos) return null;
            const trace = traceByKey.get(n.key);
            const palette = NODE_COLORS[n.type] || {
              border: "#334155",
              bg: "rgba(30,41,59,0.55)",
            };
            const isSelected = selectedKey === n.key;
            const costLabel = trace ? `$${trace.costUsd.toFixed(6)}` : "$0.000000";
            const latLabel = trace ? `${trace.latencyMs}ms` : "";

            return (
              <g
                key={n.key}
                transform={`translate(${pos.x}, ${pos.y})`}
                onClick={() => setSelectedKey(isSelected ? null : n.key)}
                className="cursor-pointer"
              >
                <rect
                  width={nodeW}
                  height={nodeH}
                  rx={10}
                  fill={palette.bg}
                  stroke={isSelected ? "#38BDF8" : palette.border}
                  strokeWidth={isSelected ? 2.2 : 1.2}
                />
                <text
                  x={10}
                  y={17}
                  fill="#94A3B8"
                  fontSize="9"
                  fontFamily="var(--font-mono)"
                  fontWeight="600"
                >
                  {n.type}
                </text>
                <text x={10} y={33} fill="#F8FAFC" fontSize={compact ? "10.5" : "11"} fontWeight="600">
                  {n.label.length > 22 ? `${n.label.slice(0, 21)}…` : n.label}
                </text>
                <text x={10} y={nodeH - 8} fill="#34D399" fontSize="9.5" fontFamily="var(--font-mono)">
                  {costLabel} {latLabel ? `· ${latLabel}` : ""}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {activeNode && (
        <div className="rounded-xl border border-cyan-500/30 bg-slate-900/85 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono font-semibold text-cyan-300">
              {activeNode.type} · {activeNode.label}
            </span>
            {activeTrace && (
              <span className="font-mono text-emerald-300">
                {activeTrace.providerUsed || "Internal"} · ${activeTrace.costUsd.toFixed(6)} ·{" "}
                {activeTrace.latencyMs}ms
              </span>
            )}
          </div>
          {activeNode.purpose && <p className="mt-1 text-slate-300">{activeNode.purpose}</p>}
          {activeTrace && (
            <div className="mt-2 grid grid-cols-2 gap-2 font-mono text-[11px] text-slate-400">
              <div>
                Tokens: {activeTrace.inputTokens} in / {activeTrace.outputTokens} out
              </div>
              <div>Model: {activeTrace.modelId || "deterministic/sql"}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
