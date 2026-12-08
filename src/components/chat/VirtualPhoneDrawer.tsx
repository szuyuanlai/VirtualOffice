"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  formatMemberDeptTitle,
  formatMemberDisplayName,
  formatSupabaseError,
  formatTimeShort,
  getStatusIndicator,
} from "@/lib/format";
import { formatMessagePreview } from "@/hooks/useChatSystem";
import { UserAvatar } from "@/components/common/UserAvatar";
import type {
  ChannelMemberRow,
  ChatChannel,
  ChatMessage,
  PresenceUserState,
  WorkspaceMember,
} from "@/types/database";
import { MessageBubble } from "./MessageBubble";
import { VoiceRecorderButton } from "./VoiceRecorderButton";
import {
  Camera,
  Check,
  CheckSquare,
  Hash,
  Loader2,
  Lock,
  Paperclip,
  Save,
  Search,
  Send,
  Settings,
  Smartphone,
  Square,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";

function GroupAvatar({
  avatarUrl,
  name,
  sizeClass = "h-10 w-10",
  iconClass = "h-4 w-4",
}: {
  avatarUrl?: string | null;
  name?: string | null;
  sizeClass?: string;
  iconClass?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [avatarUrl]);

  if (avatarUrl && !imgFailed) {
    return (
      <div
        className={`${sizeClass} shrink-0 overflow-hidden rounded-full bg-slate-800 ring-1 ring-white/15`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={avatarUrl}
          alt={name || "群組頭像"}
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`${sizeClass} flex shrink-0 items-center justify-center rounded-full bg-indigo-500/20 text-indigo-300`}
    >
      <Hash className={iconClass} />
    </div>
  );
}

interface VirtualPhoneDrawerProps {
  open: boolean;
  onClose: () => void;
  currentMember: WorkspaceMember;
  allMembers: WorkspaceMember[];
  memberMap: Map<string, WorkspaceMember>;
  peers: Record<string, PresenceUserState>;
  channels: ChatChannel[];
  channelMembers: ChannelMemberRow[];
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
  onUpdateGroup: (
    channelId: string,
    updates: {
      name?: string;
      avatarFile?: File | null;
      removeAvatar?: boolean;
    }
  ) => Promise<ChatChannel>;
  onInviteGroupMembers: (
    channelId: string,
    memberIds: string[]
  ) => Promise<number>;
}

export function VirtualPhoneDrawer({
  open,
  onClose,
  currentMember,
  allMembers,
  memberMap,
  peers,
  channels,
  channelMembers,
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
  onUpdateGroup,
  onInviteGroupMembers,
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

  // Group Settings & Invite Members modal state (custom non-default groups only)
  const [groupManageOpen, setGroupManageOpen] = useState(false);
  const [editGroupName, setEditGroupName] = useState("");
  const [editAvatarFile, setEditAvatarFile] = useState<File | null>(null);
  const [editAvatarPreviewUrl, setEditAvatarPreviewUrl] = useState<
    string | null
  >(null);
  const [removeGroupAvatar, setRemoveGroupAvatar] = useState(false);
  const [savingGroupInfo, setSavingGroupInfo] = useState(false);
  const [inviteSelectedIds, setInviteSelectedIds] = useState<string[]>([]);
  const [invitingMembers, setInvitingMembers] = useState(false);
  const [groupManageNotice, setGroupManageNotice] = useState<string | null>(
    null
  );
  const [groupManageError, setGroupManageError] = useState<string | null>(null);

  const [lightboxImage, setLightboxImage] = useState<{
    url: string;
    name?: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const feedEndRef = useRef<HTMLDivElement | null>(null);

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
        (col.department ?? "").toLowerCase().includes(q) ||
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

  const isCustomGroup = Boolean(
    activeChannel &&
      activeChannel.type === "group" &&
      !activeChannel.is_default
  );

  // Members currently inside activeChannel (for Group Settings + member count)
  const activeChannelMemberIdSet = useMemo(() => {
    const set = new Set<string>();
    if (!activeChannel) return set;
    channelMembers.forEach((cm) => {
      if (cm.channel_id === activeChannel.id) {
        set.add(cm.member_id);
      }
    });
    return set;
  }, [activeChannel, channelMembers]);

  const currentGroupMembers = useMemo(() => {
    if (!activeChannel || activeChannel.type !== "group") return [];
    const list: WorkspaceMember[] = [];
    activeChannelMemberIdSet.forEach((mid) => {
      const m = memberMap.get(mid);
      if (m && m.status === "active") list.push(m);
    });
    return list;
  }, [activeChannel, activeChannelMemberIdSet, memberMap]);

  const uninvitedColleagues = useMemo(() => {
    if (!isCustomGroup) return [];
    return allMembers.filter(
      (m) => m.status === "active" && !activeChannelMemberIdSet.has(m.id)
    );
  }, [activeChannelMemberIdSet, allMembers, isCustomGroup]);

  // Close Group Manage modal & clean up blob URL if channel changes or drawer closes
  useEffect(() => {
    setGroupManageOpen(false);
  }, [activeChannelId, open]);

  useEffect(() => {
    return () => {
      if (editAvatarPreviewUrl) {
        URL.revokeObjectURL(editAvatarPreviewUrl);
      }
    };
  }, [editAvatarPreviewUrl]);

  useEffect(() => {
    if (open) {
      feedEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length, activeChannelId, open]);

  if (!open) return null;

  function openGroupManageModal() {
    if (!activeChannel || !isCustomGroup) return;
    if (editAvatarPreviewUrl) {
      URL.revokeObjectURL(editAvatarPreviewUrl);
      setEditAvatarPreviewUrl(null);
    }
    setEditGroupName(activeChannel.name || "");
    setEditAvatarFile(null);
    setRemoveGroupAvatar(false);
    setInviteSelectedIds([]);
    setGroupManageNotice(null);
    setGroupManageError(null);
    setGroupManageOpen(true);
  }

  function handleSelectGroupAvatarFile(
    e: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    setGroupManageError(null);
    setGroupManageNotice(null);

    if (!file.type.startsWith("image/")) {
      setGroupManageError("請選擇圖片檔案（PNG / JPG / WebP / GIF）");
      e.target.value = "";
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setGroupManageError("群組頭像圖片不可超過 5 MB");
      e.target.value = "";
      return;
    }

    if (editAvatarPreviewUrl) {
      URL.revokeObjectURL(editAvatarPreviewUrl);
    }
    const nextPreview = URL.createObjectURL(file);
    setEditAvatarFile(file);
    setEditAvatarPreviewUrl(nextPreview);
    setRemoveGroupAvatar(false);
    e.target.value = "";
  }

  async function handleSaveGroupInfo(e: React.FormEvent) {
    e.preventDefault();
    if (!activeChannel || !isCustomGroup || savingGroupInfo) return;
    const trimmedName = editGroupName.trim();
    if (!trimmedName) {
      setGroupManageError("群組名稱不可為空白");
      return;
    }

    setSavingGroupInfo(true);
    setGroupManageError(null);
    setGroupManageNotice(null);
    try {
      await onUpdateGroup(activeChannel.id, {
        name: trimmedName,
        avatarFile: editAvatarFile,
        removeAvatar: removeGroupAvatar,
      });
      if (editAvatarPreviewUrl) {
        URL.revokeObjectURL(editAvatarPreviewUrl);
        setEditAvatarPreviewUrl(null);
      }
      setEditAvatarFile(null);
      setRemoveGroupAvatar(false);
      setGroupManageNotice("群組名稱與頭像已更新，所有成員畫面即時同步！");
    } catch (err) {
      setGroupManageError(
        formatSupabaseError(
          err,
          "更新群組資料失敗，請確認已執行 supabase/update_chat_v8.sql"
        )
      );
    } finally {
      setSavingGroupInfo(false);
    }
  }

  function toggleInviteMember(memberId: string) {
    setInviteSelectedIds((prev) =>
      prev.includes(memberId)
        ? prev.filter((id) => id !== memberId)
        : [...prev, memberId]
    );
  }

  async function handleInviteSubmit() {
    if (
      !activeChannel ||
      !isCustomGroup ||
      inviteSelectedIds.length === 0 ||
      invitingMembers
    ) {
      return;
    }

    setInvitingMembers(true);
    setGroupManageError(null);
    setGroupManageNotice(null);
    try {
      const addedCount = await onInviteGroupMembers(
        activeChannel.id,
        inviteSelectedIds
      );
      setInviteSelectedIds([]);
      setGroupManageNotice(
        addedCount > 0
          ? `已成功邀請 ${addedCount} 位同事加入群組，對方左側聊天列表將即時出現此群組！`
          : "所選同事皆已在此群組內"
      );
    } catch (err) {
      setGroupManageError(
        formatSupabaseError(
          err,
          "邀請成員加入群組失敗，請確認已執行 supabase/update_chat_v8.sql"
        )
      );
    } finally {
      setInvitingMembers(false);
    }
  }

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

  const activeDirectPeerDeptTitle =
    activeDirectPeer && activeDirectPeer.status !== "removed"
      ? formatMemberDeptTitle(activeDirectPeer)
      : "";

  const previewAvatarDisplayUrl = removeGroupAvatar
    ? null
    : editAvatarPreviewUrl ?? activeChannel?.avatar_url ?? null;

  return (
    <>
      <aside className="fixed right-4 bottom-24 z-30 flex h-[620px] max-h-[calc(100vh-7.5rem)] w-[780px] max-w-[95vw] flex-col overflow-hidden rounded-3xl border border-slate-700/90 bg-slate-900/95 shadow-2xl backdrop-blur-2xl">
        {/* Top Window Bar with Clean Automatic E2EE Label */}
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/80 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-400">
              <Smartphone className="h-4 w-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-white">虛擬手機聊天室</h2>
                <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-400/90">
                  <Lock className="h-3 w-3" />
                  <span>端對端加密中</span>
                </span>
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

        {/* Desktop LINE Two-Column Split Body */}
        <div className="relative flex min-h-0 flex-1">
          {/* LEFT COLUMN: Recent Chats List (260px) */}
          <div className="flex w-[260px] shrink-0 flex-col border-r border-slate-800 bg-slate-950/60">
            <div className="border-b border-slate-800/80 px-3.5 py-2 text-[11px] font-semibold text-slate-400">
              最近聊天 ({channels.length})
            </div>

            <div className="flex-1 space-y-1 overflow-y-auto p-2">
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
                      {/* Avatar: Google Avatar + status dot for DM, Group Avatar or # icon for Group */}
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
                        <GroupAvatar
                          avatarUrl={ch.avatar_url}
                          name={ch.name}
                          sizeClass="h-10 w-10"
                          iconClass="h-4 w-4"
                        />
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
              /* MODE 1: Dedicated 1-on-1 Direct Message Picker */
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
                    placeholder="搜尋同事姓名、部門或職稱..."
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
                      const deptTitle = formatMemberDeptTitle(col);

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
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-xs font-semibold text-white">
                                  {formatMemberDisplayName(col)}
                                </span>
                                {deptTitle && (
                                  <span className="truncate rounded-full border border-indigo-400/20 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-200">
                                    {deptTitle}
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
              /* MODE 2: Dedicated Group Creation Form */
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
                      const deptTitle = formatMemberDeptTitle(col);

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
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-xs font-semibold text-white">
                                {col.display_name}
                              </span>
                              {deptTitle && (
                                <span className="truncate rounded-full border border-indigo-400/20 bg-indigo-500/15 px-2 py-0.5 text-[10px] text-indigo-200">
                                  {deptTitle}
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
                  <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/40 px-4 py-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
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
                        <GroupAvatar
                          avatarUrl={activeChannel.avatar_url}
                          name={activeChannel.name}
                          sizeClass="h-8 w-8"
                          iconClass="h-4 w-4"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-white">
                          <span className="truncate">
                            {getChannelTitle(activeChannel)}
                          </span>
                          {/* 1-on-1 DM: Translucent Department · Title Capsule Badge beside peer name */}
                          {activeDirectPeerDeptTitle && (
                            <span className="inline-flex items-center rounded-full border border-indigo-400/25 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-200 backdrop-blur-sm">
                              {activeDirectPeerDeptTitle}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {activeChannel.type === "group"
                            ? activeChannel.is_default
                              ? "全公司預設頻道"
                              : `群組頻道 · ${Math.max(
                                  1,
                                  currentGroupMembers.length
                                )} 位成員`
                            : activePeerPresence
                            ? activePeerPresence.statusNote || "在線工作中"
                            : activeDirectPeer?.status === "removed"
                            ? "已離職成員（保留歷史對話）"
                            : "離線"}
                        </div>
                      </div>
                    </div>

                    {/* Group Settings / Invite Members button (ONLY for custom non-default groups) */}
                    {isCustomGroup && (
                      <button
                        type="button"
                        onClick={openGroupManageModal}
                        title="修改群組名稱、頭像或邀請其他同事加入"
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900/90 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 transition hover:border-indigo-400/60 hover:bg-indigo-500/15 hover:text-indigo-200"
                      >
                        <Settings className="h-3.5 w-3.5 text-indigo-400" />
                        <span>群組設定 / 邀請</span>
                      </button>
                    )}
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

      {/* Group Settings & Invite Members Modal */}
      {groupManageOpen && activeChannel && isCustomGroup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-md">
          <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-slate-700/85 bg-slate-900/95 shadow-2xl">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-400">
                  <Settings className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">群組管理</h3>
                  <p className="text-[11px] text-slate-400">
                    變更群組頭像與名稱，或邀請尚未加入的同事進入群組
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGroupManageOpen(false)}
                className="rounded-xl p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5">
              {groupManageNotice && (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-200">
                  <Check className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>{groupManageNotice}</span>
                </div>
              )}

              {groupManageError && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                  {groupManageError}
                </div>
              )}

              {/* Section 1: Group Basic Info (Avatar + Name) */}
              <form
                onSubmit={handleSaveGroupInfo}
                className="space-y-4 rounded-2xl border border-slate-800 bg-slate-950/70 p-4"
              >
                <div className="text-xs font-bold text-white">群組基本資料</div>

                <div className="flex items-center gap-4">
                  <GroupAvatar
                    avatarUrl={previewAvatarDisplayUrl}
                    name={editGroupName || activeChannel.name}
                    sizeClass="h-16 w-16"
                    iconClass="h-7 w-7"
                  />
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-indigo-600/25 px-3 py-1.5 text-xs font-semibold text-indigo-200 ring-1 ring-indigo-500/40 transition hover:bg-indigo-600/35">
                        <Camera className="h-3.5 w-3.5" />
                        <span>
                          {previewAvatarDisplayUrl
                            ? "更換群組頭像"
                            : "上傳群組頭像"}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleSelectGroupAvatarFile}
                          className="hidden"
                        />
                      </label>

                      {previewAvatarDisplayUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            if (editAvatarPreviewUrl) {
                              URL.revokeObjectURL(editAvatarPreviewUrl);
                              setEditAvatarPreviewUrl(null);
                            }
                            setEditAvatarFile(null);
                            setRemoveGroupAvatar(true);
                          }}
                          className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:border-rose-500/50 hover:text-rose-300"
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>移除頭像</span>
                        </button>
                      )}
                    </div>
                    <p className="text-[10px] text-slate-400">
                      支援 PNG / JPG / WebP 圖片（上限 5 MB），儲存後即時同步所有成員
                    </p>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold text-slate-300">
                    群組名稱
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      required
                      maxLength={40}
                      value={editGroupName}
                      onChange={(e) => setEditGroupName(e.target.value)}
                      placeholder="輸入群組名稱"
                      className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={savingGroupInfo || !editGroupName.trim()}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-55"
                    >
                      {savingGroupInfo ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="h-3.5 w-3.5" />
                      )}
                      <span>儲存變更</span>
                    </button>
                  </div>
                </div>
              </form>

              {/* Section 2: Current Members + Invite Other Members */}
              <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-950/70 p-4">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold text-white">
                    邀請其他成員加入群組
                  </div>
                  {inviteSelectedIds.length > 0 && (
                    <span className="rounded-full bg-cyan-500/20 px-2.5 py-0.5 text-[10px] font-semibold text-cyan-300">
                      已勾選 {inviteSelectedIds.length} 人
                    </span>
                  )}
                </div>

                {/* Compact Current Members Preview */}
                {currentGroupMembers.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-medium text-slate-400">
                      目前群組成員（{currentGroupMembers.length} 人）
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {currentGroupMembers.map((mem) => (
                        <span
                          key={mem.id}
                          className="inline-flex items-center gap-1 rounded-full border border-slate-700/80 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-200"
                        >
                          <span className="font-semibold">
                            {mem.display_name}
                          </span>
                          <span className="text-slate-400">
                            ({formatMemberDeptTitle(mem)})
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Uninvited Colleagues Multi-Select List */}
                <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                  {uninvitedColleagues.length === 0 ? (
                    <div className="rounded-xl border border-slate-800/80 bg-slate-900/60 py-6 text-center text-xs text-slate-400">
                      全公司所有在職同事皆已加入此群組
                    </div>
                  ) : (
                    uninvitedColleagues.map((col) => {
                      const checked = inviteSelectedIds.includes(col.id);
                      const p = peers[col.id];
                      const statusDot = p
                        ? getStatusIndicator(p.isDnd, p.statusNote).dotClass
                        : "bg-slate-600";
                      const deptTitle = formatMemberDeptTitle(col);

                      return (
                        <button
                          key={col.id}
                          type="button"
                          onClick={() => toggleInviteMember(col.id)}
                          className={`flex w-full items-center gap-3 rounded-2xl border px-3 py-2 text-left transition ${
                            checked
                              ? "border-cyan-500/60 bg-cyan-500/15"
                              : "border-slate-800 bg-slate-900/70 hover:border-slate-700"
                          }`}
                        >
                          {checked ? (
                            <CheckSquare className="h-4 w-4 shrink-0 text-cyan-400" />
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
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-xs font-semibold text-white">
                                {col.display_name}
                              </span>
                              {deptTitle && (
                                <span className="truncate rounded-full border border-indigo-400/20 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-200">
                                  {deptTitle}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>

                {uninvitedColleagues.length > 0 && (
                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      disabled={
                        inviteSelectedIds.length === 0 || invitingMembers
                      }
                      onClick={() => void handleInviteSubmit()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {invitingMembers ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <UserPlus className="h-3.5 w-3.5" />
                      )}
                      <span>
                        邀請加入
                        {inviteSelectedIds.length > 0
                          ? ` (${inviteSelectedIds.length})`
                          : ""}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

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
