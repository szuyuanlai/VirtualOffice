"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  formatMemberDisplayName,
  formatRoleLabel,
  formatSupabaseError,
  formatTimeShort,
  getStatusIndicator,
} from "@/lib/format";
import { formatMessagePreview } from "@/hooks/useChatSystem";
import { UserAvatar } from "@/components/common/UserAvatar";
import type {
  ChatChannel,
  ChatMessage,
  PresenceUserState,
  WorkspaceMember,
} from "@/types/database";
import { MessageBubble } from "./MessageBubble";
import { VoiceRecorderButton } from "./VoiceRecorderButton";
import { deriveAndSaveWorkspaceE2EEKey } from "@/utils/crypto";
import {
  CheckSquare,
  Hash,
  KeyRound,
  Loader2,
  Lock,
  Paperclip,
  Search,
  Send,
  Smartphone,
  Square,
  UserPlus,
  Users,
  X,
} from "lucide-react";

interface VirtualPhoneDrawerProps {
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  inviteCode: string;
  e2eeReady: boolean;
  currentMember: WorkspaceMember;
  allMembers: WorkspaceMember[];
  peers: Record<string, PresenceUserState>;
  channels: ChatChannel[];
  activeChannelId: string | null;
  onSelectChannel: (id: string) => void;
  getChannelTitle: (ch: ChatChannel) => string;
  getDirectPeerMember: (ch: ChatChannel) => WorkspaceMember | null;
  lastMessageByChannel: Record<string, ChatMessage>;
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
  workspaceId,
  inviteCode,
  e2eeReady,
  currentMember,
  allMembers,
  peers,
  channels,
  activeChannelId,
  onSelectChannel,
  getChannelTitle,
  getDirectPeerMember,
  lastMessageByChannel,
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

  // Completely separated action modes: "dm" (1-on-1 direct picker) vs "group" (multi-select form)
  const [actionModal, setActionModal] = useState<"none" | "dm" | "group">(
    "none"
  );
  const [dmSearch, setDmSearch] = useState("");
  const [openingDmId, setOpeningDmId] = useState<string | null>(null);

  const [groupName, setGroupName] = useState("");
  const [selectedGroupMembers, setSelectedGroupMembers] = useState<string[]>(
    []
  );
  const [creatingGroup, setCreatingGroup] = useState(false);

  const [lightboxImage, setLightboxImage] = useState<{
    url: string;
    name?: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Local E2EE password unlock popover (when accessing from a new browser/device)
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlockPw, setUnlockPw] = useState("");
  const [unlockBusy, setUnlockBusy] = useState(false);

  async function handleUnlockE2EE(e: React.FormEvent) {
    e.preventDefault();
    if (!unlockPw.trim()) return;
    setUnlockBusy(true);
    setError(null);
    try {
      await deriveAndSaveWorkspaceE2EEKey(workspaceId, unlockPw.trim(), inviteCode);
      setUnlockPw("");
      setUnlockOpen(false);
    } catch (err) {
      setError(formatSupabaseError(err, "衍生本機加密金鑰失敗"));
    } finally {
      setUnlockBusy(false);
    }
  }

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

