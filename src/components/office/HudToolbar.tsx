"use client";

import { useState } from "react";
import Link from "next/link";
import { getStatusIndicator } from "@/lib/format";
import type { OfficeZone, WorkspaceMember } from "@/types/database";
import {
  Armchair,
  Bell,
  BellOff,
  Coffee,
  Crown,
  History,
  Leaf,
  LogOut,
  Monitor,
  Presentation,
  Shirt,
  Smartphone,
  Sparkles,
  X,
} from "lucide-react";

const STATUS_PRESETS = [
  "在線工作中",
  "專注開發中",
  "暫時離席",
  "外出開會",
  "午休中",
];

interface HudToolbarProps {
  currentMember: WorkspaceMember;
  currentZone: OfficeZone;
  powerSaver: boolean;
  onTogglePowerSaver: () => void;
  isDnd: boolean;
  statusNote: string;
  onUpdateStatus: (note: string, dnd: boolean) => Promise<void>;
  onTeleport: (target: "seat" | "lounge" | "meeting_room") => void;
  onOpenMyDesk: () => void;
  onOpenWardrobe: () => void;
  onClockOut: () => void;
  onOpenAttendanceHistory: () => void;
  chatOpen: boolean;
  totalUnread: number;
  onToggleChat: () => void;
}

