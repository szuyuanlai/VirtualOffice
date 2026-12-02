"use client";

import { UserAvatar } from "@/components/common/UserAvatar";
import type { ToastMessage } from "@/types/database";
import { MessageSquareReply, PhoneIncoming, X } from "lucide-react";

interface ChatToastContainerProps {
  toasts: ToastMessage[];
  onClickToast: (channelId: string, toastId: string) => void;
  onDismiss: (id: string) => void;
}

/**
 * Interactive Bottom-Right Floating Notification Popup Cards.
 * Shows sender Google avatar, display name, channel badge, message preview, and "查看回覆" action button.
 */
export function ChatToastContainer({
  toasts,
  onClickToast,
  onDismiss,
}: ChatToastContainerProps) {
  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed right-5 bottom-24 z-40 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-3">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className="animate-popup-in pointer-events-auto overflow-hidden rounded-2xl border border-indigo-400/35 bg-slate-900/95 p-4 shadow-2xl ring-1 ring-white/10 backdrop-blur-2xl"
        >
          <div className="flex items-start gap-3">
            <UserAvatar
              name={toast.senderName}
              avatarUrl={toast.senderAvatarUrl}
              avatarColor={toast.senderColor}
              sizeClass="h-10 w-10"
              textClass="text-xs"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  {toast.kind === "call" && (
                    <PhoneIncoming className="h-3.5 w-3.5 shrink-0 animate-pulse text-emerald-400" />
                  )}
                  <span className="truncate text-xs font-bold text-white">
                    {toast.senderName}
                  </span>
                </div>
                <span className="shrink-0 rounded-md bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-medium text-indigo-200">
                  {toast.channelTitle}
                </span>
              </div>

              <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-200">
                {toast.preview}
              </p>

              <div className="mt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => onDismiss(toast.id)}
                  className="rounded-lg px-2.5 py-1 text-[11px] font-medium text-slate-400 transition hover:bg-slate-800 hover:text-white"
                >
                  忽略
                </button>
                <button
                  type="button"
                  onClick={() => onClickToast(toast.channelId, toast.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[11px] font-semibold text-white shadow transition hover:bg-indigo-500"
                >
                  <MessageSquareReply className="h-3.5 w-3.5" />
                  查看回覆
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="關閉通知彈窗"
              className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
