"use client";

import { useRef, useState } from "react";
import {
  formatDuration,
  formatFileSize,
  formatMemberDeptTitle,
  formatMemberDisplayName,
  formatTimeShort,
} from "@/lib/format";
import { UserAvatar } from "@/components/common/UserAvatar";
import type { ChatMessage, WorkspaceMember } from "@/types/database";
import { Download, FileText, Pause, Play, Volume2 } from "lucide-react";

interface MessageBubbleProps {
  message: ChatMessage;
  sender?: WorkspaceMember;
  senderAvatarUrl?: string | null;
  isMine: boolean;
  onPreviewImage: (url: string, name?: string | null) => void;
}

function VoicePlayer({
  url,
  durationSec,
  isMine,
}: {
  url: string;
  durationSec: number | null;
  isMine: boolean;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState(durationSec ?? 0);

  function togglePlay() {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
    } else {
      void el.play();
    }
  }

  return (
    <div className="flex min-w-[195px] items-center gap-2.5">
      <audio
        ref={audioRef}
        src={url}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setProgress(0);
          setCurrentTime(0);
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setTotalDuration(d);
        }}
        onTimeUpdate={(e) => {
          const cur = e.currentTarget.currentTime;
          const dur =
            Number.isFinite(e.currentTarget.duration) &&
            e.currentTarget.duration > 0
              ? e.currentTarget.duration
              : totalDuration || 1;
          setCurrentTime(cur);
          setProgress(Math.min(100, (cur / dur) * 100));
        }}
      />
      <button
        type="button"
        onClick={togglePlay}
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition ${
          isMine
            ? "bg-white/20 text-white hover:bg-white/30"
            : "bg-indigo-500/25 text-indigo-300 hover:bg-indigo-500/40"
        }`}
      >
        {playing ? (
          <Pause className="h-3.5 w-3.5" />
        ) : (
          <Play className="ml-0.5 h-3.5 w-3.5" />
        )}
      </button>

      <div className="flex flex-1 flex-col gap-1">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/25">
          <div
            className={`h-full rounded-full transition-all ${
              isMine ? "bg-white" : "bg-indigo-400"
            }`}
            style={{ width: `${progress}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-[10px] opacity-80">
          <span className="inline-flex items-center gap-1">
            <Volume2 className="h-3 w-3" />
            語音訊息
          </span>
          <span className="font-mono">
            {playing
              ? formatDuration(currentTime)
              : formatDuration(totalDuration)}
          </span>
        </div>
      </div>
    </div>
  );
}

export function MessageBubble({
  message,
  sender,
  senderAvatarUrl,
  isMine,
  onPreviewImage,
}: MessageBubbleProps) {
  const displayName = formatMemberDisplayName(sender, "前員工");
  const isRemoved = sender?.status === "removed";
  const deptTitle =
    !isMine && !isRemoved && sender ? formatMemberDeptTitle(sender) : "";
  const resolvedAvatar = senderAvatarUrl ?? sender?.profiles?.avatar_url ?? null;

  return (
    <div
      className={`flex items-start gap-2.5 ${
        isMine ? "flex-row-reverse" : "flex-row"
      }`}
    >
      {/* Colleague Google Avatar beside incoming message bubble */}
      {!isMine && (
        <div className="mt-0.5 shrink-0">
          <UserAvatar
            name={sender?.display_name || "同"}
            avatarUrl={resolvedAvatar}
            avatarColor={sender?.profiles?.avatar_color}
            sizeClass="h-8 w-8"
            textClass="text-xs"
          />
        </div>
      )}

      <div
        className={`flex max-w-[78%] flex-col ${
          isMine ? "items-end" : "items-start"
        } gap-1`}
      >
        <div className="flex flex-wrap items-center gap-1 px-1 text-[11px] text-slate-400">
          <span
            className={
              isRemoved ? "italic text-slate-500" : "font-medium text-slate-200"
            }
          >
            {isMine ? "我" : displayName}
          </span>
          {deptTitle && (
            <span className="text-[10.5px] text-slate-400">
              （{deptTitle}）
            </span>
          )}
          <span>·</span>
          <span>
            {message.isOptimistic
              ? "傳送中..."
              : formatTimeShort(message.created_at)}
          </span>
        </div>

        <div
          className={`rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow transition-opacity ${
            message.isOptimistic ? "opacity-75" : "opacity-100"
          } ${
            isMine
              ? "rounded-tr-sm bg-indigo-600 text-white"
              : "rounded-tl-sm border border-slate-800 bg-slate-800/90 text-slate-100"
          }`}
        >
          {message.message_type === "text" && (
            <p className="whitespace-pre-wrap break-words">{message.content}</p>
          )}

          {message.message_type === "image" && message.media_url && (
            <button
              type="button"
              onClick={() =>
                onPreviewImage(message.media_url!, message.media_name)
              }
              className="block overflow-hidden rounded-xl"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={message.media_url}
                alt={message.media_name || "圖片"}
                className="max-h-56 w-auto rounded-xl object-cover transition hover:opacity-90"
              />
            </button>
          )}

          {message.message_type === "video" && message.media_url && (
            <video
              src={message.media_url}
              controls
              playsInline
              className="max-h-56 w-full rounded-xl bg-black"
            />
          )}

          {message.message_type === "audio" && message.media_url && (
            <VoicePlayer
              url={message.media_url}
              durationSec={message.audio_duration_sec}
              isMine={isMine}
            />
          )}

          {message.message_type === "file" && message.media_url && (
            <a
              href={message.media_url}
              target="_blank"
              rel="noopener noreferrer"
              download={message.media_name || undefined}
              className={`flex items-center gap-2.5 rounded-xl p-2 transition ${
                isMine
                  ? "bg-white/10 hover:bg-white/20"
                  : "bg-slate-900/70 hover:bg-slate-900"
              }`}
            >
              <FileText className="h-5 w-5 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">
                  {message.media_name || "附件檔案"}
                </div>
                <div className="text-[10px] opacity-75">
                  {formatFileSize(message.media_size)}
                </div>
              </div>
              <Download className="h-4 w-4 shrink-0" />
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
