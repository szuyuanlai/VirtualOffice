"use client";

import { useMemo } from "react";
import { ALL_SEAT_IDS, formatZoneLabel } from "@/lib/office-layout";
import { formatRoleLabel, getStatusIndicator } from "@/lib/format";
import { UserAvatar } from "@/components/common/UserAvatar";
import type {
  OfficeZone,
  PresenceUserState,
  SeatId,
  WorkspaceMember,
} from "@/types/database";
import {
  BellOff,
  Coffee,
  Leaf,
  MessageSquare,
  Monitor,
  Phone,
  Presentation,
  StickyNote,
  Users,
} from "lucide-react";

interface PowerSaverViewProps {
  currentMember: WorkspaceMember;
  activeMembers: WorkspaceMember[];
  peers: Record<string, PresenceUserState>;
  currentZone: OfficeZone;
  activeProjectionPresenter: string | null;
  onClickDesk: (member: WorkspaceMember) => void;
  onStartDM: (memberId: string) => void;
  onStartCall: (memberId: string, name: string) => void;
  onTeleport: (target: "seat" | "lounge" | "meeting_room") => void;
}

export function PowerSaverView({
  currentMember,
  activeMembers,
  peers,
  currentZone,
  activeProjectionPresenter,
  onClickDesk,
  onStartDM,
  onStartCall,
  onTeleport,
}: PowerSaverViewProps) {
  const occupantBySeat = useMemo(() => {
    const map = new Map<SeatId, WorkspaceMember>();
    activeMembers.forEach((m) => {
      if (m.seat_id) map.set(m.seat_id, m);
    });
    return map;
  }, [activeMembers]);

  const loungeMembers = useMemo(
    () => activeMembers.filter((m) => !m.seat_id),
    [activeMembers]
  );

  const onlineList = useMemo(() => Object.values(peers), [peers]);
  const meetingPeers = useMemo(
    () => onlineList.filter((p) => p.zone === "meeting_room"),
    [onlineList]
  );

  return (
    <div className="h-full w-full overflow-y-auto bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 px-6 pt-20 pb-28">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Power Saver Status Banner */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-emerald-500/25 bg-emerald-500/10 p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-300">
              <Leaf className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">
                省電／純介面模式已開啟（3D Canvas 已暫停渲染）
              </h2>
              <p className="text-xs text-emerald-200/80">
                大幅降低 CPU / GPU 耗能。您目前位於「{formatZoneLabel(currentZone)}
                」，所有辦公桌、聊天、語音通話與會議室投影功能仍可完整操作。
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-300">
            <span className="rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-1.5">
              在線人數：<strong className="text-emerald-300">{onlineList.length}</strong>
            </span>
          </div>
        </div>

        {/* 10 Dedicated Seats Grid */}
        <section className="rounded-3xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-bold text-white">
              <Monitor className="h-4 w-4 text-indigo-400" />
              專屬辦公區（10 席座位 · 點擊開啟虛擬辦公桌）
            </h3>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {ALL_SEAT_IDS.map((seatId) => {
              const occ = occupantBySeat.get(seatId);
              const presence = occ ? peers[occ.id] : undefined;
              const isSelf = occ?.id === currentMember.id;
              const seatIndicator = presence
                ? getStatusIndicator(presence.isDnd, presence.statusNote)
                : null;

              return (
                <div
                  key={seatId}
                  onClick={() => occ && onClickDesk(occ)}
                  className={`flex flex-col justify-between rounded-2xl border p-3.5 transition ${
                    occ
                      ? isSelf
                        ? "cursor-pointer border-indigo-500/60 bg-indigo-500/10 hover:bg-indigo-500/15"
                        : "cursor-pointer border-slate-700/80 bg-slate-950/70 hover:border-indigo-500/40"
                      : "border-dashed border-slate-800 bg-slate-950/30"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] font-bold text-slate-400">
                      {seatId}
                    </span>
                    {occ && (
                      <span
                        className={`h-2.5 w-2.5 rounded-full ${
                          seatIndicator ? seatIndicator.dotClass : "bg-slate-600"
                        }`}
                      />
                    )}
                  </div>

                  {occ ? (
                    <div className="mt-2 space-y-1.5">
                      <div className="flex items-center gap-1.5 font-semibold text-white">
                        <span className="truncate text-sm">
                          {occ.display_name}
                        </span>
                        {isSelf && (
                          <span className="rounded bg-indigo-500/25 px-1 py-0.5 text-[9px] text-indigo-200">
                            我
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[11px] text-slate-400">
                        {presence?.statusNote || occ.status_note || "在線工作中"}
                      </div>
                      {occ.sticky_note?.trim() && (
                        <div className="flex items-center gap-1 truncate rounded bg-amber-300/15 px-1.5 py-0.5 text-[10px] text-amber-200">
                          <StickyNote className="h-3 w-3 shrink-0" />
                          <span className="truncate">{occ.sticky_note}</span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="mt-4 text-xs text-slate-600">空位</div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Bottom Grid: Shared Lounge + Meeting Room */}
        <div className="grid gap-6 md:grid-cols-2">
          {/* Lounge */}
          <section className="rounded-3xl border border-teal-500/25 bg-slate-900/60 p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-bold text-teal-300">
                <Coffee className="h-4 w-4" />
                共享流動工位區 ({loungeMembers.length})
              </h3>
              <button
                type="button"
                onClick={() => onTeleport("lounge")}
                className="rounded-xl bg-teal-500/15 px-3 py-1 text-xs font-medium text-teal-300 hover:bg-teal-500/25"
              >
                傳送至此區
              </button>
            </div>
            {loungeMembers.length === 0 ? (
              <p className="text-xs text-slate-500">
                目前沒有未分配固定座位的流動工位成員。
              </p>
            ) : (
              <div className="space-y-2">
                {loungeMembers.map((m) => {
                  const p = peers[m.id];
                  const loungeIndicator = p
                    ? getStatusIndicator(p.isDnd, p.statusNote)
                    : null;
                  return (
                    <div
                      key={m.id}
                      className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => onClickDesk(m)}
                        className="flex items-center gap-2 text-left hover:text-indigo-300"
                      >
                        <span
                          className={`h-2.5 w-2.5 rounded-full ${
                            loungeIndicator
                              ? loungeIndicator.dotClass
                              : "bg-slate-600"
                          }`}
                        />
                        <span className="font-semibold text-white">
                          {m.display_name}
                        </span>
                        <span className="text-slate-400">
                          · {p?.statusNote || m.status_note}
                        </span>
                      </button>
                      {m.id !== currentMember.id && (
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => onStartDM(m.id)}
                            className="rounded-lg bg-slate-800 p-1.5 text-indigo-300 hover:bg-slate-700"
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={!p}
                            onClick={() => onStartCall(m.id, m.display_name)}
                            className="rounded-lg bg-slate-800 p-1.5 text-emerald-300 hover:bg-slate-700 disabled:opacity-40"
                          >
                            <Phone className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Meeting Room */}
          <section className="rounded-3xl border border-cyan-500/25 bg-slate-900/60 p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-bold text-cyan-300">
                <Presentation className="h-4 w-4" />
                多人語音會議室 ({meetingPeers.length} 人在內)
              </h3>
              <button
                type="button"
                onClick={() => onTeleport("meeting_room")}
                className="rounded-xl bg-cyan-500/20 px-3 py-1 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/30"
              >
                {currentZone === "meeting_room"
                  ? "您目前在會議室內"
                  : "一鍵進入會議室"}
              </button>
            </div>
            <p className="text-xs text-slate-400">
              進入會議室後將於左側解鎖多人語音頻道與虛擬投影幕（螢幕簡報分享）。
            </p>
            {activeProjectionPresenter && (
              <div className="mt-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200">
                目前投影中：{activeProjectionPresenter}
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {meetingPeers.length === 0 ? (
                <span className="text-xs text-slate-500">目前會議室空無一人</span>
              ) : (
                meetingPeers.map((peer) => (
                  <span
                    key={peer.memberId}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-200"
                  >
                    <Users className="h-3.5 w-3.5 text-cyan-400" />
                    {peer.displayName}
                  </span>
                ))
              )}
            </div>
          </section>
        </div>

        {/* All Online Colleagues Quick Bar */}
        <section className="rounded-3xl border border-slate-800 bg-slate-900/60 p-5">
          <h3 className="mb-3 text-sm font-bold text-white">
            在線同事快速聯繫 ({onlineList.length})
          </h3>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {onlineList.map((peer) => {
              const member = activeMembers.find((m) => m.id === peer.memberId);
              const isSelf = peer.memberId === currentMember.id;
              const indicator = getStatusIndicator(peer.isDnd, peer.statusNote);
              return (
                <div
                  key={peer.memberId}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 p-3 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <UserAvatar
                      name={peer.displayName}
                      avatarUrl={peer.avatarUrl || member?.profiles?.avatar_url}
                      avatarColor={peer.avatarColor}
                      sizeClass="h-8 w-8"
                      textClass="text-[11px]"
                      statusDotClass={indicator.dotClass}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-semibold text-white">
                        <span className="truncate">
                          {peer.displayName}
                          {isSelf ? " (我)" : ""}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {member?.job_title?.trim() || formatRoleLabel(peer.role)}
                        </span>
                        {peer.isDnd && (
                          <BellOff className="h-3 w-3 text-red-400" />
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-400">
                        {formatZoneLabel(peer.zone)} · {peer.statusNote}
                      </div>
                    </div>
                  </div>
                  {!isSelf && member && (
                    <div className="flex shrink-0 gap-1">
                      <button
                        type="button"
                        onClick={() => onClickDesk(member)}
                        title="查看辦公桌"
                        className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
                      >
                        <Monitor className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onStartDM(member.id)}
                        title="發送私訊"
                        className="rounded-lg bg-slate-800 p-1.5 text-indigo-300 hover:bg-slate-700"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onStartCall(member.id, member.display_name)
                        }
                        title="私密語音通話"
                        className="rounded-lg bg-slate-800 p-1.5 text-emerald-300 hover:bg-slate-700"
                      >
                        <Phone className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
