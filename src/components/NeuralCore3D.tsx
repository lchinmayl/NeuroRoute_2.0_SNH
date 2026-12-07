"use client";

import React, { useEffect, useRef } from "react";
import type { RoutingTier } from "@/lib/types";

interface NeuralCore3DProps {
  activeTier?: RoutingTier | null;
  isProcessing?: boolean;
  className?: string;
}

const TIER_COLORS: Record<string, { primary: string; secondary: string; glow: string }> = {
  semantic_cache: {
    primary: "#10B981",
    secondary: "#34D399",
    glow: "rgba(16, 185, 129, 0.38)",
  },
  deterministic_rule: {
    primary: "#06B6D4",
    secondary: "#67E8F9",
    glow: "rgba(6, 182, 212, 0.38)",
  },
  decisions_api: {
    primary: "#F59E0B",
    secondary: "#FCD34D",
    glow: "rgba(245, 158, 11, 0.36)",
  },
  qwen_fallback: {
    primary: "#8B5CF6",
    secondary: "#C4B5FD",
    glow: "rgba(139, 92, 246, 0.42)",
  },
};

export function NeuralCore3D({
  activeTier = "deterministic_rule",
  isProcessing = false,
  className = "",
}: NeuralCore3DProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const tierRef = useRef(activeTier);
  const busyRef = useRef(isProcessing);

  tierRef.current = activeTier;
  busyRef.current = isProcessing;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animId = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    // Fibonacci sphere 3D nodes
    const nodeCount = 46;
    const nodes: Array<{ x: number; y: number; z: number; size: number }> = [];
    const phi = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < nodeCount; i++) {
      const y = 1 - (i / (nodeCount - 1)) * 2;
      const radius = Math.sqrt(1 - y * y);
      const theta = phi * i;
      nodes.push({
        x: Math.cos(theta) * radius,
        y,
        z: Math.sin(theta) * radius,
        size: i % 5 === 0 ? 3.2 : 1.9,
      });
    }

    let angleY = 0;
    let angleX = 0.25;
    let pulsePhase = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(120, Math.floor(rect.width * dpr));
      canvas.height = Math.max(120, Math.floor(rect.height * dpr));
    };
    resize();
    window.addEventListener("resize", resize);

    const render = () => {
      const w = canvas.width;
      const h = canvas.height;
      const cx = w / 2;
      const cy = h / 2;
      const R = Math.min(w, h) * 0.34;

      const palette = TIER_COLORS[tierRef.current || "deterministic_rule"] || TIER_COLORS.deterministic_rule;
      const speed = busyRef.current ? 0.022 : 0.0055;
      angleY += speed;
      angleX += speed * 0.35;
      pulsePhase += busyRef.current ? 0.09 : 0.03;

      ctx.clearRect(0, 0, w, h);

      // Ambient radial core glow
      const grad = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, R * 1.45);
      grad.addColorStop(0, palette.glow);
      grad.addColorStop(0.55, "rgba(14, 19, 31, 0.18)");
      grad.addColorStop(1, "rgba(7, 9, 15, 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Outer orbital ring
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angleY * 0.3);
      ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
      ctx.lineWidth = 1 * dpr;
      ctx.beginPath();
      ctx.ellipse(0, 0, R * 1.24, R * 0.44, 0.35, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      const cosY = Math.cos(angleY);
      const sinY = Math.sin(angleY);
      const cosX = Math.cos(angleX);
      const sinX = Math.sin(angleX);

      const projected = nodes.map((n, idx) => {
        const x1 = n.x * cosY - n.z * sinY;
        const z1 = n.z * cosY + n.x * sinY;
        const y2 = n.y * cosX - z1 * sinX;
        const z2 = z1 * cosX + n.y * sinX;
        const perspective = 2.6 / (2.6 - z2);
        const pulse = 1 + 0.08 * Math.sin(pulsePhase + idx * 0.4);
        return {
          px: cx + x1 * R * perspective * pulse,
          py: cy + y2 * R * perspective * pulse,
          z: z2,
          scale: perspective,
          size: n.size,
        };
      });

      // Synapse connections
      for (let i = 0; i < projected.length; i++) {
        for (let j = i + 1; j < projected.length; j++) {
          const a = projected[i];
          const b = projected[j];
          const dx = a.px - b.px;
          const dy = a.py - b.py;
          const dist = Math.sqrt(dx * dx + dy * dy);
          const threshold = R * 0.62;
          if (dist < threshold) {
            const alpha = (1 - dist / threshold) * 0.36 * ((a.z + b.z + 2) / 4);
            ctx.strokeStyle =
              i % 4 === 0 ? palette.primary : `rgba(148, 163, 184, ${Math.max(0.05, alpha)})`;
            ctx.globalAlpha = Math.max(0.08, Math.min(0.7, alpha));
            ctx.lineWidth = (busyRef.current ? 1.3 : 0.9) * dpr;
            ctx.beginPath();
            ctx.moveTo(a.px, a.py);
            ctx.lineTo(b.px, b.py);
            ctx.stroke();
          }
        }
      }
      ctx.globalAlpha = 1;

      // Sort back-to-front and draw glowing nodes
      const sorted = [...projected].sort((a, b) => a.z - b.z);
      for (let i = 0; i < sorted.length; i++) {
        const p = sorted[i];
        const depthAlpha = Math.max(0.25, Math.min(1, (p.z + 1.2) / 2.2));
        ctx.beginPath();
        ctx.arc(p.px, p.py, p.size * p.scale * dpr, 0, Math.PI * 2);
        ctx.fillStyle = i % 3 === 0 ? palette.secondary : palette.primary;
        ctx.globalAlpha = depthAlpha;
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className={`h-full w-full ${className}`}
      aria-label="3D Adaptive Neural Routing Topology"
    />
  );
}
