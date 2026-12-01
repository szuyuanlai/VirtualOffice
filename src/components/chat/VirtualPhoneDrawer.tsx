"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  formatMemberDisplayName,
  formatSupabaseError,
  getStatusIndicator,
} from "@/lib/format";
import type {
  ChatChannel,
  ChatMessage,
  WorkspaceMember,
} from "@/types/database";
import { MessageBubble } from "./MessageBubble";
import { VoiceRecorderButton } from "./VoiceRecorderButton";
import {
  Hash,
  Loader2,
  MessageSquarePlus,
  Paperclip,
  Plus,
  Send,
  Smartphone,
  Users,
  X,
} from "lucide-react";

interface VirtualPhoneDrawerProps {
  open: boolean;
  onClose: () => void;
  currentMember: WorkspaceMember;
  allMembers: WorkspaceMember[];
  channels: ChatChannel[];
  activeChannelId: string | null;
  onSelectChannel: (id: string) => void;
  getChannelTitle: (ch: ChatChannel) => string;
  messages: ChatMessage[];
  unreadCounts: Record<string, number>;
  loadingChannels: boolean;
  loadingMessages: boolean;
  onSendText: (channelId: string, text: string) => Promise<void>;
  onSendMedia: (channelId: string, file: File) => Promise<void>;
  onSendVoice: (
    channelId: string,
    blob: Blob,
    durationSec: number
  ) => Promise<void>;
  onOpenDM: (otherMemberId: string) => Promise<string>;
  onCreateGroup: (name: string, memberIds: string[]) => Promise<string>;
}