export function HudToolbar({
  currentMember,
  currentZone,
  powerSaver,
  onTogglePowerSaver,
  isDnd,
  statusNote,
  onUpdateStatus,
  onTeleport,
  onOpenMyDesk,
  onOpenWardrobe,
  onClockOut,
  onOpenAttendanceHistory,
  chatOpen,
  totalUnread,
  onToggleChat,
}: HudToolbarProps) {
  const [statusPopoverOpen, setStatusPopoverOpen] = useState(false);
  const [draftNote, setDraftNote] = useState(statusNote);

  const statusIndicator = getStatusIndicator(isDnd, statusNote);

  async function handleSaveNote(e: React.FormEvent) {
    e.preventDefault();
    await onUpdateStatus(draftNote.trim() || "在線工作中", isDnd);
    setStatusPopoverOpen(false);
  }

  return (
    <div className="pointer-events-none fixed right-0 bottom-4 left-0 z-30 flex justify-center px-3">
      <div className="pointer-events-auto relative flex flex-wrap items-center justify-center gap-1.5 rounded-3xl border border-slate-700/80 bg-slate-900/90 px-3 py-2 shadow-2xl backdrop-blur-2xl">
        {/* Status & DND Popover (Pomodoro timer removed) */}
        {statusPopoverOpen && (
          <div className="absolute bottom-16 left-1/2 w-80 -translate-x-1/2 rounded-3xl border border-slate-700 bg-slate-900/95 p-4 shadow-2xl backdrop-blur-xl">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${statusIndicator.dotClass}`}
                />
                <span className="text-xs font-bold text-white">
                  狀態備註與勿擾設定
                </span>
              </div>
              <button
                type="button"
                onClick={() => setStatusPopoverOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* DND Toggle */}
            <div className="mb-3 flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-950/75 p-3">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                  {isDnd ? (
                    <BellOff className="h-3.5 w-3.5 text-red-400" />
                  ) : (
                    <Bell className="h-3.5 w-3.5 text-emerald-400" />
                  )}
                  勿擾模式 (DND)
                </div>
                <p className="mt-0.5 text-[10px] text-slate-400">
                  攔截語音通話請求，仍接收文字與多媒體訊息
                </p>
              </div>
              <button
                type="button"
                onClick={() => onUpdateStatus(statusNote, !isDnd)}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  isDnd
                    ? "bg-red-500 text-white hover:bg-red-400"
                    : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                }`}
              >
                {isDnd ? "已開啟" : "開啟"}
              </button>
            </div>

            {/* Quick Status Presets + Custom Note */}
            <div className="mb-2 flex flex-wrap gap-1.5">
              {STATUS_PRESETS.map((preset) => {
                const presetDot = getStatusIndicator(false, preset).dotClass;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setDraftNote(preset);
                      void onUpdateStatus(preset, isDnd);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] transition ${
                      statusNote === preset
                        ? "bg-indigo-600 text-white"
                        : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${presetDot}`} />
                    <span>{preset}</span>
                  </button>
                );
              })}
            </div>

            <form onSubmit={handleSaveNote} className="flex gap-1.5">
              <input
                type="text"
                maxLength={40}
                value={draftNote}
                onChange={(e) => setDraftNote(e.target.value)}
                placeholder="自訂狀態備註（例如：吃飯中）..."
                className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                儲存
              </button>
            </form>
          </div>
        )}

        {/* Group 1: Attendance Clock-Out & History */}
        <div className="flex items-center gap-1 border-r border-slate-800 pr-2">
          <button
            type="button"
            onClick={onClockOut}
            title="下班打卡（將角色登出空間並記錄時間）"
            className="inline-flex items-center gap-1.5 rounded-2xl bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/25"
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">下班打卡</span>
          </button>
          <button
            type="button"
            onClick={onOpenAttendanceHistory}
            title="查看個人上下班打卡紀錄"
            className="rounded-2xl p-2 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <History className="h-4 w-4" />
          </button>
        </div>

        {/* Group 2: Quick Teleport */}
        <div className="flex items-center gap-1 border-r border-slate-800 pr-2">
          <button
            type="button"
            onClick={() => onTeleport("seat")}
            title={
              currentMember.seat_id
                ? `瞬移回專屬座位 ${currentMember.seat_id}`
                : "尚無專屬座位，瞬移至流動工位"
            }
            className={`inline-flex items-center gap-1.5 rounded-2xl px-3 py-2 text-xs font-medium transition ${
              currentZone === "desk"
                ? "bg-indigo-600 text-white"
                : "text-slate-300 hover:bg-slate-800"
            }`}
          >
            <Armchair className="h-4 w-4" />
            <span className="hidden md:inline">
              {currentMember.seat_id ? "我的座位" : "座位"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onTeleport("lounge")}
            title="瞬移至共享流動工位區"
            className={`inline-flex items-center gap-1.5 rounded-2xl px-3 py-2 text-xs font-medium transition ${
              currentZone === "lounge"
                ? "bg-teal-600 text-white"
                : "text-slate-300 hover:bg-slate-800"
            }`}
          >
            <Coffee className="h-4 w-4" />
            <span className="hidden md:inline">流動工位</span>
          </button>

          <button
            type="button"
            onClick={() => onTeleport("meeting_room")}
            title="瞬移至會議室（解鎖多人語音與虛擬投影幕）"
            className={`inline-flex items-center gap-1.5 rounded-2xl px-3 py-2 text-xs font-medium transition ${
              currentZone === "meeting_room"
                ? "bg-cyan-600 text-white"
                : "text-slate-300 hover:bg-slate-800"
            }`}
          >
            <Presentation className="h-4 w-4" />
            <span className="hidden md:inline">會議室</span>
          </button>
        </div>

        {/* Group 3: Unified Status & DND Button */}
        <button
          type="button"
          onClick={() => {
            setDraftNote(statusNote);
            setStatusPopoverOpen((v) => !v);
          }}
          className={`inline-flex items-center gap-2 rounded-2xl px-3 py-2 text-xs font-semibold transition ${
            isDnd
              ? "bg-red-500/15 text-red-200 ring-1 ring-red-500/40 hover:bg-red-500/25"
              : "bg-slate-800/90 text-slate-200 hover:bg-slate-700"
          }`}
        >
          <span
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${statusIndicator.dotClass}`}
          />
          {isDnd && <BellOff className="h-3.5 w-3.5 shrink-0 text-red-400" />}
          <span className="max-w-[96px] truncate">
            {statusIndicator.label}
          </span>
        </button>

        {/* Group 4: My Virtual Desk & Wardrobe */}
        <button
          type="button"
          onClick={onOpenMyDesk}
          title="開啟我的虛擬辦公桌（待辦、行事曆、檔案提交、便條紙）"
          className="inline-flex items-center gap-1.5 rounded-2xl bg-slate-800/90 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
        >
          <Monitor className="h-4 w-4 text-indigo-400" />
          <span className="hidden lg:inline">我的辦公桌</span>
        </button>

        <button
          type="button"
          onClick={onOpenWardrobe}
          title="開啟虛擬更衣室（更換 3D 角色服裝顏色）"
          className="inline-flex items-center gap-1.5 rounded-2xl bg-slate-800/90 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
        >
          <Shirt className="h-4 w-4 text-sky-400" />
          <span className="hidden lg:inline">更衣室</span>
        </button>

        {/* Group 5: One-Click Power Saver / UI-Only Toggle */}
        <button
          type="button"
          onClick={onTogglePowerSaver}
          title="切換 3D 空間 / 省電純介面模式（關閉 3D 渲染降低耗電）"
          className={`inline-flex items-center gap-1.5 rounded-2xl px-3 py-2 text-xs font-semibold transition ${
            powerSaver
              ? "bg-emerald-600 text-white"
              : "bg-slate-800/90 text-slate-200 hover:bg-slate-700"
          }`}
        >
          {powerSaver ? (
            <>
              <Sparkles className="h-4 w-4" />
              <span className="hidden sm:inline">開啟 3D</span>
            </>
          ) : (
            <>
              <Leaf className="h-4 w-4 text-emerald-400" />
              <span className="hidden sm:inline">省電模式</span>
            </>
          )}
        </button>

        {/* Group 6: Virtual Phone Chat Button with Unread Red Dot Badge */}
        <button
          type="button"
          onClick={onToggleChat}
          className={`relative inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-2 text-xs font-semibold transition ${
            chatOpen
              ? "bg-indigo-600 text-white"
              : "bg-indigo-600/20 text-indigo-200 hover:bg-indigo-600/35"
          }`}
        >
          <Smartphone className="h-4 w-4" />
          <span className="hidden sm:inline">虛擬手機</span>
          {totalUnread > 0 && (
            <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white shadow">
              {totalUnread > 99 ? "99+" : totalUnread}
            </span>
          )}
        </button>

        {/* Group 7: Owner Admin Dashboard Link */}
        {currentMember.role === "owner" && (
          <Link
            href="/admin"
            className="inline-flex items-center gap-1.5 rounded-2xl border border-amber-500/30 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/25"
          >
            <Crown className="h-4 w-4" />
            <span className="hidden sm:inline">老闆後台</span>
          </Link>
        )}
      </div>
    </div>
  );
}
