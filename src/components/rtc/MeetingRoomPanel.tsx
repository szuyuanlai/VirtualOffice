"use client";

import { useEffect, useRef, useState } from "react";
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
  onJoinAudio,
  onLeaveAudio,
  onToggleMute,
  onStartScreenShare,
  onStopScreenShare,
}: MeetingRoomPanelProps) {
  const [expanded, setExpanded] = useState(false);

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
                onClick={() => setExpanded(true)}
                className="inline-flex items-center gap-1 rounded bg-cyan-500/20 px-1.5 py-0.5 text-cyan-200 hover:bg-cyan-500/35"
              >
                <Maximize2 className="h-3 w-3" />
                放大檢視
              </button>
            </div>
            <ProjectionVideo
              stream={activeProjectionStream}
              className="aspect-video w-full bg-black object-contain"
            />
          </div>
        )}
      </div>

      {/* Expanded HD Projection Screen Viewer Modal */}
      {expanded && activeProjectionStream && (
        <div className="fixed inset-0 z-50 flex flex-col bg-slate-950/95 p-5 backdrop-blur-md">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <Presentation className="h-5 w-5 text-cyan-400" />
              <span>
                {roomName ? `${roomName} 虛擬投影幕` : "虛擬投影幕"} —{" "}
                {activeProjectionPresenter}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              <X className="h-4 w-4" />
              關閉全螢幕檢視
            </button>
          </div>
          <div className="flex flex-1 items-center justify-center overflow-hidden rounded-2xl border border-slate-800 bg-black">
            <ProjectionVideo
              stream={activeProjectionStream}
              className="h-full w-full object-contain"
            />
          </div>
        </div>
      )}
    </>
  );
}
