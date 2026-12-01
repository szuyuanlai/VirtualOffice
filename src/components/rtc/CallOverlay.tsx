"use client";

import { useEffect, useRef } from "react";
import type {
  ActivePrivateCall,
  IncomingPrivateCall,
} from "@/hooks/useWebRTC";
import {
  Info,
  Lock,
  Mic,
  MicOff,
  Phone,
  PhoneIncoming,
  PhoneOff,
} from "lucide-react";

interface CallOverlayProps {
  incomingCall: IncomingPrivateCall | null;
  activePrivateCall: ActivePrivateCall | null;
  privateMuted: boolean;
  privateRemoteStream: MediaStream | null;
  meetingRemoteAudioStreams: Record<string, MediaStream>;
  callNotice: string | null;
  onAcceptCall: () => void;
  onRejectCall: () => void;
  onEndCall: () => void;
  onToggleMute: () => void;
}

function StreamAudioPlayer({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    void el.play().catch(() => {
      // Browser autoplay policy; plays once user interacts
    });
  }, [stream]);
  return <audio ref={ref} autoPlay playsInline className="hidden" />;
}

export function CallOverlay({
  incomingCall,
  activePrivateCall,
  privateMuted,
  privateRemoteStream,
  meetingRemoteAudioStreams,
  callNotice,
  onAcceptCall,
  onRejectCall,
  onEndCall,
  onToggleMute,
}: CallOverlayProps) {
  return (
    <>
      {/* Hidden audio sinks for Private Call & Meeting Room peers */}
      {privateRemoteStream && (
        <StreamAudioPlayer stream={privateRemoteStream} />
      )}
      {Object.entries(meetingRemoteAudioStreams).map(([peerId, stream]) => (
        <StreamAudioPlayer key={peerId} stream={stream} />
      ))}

      {/* Transient Call / DND Interception Notice */}
      {callNotice && (
        <div className="fixed top-20 left-1/2 z-50 flex max-w-md -translate-x-1/2 items-center gap-2.5 rounded-2xl border border-amber-400/35 bg-slate-900/95 px-4 py-3 text-xs text-amber-200 shadow-2xl backdrop-blur-xl">
          <Info className="h-4 w-4 shrink-0 text-amber-400" />
          <span>{callNotice}</span>
        </div>
      )}

      {/* Incoming 1-on-1 Private Voice Call Banner */}
      {incomingCall && (
        <div className="fixed top-20 right-5 z-50 w-80 rounded-3xl border border-emerald-500/40 bg-slate-900/95 p-5 shadow-2xl backdrop-blur-xl">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 animate-pulse items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-400">
              <PhoneIncoming className="h-5 w-5" />
            </div>
            <div>
              <div className="text-xs font-semibold text-emerald-300">
                1對1 私密語音通話來電
              </div>
              <div className="text-sm font-bold text-white">
                {incomingCall.fromName}
              </div>
            </div>
          </div>
          <p className="mt-2.5 text-[11px] text-slate-400">
            接聽後將建立端對端私密 WebRTC 語音，辦公室其他成員無法聽到。
          </p>
          <div className="mt-4 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onRejectCall}
              className="flex items-center justify-center gap-1.5 rounded-xl bg-rose-600/20 px-3 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-600/35"
            >
              <PhoneOff className="h-4 w-4" />
              婉拒
            </button>
            <button
              type="button"
              onClick={onAcceptCall}
              className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <Phone className="h-4 w-4" />
              接聽通話
            </button>
          </div>
        </div>
      )}

      {/* Active 1-on-1 Private Voice Call Floating Bar */}
      {activePrivateCall && (
        <div className="fixed top-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-2xl border border-emerald-500/40 bg-slate-900/95 px-4 py-2.5 shadow-2xl backdrop-blur-xl">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-400" />
          <div className="text-xs">
            <div className="flex items-center gap-1.5 font-bold text-white">
              <Lock className="h-3 w-3 text-emerald-400" />
              <span>私密語音：{activePrivateCall.peerName}</span>
            </div>
            <div className="text-[10px] text-emerald-300">
              {activePrivateCall.status === "calling"
                ? "等待對方接聽中..."
                : activePrivateCall.status === "connecting"
                ? "正在建立 WebRTC 音訊連線..."
                : "已連線 · 旁人無法聽到"}
            </div>
          </div>

          <div className="ml-2 flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleMute}
              title={privateMuted ? "取消靜音" : "靜音麥克風"}
              className={`rounded-xl p-2 transition ${
                privateMuted
                  ? "bg-amber-500/25 text-amber-300"
                  : "bg-slate-800 text-slate-200 hover:bg-slate-700"
              }`}
            >
              {privateMuted ? (
                <MicOff className="h-4 w-4" />
              ) : (
                <Mic className="h-4 w-4" />
              )}
            </button>
            <button
              type="button"
              onClick={onEndCall}
              title="掛斷通話"
              className="rounded-xl bg-rose-600 p-2 text-white hover:bg-rose-500"
            >
              <PhoneOff className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