export function VirtualPhoneDrawer({
  open,
  onClose,
  currentMember,
  allMembers,
  channels,
  activeChannelId,
  onSelectChannel,
  getChannelTitle,
  messages,
  unreadCounts,
  loadingChannels,
  loadingMessages,
  onSendText,
  onSendMedia,
  onSendVoice,
  onOpenDM,
  onCreateGroup,
}: VirtualPhoneDrawerProps) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [modalMode, setModalMode] = useState<"none" | "dm" | "group">("none");
  const [groupName, setGroupName] = useState("");
  const [selectedGroupMembers, setSelectedGroupMembers] = useState<string[]>(
    []
  );
  const [lightboxImage, setLightboxImage] = useState<{
    url: string;
    name?: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const feedEndRef = useRef<HTMLDivElement | null>(null);

  const memberMap = useMemo(() => {
    const map = new Map<string, WorkspaceMember>();
    allMembers.forEach((m) => map.set(m.id, m));
    return map;
  }, [allMembers]);

  const activeColleagues = useMemo(
    () =>
      allMembers.filter(
        (m) => m.status === "active" && m.id !== currentMember.id
      ),
    [allMembers, currentMember.id]
  );

  const groupChannels = useMemo(
    () => channels.filter((c) => c.type === "group"),
    [channels]
  );
  const directChannels = useMemo(
    () => channels.filter((c) => c.type === "direct"),
    [channels]
  );

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId) ?? null,
    [channels, activeChannelId]
  );

  useEffect(() => {
    if (open) {
      feedEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length, activeChannelId, open]);

  if (!open) return null;

  async function handleSubmitText(e: React.FormEvent) {
    e.preventDefault();
    if (!activeChannelId || !text.trim() || sending) return;
    setSending(true);
    setError(null);
    try {
      const payload = text;
      setText("");
      await onSendText(activeChannelId, payload);
    } catch (err) {
      setError(formatSupabaseError(err, "傳送失敗"));
    } finally {
      setSending(false);
    }
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !activeChannelId) return;
    setUploadingMedia(true);
    setError(null);
    try {
      await onSendMedia(activeChannelId, file);
    } catch (err) {
      setError(formatSupabaseError(err, "媒體上傳失敗"));
    } finally {
      setUploadingMedia(false);
      e.target.value = "";
    }
  }

  async function handleCreateGroupSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!groupName.trim()) return;
    setError(null);
    try {
      await onCreateGroup(groupName.trim(), selectedGroupMembers);
      setGroupName("");
      setSelectedGroupMembers([]);
      setModalMode("none");
    } catch (err) {
      setError(formatSupabaseError(err, "建立群組失敗"));
    }
  }

  return (
    <>
      <aside className="fixed top-4 right-4 bottom-24 z-30 flex w-[390px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-[2rem] border-2 border-slate-700/90 bg-slate-900/95 shadow-2xl backdrop-blur-2xl">
        {/* Smartphone top notch & header */}
        <div className="border-b border-slate-800 bg-slate-950/70 px-4 pt-3 pb-3">
          <div className="mx-auto mb-2.5 h-1 w-14 rounded-full bg-slate-700" />
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-400">
                <Smartphone className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-white">虛擬手機訊息</h2>
                <p className="text-[10px] text-slate-400">
                  1對1私訊 · 群組頻道 · 多媒體與語音
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  setModalMode(modalMode === "dm" ? "none" : "dm")
                }
                title="開啟 1對1 私訊"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-indigo-300"
              >
                <MessageSquarePlus className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setModalMode(modalMode === "group" ? "none" : "group")
                }
                title="建立群組頻道"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-indigo-300"
              >
                <Plus className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Horizontal compact channel selector */}
          <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1">
            {loadingChannels ? (
              <span className="text-xs text-slate-500">載入頻道中...</span>
            ) : (
              <>
                {groupChannels.map((ch) => {
                  const unread = unreadCounts[ch.id] ?? 0;
                  const active = ch.id === activeChannelId;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => onSelectChannel(ch.id)}
                      className={`relative inline-flex shrink-0 items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium transition ${
                        active
                          ? "bg-indigo-600 text-white"
                          : "bg-slate-800/80 text-slate-300 hover:bg-slate-800"
                      }`}
                    >
                      <Hash className="h-3 w-3 opacity-80" />
                      <span>{ch.name || "群組"}</span>
                      {unread > 0 && (
                        <span className="ml-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
                          {unread > 99 ? "99+" : unread}
                        </span>
                      )}
                    </button>
                  );
                })}
                {directChannels.map((ch) => {
                  const unread = unreadCounts[ch.id] ?? 0;
                  const active = ch.id === activeChannelId;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => onSelectChannel(ch.id)}
                      className={`relative inline-flex shrink-0 items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium transition ${
                        active
                          ? "bg-cyan-600 text-white"
                          : "bg-slate-800/80 text-slate-300 hover:bg-slate-800"
                      }`}
                    >
                      <span>{getChannelTitle(ch)}</span>
                      {unread > 0 && (
                        <span className="ml-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
                          {unread > 99 ? "99+" : unread}
                        </span>
                      )}
                    </button>
                  );
                })}
              </>
            )}
          </div>
        </div>

        {/* Inline DM / Group Creation Popout */}
        {modalMode === "dm" && (
          <div className="border-b border-slate-800 bg-slate-950/95 p-3">
            <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-200">
              <span>選擇同事開啟 1對1 私訊</span>
              <button
                type="button"
                onClick={() => setModalMode("none")}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {activeColleagues.length === 0 ? (
              <p className="text-xs text-slate-500">目前沒有其他在職同事</p>
            ) : (
              <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                {activeColleagues.map((col) => {
                  const colDot = getStatusIndicator(
                    col.is_dnd,
                    col.status_note
                  ).dotClass;
                  return (
                    <button
                      key={col.id}
                      type="button"
                      onClick={async () => {
                        await onOpenDM(col.id);
                        setModalMode("none");
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 hover:border-indigo-500"
                    >
                      <span className={`h-2 w-2 rounded-full ${colDot}`} />
                      {formatMemberDisplayName(col)}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {modalMode === "group" && (
          <form
            onSubmit={handleCreateGroupSubmit}
            className="space-y-2.5 border-b border-slate-800 bg-slate-950/95 p-3"
          >
            <div className="flex items-center justify-between text-xs font-semibold text-slate-200">
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-indigo-400" />
                建立新群組頻道
              </span>
              <button
                type="button"
                onClick={() => setModalMode("none")}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <input
              type="text"
              required
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="群組名稱（例如：前端技術組）"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
            />
            <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
              {activeColleagues.map((col) => {
                const picked = selectedGroupMembers.includes(col.id);
                return (
                  <button
                    key={col.id}
                    type="button"
                    onClick={() =>
                      setSelectedGroupMembers((prev) =>
                        picked
                          ? prev.filter((id) => id !== col.id)
                          : [...prev, col.id]
                      )
                    }
                    className={`rounded-lg border px-2 py-1 text-[11px] transition ${
                      picked
                        ? "border-indigo-400 bg-indigo-500/25 text-white"
                        : "border-slate-700 bg-slate-900 text-slate-400"
                    }`}
                  >
                    {col.display_name}
                  </button>
                );
              })}
            </div>
            <button
              type="submit"
              className="w-full rounded-lg bg-indigo-600 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              建立群組
            </button>
          </form>
        )}

        {/* Active channel header strip */}
        {activeChannel && (
          <div className="flex items-center justify-between border-b border-slate-800/70 bg-slate-900/70 px-4 py-2 text-xs">
            <span className="font-semibold text-slate-200">
              {getChannelTitle(activeChannel)}
            </span>
            <span className="text-[10px] text-slate-500">
              {activeChannel.type === "group" ? "群組頻道" : "1對1 私訊"}
            </span>
          </div>
        )}

        {error && (
          <div className="bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        {/* Message Feed */}
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
          {loadingMessages ? (
            <div className="flex justify-center py-10 text-slate-400">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : messages.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500">
              尚無對話紀錄，發送文字、圖片、影片、檔案或語音開始交流！
            </div>
          ) : (
            messages.map((msg) => (
              <MessageBubble
                key={msg.id}
                message={msg}
                sender={memberMap.get(msg.sender_member_id)}
                isMine={msg.sender_member_id === currentMember.id}
                onPreviewImage={(url, name) => setLightboxImage({ url, name })}
              />
            ))
          )}
          <div ref={feedEndRef} />
        </div>

        {/* Composer */}
        <div className="border-t border-slate-800 bg-slate-950/85 p-3">
          <form onSubmit={handleSubmitText} className="flex items-center gap-2">
            {/* Multimedia file upload (Image / Video / File) */}
            <label
              title="上傳圖片、影片或一般檔案"
              className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-slate-700 bg-slate-900 text-slate-300 transition hover:border-indigo-500/50 hover:text-indigo-300"
            >
              {uploadingMedia ? (
                <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
              ) : (
                <Paperclip className="h-4 w-4" />
              )}
              <input
                type="file"
                className="hidden"
                disabled={!activeChannelId || uploadingMedia}
                onChange={handleFileSelect}
              />
            </label>

            {/* Voice message recorder (MediaRecorder API) */}
            <VoiceRecorderButton
              disabled={!activeChannelId}
              onRecorded={async (blob, dur) => {
                if (!activeChannelId) return;
                await onSendVoice(activeChannelId, blob, dur);
              }}
            />

            <input
              type="text"
              value={text}
              disabled={!activeChannelId}
              onChange={(e) => setText(e.target.value)}
              placeholder="輸入訊息..."
              className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
            />

            <button
              type="submit"
              disabled={!activeChannelId || !text.trim() || sending}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white transition hover:bg-indigo-500 disabled:opacity-45"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      </aside>

      {/* Image Lightbox */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6 backdrop-blur-sm"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightboxImage.url}
            alt={lightboxImage.name || "預覽圖片"}
            className="max-h-[85vh] max-w-[90vw] rounded-2xl shadow-2xl"
          />
        </div>
      )}
    </>
  );
}