  const filteredDmColleagues = useMemo(() => {
    const q = dmSearch.trim().toLowerCase();
    if (!q) return activeColleagues;
    return activeColleagues.filter(
      (col) =>
        col.display_name.toLowerCase().includes(q) ||
        (col.job_title ?? "").toLowerCase().includes(q)
    );
  }, [activeColleagues, dmSearch]);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId) ?? null,
    [channels, activeChannelId]
  );

  const activeDirectPeer = useMemo(
    () => (activeChannel ? getDirectPeerMember(activeChannel) : null),
    [activeChannel, getDirectPeerMember]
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
    const payload = text;
    setText("");
    try {
      await onSendText(activeChannelId, payload);
    } catch (err) {
      setText(payload);
      setError(formatSupabaseError(err, "傳送訊息失敗"));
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

  async function handleDirectClick(colleagueId: string) {
    setOpeningDmId(colleagueId);
    setError(null);
    try {
      await onOpenDM(colleagueId);
      setActionModal("none");
      setDmSearch("");
    } catch (err) {
      setError(formatSupabaseError(err, "開啟私訊失敗"));
    } finally {
      setOpeningDmId(null);
    }
  }

  async function handleCreateGroupSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!groupName.trim() || creatingGroup) return;
    setCreatingGroup(true);
    setError(null);
    try {
      await onCreateGroup(groupName.trim(), selectedGroupMembers);
      setGroupName("");
      setSelectedGroupMembers([]);
      setActionModal("none");
    } catch (err) {
      setError(formatSupabaseError(err, "建立群組失敗"));
    } finally {
      setCreatingGroup(false);
    }
  }

  function toggleGroupMember(memberId: string) {
    setSelectedGroupMembers((prev) =>
      prev.includes(memberId)
        ? prev.filter((id) => id !== memberId)
        : [...prev, memberId]
    );
  }

  const activePeerPresence = activeDirectPeer
    ? peers[activeDirectPeer.id]
    : undefined;
  const activePeerStatusDot = activeDirectPeer
    ? activePeerPresence
      ? getStatusIndicator(
          activePeerPresence.isDnd,
          activePeerPresence.statusNote
        ).dotClass
      : "bg-slate-600"
    : undefined;

  return (
    <>
      <aside className="fixed right-4 bottom-24 z-30 flex h-[620px] max-h-[calc(100vh-7.5rem)] w-[780px] max-w-[95vw] flex-col overflow-hidden rounded-3xl border border-slate-700/90 bg-slate-900/95 shadow-2xl backdrop-blur-2xl">
        {/* Top Window Bar with Clear Labeled Action Buttons */}
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/80 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-400">
              <Smartphone className="h-4 w-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-white">虛擬手機聊天室</h2>
                <button
                  type="button"
                  onClick={() => setUnlockOpen((v) => !v)}
                  title={
                    e2eeReady
                      ? "訊息於本機透過 AES-GCM 端對端加密後才傳送至資料庫（點擊可更換本機金鑰）"
                      : "此裝置尚未載入本機加密金鑰，點擊輸入公司加入密碼解鎖"
                  }
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition ${
                    e2eeReady
                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                      : "border-amber-500/45 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                  }`}
                >
                  {e2eeReady ? (
                    <Lock className="h-3 w-3" />
                  ) : (
                    <KeyRound className="h-3 w-3" />
                  )}
                  <span>
                    {e2eeReady ? "端對端加密保護中" : "點此輸入密碼解鎖 E2EE"}
                  </span>
                </button>
              </div>
              <p className="hidden text-[10px] text-slate-400 sm:block">
                即時文字、圖片、影片、檔案與語音訊息
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setActionModal(actionModal === "dm" ? "none" : "dm");
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                actionModal === "dm"
                  ? "bg-cyan-600 text-white"
                  : "border border-slate-700 bg-slate-900 text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300"
              }`}
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span>私訊同事</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setError(null);
                setActionModal(actionModal === "group" ? "none" : "group");
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                actionModal === "group"
                  ? "bg-indigo-600 text-white"
                  : "border border-slate-700 bg-slate-900 text-slate-200 hover:border-indigo-500/50 hover:text-indigo-300"
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>建立群組</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              title="關閉虛擬手機"
              className="rounded-xl p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Optional Local E2EE Key Unlock Strip (never transmits key to server) */}
        {unlockOpen && (
          <form
            onSubmit={handleUnlockE2EE}
            className="flex flex-wrap items-center gap-2 border-b border-emerald-500/25 bg-emerald-950/35 px-4 py-2.5 text-xs"
          >
            <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span className="text-[11px] text-emerald-200">
              輸入公司加入密碼於本機衍生 AES-GCM 金鑰（絕不傳送至伺服器）：
            </span>
            <input
              type="password"
              value={unlockPw}
              onChange={(e) => setUnlockPw(e.target.value)}
              placeholder="公司加入密碼"
              className="w-40 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white focus:border-emerald-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={unlockBusy || !unlockPw.trim()}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {unlockBusy && <Loader2 className="h-3 w-3 animate-spin" />}
              套用金鑰
            </button>
          </form>
        )}

        {/* Desktop LINE Two-Column Split Body */}
        <div className="relative flex min-h-0 flex-1">
          {/* LEFT COLUMN: Recent Chats List (260px) */}
          <div className="flex w-[260px] shrink-0 flex-col border-r border-slate-800 bg-slate-950/60">
            <div className="border-b border-slate-800/80 px-3.5 py-2 text-[11px] font-semibold text-slate-400">
              最近聊天 ({channels.length})
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {loadingChannels ? (
                <div className="flex items-center justify-center py-10 text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                </div>
              ) : channels.length === 0 ? (
                <p className="px-3 py-8 text-center text-xs text-slate-500">
                  尚無聊天紀錄，請點擊上方「私訊同事」或「建立群組」開始對話
                </p>
              ) : (
                channels.map((ch) => {
                  const isActive = ch.id === activeChannelId;
                  const unread = unreadCounts[ch.id] ?? 0;
                  const lastMsg = lastMessageByChannel[ch.id];
                  const peerMember =
                    ch.type === "direct" ? getDirectPeerMember(ch) : null;
                  const peerPresence = peerMember
                    ? peers[peerMember.id]
                    : undefined;
                  const peerStatusDot = peerMember
                    ? peerPresence
                      ? getStatusIndicator(
                          peerPresence.isDnd,
                          peerPresence.statusNote
                        ).dotClass
                      : "bg-slate-600"
                    : undefined;

                  const title =
                    ch.type === "group"
                      ? ch.name || "群組頻道"
                      : getChannelTitle(ch);
                  const preview = formatMessagePreview(lastMsg);
                  const lastTime = lastMsg
                    ? formatTimeShort(lastMsg.created_at)
                    : "";

                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => {
                        setActionModal("none");
                        onSelectChannel(ch.id);
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-2xl px-2.5 py-2.5 text-left transition ${
                        isActive
                          ? "bg-indigo-600/25 ring-1 ring-indigo-500/40"
                          : "hover:bg-slate-800/70"
                      }`}
                    >
                      {/* Avatar: Google Avatar + status dot for DM, # icon for Group */}
                      {ch.type === "direct" && peerMember ? (
                        <UserAvatar
                          name={peerMember.display_name}
                          avatarUrl={
                            peerPresence?.avatarUrl ||
                            peerMember.profiles?.avatar_url
                          }
                          avatarColor={peerMember.profiles?.avatar_color}
                          sizeClass="h-10 w-10"
                          textClass="text-xs"
                          statusDotClass={peerStatusDot}
                        />
                      ) : (
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-500/20 text-indigo-300">
                          <Hash className="h-4 w-4" />
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span
                            className={`truncate text-xs font-semibold ${
                              isActive ? "text-white" : "text-slate-100"
                            }`}
                          >
                            {title}
                          </span>
                          {lastTime && (
                            <span className="shrink-0 font-mono text-[10px] text-slate-500">
                              {lastTime}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-1.5">
                          <span className="truncate text-[11px] text-slate-400">
                            {preview}
                          </span>
                          {unread > 0 && (
                            <span className="flex h-4 min-w-[18px] shrink-0 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                              {unread > 99 ? "99+" : unread}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* RIGHT COLUMN: Main Conversation View OR Dedicated DM/Group Panel */}
          <div className="flex min-w-0 flex-1 flex-col bg-slate-900/50">
            {actionModal === "dm" ? (
              /* MODE 1: Dedicated 1-on-1 Direct Message Picker (Click-to-chat, NO group inputs or checkboxes) */
              <div className="flex flex-1 flex-col overflow-hidden p-5">
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <h3 className="flex items-center gap-2 text-sm font-bold text-white">
                      <UserPlus className="h-4 w-4 text-cyan-400" />
                      私訊同事（點擊即可立即開始 1 對 1 對話）
                    </h3>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      選擇任一位同仁立即開啟專屬私人聊天視窗
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActionModal("none")}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="relative mb-3">
                  <Search className="absolute top-2.5 left-3 h-4 w-4 text-slate-500" />
                  <input
                    type="text"
                    value={dmSearch}
                    onChange={(e) => setDmSearch(e.target.value)}
                    placeholder="搜尋同事姓名或職稱..."
                    className="w-full rounded-xl border border-slate-700 bg-slate-950/80 py-2 pr-3 pl-9 text-xs text-white placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                  />
                </div>

                {error && (
                  <div className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                    {error}
                  </div>
                )}

                <div className="flex-1 space-y-1.5 overflow-y-auto pr-1">
                  {filteredDmColleagues.length === 0 ? (
                    <p className="py-12 text-center text-xs text-slate-500">
                      找不到符合條件的在職同事
                    </p>
                  ) : (
                    filteredDmColleagues.map((col) => {
                      const p = peers[col.id];
                      const statusDot = p
                        ? getStatusIndicator(p.isDnd, p.statusNote).dotClass
                        : "bg-slate-600";
                      const isOpening = openingDmId === col.id;

                      return (
                        <button
                          key={col.id}
                          type="button"
                          disabled={Boolean(openingDmId)}
                          onClick={() => void handleDirectClick(col.id)}
                          className="flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-left transition hover:border-cyan-500/50 hover:bg-slate-800/70 disabled:opacity-60"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <UserAvatar
                              name={col.display_name}
                              avatarUrl={
                                p?.avatarUrl || col.profiles?.avatar_url
                              }
                              avatarColor={col.profiles?.avatar_color}
                              sizeClass="h-9 w-9"
                              textClass="text-xs"
                              statusDotClass={statusDot}
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-xs font-semibold text-white">
                                  {formatMemberDisplayName(col)}
                                </span>
                                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                                  {formatRoleLabel(col.role)}
                                </span>
                                {col.job_title?.trim() && (
                                  <span className="truncate rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-300">
                                    {col.job_title}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 truncate text-[11px] text-slate-400">
                                {p
                                  ? p.statusNote || "在線工作中"
                                  : "目前離線 · 仍可留言"}
                              </div>
                            </div>
                          </div>

                          <span className="shrink-0 rounded-lg bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-300">
                            {isOpening ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              "開始聊天"
                            )}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            ) : actionModal === "group" ? (
              /* MODE 2: Dedicated Group Creation Form (Group Name Input + Multi-Select Checkboxes + Count) */
              <form
                onSubmit={handleCreateGroupSubmit}
                className="flex flex-1 flex-col overflow-hidden p-5"
              >
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <h3 className="flex items-center gap-2 text-sm font-bold text-white">
                      <Users className="h-4 w-4 text-indigo-400" />
                      建立新群組頻道
                    </h3>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      輸入群組名稱並勾選要邀請加入的團隊成員
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActionModal("none")}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="mb-3">
                  <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                    群組名稱 <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={40}
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                    placeholder="例如：專案討論組、前端開發群"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-3.5 py-2.5 text-xs text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-300">
                    勾選群組成員
                  </span>
                  <span className="rounded-full bg-indigo-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-300">
                    已選擇 {selectedGroupMembers.length} 人
                  </span>
                </div>

                {error && (
                  <div className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                    {error}
                  </div>
                )}

                <div className="flex-1 space-y-1.5 overflow-y-auto pr-1">
                  {activeColleagues.length === 0 ? (
                    <p className="py-10 text-center text-xs text-slate-500">
                      目前尚無其他在職員工可加入
                    </p>
                  ) : (
                    activeColleagues.map((col) => {
                      const checked = selectedGroupMembers.includes(col.id);
                      const p = peers[col.id];
                      const statusDot = p
                        ? getStatusIndicator(p.isDnd, p.statusNote).dotClass
                        : "bg-slate-600";

                      return (
                        <button
                          key={col.id}
                          type="button"
                          onClick={() => toggleGroupMember(col.id)}
                          className={`flex w-full items-center gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition ${
                            checked
                              ? "border-indigo-500/60 bg-indigo-500/15"
                              : "border-slate-800 bg-slate-950/60 hover:border-slate-700"
                          }`}
                        >
                          {checked ? (
                            <CheckSquare className="h-4 w-4 shrink-0 text-indigo-400" />
                          ) : (
                            <Square className="h-4 w-4 shrink-0 text-slate-500" />
                          )}
                          <UserAvatar
                            name={col.display_name}
                            avatarUrl={p?.avatarUrl || col.profiles?.avatar_url}
                            avatarColor={col.profiles?.avatar_color}
                            sizeClass="h-8 w-8"
                            textClass="text-xs"
                            statusDotClass={statusDot}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-semibold text-white">
                                {col.display_name}
                              </span>
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                                {formatRoleLabel(col.role)}
                              </span>
                              {col.job_title?.trim() && (
                                <span className="truncate text-[10px] text-indigo-300">
                                  {col.job_title}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>

                <div className="mt-4 flex justify-end gap-2 border-t border-slate-800 pt-3">
                  <button
                    type="button"
                    onClick={() => setActionModal("none")}
                    className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={!groupName.trim() || creatingGroup}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {creatingGroup && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    <span>確認建立群組</span>
                  </button>
                </div>
              </form>
            ) : (
              /* MODE 3: Standard Active Chat Conversation Pane */
              <>
                {/* Active Channel Header */}
                {activeChannel ? (
                  <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/40 px-4 py-2.5">
                    <div className="flex items-center gap-2.5">
                      {activeChannel.type === "direct" && activeDirectPeer ? (
                        <UserAvatar
                          name={activeDirectPeer.display_name}
                          avatarUrl={
                            activePeerPresence?.avatarUrl ||
                            activeDirectPeer.profiles?.avatar_url
                          }
                          avatarColor={activeDirectPeer.profiles?.avatar_color}
                          sizeClass="h-8 w-8"
                          textClass="text-xs"
                          statusDotClass={activePeerStatusDot}
                        />
                      ) : (
                        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-500/20 text-indigo-300">
                          <Hash className="h-4 w-4" />
                        </div>
                      )}
                      <div>
                        <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                          <span>{getChannelTitle(activeChannel)}</span>
                          {activeDirectPeer?.job_title?.trim() && (
                            <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                              {activeDirectPeer.job_title}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {activeChannel.type === "group"
                            ? "群組頻道"
                            : activePeerPresence
                            ? activePeerPresence.statusNote || "在線工作中"
                            : activeDirectPeer?.status === "removed"
                            ? "已離職成員（保留歷史對話）"
                            : "離線"}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="border-b border-slate-800 px-4 py-3 text-xs text-slate-400">
                    請從左側選擇聊天室
                  </div>
                )}

                {error && (
                  <div className="bg-rose-500/15 px-4 py-2 text-xs text-rose-200">
                    {error}
                  </div>
                )}

                {/* Message Feed */}
                <div className="flex-1 space-y-3.5 overflow-y-auto px-4 py-4">
                  {loadingMessages ? (
                    <div className="flex justify-center py-12 text-slate-400">
                      <Loader2 className="h-5 w-5 animate-spin" />
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="py-16 text-center text-xs text-slate-500">
                      尚無對話紀錄，發送文字、圖片、影片、檔案或語音開始交流！
                    </div>
                  ) : (
                    messages.map((msg) => {
                      const sender = memberMap.get(msg.sender_member_id);
                      const senderPeer = peers[msg.sender_member_id];
                      return (
                        <MessageBubble
                          key={msg.id}
                          message={msg}
                          sender={sender}
                          senderAvatarUrl={
                            senderPeer?.avatarUrl ||
                            sender?.profiles?.avatar_url
                          }
                          isMine={msg.sender_member_id === currentMember.id}
                          onPreviewImage={(url, name) =>
                            setLightboxImage({ url, name })
                          }
                        />
                      );
                    })
                  )}
                  <div ref={feedEndRef} />
                </div>

                {/* Bottom Composer */}
                <div className="border-t border-slate-800 bg-slate-950/85 p-3">
                  <form
                    onSubmit={handleSubmitText}
                    className="flex items-center gap-2"
                  >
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
                      placeholder="輸入訊息並按 Enter 傳送..."
                      className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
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
              </>
            )}
          </div>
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
