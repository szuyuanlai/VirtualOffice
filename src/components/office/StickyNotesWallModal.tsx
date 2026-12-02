"use client";

import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { formatDateTime, formatSupabaseError } from "@/lib/format";
import type {
  MemberRole,
  WallStickyNote,
  WallStickyNoteCategory,
  WallStickyNoteColor,
} from "@/types/database";
import {
  AlertCircle,
  Loader2,
  Pin,
  Send,
  Shield,
  Sparkles,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";

const CATEGORIES: WallStickyNoteCategory[] = [
  "公司建議",
  "專案點子",
  "團隊許願",
];

const COLOR_OPTIONS: {
  id: WallStickyNoteColor;
  label: string;
  swatchHex: string;
  cardClass: string;
  badgeClass: string;
}[] = [
  {
    id: "yellow",
    label: "陽光黃",
    swatchHex: "#fef08a",
    cardClass:
      "border-amber-300/80 bg-amber-100 text-slate-900 shadow-amber-950/20",
    badgeClass: "bg-amber-900/12 text-amber-900",
  },
  {
    id: "pink",
    label: "櫻花粉",
    swatchHex: "#fbcfe8",
    cardClass:
      "border-pink-300/80 bg-pink-100 text-slate-900 shadow-pink-950/20",
    badgeClass: "bg-pink-900/12 text-pink-900",
  },
  {
    id: "blue",
    label: "天空藍",
    swatchHex: "#bae6fd",
    cardClass:
      "border-sky-300/80 bg-sky-100 text-slate-900 shadow-sky-950/20",
    badgeClass: "bg-sky-900/12 text-sky-900",
  },
  {
    id: "green",
    label: "薄荷綠",
    swatchHex: "#bbf7d0",
    cardClass:
      "border-emerald-300/80 bg-emerald-100 text-slate-900 shadow-emerald-950/20",
    badgeClass: "bg-emerald-900/12 text-emerald-900",
  },
];

interface StickyNotesWallModalProps {
  workspaceId: string;
  workspaceName: string;
  currentUserId: string;
  currentMemberRole: MemberRole;
  notes: WallStickyNote[];
  onClose: () => void;
  onNoteCreated: (note: WallStickyNote) => void;
  onNoteDeleted: (noteId: string) => void;
}

/**
 * Interactive Anonymous Company Suggestion & Inspiration Sticky Notes Wall Modal.
 * STRICT PRIVACY: Never renders any publisher name, department, role, email, or avatar.
 * Only allows the original author (`user_id === currentUserId`) or workspace Owner to delete a note.
 */
export function StickyNotesWallModal({
  workspaceId,
  workspaceName,
  currentUserId,
  currentMemberRole,
  notes,
  onClose,
  onNoteCreated,
  onNoteDeleted,
}: StickyNotesWallModalProps) {
  const supabase = useMemo(() => createClient(), []);
  const [filter, setFilter] = useState<"全部" | WallStickyNoteCategory>("全部");
  const [category, setCategory] = useState<WallStickyNoteCategory>("公司建議");
  const [color, setColor] = useState<WallStickyNoteColor>("yellow");
  const [content, setContent] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const visibleNotes = useMemo(() => {
    if (filter === "全部") return notes;
    return notes.filter((n) => n.category === filter);
  }, [filter, notes]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = content.trim();
    if (!trimmed || submitting) return;

    setSubmitting(true);
    setError(null);
    try {
      const { data, error: insErr } = await supabase
        .from("wall_sticky_notes")
        .insert({
          workspace_id: workspaceId,
          user_id: currentUserId,
          category,
          content: trimmed,
          color,
        })
        .select("*")
        .single();

      if (insErr) throw insErr;
      onNoteCreated(data as WallStickyNote);
      setContent("");
    } catch (err) {
      setError(
        formatSupabaseError(
          err,
          "張貼便利貼失敗，請確認已執行 supabase/update_office_v7.sql"
        )
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(noteId: string) {
    if (deletingId) return;
    setDeletingId(noteId);
    setError(null);
    try {
      const { error: delErr } = await supabase
        .from("wall_sticky_notes")
        .delete()
        .eq("id", noteId);
      if (delErr) throw delErr;
      onNoteDeleted(noteId);
    } catch (err) {
      setError(formatSupabaseError(err, "刪除便利貼失敗"));
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-popup-in flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-amber-500/30 bg-slate-900/96 shadow-2xl"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/75 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-500/20 text-amber-300">
              <StickyNote className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-white">
                  {workspaceName} · 公司匿名建議與靈感牆
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                  <Shield className="h-3 w-3" />
                  全程匿名張貼
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-400">
                所有便利貼不顯示發布者姓名、部門或頭像；送出後即時同步至 3D 東側軟木塞牆板
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {/* Anonymous Composer */}
          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Category Selector */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-400">
                  分類：
                </span>
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`rounded-xl px-3 py-1 text-xs font-semibold transition ${
                      category === cat
                        ? "bg-amber-500 text-slate-950 shadow"
                        : "border border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500 hover:text-white"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              {/* Sticky Paper Color Selector */}
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold text-slate-400">
                  便條紙顏色：
                </span>
                {COLOR_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    title={opt.label}
                    onClick={() => setColor(opt.id)}
                    className={`h-6 w-6 rounded-full border-2 transition ${
                      color === opt.id
                        ? "scale-110 border-white ring-2 ring-amber-400/70"
                        : "border-slate-700 hover:scale-105"
                    }`}
                    style={{ backgroundColor: opt.swatchHex }}
                  />
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-2.5 sm:flex-row">
              <textarea
                rows={2}
                maxLength={300}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="匿名寫下你對公司的建議、專案點子或團隊許願...（不公開發布者身份）"
                className="min-h-[68px] flex-1 resize-none rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-xs leading-relaxed text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={submitting || !content.trim()}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-5 py-2.5 text-xs font-bold text-slate-950 shadow transition hover:bg-amber-400 disabled:opacity-45 sm:self-end"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                <span>匿名貼上牆</span>
              </button>
            </div>

            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span>{error}</span>
              </div>
            )}
          </form>

          {/* Category Filter Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(["全部", ...CATEGORIES] as const).map((cat) => {
                const count =
                  cat === "全部"
                    ? notes.length
                    : notes.filter((n) => n.category === cat).length;
                const active = filter === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setFilter(cat)}
                    className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                      active
                        ? "bg-indigo-600 text-white"
                        : "border border-slate-800 bg-slate-950/70 text-slate-400 hover:text-white"
                    }`}
                  >
                    {cat} ({count})
                  </button>
                );
              })}
            </div>

            <span className="text-[11px] text-slate-500">
              {currentMemberRole === "owner"
                ? "老闆可管理並刪除不當便條"
                : "僅本人張貼的便條會顯示刪除按鈕"}
            </span>
          </div>

          {/* Anonymous Sticky Notes Board Grid */}
          {visibleNotes.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-slate-800 bg-slate-950/50 py-14 text-center">
              <Sparkles className="mb-2.5 h-8 w-8 text-amber-400/70" />
              <div className="text-sm font-semibold text-slate-300">
                目前這個分類還沒有便利貼
              </div>
              <p className="mt-1 text-xs text-slate-500">
                成為第一個匿名分享想法的夥伴吧！
              </p>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {visibleNotes.map((note, idx) => {
                const theme =
                  COLOR_OPTIONS.find((c) => c.id === note.color) ??
                  COLOR_OPTIONS[0];
                const canDelete =
                  note.user_id === currentUserId ||
                  currentMemberRole === "owner";
                const tiltClass =
                  idx % 3 === 0
                    ? "-rotate-[0.6deg]"
                    : idx % 3 === 1
                    ? "rotate-[0.6deg]"
                    : "rotate-0";

                return (
                  <article
                    key={note.id}
                    className={`relative flex min-h-[148px] flex-col justify-between rounded-2xl border p-4 shadow-lg transition hover:rotate-0 ${theme.cardClass} ${tiltClass}`}
                  >
                    <div>
                      <div className="mb-2.5 flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${theme.badgeClass}`}
                        >
                          <Pin className="h-3 w-3" />
                          {note.category}
                        </span>

                        {canDelete && (
                          <button
                            type="button"
                            disabled={deletingId === note.id}
                            onClick={() => void handleDelete(note.id)}
                            title={
                              note.user_id === currentUserId
                                ? "刪除自己張貼的便利貼"
                                : "老闆刪除便利貼"
                            }
                            className="rounded-lg p-1 text-slate-700/70 transition hover:bg-rose-600/15 hover:text-rose-700 disabled:opacity-40"
                          >
                            {deletingId === note.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                      </div>

                      <p className="whitespace-pre-wrap break-words text-xs leading-relaxed font-medium text-slate-900">
                        {note.content}
                      </p>
                    </div>

                    <div className="mt-3 flex items-center justify-between border-t border-slate-900/10 pt-2 text-[10px] font-medium text-slate-700/75">
                      <span>匿名張貼</span>
                      <span>{formatDateTime(note.created_at)}</span>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
