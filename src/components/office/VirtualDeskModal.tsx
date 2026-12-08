"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  canViewerAccessPrivateDesk,
  formatDateTime,
  formatFileSize,
  formatMemberDisplayName,
  formatRoleLabel,
  formatSupabaseError,
  getStatusIndicator,
} from "@/lib/format";
import { UserAvatar } from "@/components/common/UserAvatar";
import {
  decryptText,
  encryptText,
  ensureWorkspaceE2EEKey,
  loadWorkspaceE2EEKey,
  subscribeWorkspaceE2EEKeyChange,
} from "@/utils/crypto";
import type {
  DeskEvent,
  DeskSubmission,
  DeskTodo,
  PresenceUserState,
  WorkspaceMember,
} from "@/types/database";
import {
  Bell,
  BellOff,
  Calendar,
  CheckSquare,
  Clock,
  Download,
  EyeOff,
  FileUp,
  Loader2,
  Lock,
  MessageSquare,
  Monitor,
  Phone,
  Plus,
  Save,
  ShieldCheck,
  Square,
  StickyNote,
  Trash2,
  Upload,
  X,
} from "lucide-react";

const DESK_STATUS_PRESETS = [
  "在線工作中",
  "專注開發中",
  "暫時離席",
  "外出開會",
  "午休中",
];

interface VirtualDeskModalProps {
  workspaceId: string;
  inviteCode: string;
  joinPassword?: string | null;
  currentMember: WorkspaceMember;
  targetMember: WorkspaceMember;
  livePresence?: PresenceUserState;
  selfStatusNote?: string;
  selfIsDnd?: boolean;
  onUpdateStatus?: (note: string, dnd: boolean) => Promise<void>;
  onClose: () => void;
  onStartDM: (memberId: string) => void;
  onStartCall: (memberId: string, name: string) => void;
  onMemberUpdated: (updated: Partial<WorkspaceMember> & { id: string }) => void;
}

function formatLocalDateTimeValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function VirtualDeskModal({
  workspaceId,
  inviteCode,
  joinPassword = null,
  currentMember,
  targetMember,
  livePresence,
  selfStatusNote,
  selfIsDnd,
  onUpdateStatus,
  onClose,
  onStartDM,
  onStartCall,
  onMemberUpdated,
}: VirtualDeskModalProps) {
  const supabase = useMemo(() => createClient(), []);
  const isSelf = currentMember.id === targetMember.id;
  const canViewPrivate = canViewerAccessPrivateDesk(
    currentMember,
    targetMember
  );

  // Resolve freshest status:
  // - Self always reads authoritative local state (zero stale Presence lag)
  // - Colleagues pick whichever is newer between live Presence `statusUpdatedAt` and DB Realtime `updated_at`
  const dbUpdatedMs = targetMember.updated_at
    ? Date.parse(targetMember.updated_at) || 0
    : 0;
  const presenceStatusMs = livePresence?.statusUpdatedAt ?? 0;
  const preferPresenceForPeer =
    Boolean(livePresence) &&
    (presenceStatusMs > 0 ? presenceStatusMs >= dbUpdatedMs : dbUpdatedMs === 0);

  const effectiveDnd = isSelf
    ? selfIsDnd ?? currentMember.is_dnd
    : preferPresenceForPeer
    ? livePresence!.isDnd
    : targetMember.is_dnd;

  const effectiveStatusNote = isSelf
    ? selfStatusNote ?? (currentMember.status_note || "在線工作中")
    : preferPresenceForPeer
    ? livePresence!.statusNote || "在線工作中"
    : targetMember.status_note || "在線工作中";

  const statusIndicator = getStatusIndicator(effectiveDnd, effectiveStatusNote);
  const [draftStatusNote, setDraftStatusNote] = useState(effectiveStatusNote);
  const [savingStatus, setSavingStatus] = useState(false);

  useEffect(() => {
    setDraftStatusNote(effectiveStatusNote);
  }, [effectiveStatusNote]);

  const [tab, setTab] = useState<"todos" | "calendar" | "files">("todos");
  const [loading, setLoading] = useState(canViewPrivate);
  const [todos, setTodos] = useState<DeskTodo[]>([]);
  const [events, setEvents] = useState<DeskEvent[]>([]);
  const [submissions, setSubmissions] = useState<DeskSubmission[]>([]);

  // Form states (for self)
  const [todoTitle, setTodoTitle] = useState("");
  const [todoPriority, setTodoPriority] = useState<"low" | "medium" | "high">(
    "medium"
  );

  const [eventTitle, setEventTitle] = useState("");
  const [eventDesc, setEventDesc] = useState("");
  const startInputRef = useRef<HTMLInputElement | null>(null);
  const endInputRef = useRef<HTMLInputElement | null>(null);
  const [eventStart, setEventStart] = useState(() => {
    const now = new Date();
    now.setMinutes(0, 0, 0);
    return formatLocalDateTimeValue(now);
  });
  const [eventEnd, setEventEnd] = useState(() => {
    const later = new Date(Date.now() + 60 * 60 * 1000);
    later.setMinutes(0, 0, 0);
    return formatLocalDateTimeValue(later);
  });

  function openDateTimePicker(
    ref: React.RefObject<HTMLInputElement | null>
  ) {
    const el = ref.current;
    if (!el) return;
    el.focus();
    try {
      (el as HTMLInputElement & { showPicker?: () => void }).showPicker?.();
    } catch {
      // Fallback gracefully when browser restricts programmatic showPicker
    }
  }

  function applyQuickPreset(dayOffset: number, hour: number, minute = 0) {
    const start = new Date();
    start.setDate(start.getDate() + dayOffset);
    start.setHours(hour, minute, 0, 0);
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    setEventStart(formatLocalDateTimeValue(start));
    setEventEnd(formatLocalDateTimeValue(end));
  }

  function applyEndOffsetMinutes(minutes: number) {
    const base = eventStart ? new Date(eventStart) : new Date();
    if (Number.isNaN(base.getTime())) return;
    const end = new Date(base.getTime() + minutes * 60 * 1000);
    setEventEnd(formatLocalDateTimeValue(end));
  }

  const [fileNote, setFileNote] = useState("");
  const [uploadingFile, setUploadingFile] = useState(false);

  // Sticky note state
  const [stickyText, setStickyText] = useState(targetMember.sticky_note || "");
  const [savingSticky, setSavingSticky] = useState(false);
  const [stickySaved, setStickySaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Automatic silent Client-Side E2EE Key state for personal Todos & Calendar events
  const [e2eeVersion, setE2eeVersion] = useState(0);
  const e2eeKeyRef = useRef<CryptoKey | null>(null);

  useEffect(() => {
    let cancelled = false;
    const syncKey = async () => {
      const key =
        (await ensureWorkspaceE2EEKey(workspaceId, joinPassword, inviteCode)) ??
        (await loadWorkspaceE2EEKey(workspaceId));
      if (cancelled) return;
      e2eeKeyRef.current = key;
      setE2eeVersion((v) => v + 1);
    };
    void syncKey();
    const unsub = subscribeWorkspaceE2EEKeyChange((changedId) => {
      if (changedId === workspaceId) {
        void syncKey();
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [inviteCode, joinPassword, workspaceId]);

  useEffect(() => {
    setStickyText(targetMember.sticky_note || "");
  }, [targetMember.id, targetMember.sticky_note]);

  const loadPrivateDesk = useCallback(async () => {
    if (!canViewPrivate) return;
    setLoading(true);
    setError(null);
    try {
      const [{ data: tData }, { data: eData }, { data: sData }, key] =
        await Promise.all([
          supabase
            .from("desk_todos")
            .select("*")
            .eq("member_id", targetMember.id)
            .order("is_completed", { ascending: true })
            .order("created_at", { ascending: false }),
          supabase
            .from("desk_events")
            .select("*")
            .eq("member_id", targetMember.id)
            .order("start_time", { ascending: true }),
          supabase
            .from("desk_submissions")
            .select("*")
            .eq("member_id", targetMember.id)
            .order("created_at", { ascending: false }),
          ensureWorkspaceE2EEKey(workspaceId, joinPassword, inviteCode),
        ]);

      e2eeKeyRef.current = key;
      const decryptedTodos = await Promise.all(
        ((tData ?? []) as DeskTodo[]).map(async (todo) => ({
          ...todo,
          title: await decryptText(todo.title, key),
        }))
      );
      const decryptedEvents = await Promise.all(
        ((eData ?? []) as DeskEvent[]).map(async (ev) => ({
          ...ev,
          title: await decryptText(ev.title, key),
          description: await decryptText(ev.description, key),
        }))
      );

      setTodos(decryptedTodos);
      setEvents(decryptedEvents);
      setSubmissions((sData ?? []) as DeskSubmission[]);
    } catch (err) {
      setError(formatSupabaseError(err, "載入辦公桌資料失敗"));
    } finally {
      setLoading(false);
    }
  }, [canViewPrivate, inviteCode, joinPassword, supabase, targetMember.id, workspaceId]);

  useEffect(() => {
    void loadPrivateDesk();
  }, [e2eeVersion, loadPrivateDesk]);

  async function handleSaveSticky() {
    if (!isSelf) return;
    setSavingSticky(true);
    try {
      const { error: upErr } = await supabase
        .from("workspace_members")
        .update({ sticky_note: stickyText.trim() })
        .eq("id", currentMember.id);
      if (upErr) throw upErr;
      onMemberUpdated({ id: currentMember.id, sticky_note: stickyText.trim() });
      setStickySaved(true);
      setTimeout(() => setStickySaved(false), 1800);
    } catch (err) {
      setError(formatSupabaseError(err, "儲存便條紙失敗"));
    } finally {
      setSavingSticky(false);
    }
  }

  async function handleAddTodo(e: React.FormEvent) {
    e.preventDefault();
    const rawTitle = todoTitle.trim();
    if (!isSelf || !rawTitle) return;
    const key =
      e2eeKeyRef.current ??
      (await ensureWorkspaceE2EEKey(workspaceId, joinPassword, inviteCode)) ??
      (await loadWorkspaceE2EEKey(workspaceId));
    const encryptedTitle = key ? await encryptText(rawTitle, key) : rawTitle;
    const { data, error: err } = await supabase
      .from("desk_todos")
      .insert({
        workspace_id: workspaceId,
        member_id: currentMember.id,
        title: encryptedTitle,
        priority: todoPriority,
      })
      .select()
      .single();
    if (err) {
      setError(formatSupabaseError(err, "新增待辦失敗"));
      return;
    }
    setTodos((prev) => [{ ...(data as DeskTodo), title: rawTitle }, ...prev]);
    setTodoTitle("");
  }

  async function handleToggleTodo(todo: DeskTodo) {
    if (!isSelf) return;
    const nextVal = !todo.is_completed;
    setTodos((prev) =>
      prev.map((t) => (t.id === todo.id ? { ...t, is_completed: nextVal } : t))
    );
    await supabase
      .from("desk_todos")
      .update({ is_completed: nextVal })
      .eq("id", todo.id);
  }

  async function handleDeleteTodo(id: string) {
    if (!isSelf) return;
    setTodos((prev) => prev.filter((t) => t.id !== id));
    await supabase.from("desk_todos").delete().eq("id", id);
  }

  async function handleAddEvent(e: React.FormEvent) {
    e.preventDefault();
    const rawTitle = eventTitle.trim();
    const rawDesc = eventDesc.trim();
    if (!isSelf || !rawTitle) return;
    const startIso = new Date(eventStart).toISOString();
    const endIso = new Date(eventEnd).toISOString();
    if (endIso < startIso) {
      setError("結束時間不可早於開始時間");
      return;
    }
    const key =
      e2eeKeyRef.current ??
      (await ensureWorkspaceE2EEKey(workspaceId, joinPassword, inviteCode)) ??
      (await loadWorkspaceE2EEKey(workspaceId));
    const encryptedTitle = key ? await encryptText(rawTitle, key) : rawTitle;
    const encryptedDesc =
      key && rawDesc ? await encryptText(rawDesc, key) : rawDesc;

    const { data, error: err } = await supabase
      .from("desk_events")
      .insert({
        workspace_id: workspaceId,
        member_id: currentMember.id,
        title: encryptedTitle,
        description: encryptedDesc,
        start_time: startIso,
        end_time: endIso,
      })
      .select()
      .single();
    if (err) {
      setError(formatSupabaseError(err, "新增排程失敗"));
      return;
    }
    setEvents((prev) =>
      [
        ...prev,
        { ...(data as DeskEvent), title: rawTitle, description: rawDesc },
      ].sort((a, b) => a.start_time.localeCompare(b.start_time))
    );
    setEventTitle("");
    setEventDesc("");
  }

  async function handleDeleteEvent(id: string) {
    if (!isSelf) return;
    setEvents((prev) => prev.filter((ev) => ev.id !== id));
    await supabase.from("desk_events").delete().eq("id", id);
  }

  async function handleUploadSubmission(
    e: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = e.target.files?.[0];
    if (!file || !isSelf) return;
    setUploadingFile(true);
    setError(null);
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const storagePath = `${workspaceId}/${currentMember.id}/${Date.now()}-${safeName}`;
      const { error: upErr } = await supabase.storage
        .from("desk-files")
        .upload(storagePath, file, {
          contentType: file.type || "application/octet-stream",
        });
      if (upErr) throw upErr;

      const { data, error: insErr } = await supabase
        .from("desk_submissions")
        .insert({
          workspace_id: workspaceId,
          member_id: currentMember.id,
          file_name: file.name,
          file_path: storagePath,
          file_size: file.size,
          mime_type: file.type || "application/octet-stream",
          note: fileNote.trim(),
        })
        .select()
        .single();
      if (insErr) throw insErr;
      setSubmissions((prev) => [data as DeskSubmission, ...prev]);
      setFileNote("");
    } catch (err) {
      setError(formatSupabaseError(err, "檔案提交失敗"));
    } finally {
      setUploadingFile(false);
      e.target.value = "";
    }
  }

  async function handleDownloadSubmission(sub: DeskSubmission) {
    const { data, error: signErr } = await supabase.storage
      .from("desk-files")
      .createSignedUrl(sub.file_path, 120);
    if (signErr || !data?.signedUrl) {
      setError("無法產生下載連結，請確認 Storage 權限");
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }

  async function handleDeleteSubmission(sub: DeskSubmission) {
    if (!isSelf) return;
    setSubmissions((prev) => prev.filter((s) => s.id !== sub.id));
    await supabase.storage.from("desk-files").remove([sub.file_path]);
    await supabase.from("desk_submissions").delete().eq("id", sub.id);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-md">
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-slate-700/80 bg-slate-900/95 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div className="flex items-center gap-3">
            <UserAvatar
              name={targetMember.display_name}
              avatarUrl={
                livePresence?.avatarUrl || targetMember.profiles?.avatar_url
              }
              avatarColor={targetMember.profiles?.avatar_color}
              sizeClass="h-10 w-10"
              textClass="text-sm"
              statusDotClass={statusIndicator.dotClass}
            />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-white">
                  {formatMemberDisplayName(targetMember)} 的虛擬辦公桌
                </h2>
                <span className="rounded-lg bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-indigo-300">
                  {targetMember.seat_id || "流動工位區"}
                </span>
                <span className="rounded-lg bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                  {formatRoleLabel(targetMember.role)}
                </span>
                {targetMember.job_title?.trim() && (
                  <span className="rounded-lg bg-indigo-500/20 px-2 py-0.5 text-[11px] font-medium text-indigo-300">
                    {targetMember.job_title}
                  </span>
                )}
              </div>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-400">
                <span
                  className={`inline-block h-2 w-2 rounded-full ${statusIndicator.dotClass}`}
                />
                <span>
                  目前狀態備註：
                  <span className="text-slate-200">{effectiveStatusNote}</span>
                </span>
                {effectiveDnd && (
                  <span className="ml-1 rounded-full bg-red-500/20 px-2 py-0.5 text-[10px] font-semibold text-red-300">
                    勿擾模式中
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Minimalist Automatic E2EE Text Indicator */}
            {canViewPrivate && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-300/90">
                <Lock className="h-3 w-3" />
                <span>端對端加密中</span>
              </span>
            )}
            {!isSelf && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onStartDM(targetMember.id);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600/20 px-3 py-2 text-xs font-medium text-indigo-300 transition hover:bg-indigo-600/35"
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  傳送私訊
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onStartCall(targetMember.id, targetMember.display_name);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600/20 px-3 py-2 text-xs font-medium text-emerald-300 transition hover:bg-emerald-600/35"
                >
                  <Phone className="h-3.5 w-3.5" />
                  私密語音
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl p-2 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="grid flex-1 gap-6 overflow-y-auto p-6 md:grid-cols-3">
          {/* Left / Main Computer Screen (2 cols) */}
          <div className="flex flex-col md:col-span-2">
            {canViewPrivate ? (
              <div className="flex flex-1 flex-col rounded-2xl border border-slate-700/80 bg-slate-950/80 p-4">
                {/* Permission badge & tabs */}
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                  <div className="flex items-center gap-1.5 rounded-xl bg-slate-900 p-1 text-xs">
                    <button
                      type="button"
                      onClick={() => setTab("todos")}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
                        tab === "todos"
                          ? "bg-indigo-600 text-white"
                          : "text-slate-400 hover:text-white"
                      }`}
                    >
                      <CheckSquare className="h-3.5 w-3.5" />
                      今日待辦 ({todos.filter((t) => !t.is_completed).length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab("calendar")}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
                        tab === "calendar"
                          ? "bg-indigo-600 text-white"
                          : "text-slate-400 hover:text-white"
                      }`}
                    >
                      <Calendar className="h-3.5 w-3.5" />
                      個人行事曆 ({events.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab("files")}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
                        tab === "files"
                          ? "bg-indigo-600 text-white"
                          : "text-slate-400 hover:text-white"
                      }`}
                    >
                      <FileUp className="h-3.5 w-3.5" />
                      檔案提交 ({submissions.length})
                    </button>
                  </div>

                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {isSelf
                      ? "本人電腦視角"
                      : `${formatRoleLabel(currentMember.role)}專屬檢視權限`}
                  </span>
                </div>

                {error && (
                  <div className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                    {error}
                  </div>
                )}

                {loading ? (
                  <div className="flex flex-1 items-center justify-center py-12 text-slate-400">
                    <Loader2 className="h-6 w-6 animate-spin" />
                  </div>
                ) : tab === "todos" ? (
                  <div className="flex flex-1 flex-col gap-3">
                    {isSelf && (
                      <form onSubmit={handleAddTodo} className="flex gap-2">
                        <input
                          type="text"
                          value={todoTitle}
                          onChange={(e) => setTodoTitle(e.target.value)}
                          placeholder="新增今日待辦事項..."
                          className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                        />
                        <select
                          value={todoPriority}
                          onChange={(e) =>
                            setTodoPriority(
                              e.target.value as "low" | "medium" | "high"
                            )
                          }
                          className="rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-slate-200"
                        >
                          <option value="high">高優先</option>
                          <option value="medium">中優先</option>
                          <option value="low">低優先</option>
                        </select>
                        <button
                          type="submit"
                          className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                        >
                          <Plus className="h-4 w-4" />
                          新增
                        </button>
                      </form>
                    )}

                    <div className="space-y-2">
                      {todos.length === 0 ? (
                        <p className="py-10 text-center text-xs text-slate-500">
                          尚無待辦項目
                        </p>
                      ) : (
                        todos.map((t) => (
                          <div
                            key={t.id}
                            className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5"
                          >
                            <button
                              type="button"
                              disabled={!isSelf}
                              onClick={() => handleToggleTodo(t)}
                              className="flex flex-1 items-center gap-2.5 text-left disabled:cursor-default"
                            >
                              {t.is_completed ? (
                                <CheckSquare className="h-4 w-4 shrink-0 text-emerald-400" />
                              ) : (
                                <Square className="h-4 w-4 shrink-0 text-slate-500" />
                              )}
                              <span
                                className={`text-xs ${
                                  t.is_completed
                                    ? "text-slate-500 line-through"
                                    : "text-slate-100"
                                }`}
                              >
                                {t.title}
                              </span>
                            </button>
                            <div className="flex items-center gap-2">
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                  t.priority === "high"
                                    ? "bg-rose-500/20 text-rose-300"
                                    : t.priority === "medium"
                                    ? "bg-amber-500/20 text-amber-300"
                                    : "bg-slate-700 text-slate-300"
                                }`}
                              >
                                {t.priority === "high"
                                  ? "高"
                                  : t.priority === "medium"
                                  ? "中"
                                  : "低"}
                              </span>
                              {isSelf && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteTodo(t.id)}
                                  className="text-slate-500 hover:text-rose-400"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                ) : tab === "calendar" ? (
                  <div className="flex flex-1 flex-col gap-3">
                    {isSelf && (
                      <form
                        onSubmit={handleAddEvent}
                        className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/70 p-3"
                      >
                        <div className="grid gap-2 sm:grid-cols-2">
                          <input
                            type="text"
                            required
                            value={eventTitle}
                            onChange={(e) => setEventTitle(e.target.value)}
                            placeholder="行程標題（例如：需求對齊會議）"
                            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                          />
                          <input
                            type="text"
                            value={eventDesc}
                            onChange={(e) => setEventDesc(e.target.value)}
                            placeholder="備註說明（選填）"
                            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                          />
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <div
                            onClick={() => openDateTimePicker(startInputRef)}
                            className="group cursor-pointer rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 transition hover:border-indigo-500/70"
                          >
                            <div className="mb-1 flex items-center justify-between text-[10px] font-medium text-slate-400 group-hover:text-indigo-300">
                              <span className="inline-flex items-center gap-1">
                                <Calendar className="h-3 w-3 text-indigo-400" />
                                開始日期與時間（點擊任處展開日曆）
                              </span>
                            </div>
                            <input
                              ref={startInputRef}
                              type="datetime-local"
                              required
                              style={{ colorScheme: "dark" }}
                              value={eventStart}
                              onClick={(e) => {
                                e.stopPropagation();
                                openDateTimePicker(startInputRef);
                              }}
                              onChange={(e) => {
                                const nextStart = e.target.value;
                                setEventStart(nextStart);
                                if (
                                  nextStart &&
                                  (!eventEnd || eventEnd <= nextStart)
                                ) {
                                  const d = new Date(nextStart);
                                  if (!Number.isNaN(d.getTime())) {
                                    setEventEnd(
                                      formatLocalDateTimeValue(
                                        new Date(d.getTime() + 60 * 60 * 1000)
                                      )
                                    );
                                  }
                                }
                              }}
                              className="w-full cursor-pointer bg-transparent text-xs font-medium text-white focus:outline-none"
                            />
                          </div>

                          <div
                            onClick={() => openDateTimePicker(endInputRef)}
                            className="group cursor-pointer rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 transition hover:border-indigo-500/70"
                          >
                            <div className="mb-1 flex items-center justify-between text-[10px] font-medium text-slate-400 group-hover:text-indigo-300">
                              <span className="inline-flex items-center gap-1">
                                <Clock className="h-3 w-3 text-cyan-400" />
                                結束日期與時間（點擊任處展開日曆）
                              </span>
                            </div>
                            <input
                              ref={endInputRef}
                              type="datetime-local"
                              required
                              style={{ colorScheme: "dark" }}
                              value={eventEnd}
                              onClick={(e) => {
                                e.stopPropagation();
                                openDateTimePicker(endInputRef);
                              }}
                              onChange={(e) => setEventEnd(e.target.value)}
                              className="w-full cursor-pointer bg-transparent text-xs font-medium text-white focus:outline-none"
                            />
                          </div>
                        </div>

                        {/* Quick One-Click Schedule Time Presets */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] text-slate-500">
                              快捷選時：
                            </span>
                            <button
                              type="button"
                              onClick={() => applyQuickPreset(0, 14, 0)}
                              className="rounded-lg border border-slate-700/80 bg-slate-800/80 px-2 py-1 text-[11px] text-slate-200 transition hover:border-indigo-400/60 hover:bg-indigo-600/25 hover:text-white"
                            >
                              今天 14:00
                            </button>
                            <button
                              type="button"
                              onClick={() => applyQuickPreset(0, 16, 0)}
                              className="rounded-lg border border-slate-700/80 bg-slate-800/80 px-2 py-1 text-[11px] text-slate-200 transition hover:border-indigo-400/60 hover:bg-indigo-600/25 hover:text-white"
                            >
                              今天 16:00
                            </button>
                            <button
                              type="button"
                              onClick={() => applyQuickPreset(1, 10, 0)}
                              className="rounded-lg border border-slate-700/80 bg-slate-800/80 px-2 py-1 text-[11px] text-slate-200 transition hover:border-indigo-400/60 hover:bg-indigo-600/25 hover:text-white"
                            >
                              明天 10:00
                            </button>
                            <button
                              type="button"
                              onClick={() => applyEndOffsetMinutes(30)}
                              className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 text-[11px] text-cyan-200 transition hover:bg-cyan-500/25"
                            >
                              結束時間 +30 分
                            </button>
                            <button
                              type="button"
                              onClick={() => applyEndOffsetMinutes(60)}
                              className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 text-[11px] text-cyan-200 transition hover:bg-cyan-500/25"
                            >
                              結束時間 +1 小時
                            </button>
                          </div>

                          <button
                            type="submit"
                            className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            新增排程
                          </button>
                        </div>
                      </form>
                    )}

                    <div className="space-y-2">
                      {events.length === 0 ? (
                        <p className="py-10 text-center text-xs text-slate-500">
                          尚無個人行程
                        </p>
                      ) : (
                        events.map((ev) => (
                          <div
                            key={ev.id}
                            className="flex items-start justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-3"
                          >
                            <div>
                              <div className="text-xs font-semibold text-white">
                                {ev.title}
                              </div>
                              <div className="mt-1 text-[11px] text-indigo-300">
                                {formatDateTime(ev.start_time)} ~{" "}
                                {formatDateTime(ev.end_time)}
                              </div>
                              {ev.description && (
                                <p className="mt-1 text-[11px] text-slate-400">
                                  {ev.description}
                                </p>
                              )}
                            </div>
                            {isSelf && (
                              <button
                                type="button"
                                onClick={() => handleDeleteEvent(ev.id)}
                                className="text-slate-500 hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-1 flex-col gap-3">
                    {isSelf && (
                      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                        <input
                          type="text"
                          value={fileNote}
                          onChange={(e) => setFileNote(e.target.value)}
                          placeholder="檔案提交備註（例如：週報 v2）"
                          className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                        />
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500">
                          {uploadingFile ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Upload className="h-3.5 w-3.5" />
                          )}
                          <span>{uploadingFile ? "上傳中..." : "選擇並提交檔案"}</span>
                          <input
                            type="file"
                            className="hidden"
                            disabled={uploadingFile}
                            onChange={handleUploadSubmission}
                          />
                        </label>
                      </div>
                    )}

                    <div className="space-y-2">
                      {submissions.length === 0 ? (
                        <p className="py-10 text-center text-xs text-slate-500">
                          尚無提交檔案（上傳至私密儲存區，僅本人、直屬主管與老闆可下載）
                        </p>
                      ) : (
                        submissions.map((sub) => (
                          <div
                            key={sub.id}
                            className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5"
                          >
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-white">
                                {sub.file_name}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-400">
                                {formatFileSize(sub.file_size)} ·{" "}
                                {formatDateTime(sub.created_at)}
                                {sub.note && ` · ${sub.note}`}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleDownloadSubmission(sub)}
                                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-[11px] text-indigo-300 hover:bg-slate-700"
                              >
                                <Download className="h-3.5 w-3.5" />
                                下載
                              </button>
                              {isSelf && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSubmission(sub)}
                                  className="text-slate-500 hover:text-rose-400"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* COLLEAGUE PRIVACY VIEW: Animated Blurred Abstract Monitor */
              <div className="relative flex min-h-[340px] flex-1 flex-col overflow-hidden rounded-2xl border-2 border-slate-700 bg-slate-950 p-5 shadow-inner">
                <div className="mb-3 flex items-center justify-between text-xs text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <Monitor className="h-4 w-4 text-indigo-400" />
                    同事工作螢幕（動態隱私模糊模式）
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-0.5 text-[11px] text-slate-300">
                    <EyeOff className="h-3 w-3" />
                    僅公開外部資訊
                  </span>
                </div>

                {/* Animated blurred abstract desktop simulation */}
                <div className="relative flex flex-1 items-center justify-center overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
                  {/* Moving abstract blobs & blurred code silhouettes */}
                  <div className="animate-privacy-a absolute -top-10 -left-10 h-52 w-52 rounded-full bg-indigo-500/35 blur-3xl" />
                  <div className="animate-privacy-b absolute -right-10 -bottom-10 h-56 w-56 rounded-full bg-cyan-500/30 blur-3xl" />
                  <div className="animate-privacy-a absolute top-1/3 left-1/3 h-36 w-36 rounded-full bg-violet-500/25 blur-2xl" />

                  <div className="pointer-events-none grid w-full max-w-md grid-cols-3 gap-3 p-6 opacity-45 blur-md select-none">
                    <div className="col-span-2 space-y-2.5 rounded-xl bg-slate-800/90 p-3">
                      <div className="h-3 w-3/4 rounded bg-indigo-400/60" />
                      <div className="h-2.5 w-full rounded bg-slate-600/80" />
                      <div className="h-2.5 w-5/6 rounded bg-cyan-400/50" />
                      <div className="h-2.5 w-2/3 rounded bg-slate-600/80" />
                      <div className="h-2.5 w-4/5 rounded bg-emerald-400/40" />
                    </div>
                    <div className="space-y-2.5 rounded-xl bg-slate-800/90 p-3">
                      <div className="h-12 w-full rounded bg-amber-400/40" />
                      <div className="h-3 w-full rounded bg-slate-600/80" />
                      <div className="h-3 w-2/3 rounded bg-indigo-400/50" />
                    </div>
                  </div>

                  {/* Frosted glass privacy shield overlay */}
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/35 p-6 text-center backdrop-blur-md">
                    <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-700 bg-slate-900/90 text-indigo-300 shadow-lg">
                      <Lock className="h-5 w-5" />
                    </div>
                    <p className="text-sm font-bold text-white">
                      工作畫面隱私保護中
                    </p>
                    <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-slate-300">
                      為尊重遠端辦公隱私，待辦清單、行事曆與提交檔案僅限本人、直屬主管（Manager）與老闆（Owner）檢視。
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right Column: Public Yellow Sticky Note + Status Card */}
          <div className="flex flex-col gap-4">
            {/* Yellow Sticky Note */}
            <div className="relative flex flex-1 flex-col rounded-2xl border border-amber-300/40 bg-gradient-to-br from-amber-200 via-yellow-200 to-amber-300 p-4 text-slate-900 shadow-lg">
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
                  <StickyNote className="h-4 w-4" />
                  桌上公開黃色便條紙
                </div>
                <span className="rounded bg-amber-900/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                  全體同事可見
                </span>
              </div>

              {isSelf ? (
                <>
                  <textarea
                    rows={6}
                    maxLength={240}
                    value={stickyText}
                    onChange={(e) => setStickyText(e.target.value)}
                    placeholder="寫點想讓路過同事知道的事，例如：下午 3 點在會議室討論 Q4 企劃、有急事請敲私訊！"
                    className="flex-1 resize-none rounded-xl border border-amber-500/30 bg-amber-100/70 p-3 text-xs leading-relaxed text-slate-900 placeholder:text-amber-900/50 focus:border-amber-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={savingSticky}
                    onClick={handleSaveSticky}
                    className="mt-3 inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-900 px-3 py-2 text-xs font-semibold text-amber-50 transition hover:bg-amber-800 disabled:opacity-60"
                  >
                    {savingSticky ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    {stickySaved ? "已貼上辦公桌！" : "儲存便條紙"}
                  </button>
                </>
              ) : (
                <div className="flex-1 whitespace-pre-wrap rounded-xl bg-amber-100/60 p-3 text-xs leading-relaxed text-amber-950">
                  {targetMember.sticky_note?.trim()
                    ? targetMember.sticky_note
                    : "（目前桌上沒有留下便條紙訊息）"}
                </div>
              )}
            </div>

            {/* Public Status Summary (interactive quick-edit for Self; live real-time readout for Colleagues) */}
            <div className="rounded-2xl border border-slate-800 bg-slate-950/75 p-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-300">目前狀態備註</span>
                <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-300">
                  <span
                    className={`h-2 w-2 rounded-full ${statusIndicator.dotClass}`}
                  />
                  {effectiveDnd ? "勿擾中" : statusIndicator.label}
                </span>
              </div>

              {isSelf && onUpdateStatus ? (
                <div className="mt-2.5 space-y-2.5">
                  <div className="flex flex-wrap gap-1.5">
                    {DESK_STATUS_PRESETS.map((preset) => {
                      const presetDot = getStatusIndicator(false, preset).dotClass;
                      const active = effectiveStatusNote === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          disabled={savingStatus}
                          onClick={() => {
                            setDraftStatusNote(preset);
                            setSavingStatus(true);
                            void onUpdateStatus(preset, effectiveDnd).finally(() =>
                              setSavingStatus(false)
                            );
                          }}
                          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                            active
                              ? "bg-indigo-600 text-white"
                              : "bg-slate-900 text-slate-300 hover:bg-slate-800"
                          }`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${presetDot}`} />
                          <span>{preset}</span>
                        </button>
                      );
                    })}
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      setSavingStatus(true);
                      void onUpdateStatus(
                        draftStatusNote.trim() || "在線工作中",
                        effectiveDnd
                      ).finally(() => setSavingStatus(false));
                    }}
                    className="flex gap-1.5"
                  >
                    <input
                      type="text"
                      maxLength={40}
                      value={draftStatusNote}
                      onChange={(e) => setDraftStatusNote(e.target.value)}
                      placeholder="自訂狀態備註..."
                      className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={savingStatus}
                      className="rounded-xl bg-indigo-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
                    >
                      套用
                    </button>
                  </form>

                  <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/80 px-2.5 py-1.5">
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-300">
                      {effectiveDnd ? (
                        <BellOff className="h-3.5 w-3.5 text-red-400" />
                      ) : (
                        <Bell className="h-3.5 w-3.5 text-emerald-400" />
                      )}
                      勿擾模式 (DND)
                    </span>
                    <button
                      type="button"
                      disabled={savingStatus}
                      onClick={() => {
                        setSavingStatus(true);
                        void onUpdateStatus(
                          effectiveStatusNote,
                          !effectiveDnd
                        ).finally(() => setSavingStatus(false));
                      }}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                        effectiveDnd
                          ? "bg-red-500 text-white hover:bg-red-400"
                          : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                      }`}
                    >
                      {effectiveDnd ? "已開啟" : "開啟"}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="mt-2 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-slate-100">
                    {effectiveStatusNote}
                  </div>
                  <p className="mt-2 text-[11px] text-slate-500">
                    {effectiveDnd
                      ? "對方目前開啟勿擾模式，語音請求會被自動攔截，建議改傳文字訊息。"
                      : livePresence
                      ? "對方目前在線，點擊上方按鈕可直接發起 1對1 私訊或私密語音通話。"
                      : "對方目前離線，仍可透過上方私訊按鈕留言。"}
                  </p>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
