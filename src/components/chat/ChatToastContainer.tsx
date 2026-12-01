"use client";

import type { ToastMessage } from "@/types/database";
import { MessageCircle, X } from "lucide-react";

interface ChatToastContainerProps {
  toasts: ToastMessage[];
  onClickToast: (channelId: string, toastId: string) => void;
  onDismiss: (id: string) => void;
}

export function ChatToastContainer({
  toasts,
  onClickToast,
  onDismiss,
}: ChatToastContainerProps) {
  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed right-5 bottom-24 z-40 flex w-80 max-w-[calc(100vw-2.5rem)] flex-col gap-2.5">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          onClick={() => onClickToast(toast.channelId, toast.id)}
          className="animate-toast-4s pointer-events-auto flex cursor-pointer items-start gap-3 rounded-2xl border border-white/15 bg-slate-900/75 p-3.5 shadow-2xl backdrop-blur-xl transition hover:bg-slate-900/90"
        >
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-bold text-white"
            style={{ backgroundColor: toast.senderColor }}
          >
            <MessageCircle className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-bold text-white">
                {toast.senderName}
              </span>
              <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-indigo-200">
                {toast.channelTitle}
              </span>
            </div>
            <p className="mt-1 line-clamp-2 text-xs text-slate-200">
              {toast.preview}
            </p>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDismiss(toast.id);
            }}
            className="rounded p-0.5 text-slate-400 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
