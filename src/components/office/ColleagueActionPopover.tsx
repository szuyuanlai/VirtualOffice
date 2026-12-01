"use client";

import { formatRoleLabel, getStatusIndicator } from "@/lib/format";
import { formatZoneLabel } from "@/lib/office-layout";
import { UserAvatar } from "@/components/common/UserAvatar";
import type { PresenceUserState, WorkspaceMember } from "@/types/database";
import {
  BellOff,
  MessageSquare,
  Monitor,
  Phone,
  X,
} from "lucide-react";

interface ColleagueActionPopoverProps {
  member: WorkspaceMember;
  presence?: PresenceUserState;
  onClose: () => void;
  onInspectDesk: () => void;
  onStartDM: () => void;
  onStartPrivateCall: () => void;
}

export function ColleagueActionPopover({
  member,
  presence,
  onClose,
  onInspectDesk,
  onStartDM,
  onStartPrivateCall,
}: ColleagueActionPopoverProps) {
  const isDnd = presence?.isDnd ?? member.is_dnd;
  const statusNote = presence?.statusNote ?? member.status_note;
  const indicator = getStatusIndicator(isDnd, statusNote);

  return (
    <div className="fixed top-20 left-1/2 z-40 w-80 -translate-x-1/2 rounded-3xl border border-slate-700/90 bg-slate-900/95 p-5 shadow-2xl backdrop-blur-xl">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <UserAvatar
            name={member.display_name}
            avatarUrl={presence?.avatarUrl || member.profiles?.avatar_url}
            avatarColor={member.profiles?.avatar_color}
            sizeClass="h-11 w-11"
            textClass="text-sm"
            statusDotClass={presence ? indicator.dotClass : "bg-slate-600"}
          />
          <div>
            <div className="flex flex-wrap items-center gap-1.5 font-bold text-white">
              <span>{member.display_name}</span>
              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                {formatRoleLabel(member.role)}
              </span>
              {member.job_title?.trim() && (
                <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                  {member.job_title}
                </span>
              )}
            </div>
            <div className="mt-0.5 text-xs text-slate-400">
              {member.seat_id || "流動工位"} ·{" "}
              {presence ? formatZoneLabel(presence.zone) : "離線"}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-slate-300">
        {isDnd && (
          <div className="mb-1 flex items-center gap-1.5 font-semibold text-red-300">
            <BellOff className="h-3.5 w-3.5 text-red-400" />
            勿擾模式開啟中（自動攔截語音通話）
          </div>
        )}
        <div className="flex items-center gap-1.5">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${indicator.dotClass}`}
          />
          <span>狀態備註：{statusNote || "在線工作中"}</span>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-2">
        <button
          type="button"
          onClick={onStartPrivateCall}
          disabled={!presence}
          className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Phone className="h-4 w-4" />
          {presence ? "發起 1對1 私密語音通話" : "同事離線，無法通話"}
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onStartDM}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600/20 px-3 py-2 text-xs font-semibold text-indigo-300 transition hover:bg-indigo-600/35"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            1對1 私訊
          </button>
          <button
            type="button"
            onClick={onInspectDesk}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"
          >
            <Monitor className="h-3.5 w-3.5" />
            查看辦公桌
          </button>
        </div>
      </div>
    </div>
  );
}
