"use client";

import { useState } from "react";
import { formatRoleLabel } from "@/lib/format";
import type { MemberRole } from "@/types/database";
import { Check, Crown, Loader2, Palette, Shield, Shirt, User, X } from "lucide-react";

const OUTFIT_PRESETS = [
  { name: "科技藍", hex: "#3b82f6" },
  { name: "靛紫藍", hex: "#6366f1" },
  { name: "翡翠綠", hex: "#10b981" },
  { name: "湖水青", hex: "#06b6d4" },
  { name: "暖陽橘", hex: "#f97316" },
  { name: "玫瑰粉", hex: "#ec4899" },
  { name: "酒韻紅", hex: "#dc2626" },
  { name: "典雅紫", hex: "#8b5cf6" },
  { name: "琥珀金", hex: "#d97706" },
  { name: "深石板", hex: "#334155" },
  { name: "森林綠", hex: "#15803d" },
  { name: "珊瑚紅", hex: "#f43f5e" },
];

interface WardrobeModalProps {
  role: MemberRole;
  displayName: string;
  currentColor: string;
  onClose: () => void;
  onSaveColor: (newColor: string) => Promise<void>;
}

export function WardrobeModal({
  role,
  displayName,
  currentColor,
  onClose,
  onSaveColor,
}: WardrobeModalProps) {
  const [selectedColor, setSelectedColor] = useState(
    currentColor || "#3b82f6"
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const roleStyleDescription =
    role === "owner"
      ? "老闆專屬造型：正式西裝外套翻領＋白襯衫領帶＋金色胸針＋迷你金皇冠"
      : role === "manager"
      ? "部門主管造型：有領白襯衫＋層次西裝背心＋胸前銀色主管識別徽章"
      : "一般員工造型：簡約圓領休閒上衣＋俐落深色長褲";

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      await onSaveColor(selectedColor);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "儲存服裝顏色失敗");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-md">
      <div className="w-full max-w-md overflow-hidden rounded-3xl border border-slate-700/80 bg-slate-900/95 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-400">
              <Shirt className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">虛擬更衣室</h2>
              <p className="text-xs text-slate-400">
                更換服裝主色，全辦公室 3D 角色將即時同步換裝
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 p-6">
          {/* Live Stylized Preview Card */}
          <div className="flex items-center gap-4 rounded-2xl border border-slate-800 bg-slate-950/75 p-4">
            <div className="relative flex h-20 w-20 shrink-0 flex-col items-center justify-center rounded-2xl bg-gradient-to-b from-slate-100 to-slate-200 shadow-inner">
              {role === "owner" && (
                <Crown className="mb-0.5 h-4 w-4 text-amber-500 drop-shadow" />
              )}
              <div className="h-5 w-5 rounded-full bg-amber-100 ring-1 ring-slate-300" />
              <div
                className="relative mt-1 flex h-8 w-10 items-center justify-center rounded-t-xl rounded-b-md shadow"
                style={{ backgroundColor: selectedColor }}
              >
                {role === "owner" && (
                  <>
                    <div className="h-5 w-2.5 rounded-b bg-white" />
                    <div className="absolute top-1.5 left-1.5 h-1.5 w-1.5 rounded-full bg-amber-300" />
                  </>
                )}
                {role === "manager" && (
                  <>
                    <div className="absolute top-0 h-2 w-4 rounded-b bg-white" />
                    <div className="absolute top-2.5 right-1.5 h-2 w-1.5 rounded-sm bg-slate-200" />
                  </>
                )}
              </div>
              <div className="mt-0.5 flex gap-1">
                <div className="h-2.5 w-3 rounded-b bg-slate-800" />
                <div className="h-2.5 w-3 rounded-b bg-slate-800" />
              </div>
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-bold text-white">
                  {displayName}
                </span>
                <span className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-indigo-300">
                  {role === "owner" ? (
                    <Crown className="h-3 w-3 text-amber-400" />
                  ) : role === "manager" ? (
                    <Shield className="h-3 w-3 text-cyan-400" />
                  ) : (
                    <User className="h-3 w-3 text-slate-400" />
                  )}
                  {formatRoleLabel(role)}
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                {roleStyleDescription}
              </p>
              <div className="mt-1.5 font-mono text-[11px] text-slate-300">
                目前服裝色碼：{selectedColor.toUpperCase()}
              </div>
            </div>
          </div>

          {/* Preset Swatches */}
          <div>
            <div className="mb-2.5 text-xs font-semibold text-slate-300">
              精選服裝色票
            </div>
            <div className="grid grid-cols-6 gap-2.5">
              {OUTFIT_PRESETS.map((swatch) => {
                const active =
                  selectedColor.toLowerCase() === swatch.hex.toLowerCase();
                return (
                  <button
                    key={swatch.hex}
                    type="button"
                    title={swatch.name}
                    onClick={() => setSelectedColor(swatch.hex)}
                    className={`relative flex h-10 w-full items-center justify-center rounded-xl transition hover:scale-105 ${
                      active
                        ? "ring-2 ring-white ring-offset-2 ring-offset-slate-900"
                        : "ring-1 ring-white/15"
                    }`}
                    style={{ backgroundColor: swatch.hex }}
                  >
                    {active && <Check className="h-4 w-4 text-white drop-shadow" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Color Picker */}
          <div className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-950/60 px-4 py-3">
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <Palette className="h-4 w-4 text-indigo-400" />
              <span>自訂調色盤</span>
            </div>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="color"
                value={selectedColor}
                onChange={(e) => setSelectedColor(e.target.value)}
                className="h-8 w-12 cursor-pointer rounded-lg border border-slate-700 bg-transparent"
              />
              <span className="font-mono text-xs text-slate-300">
                {selectedColor.toUpperCase()}
              </span>
            </label>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          {/* Actions */}
          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-700 px-4 py-2.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>套用新服裝顏色</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
