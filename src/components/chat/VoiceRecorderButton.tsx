"use client";

import { useEffect, useRef, useState } from "react";
import { formatDuration } from "@/lib/format";
import { Loader2, Mic, Send, Square, X } from "lucide-react";

interface VoiceRecorderButtonProps {
  disabled?: boolean;
  onRecorded: (blob: Blob, durationSec: number) => Promise<void>;
}

export function VoiceRecorderButton({
  disabled,
  onRecorded,
}: VoiceRecorderButtonProps) {
  const [recording, setRecording] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [recError, setRecError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startTimeRef = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const cancelledRef = useRef<boolean>(false);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function startRecording() {
    setRecError(null);
    if (typeof MediaRecorder === "undefined") {
      setRecError("此瀏覽器不支援語音錄製 (MediaRecorder API)");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const preferredTypes = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4",
      ];
      const mimeType = preferredTypes.find((t) =>
        MediaRecorder.isTypeSupported(t)
      );
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      cancelledRef.current = false;
      startTimeRef.current = Date.now();
      setElapsedSec(0);

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      recorder.onstop = async () => {
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        setRecording(false);

        if (cancelledRef.current || chunksRef.current.length === 0) {
          return;
        }

        const durationSec = Math.max(
          0.5,
          (Date.now() - startTimeRef.current) / 1000
        );
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });

        setUploading(true);
        try {
          await onRecorded(blob, durationSec);
        } catch (err) {
          setRecError(err instanceof Error ? err.message : "語音上傳失敗");
        } finally {
          setUploading(false);
        }
      };

      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);

      timerRef.current = setInterval(() => {
        setElapsedSec((Date.now() - startTimeRef.current) / 1000);
      }, 250);
    } catch {
      setRecError("無法取得麥克風權限");
    }
  }

  function finishAndSend() {
    cancelledRef.current = false;
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
  }

  function cancelRecording() {
    cancelledRef.current = true;
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
  }

  if (uploading) {
    return (
      <div className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500/20 px-2.5 py-2 text-xs text-indigo-300">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>上傳語音...</span>
      </div>
    );
  }

  if (recording) {
    return (
      <div className="flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-2.5 py-1.5 text-xs text-rose-200">
        <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
        <span className="font-mono font-semibold">
          {formatDuration(elapsedSec)}
        </span>
        <button
          type="button"
          onClick={cancelRecording}
          title="取消錄音"
          className="rounded-lg p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={finishAndSend}
          title="完成並傳送語音"
          className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
        >
          <Send className="h-3 w-3" />
          送出
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={startRecording}
        title="錄製語音訊息 (MediaRecorder)"
        className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-700 bg-slate-900 text-slate-300 transition hover:border-indigo-500/50 hover:text-indigo-300 disabled:opacity-50"
      >
        {recording ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
      </button>
      {recError && (
        <div className="absolute right-0 bottom-11 w-48 rounded-lg border border-rose-500/40 bg-slate-900 px-2.5 py-1.5 text-[11px] text-rose-300 shadow-xl">
          {recError}
        </div>
      )}
    </div>
  );
}
