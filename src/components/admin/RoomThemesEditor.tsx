"use client";

import { useState } from "react";
import {
  DEFAULT_ROOM_THEMES,
  isDarkColor,
  ROOM_SURFACE_PRESETS,
  ROOM_THEME_ZONES,
} from "@/lib/office-theme";
import type { RoomColorSet, RoomThemes, RoomThemeZone } from "@/types/database";
import {
  Building2,
  Check,
  Crown,
  Pipette,
  Presentation,
  RotateCcw,
} from "lucide-react";

interface RoomThemesEditorProps {
  value: RoomThemes;
  onChange: (next: RoomThemes) => void;
  disabled?: boolean;
}

const SURFACE_FIELDS: {
  key: keyof RoomColorSet;
  title: string;
  subtitle: string;
}[] = [
  {
    key: "floor",
    title: "地板顏色",
    subtitle: "動態生成帶細緻磚縫與紋理的 3D 地板貼圖",
  },
  {
    key: "wall",
    title: "牆壁顏色",
    subtitle: "套用於該空間四周主牆、側牆與環境背景色調",
  },
  {
    key: "desk",
    title: "桌子顏色",
    subtitle: "套用於該空間的辦公桌／主管桌／會議長桌桌面",
  },
];

function ZoneIcon({ zone }: { zone: RoomThemeZone }) {
  if (zone === "boss") return <Crown className="h-3.5 w-3.5" />;
  if (zone === "meeting") return <Presentation className="h-3.5 w-3.5" />;
  return <Building2 className="h-3.5 w-3.5" />;
}

/**
 * Three-Zone Independent 3D Space Color Palette Customizer (Lobby / Boss Office / Meeting Room).
 * Every surface (Floor / Wall / Desk) provides 4 curated presets + 1 custom HTML5 color picker & Hex readout.
 */
export function RoomThemesEditor({
  value,
  onChange,
  disabled = false,
}: RoomThemesEditorProps) {
  const [activeZone, setActiveZone] = useState<RoomThemeZone>("lobby");
  const zoneMeta =
    ROOM_THEME_ZONES.find((z) => z.id === activeZone) ?? ROOM_THEME_ZONES[0];
  const zoneColors = value[activeZone];
  const zonePresets = ROOM_SURFACE_PRESETS[activeZone];

  function updateColor(surface: keyof RoomColorSet, hex: string) {
    const clean = hex.toLowerCase();
    onChange({
      ...value,
      [activeZone]: {
        ...value[activeZone],
        [surface]: clean,
      },
    });
  }

  function handleResetZone() {
    onChange({
      ...value,
      [activeZone]: { ...DEFAULT_ROOM_THEMES[activeZone] },
    });
  }

  return (
    <div className="space-y-4">
      {/* Three-Zone Segmented Tabs with Live 3-Dot Swatch Preview */}
      <div className="grid grid-cols-3 gap-2 rounded-2xl border border-slate-800 bg-slate-950/80 p-1.5">
        {ROOM_THEME_ZONES.map((z) => {
          const active = z.id === activeZone;
          const colors = value[z.id];
          return (
            <button
              key={z.id}
              type="button"
              disabled={disabled}
              onClick={() => setActiveZone(z.id)}
              className={`flex flex-col items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-bold transition sm:flex-row sm:justify-between ${
                active
                  ? "bg-amber-500 text-slate-950 shadow-md"
                  : "text-slate-300 hover:bg-slate-800/80 hover:text-white"
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                <ZoneIcon zone={z.id} />
                <span>{z.label}</span>
              </span>
              <span className="flex items-center gap-1">
                {(["floor", "wall", "desk"] as const).map((k) => (
                  <span
                    key={k}
                    className={`h-3 w-3 rounded-full border ${
                      active ? "border-slate-950/40" : "border-white/30"
                    }`}
                    style={{ backgroundColor: colors[k] }}
                  />
                ))}
              </span>
            </button>
          );
        })}
      </div>

      {/* Active Zone Header & Live Mini Swatch Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800/90 bg-slate-950/60 px-4 py-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold text-white">
            <span>{zoneMeta.label} 獨立配色設定</span>
            <span className="rounded-md bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
              {activeZone}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-400">{zoneMeta.desc}</p>
        </div>

        <button
          type="button"
          disabled={disabled}
          onClick={handleResetZone}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-slate-300 transition hover:border-amber-400/50 hover:text-white disabled:opacity-40"
        >
          <RotateCcw className="h-3 w-3" />
          恢復此區預設
        </button>
      </div>

      {/* 3 Surface Rows (Floor / Wall / Desk) */}
      <div className="space-y-3">
        {SURFACE_FIELDS.map((field) => {
          const currentHex = zoneColors[field.key].toLowerCase();
          const presets = zonePresets[field.key];
          const isCustomColor = !presets.some(
            (p) => p.hex.toLowerCase() === currentHex
          );

          return (
            <div
              key={field.key}
              className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-white">
                    {field.title}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {field.subtitle}
                  </div>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-[11px] font-semibold uppercase text-slate-200">
                  <span
                    className="h-3.5 w-3.5 rounded-sm border border-white/25"
                    style={{ backgroundColor: currentHex }}
                  />
                  {currentHex}
                </span>
              </div>

              {/* 4 Preset Swatch Buttons + 1 Custom Color Picker */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {presets.map((preset) => {
                  const selected = preset.hex.toLowerCase() === currentHex;
                  const dark = isDarkColor(preset.hex);
                  return (
                    <button
                      key={preset.hex}
                      type="button"
                      disabled={disabled}
                      onClick={() => updateColor(field.key, preset.hex)}
                      className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition ${
                        selected
                          ? "border-amber-400 bg-amber-500/15 ring-1 ring-amber-400/50"
                          : "border-slate-800 bg-slate-900/90 hover:border-slate-600"
                      }`}
                    >
                      <span
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-white/20 shadow-inner"
                        style={{ backgroundColor: preset.hex }}
                      >
                        {selected && (
                          <Check
                            className={`h-3.5 w-3.5 ${
                              dark ? "text-white" : "text-slate-900"
                            }`}
                          />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-[11px] font-semibold text-white">
                          {preset.label}
                        </div>
                        <div className="font-mono text-[9px] uppercase text-slate-400">
                          {preset.hex}
                        </div>
                      </div>
                    </button>
                  );
                })}

                {/* Custom Color Picker (<input type="color"> + Hex readout) */}
                <label
                  className={`flex cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-2 transition ${
                    isCustomColor
                      ? "border-amber-400 bg-amber-500/15 ring-1 ring-amber-400/50"
                      : "border-dashed border-slate-700 bg-slate-900/70 hover:border-indigo-400/60"
                  }`}
                >
                  <span
                    className="relative flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/25 shadow-inner"
                    style={{ backgroundColor: currentHex }}
                  >
                    <Pipette
                      className={`h-3 w-3 ${
                        isDarkColor(currentHex)
                          ? "text-white"
                          : "text-slate-900"
                      }`}
                    />
                    <input
                      type="color"
                      disabled={disabled}
                      value={currentHex}
                      onChange={(e) => updateColor(field.key, e.target.value)}
                      aria-label={`自訂${zoneMeta.label}${field.title}`}
                      className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[11px] font-semibold text-indigo-200">
                      自訂顏色
                    </div>
                    <div className="font-mono text-[9px] uppercase text-slate-400">
                      {currentHex}
                    </div>
                  </div>
                </label>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
