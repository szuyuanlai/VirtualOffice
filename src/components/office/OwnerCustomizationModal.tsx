"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { formatSupabaseError } from "@/lib/format";
import {
  DESK_THEME_OPTIONS,
  FLOOR_STYLE_OPTIONS,
  WALL_COLOR_OPTIONS,
} from "@/lib/office-theme";
import { normalizeDepartmentsConfig } from "@/lib/office-layout";
import type {
  DepartmentConfig,
  DeskTheme,
  FloorStyle,
  WallColor,
  Workspace,
} from "@/types/database";
import {
  AlertCircle,
  Check,
  Crown,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  Loader2,
  Palette,
  PenLine,
  Plus,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";

interface OwnerCustomizationModalProps {
  workspace: Workspace;
  onClose: () => void;
  onWorkspaceUpdated: (partial: Partial<Workspace>) => void;
  onCapacityApplied: () => Promise<void>;
}

/**
 * Dedicated Owner Office Visual Decor & Space Customization Studio Panel.
 * Changes save directly to `public.workspaces` and propagate live via Supabase Realtime to all members.
 */
export function OwnerCustomizationModal({
  workspace,
  onClose,
  onWorkspaceUpdated,
  onCapacityApplied,
}: OwnerCustomizationModalProps) {
  const supabase = useMemo(() => createClient(), []);
  const [tab, setTab] = useState<"decor" | "wall" | "scale">("decor");

  // Decor customization states
  const [floorStyle, setFloorStyle] = useState<FloorStyle>(
    workspace.floor_style ?? "light_tile"
  );
  const [wallColor, setWallColor] = useState<WallColor>(
    workspace.wall_color ?? "pure_white"
  );
  const [deskTheme, setDeskTheme] = useState<DeskTheme>(
    workspace.desk_theme ?? "natural_oak"
  );
  const [welcomeBanner, setWelcomeBanner] = useState<string>(
    workspace.welcome_banner ?? ""
  );
  const [bannerText, setBannerText] = useState<string>(
    workspace.banner_text?.trim() || workspace.name
  );
  const [savingDecor, setSavingDecor] = useState(false);

  // Poster & Whiteboard states
  const [posterUrl, setPosterUrl] = useState<string>(
    workspace.poster_url ?? ""
  );
  const [uploadingPoster, setUploadingPoster] = useState(false);
  const [whiteboardText, setWhiteboardText] = useState<string>(
    workspace.whiteboard_text ?? ""
  );
  const [savingWhiteboard, setSavingWhiteboard] = useState(false);

  // Department & Desk Scaling states (v5: 1 Column = 1 Department)
  const initialDepts = useMemo(
    () =>
      normalizeDepartmentsConfig(
        workspace.departments_config,
        workspace.max_capacity ?? workspace.max_seats ?? 6
      ),
    [workspace.departments_config, workspace.max_capacity, workspace.max_seats]
  );
  const [departmentsDraft, setDepartmentsDraft] =
    useState<DepartmentConfig[]>(initialDepts);
  const [savingDepartments, setSavingDepartments] = useState(false);

  const totalDepartmentDesks = useMemo(
    () => departmentsDraft.reduce((acc, d) => acc + d.desk_count, 0),
    [departmentsDraft]
  );

  const [notice, setNotice] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  function flash(type: "success" | "error", text: string) {
    setNotice({ type, text });
    if (type === "success") {
      setTimeout(() => {
        setNotice((prev) => (prev?.text === text ? null : prev));
      }, 3200);
    }
  }

  async function handleSaveDecor(e: React.FormEvent) {
    e.preventDefault();
    setSavingDecor(true);
    setNotice(null);
    try {
      const payload = {
        floor_style: floorStyle,
        wall_color: wallColor,
        desk_theme: deskTheme,
        welcome_banner: welcomeBanner.trim(),
        banner_text: bannerText.trim() || workspace.name,
      };
      const { error } = await supabase
        .from("workspaces")
        .update(payload)
        .eq("id", workspace.id);
      if (error) throw error;
      onWorkspaceUpdated(payload);
      flash(
        "success",
        "空間裝潢與迎賓標語已儲存，並即時同步套用至全體在線成員的 3D 辦公室！"
      );
    } catch (err) {
      flash(
        "error",
        formatSupabaseError(
          err,
          "儲存裝潢設定失敗，請確認已執行 supabase/update_office_v4.sql"
        )
      );
    } finally {
      setSavingDecor(false);
    }
  }

  async function handleUploadPoster(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      flash("error", "請選擇 PNG / JPG / WebP 圖片檔案");
      e.target.value = "";
      return;
    }
    setUploadingPoster(true);
    setNotice(null);
    try {
      const ext = file.name.split(".").pop()?.toLowerCase() || "png";
      const storagePath = `${workspace.id}/poster-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from("workspace-assets")
        .upload(storagePath, file, {
          contentType: file.type,
          upsert: true,
        });
      if (upErr) throw upErr;

      const { data: pub } = supabase.storage
        .from("workspace-assets")
        .getPublicUrl(storagePath);

      const nextUrl = pub.publicUrl;
      const { error: wsErr } = await supabase
        .from("workspaces")
        .update({ poster_url: nextUrl })
        .eq("id", workspace.id);
      if (wsErr) throw wsErr;

      setPosterUrl(nextUrl);
      onWorkspaceUpdated({ poster_url: nextUrl });
      flash("success", "公司海報已上傳並同步至主牆與老闆辦公室！");
    } catch (err) {
      flash("error", formatSupabaseError(err, "上傳海報失敗"));
    } finally {
      setUploadingPoster(false);
      e.target.value = "";
    }
  }

  async function handleClearPoster() {
    setUploadingPoster(true);
    try {
      const { error } = await supabase
        .from("workspaces")
        .update({ poster_url: null })
        .eq("id", workspace.id);
      if (error) throw error;
      setPosterUrl("");
      onWorkspaceUpdated({ poster_url: null });
      flash("success", "已恢復預設歡迎海報");
    } catch (err) {
      flash("error", formatSupabaseError(err, "清除海報失敗"));
    } finally {
      setUploadingPoster(false);
    }
  }

  async function handleSaveWhiteboard(e: React.FormEvent) {
    e.preventDefault();
    setSavingWhiteboard(true);
    setNotice(null);
    try {
      const { error } = await supabase
        .from("workspaces")
        .update({ whiteboard_text: whiteboardText })
        .eq("id", workspace.id);
      if (error) throw error;
      onWorkspaceUpdated({ whiteboard_text: whiteboardText });
      flash("success", "白板公告已更新並即時刷新 3D 畫面！");
    } catch (err) {
      flash("error", formatSupabaseError(err, "更新白板公告失敗"));
    } finally {
      setSavingWhiteboard(false);
    }
  }

  function handleAddDepartment() {
    if (departmentsDraft.length >= 12) return;
    const nextIdx = departmentsDraft.length + 1;
    setDepartmentsDraft((prev) => [
      ...prev,
      {
        id: `dept-${Date.now()}-${nextIdx}`,
        name: `新部門 ${nextIdx}`,
        desk_count: 4,
      },
    ]);
  }

  function handleRemoveDepartment(index: number) {
    if (departmentsDraft.length <= 1) return;
    setDepartmentsDraft((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleApplyDepartmentsConfig() {
    if (departmentsDraft.length === 0) return;
    const sanitized: DepartmentConfig[] = departmentsDraft.map((d, idx) => ({
      id: d.id || `dept-${idx + 1}`,
      name: d.name.trim() || `部門 ${idx + 1}`,
      desk_count: Math.max(1, Math.min(30, Math.floor(d.desk_count || 1))),
    }));

    // Track renamed departments so seated employees keep their department affiliation
    const renamedMap: Record<string, string> = {};
    for (const oldDept of initialDepts) {
      const nextDept = sanitized.find((d) => d.id === oldDept.id);
      if (nextDept && oldDept.name !== nextDept.name) {
        renamedMap[oldDept.name] = nextDept.name;
      }
    }

    setSavingDepartments(true);
    setNotice(null);
    try {
      const { data, error } = await supabase.rpc(
        "update_workspace_departments_config",
        {
          p_workspace_id: workspace.id,
          p_departments: sanitized,
          p_renamed_map: renamedMap,
        }
      );
      if (error) throw error;
      const res = data as {
        total_capacity?: number;
        departments_config?: DepartmentConfig[];
      } | null;
      const appliedDepts = res?.departments_config ?? sanitized;
      const appliedCap =
        res?.total_capacity ??
        appliedDepts.reduce((sum, d) => sum + d.desk_count, 0);

      setDepartmentsDraft(appliedDepts);
      onWorkspaceUpdated({
        departments_config: appliedDepts,
        max_capacity: appliedCap,
        max_seats: appliedCap,
      });
      await onCapacityApplied();
      flash(
        "success",
        `已套用 ${appliedDepts.length} 個部門（共 ${appliedCap} 席員工辦公桌），3D 辦公室將即時重排！`
      );
    } catch (err) {
      flash(
        "error",
        formatSupabaseError(
          err,
          "更新部門與辦公桌規模失敗，請確認已執行 supabase/update_office_v5.sql"
        )
      );
    } finally {
      setSavingDepartments(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-md">
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-amber-500/35 bg-slate-900/96 shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-500/20 text-amber-400">
              <Crown className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">
                辦公室裝潢與空間客製化面板
              </h2>
              <p className="text-xs text-slate-400">
                儲存後透過 Realtime 即時同步套用至全公司成員的 3D 辦公室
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

        {/* Navigation Tabs */}
        <div className="flex items-center gap-2 border-b border-slate-800 bg-slate-950/60 px-6 py-2.5 text-xs">
          <button
            type="button"
            onClick={() => setTab("decor")}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-semibold transition ${
              tab === "decor"
                ? "bg-amber-500 text-slate-950"
                : "text-slate-300 hover:bg-slate-800 hover:text-white"
            }`}
          >
            <Palette className="h-3.5 w-3.5" />
            空間裝潢與標語
          </button>
          <button
            type="button"
            onClick={() => setTab("wall")}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-semibold transition ${
              tab === "wall"
                ? "bg-amber-500 text-slate-950"
                : "text-slate-300 hover:bg-slate-800 hover:text-white"
            }`}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            海報與白板管理
          </button>
          <button
            type="button"
            onClick={() => setTab("scale")}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-semibold transition ${
              tab === "scale"
                ? "bg-amber-500 text-slate-950"
                : "text-slate-300 hover:bg-slate-800 hover:text-white"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            部門桌數規模與後台
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {notice && (
            <div
              className={`flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-xs ${
                notice.type === "success"
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                  : "border-rose-500/40 bg-rose-500/15 text-rose-200"
              }`}
            >
              {notice.type === "success" ? (
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              )}
              <span>{notice.text}</span>
            </div>
          )}

          {tab === "decor" && (
            <form onSubmit={handleSaveDecor} className="space-y-6">
              {/* Floor Style */}
              <div>
                <label className="mb-2 block text-xs font-bold text-white">
                  1. 地板材質（floor_style）
                </label>
                <div className="grid gap-3 sm:grid-cols-3">
                  {FLOOR_STYLE_OPTIONS.map((opt) => {
                    const active = floorStyle === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setFloorStyle(opt.id)}
                        className={`flex flex-col overflow-hidden rounded-2xl border text-left transition ${
                          active
                            ? "border-amber-400 bg-amber-500/10 ring-2 ring-amber-400/40"
                            : "border-slate-700 bg-slate-950/70 hover:border-slate-500"
                        }`}
                      >
                        <div
                          className="relative h-14 w-full"
                          style={{ background: opt.swatch }}
                        >
                          {active && (
                            <span className="absolute top-2 right-2 flex h-5 w-5 items-center justify-center rounded-full bg-amber-500 text-slate-950 shadow">
                              <Check className="h-3.5 w-3.5" />
                            </span>
                          )}
                        </div>
                        <div className="p-3">
                          <div className="text-xs font-bold text-white">
                            {opt.label}
                          </div>
                          <div className="mt-0.5 text-[10px] text-slate-400">
                            {opt.desc}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Wall Color */}
              <div>
                <label className="mb-2 block text-xs font-bold text-white">
                  2. 牆面色調（wall_color）
                </label>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {WALL_COLOR_OPTIONS.map((opt) => {
                    const active = wallColor === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setWallColor(opt.id)}
                        className={`flex flex-col items-center gap-2 rounded-2xl border p-3 text-center transition ${
                          active
                            ? "border-amber-400 bg-amber-500/10 ring-2 ring-amber-400/40"
                            : "border-slate-700 bg-slate-950/70 hover:border-slate-500"
                        }`}
                      >
                        <span
                          className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-500/40 shadow-inner"
                          style={{ backgroundColor: opt.mainHex }}
                        >
                          {active && (
                            <Check className="h-4 w-4 text-slate-900" />
                          )}
                        </span>
                        <div>
                          <div className="text-xs font-bold text-white">
                            {opt.label}
                          </div>
                          <div className="mt-0.5 text-[10px] text-slate-400">
                            {opt.desc}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Desk Theme */}
              <div>
                <label className="mb-2 block text-xs font-bold text-white">
                  3. 辦公桌風格（desk_theme）
                </label>
                <div className="grid gap-3 sm:grid-cols-3">
                  {DESK_THEME_OPTIONS.map((opt) => {
                    const active = deskTheme === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDeskTheme(opt.id)}
                        className={`flex items-center gap-3 rounded-2xl border p-3.5 text-left transition ${
                          active
                            ? "border-amber-400 bg-amber-500/10 ring-2 ring-amber-400/40"
                            : "border-slate-700 bg-slate-950/70 hover:border-slate-500"
                        }`}
                      >
                        <div className="flex flex-col gap-1">
                          <span
                            className="h-6 w-10 rounded-md border border-white/20 shadow"
                            style={{ backgroundColor: opt.occupiedHex }}
                          />
                          <span
                            className="h-2.5 w-10 rounded-sm"
                            style={{ backgroundColor: opt.legHex }}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-white">
                            {opt.label}
                          </div>
                          <div className="mt-0.5 text-[10px] text-slate-400">
                            {opt.desc}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* North Company Signboard Text + Welcome Banner */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-white">
                    4. 北側正面公司名稱招牌（banner_text）
                  </label>
                  <input
                    type="text"
                    maxLength={32}
                    value={bannerText}
                    onChange={(e) => setBannerText(e.target.value)}
                    placeholder={workspace.name}
                    className="w-full rounded-2xl border border-slate-700 bg-slate-950 px-4 py-3 text-xs text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-white">
                    5. 大廳迎賓標語（welcome_banner）
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={welcomeBanner}
                    onChange={(e) => setWelcomeBanner(e.target.value)}
                    placeholder="選填：招牌副標題或迎賓標語"
                    className="w-full rounded-2xl border border-slate-700 bg-slate-950 px-4 py-3 text-xs text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingDecor}
                  className="inline-flex items-center gap-2 rounded-2xl bg-amber-500 px-5 py-2.5 text-xs font-bold text-slate-950 shadow-lg transition hover:bg-amber-400 disabled:opacity-60"
                >
                  {savingDecor ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  <span>儲存並即時同步至 3D 辦公室</span>
                </button>
              </div>
            </form>
          )}

          {tab === "wall" && (
            <div className="grid gap-5 md:grid-cols-2">
              <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4">
                <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold text-white">
                  <ImageIcon className="h-4 w-4 text-indigo-400" />
                  公司海報 / Logo 展示框
                </h3>
                <div className="mb-3 flex aspect-[16/9] items-center justify-center overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
                  {posterUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={posterUrl}
                      alt="公司海報"
                      crossOrigin="anonymous"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="text-[11px] text-slate-500">
                      目前使用預設歡迎海報
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500">
                    {uploadingPoster ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" />
                    )}
                    <span>上傳海報圖片</span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingPoster}
                      onChange={handleUploadPoster}
                      className="hidden"
                    />
                  </label>
                  {posterUrl && (
                    <button
                      type="button"
                      disabled={uploadingPoster}
                      onClick={() => void handleClearPoster()}
                      className="inline-flex items-center gap-1 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300 hover:bg-rose-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      恢復預設
                    </button>
                  )}
                </div>
              </div>

              <form
                onSubmit={handleSaveWhiteboard}
                className="flex flex-col rounded-2xl border border-slate-800 bg-slate-950/70 p-4"
              >
                <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold text-white">
                  <PenLine className="h-4 w-4 text-cyan-400" />
                  主牆可編輯公告白板
                </h3>
                <textarea
                  rows={7}
                  maxLength={600}
                  value={whiteboardText}
                  onChange={(e) => setWhiteboardText(e.target.value)}
                  placeholder="輸入團隊最新公告，儲存後將即時同步繪製於 3D 主牆白板..."
                  className="mb-3 flex-1 resize-none rounded-xl border border-slate-700 bg-white p-3 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={savingWhiteboard}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-cyan-600 px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-60"
                >
                  {savingWhiteboard ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  儲存並更新 3D 白板
                </button>
              </form>
            </div>
          )}

          {tab === "scale" && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-sm font-bold text-white">
                      <Layers className="h-4 w-4 text-amber-400" />
                      部門與辦公桌規模設定（一排一個部門）
                    </h3>
                    <p className="mt-1 text-xs text-slate-400">
                      總容量自動加總：
                      <span className="mx-1 font-mono font-bold text-amber-300">
                        {totalDepartmentDesks} 席
                      </span>
                      （老闆獨立辦公室另計，不佔用部門桌數）
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={departmentsDraft.length >= 12}
                    onClick={handleAddDepartment}
                    className="inline-flex items-center gap-1 rounded-xl border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新增部門
                  </button>
                </div>

                <div className="mt-4 space-y-2.5">
                  {departmentsDraft.map((dept, idx) => (
                    <div
                      key={dept.id}
                      className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/90 p-2.5"
                    >
                      <span className="rounded-lg bg-slate-800 px-2 py-1 font-mono text-[11px] font-bold text-slate-300">
                        第 {idx + 1} 排
                      </span>
                      <input
                        type="text"
                        maxLength={24}
                        value={dept.name}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDepartmentsDraft((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, name: val } : item
                            )
                          );
                        }}
                        placeholder="部門名稱"
                        className="min-w-[140px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-amber-400 focus:outline-none"
                      />
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-slate-400">桌數</span>
                        <input
                          type="number"
                          min={1}
                          max={30}
                          value={dept.desk_count}
                          onChange={(e) => {
                            const v = Number.parseInt(e.target.value, 10);
                            const safe = Number.isNaN(v)
                              ? 1
                              : Math.max(1, Math.min(30, v));
                            setDepartmentsDraft((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, desk_count: safe } : item
                              )
                            );
                          }}
                          className="w-16 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-center font-mono text-xs font-bold text-white"
                        />
                      </div>
                      {departmentsDraft.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveDepartment(idx)}
                          title="刪除此部門"
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    disabled={savingDepartments}
                    onClick={() => void handleApplyDepartmentsConfig()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-40"
                  >
                    {savingDepartments ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    套用部門與桌數規模
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-500/30 bg-indigo-500/10 p-5">
                <div>
                  <h3 className="text-sm font-bold text-white">
                    完整組織管理後台（審核、左側影片布幕、招牌字體、座位圖、組織樹）
                  </h3>
                  <p className="mt-1 text-xs text-indigo-200/80">
                    前往老闆後台進行成員加入審核、自訂正面招牌風格與左側 16:9 多媒體影片布幕、部門分區座位分配。
                  </p>
                </div>
                <Link
                  href={`/admin?workspaceId=${workspace.id}`}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
                >
                  <span>開啟老闆後台</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
