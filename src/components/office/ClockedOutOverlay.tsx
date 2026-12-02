"use client";

import { Building2, Coffee, History, Loader2, LogIn, LogOut } from "lucide-react";

interface ClockedOutOverlayProps {
  workspaceName: string;
  memberName: string;
  loading: boolean;
  loggingOut?: boolean;
  onClockIn: () => void;
  onBackToHub?: () => void;
  onOpenHistory: () => void;
  onSignOut: () => void;
}

export function ClockedOutOverlay({
  workspaceName,
  memberName,
  loading,
  loggingOut = false,
  onClockIn,
  onBackToHub,
  onOpenHistory,
  onSignOut,
}: ClockedOutOverlayProps) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/92 p-6 backdrop-blur-xl">
      <div className="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900/90 p-8 text-center shadow-2xl">
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-indigo-500/15 text-indigo-400">
          <Coffee className="h-8 w-8" />
        </div>
        <h2 className="text-xl font-bold text-white">辛苦了，{memberName}！</h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-400">
          您已完成下班打卡，角色已登出「{workspaceName}」虛擬空間並自動中斷即時語音連線。好好休息吧！
        </p>

        <div className="mt-6 flex flex-col gap-3">
          <button
            type="button"
            disabled={loading}
            onClick={onClockIn}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-60"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <LogIn className="h-4 w-4" />
            )}
            上班打卡並重新進入辦公室
          </button>

          {onBackToHub && (
            <button
              type="button"
              onClick={onBackToHub}
              className="flex w-full items-center justify-center gap-2 rounded-2xl border border-indigo-500/40 bg-indigo-500/15 px-5 py-3 text-xs font-semibold text-indigo-200 transition hover:bg-indigo-500/25"
            >
              <Building2 className="h-4 w-4" />
              返回「選擇辦公室大廳」
            </button>
          )}

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={onOpenHistory}
              className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 px-4 py-2.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              <History className="h-4 w-4" />
              打卡紀錄
            </button>
            <button
              type="button"
              disabled={loggingOut}
              onClick={onSignOut}
              className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 px-4 py-2.5 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loggingOut ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <LogOut className="h-4 w-4" />
              )}
              {loggingOut ? "登出中..." : "登出帳號"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
