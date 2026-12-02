"use client";

import { useEffect, useRef } from "react";
import type { PresenceUserState } from "@/types/database";
import {
  Maximize2,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  PhoneOff,
  Presentation,
  Users,
  Volume2,
  X,
} from "lucide-react";

interface MeetingRoomPanelProps {
  inMeetingRoom: boolean;
  roomName?: string;
  meetingRoomPeers: PresenceUserState[];
  inMeetingAudio: boolean;
  meetingMuted: boolean;
  isSharingScreen: boolean;
  activeProjectionStream: MediaStream | null;
  activeProjectionPresenter: string | null;
  projectionExpanded: boolean;
  onExpandProjection: () => void;
  onCloseProjection: () => void;
  onJoinAudio: () => void;
  onLeaveAudio: () => void;
  onToggleMute: () => void;
  onStartScreenShare: () => void;
  onStopScreenShare: () => void;
}

function ProjectionVideo({
  stream,
  className,
}: {
  stream: MediaStream;
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    void el.play().catch(() => {});
  }, [stream]);

  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      className={className}
    />
  );
}

export function MeetingRoomPanel({
  inMeetingRoom,
  roomName,
  meetingRoomPeers,
  inMeetingAudio,
  meetingMuted,
  isSharingScreen,
  activeProjectionStream,
  activeProjectionPresenter,
  projectionExpanded,
  onExpandProjection,
  onCloseProjection,
  onJoinAudio,
  onLeaveAudio,
  onToggleMute,
  onStartScreenShare,
  onStopScreenShare,
}: MeetingRoomPanelProps) {
  // Support pressing ESC to close the expanded HD Projection Screen modal
  useEffect(() => {
    if (!projectionExpanded) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onCloseProjection();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onCloseProjection, projectionExpanded]);

  if (!inMeetingRoom) return null;

  return (
    <>
      <div className="fixed top-20 left-4 z-30 w-80 max-w-[calc(100vw-2rem)] rounded-3xl border border-cyan-500/35 bg-slate-900/92 p-4 shadow-2xl backdrop-blur-xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-cyan-500/20 text-cyan-300">
              <Presentation className="h-4 w-4" />
            </div>
            <div>
              <div className="text-xs font-bold text-white">
                {roomName ? `${roomName} · 多人語音與投影` : "多人會議室已解鎖"}
              </div>
              <div className="flex items-center gap-1 text-[10px] text-cyan-300">
                <Users className="h-3 w-3" />
                <span>室內成員：{meetingRoomPeers.length} 人</span>
              </div>
            </div>
          </div>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
              inMeetingAudio
                ? "bg-emerald-500/20 text-emerald-300"
                : "bg-slate-800 text-slate-400"
            }`}
          >
            {inMeetingAudio ? "語音已連線" : "靜音旁聽中"}
          </span>
        </div>

        {/* Attendees badges with live mic open/muted status */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {meetingRoomPeers.map((peer) => {
            const micOpen = Boolean(peer.inMeetingAudio && !peer.meetingMuted);
            return (
              <span
                key={peer.memberId}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/70 px-2 py-1 text-[11px] text-slate-200"
              >
                <span
                  className={`inline-flex h-4 w-4 items-center justify-center rounded-full border text-white ${
                    micOpen
                      ? "border-emerald-400/50 bg-emerald-500/35"
                      : "border-red-400/50 bg-red-500/35"
                  }`}
                >
                  {micOpen ? (
                    <Mic className="h-2.5 w-2.5" />
                  ) : (
                    <MicOff className="h-2.5 w-2.5" />
                  )}
                </span>
                <span>{peer.displayName}</span>
                {peer.isSharingScreen && (
                  <span className="text-[10px] text-cyan-300">(投影中)</span>
                )}
              </span>
            );
          })}
        </div>

        {/* Multi-user Voice Controls */}
        <div className="mt-3 flex gap-2">
          {!inMeetingAudio ? (
            <button
              type="button"
              onClick={onJoinAudio}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500"
            >
              <Volume2 className="h-3.5 w-3.5" />
              加入多人語音頻道
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onToggleMute}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                  meetingMuted
                    ? "bg-amber-500/20 text-amber-300 hover:bg-amber-500/30"
                    : "bg-slate-800 text-white hover:bg-slate-700"
                }`}
              >
                {meetingMuted ? (
                  <>
                    <MicOff className="h-3.5 w-3.5" />
                    已靜音
                  </>
                ) : (
                  <>
                    <Mic className="h-3.5 w-3.5 text-emerald-400" />
                    發言中
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={onLeaveAudio}
                title="離開會議語音"
                className="rounded-xl bg-rose-600/20 px-3 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-600/35"
              >
                <PhoneOff className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>

        {/* Virtual Projection Screen Controls */}
        <div className="mt-2.5">
          {!isSharingScreen ? (
            <button
              type="button"
              onClick={onStartScreenShare}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
            >
              <MonitorUp className="h-3.5 w-3.5" />
              虛擬投影幕：分享螢幕／簡報
            </button>
          ) : (
            <button
              type="button"
              onClick={onStopScreenShare}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-rose-500"
            >
              <MonitorOff className="h-3.5 w-3.5" />
              停止螢幕投影
            </button>
          )}
        </div>

        {/* Active Projection Screen Mini-Preview */}
        {activeProjectionStream && (
          <div className="mt-3 overflow-hidden rounded-2xl border border-cyan-500/40 bg-black">
            <div className="flex items-center justify-between bg-slate-950/90 px-2.5 py-1.5 text-[10px]">
              <span className="truncate font-semibold text-cyan-300">
                投影中：{activeProjectionPresenter}
              </span>
              <button
                type="button"
                onClick={onExpandProjection}
                className="inline-flex items-center gap-1 rounded bg-cyan-500/20 px-1.5 py-0.5 text-cyan-200 hover:bg-cyan-500/35"
              >
                <Maximize2 className="h-3 w-3" />
                放大檢視
              </button>
            </div>
            <button
              type="button"
              onClick={onExpandProjection}
              className="block w-full cursor-pointer"
              title="點擊放大檢視投影畫面"
            >
              <ProjectionVideo
                stream={activeProjectionStream}
                className="aspect-video w-full bg-black object-contain"
              />
            </button>
          </div>
        )}
      </div>

      {/* Large HD Projection Screen Viewer Modal (85vw x 80vh, triggered by 3D Screen click or side button) */}
      {projectionExpanded && (
        <div
          onClick={onCloseProjection}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-md"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-popup-in flex h-[80vh] w-[85vw] flex-col overflow-hidden rounded-3xl border border-cyan-500/40 bg-slate-900/95 shadow-2xl"
          >
            {/* Modal Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/80 px-5 py-3.5">
              <div className="flex items-center gap-2.5 text-sm font-bold text-white">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-cyan-500/20 text-cyan-300">
                  <Presentation className="h-4 w-4" />
                </div>
                <div>
                  <div className="text-sm font-bold text-white">
                    {roomName ? `${roomName} · 虛擬投影幕` : "虛擬投影幕"}
                  </div>
                  <div className="text-[11px] font-medium text-cyan-300">
                    {activeProjectionStream
                      ? `即時投影中：${activeProjectionPresenter || "會議室成員"}`
                      : "目前待命中 · 尚未有成員分享螢幕畫面"}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {!isSharingScreen ? (
                  <button
                    type="button"
                    onClick={onStartScreenShare}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-cyan-500"
                  >
                    <MonitorUp className="h-3.5 w-3.5" />
                    分享我的螢幕
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onStopScreenShare}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-500"
                  >
                    <MonitorOff className="h-3.5 w-3.5" />
                    停止螢幕投影
                  </button>
                )}

                <button
                  type="button"
                  onClick={onCloseProjection}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 hover:text-white"
                >
                  <X className="h-4 w-4" />
                  關閉 (ESC)
                </button>
              </div>
            </div>

            {/* Modal Content: Live Video Stream OR Clear Empty State with One-Click Share */}
            <div className="flex flex-1 items-center justify-center overflow-hidden bg-slate-950 p-4">
              {activeProjectionStream ? (
                <ProjectionVideo
                  stream={activeProjectionStream}
                  className="h-full w-full rounded-2xl bg-black object-contain shadow-inner"
                />
              ) : (
                <div className="flex max-w-md flex-col items-center justify-center rounded-3xl border border-dashed border-slate-700/80 bg-slate-900/60 px-8 py-12 text-center">
                  <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-cyan-500/15 text-cyan-400">
                    <Presentation className="h-8 w-8" />
                  </div>
                  <h3 className="text-lg font-bold text-white">
                    目前尚無成員分享投影畫面
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-slate-400">
                    點擊下方按鈕即可立即將您的電腦螢幕、視窗或簡報投射至「
                    {roomName || "本會議室"}」的 3D 虛擬投影幕，所有與會成員皆可即時同步觀看。
                  </p>
                  <button
                    type="button"
                    onClick={onStartScreenShare}
                    className="mt-6 inline-flex items-center gap-2 rounded-2xl bg-cyan-600 px-5 py-3 text-sm font-bold text-white shadow-lg transition hover:bg-cyan-500"
                  >
                    <MonitorUp className="h-4 w-4" />
                    立即開始分享螢幕／簡報
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
