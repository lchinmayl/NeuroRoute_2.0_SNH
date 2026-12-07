"use client";

import React from "react";
import {
  BatteryCharging,
  Camera,
  Cpu,
  HardDrive,
  Headphones,
  Keyboard,
  Laptop,
  Monitor,
  Mouse,
  Server,
  Tablet,
} from "lucide-react";

interface ProductVisualProps {
  category: string;
  name: string;
  brand: string;
}

const CATEGORY_STYLES: Record<string, { bg: string; iconColor: string }> = {
  laptops: { bg: "from-slate-50 to-blue-50/70", iconColor: "text-blue-600" },
  gpus: { bg: "from-slate-50 to-emerald-50/70", iconColor: "text-emerald-600" },
  workstations: { bg: "from-slate-50 to-indigo-50/70", iconColor: "text-indigo-600" },
  monitors: { bg: "from-slate-50 to-sky-50/70", iconColor: "text-sky-600" },
  audio: { bg: "from-slate-50 to-amber-50/70", iconColor: "text-amber-600" },
  peripherals: { bg: "from-slate-50 to-violet-50/70", iconColor: "text-violet-600" },
  accessories: { bg: "from-slate-50 to-teal-50/70", iconColor: "text-teal-600" },
  cameras: { bg: "from-slate-50 to-rose-50/70", iconColor: "text-rose-600" },
  tablets: { bg: "from-slate-50 to-purple-50/70", iconColor: "text-purple-600" },
};

export function ProductVisual({ category, name, brand }: ProductVisualProps) {
  const style = CATEGORY_STYLES[category] || CATEGORY_STYLES.laptops;
  const lower = name.toLowerCase();

  let Icon = Laptop;
  if (category === "gpus") Icon = Cpu;
  else if (category === "workstations") Icon = Server;
  else if (category === "monitors") Icon = Monitor;
  else if (category === "audio") Icon = Headphones;
  else if (category === "peripherals") Icon = lower.includes("mouse") ? Mouse : Keyboard;
  else if (category === "accessories")
    Icon = lower.includes("ssd") ? HardDrive : BatteryCharging;
  else if (category === "cameras") Icon = Camera;
  else if (category === "tablets") Icon = Tablet;

  return (
    <div
      className={`relative flex h-40 w-full items-center justify-center rounded-xl bg-gradient-to-br ${style.bg} border border-slate-100 overflow-hidden`}
    >
      <Icon className={`h-16 w-16 ${style.iconColor} stroke-[1.4]`} />
      <span className="absolute left-2.5 top-2.5 rounded-md bg-white/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600 border border-slate-200/80 shadow-xs">
        {brand}
      </span>
    </div>
  );
}
