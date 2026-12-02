"use client";

import { useCallback, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { createClient } from "@/lib/supabase/client";
import { formatRoleLabel, formatSupabaseError } from "@/lib/format";
import {
  ANIM_NONE_SENTINEL,
  classifyAvatarClips,
  inspectGlbAnimationsFromFile,
} from "@/lib/glb-inspector";
import type { MemberRole } from "@/types/database";
import {
  ArrowUpDown,
  Box,
  Check,
  Crown,
  Footprints,
  Loader2,
  Palette,
  RotateCcw,
  Save,
  Shield,
  Shirt,
  SlidersHorizontal,
  Sparkles,
  Upload,
  User,
  X,
} from "lucide-react";

const WardrobeModelPreview3D = dynamic(
  () =>
    import("./WardrobeModelPreview3D").then((m) => m.WardrobeModelPreview3D),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-slate-950 text-slate-400">
        <Loader2 className="h-5 w-5 animate-spin text-cyan-400" />
        <span className="text-[11px]">正在載入 3D 模型與動作清單...</span>
      </div>
    ),
  }
);

const OUTFIT_PRESETS = [
  { name: "科技藍", hex: "#3b82f6" },
  { name: "靛紫藍", hex: "#6366f1" },
  { name: "翡翠綠", hex: "#10b981" },
  { name: "湖水青", hex: "#06b6d4" },
  { name: "暖陽橘", hex: "#f97316" },
  { name: "玫瑰粉", hex: "#ec4899" },
  { name: "酒韻紅", hex: "#dc2626" },
  { name: "典雅紫", hex: "#8b5cf6" },
  { name: "琥珀金", hex: "#d97706" },
  { name: "深石板", hex: "#334155" },
  { name: "森林綠", hex: "#15803d" },
  { name: "珊瑚紅", hex: "#f43f5e" },
];

const MAX_GLB_BYTES = 50 * 1024 * 1024; // 50MB (matches Supabase Storage Free tier)

function clampModelYOffsetLocal(val: number | null | undefined): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return 0;
  return Math.max(-0.5, Math.min(0.5, Number(val.toFixed(2))));
}

interface WardrobeModalProps {
  workspaceId: string;
  userId: string;
  role: MemberRole;
  displayName: string;
  currentColor: string;
  currentModelUrl?: string | null;
  currentIdleAnim?: string | null;
  currentMoveAnim?: string | null;
  currentModelYOffset?: number | null;
  onClose: () => void;
  onSaveColor: (newColor: string) => Promise<void>;
  onSaveCustomModel: (
    modelUrl: string | null,
    idleAnimName?: string | null,
    moveAnimName?: string | null,
    modelYOffset?: number
  ) => Promise<void>;
}

export function WardrobeModal({
  workspaceId,
  userId,
  role,
  displayName,
  currentColor,
  currentModelUrl = null,
  currentIdleAnim = null,
  currentMoveAnim = null,
  currentModelYOffset = 0,
  onClose,
  onSaveColor,
  onSaveCustomModel,
}: WardrobeModalProps) {
  const supabase = useMemo(() => createClient(), []);
  const [selectedColor, setSelectedColor] = useState(
    currentColor || "#3b82f6"
  );
  const [saving, setSaving] = useState(false);

  // Custom 3D `.glb` Model Upload & Animation Selection state
  const [modelUrl, setModelUrl] = useState<string | null>(currentModelUrl);
  const [uploadingModel, setUploadingModel] = useState(false);
  const [uploadStage, setUploadStage] = useState<string | null>(null);
  const [loadingClips, setLoadingClips] = useState(Boolean(currentModelUrl));
  const [clipNames, setClipNames] = useState<string[]>([]);
  const [previewMode, setPreviewMode] = useState<"idle" | "move">("idle");

  // User-selected Idle & Move animation clip names (supports ANIM_NONE_SENTINEL)
  const [selectedIdleAnim, setSelectedIdleAnim] = useState<string | null>(
    currentIdleAnim ?? null
  );
  const [selectedMoveAnim, setSelectedMoveAnim] = useState<string | null>(
    currentMoveAnim ?? null
  );
  const [savedIdleAnim, setSavedIdleAnim] = useState<string | null>(
    currentIdleAnim ?? null
  );
  const [savedMoveAnim, setSavedMoveAnim] = useState<string | null>(
    currentMoveAnim ?? null
  );
  const [selectedModelYOffset, setSelectedModelYOffset] = useState<number>(
    clampModelYOffsetLocal(currentModelYOffset)
  );
  const [savedModelYOffset, setSavedModelYOffset] = useState<number>(
    clampModelYOffsetLocal(currentModelYOffset)
  );
  const [savingAnims, setSavingAnims] = useState(false);
  const [resettingModel, setResettingModel] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const autoDetected = useMemo(
    () => classifyAvatarClips(clipNames),
    [clipNames]
  );

  const roleStyleDescription =
    role === "owner"
      ? "老闆專屬造型：正式西裝外套翻領＋白襯衫領帶＋金色胸針＋迷你金皇冠"
      : role === "manager"
      ? "部門主管造型：有領白襯衫＋層次西裝背心＋胸前銀色主管識別徽章"
      : "一般員工造型：簡約圓領休閒上衣＋俐落深色長褲";

  // Triggered when `WardrobeModelPreview3D` finishes reading `animations` via `useGLTF`
  const handleAnimationsLoaded = useCallback((names: string[]) => {
    setClipNames(names);
    setLoadingClips(false);
    const detected = classifyAvatarClips(names);
    const nameSet = new Set(names);

    setSelectedIdleAnim((prev) => {
      if (prev === ANIM_NONE_SENTINEL) return ANIM_NONE_SENTINEL;
      if (prev && nameSet.has(prev)) return prev;
      return detected.idleClip ?? (names.length > 0 ? ANIM_NONE_SENTINEL : null);
    });

    setSelectedMoveAnim((prev) => {
      if (prev === ANIM_NONE_SENTINEL) return ANIM_NONE_SENTINEL;
      if (prev && nameSet.has(prev)) return prev;
      return detected.moveClip ?? (names.length > 0 ? ANIM_NONE_SENTINEL : null);
    });
  }, []);

  const handlePreviewLoadError = useCallback((msg: string) => {
    setLoadingClips(false);
    setError(msg);
  }, []);

  const modelConfigDirty = useMemo(() => {
    if (!modelUrl) return false;
    const yChanged = Math.abs(selectedModelYOffset - savedModelYOffset) > 0.001;
    if (clipNames.length === 0) return yChanged;
    const normSavedIdle =
      savedIdleAnim ?? autoDetected.idleClip ?? ANIM_NONE_SENTINEL;
    const normSavedMove =
      savedMoveAnim ?? autoDetected.moveClip ?? ANIM_NONE_SENTINEL;
    const normCurrIdle =
      selectedIdleAnim ?? autoDetected.idleClip ?? ANIM_NONE_SENTINEL;
    const normCurrMove =
      selectedMoveAnim ?? autoDetected.moveClip ?? ANIM_NONE_SENTINEL;
    return (
      yChanged || normCurrIdle !== normSavedIdle || normCurrMove !== normSavedMove
    );
  }, [
    autoDetected.idleClip,
    autoDetected.moveClip,
    clipNames.length,
    modelUrl,
    savedIdleAnim,
    savedModelYOffset,
    savedMoveAnim,
    selectedIdleAnim,
    selectedModelYOffset,
    selectedMoveAnim,
  ]);

  async function handleSaveModelConfigOnly() {
    if (!modelUrl || savingAnims) return;
    setSavingAnims(true);
    setError(null);
    setNotice(null);
    try {
      const nextIdle =
        clipNames.length > 0
          ? selectedIdleAnim ?? autoDetected.idleClip ?? ANIM_NONE_SENTINEL
          : null;
      const nextMove =
        clipNames.length > 0
          ? selectedMoveAnim ?? autoDetected.moveClip ?? ANIM_NONE_SENTINEL
          : null;
      const nextY = clampModelYOffsetLocal(selectedModelYOffset);
      await onSaveCustomModel(modelUrl, nextIdle, nextMove, nextY);
      setSavedIdleAnim(nextIdle);
      setSavedMoveAnim(nextMove);
      setSavedModelYOffset(nextY);
      setNotice("已儲存動作與高度微調設定，全辦公室成員畫面即時同步更新！");
    } catch (err) {
      setError(
        formatSupabaseError(
          err,
          "儲存模型設定失敗，請確認已執行 supabase/update_office_v9.sql"
        )
      );
    } finally {
      setSavingAnims(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      await onSaveColor(selectedColor);
      if (modelUrl && modelConfigDirty) {
        const nextIdle =
          clipNames.length > 0
            ? selectedIdleAnim ?? autoDetected.idleClip ?? ANIM_NONE_SENTINEL
            : null;
        const nextMove =
          clipNames.length > 0
            ? selectedMoveAnim ?? autoDetected.moveClip ?? ANIM_NONE_SENTINEL
            : null;
        const nextY = clampModelYOffsetLocal(selectedModelYOffset);
        await onSaveCustomModel(modelUrl, nextIdle, nextMove, nextY);
        setSavedIdleAnim(nextIdle);
        setSavedMoveAnim(nextMove);
        setSavedModelYOffset(nextY);
      }
      onClose();
    } catch (err) {
      setError(
        formatSupabaseError(
          err,
          "儲存更衣室設定失敗，請確認已執行 supabase/update_office_v9.sql"
        )
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleUploadGlb(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setNotice(null);

    if (!file.name.toLowerCase().endsWith(".glb")) {
      setError("請選擇副檔名為 .glb 的 3D 模型檔案");
      e.target.value = "";
      return;
    }
    if (file.size > MAX_GLB_BYTES) {
      setError("模型檔案不可超過 50 MB，請壓縮後重新上傳");
      e.target.value = "";
      return;
    }

    setUploadingModel(true);
    setUploadStage("正在解析 .glb 檔案並讀取內建動畫清單...");
    try {
      // 1. Validate & inspect `.glb` animations right in the browser before uploading
      const detected = await inspectGlbAnimationsFromFile(file);

      // 2. Upload `.glb` to `workspace-assets/{workspaceId}/avatars/{userId}/...`
      setUploadStage("正在上傳 3D 模型至雲端空間（支援最大 50 MB）...");
      const storagePath = `${workspaceId}/avatars/${userId}/avatar-${Date.now()}.glb`;
      const { error: upErr } = await supabase.storage
        .from("workspace-assets")
        .upload(storagePath, file, {
          contentType: "model/gltf-binary",
          upsert: true,
        });
      if (upErr) throw upErr;

      const { data: pub } = supabase.storage
        .from("workspace-assets")
        .getPublicUrl(storagePath);
      const nextUrl = pub.publicUrl;

      const defaultIdle =
        detected.idleClip ??
        (detected.allNames.length > 0 ? ANIM_NONE_SENTINEL : null);
      const defaultMove =
        detected.moveClip ??
        (detected.allNames.length > 0 ? ANIM_NONE_SENTINEL : null);

      // 3. Persist custom_model_url + auto-detected idle/move clip names & reset vertical fine-tune to 0
      setUploadStage("正在同步套用至大廳、老闆辦公室與會議室...");
      await onSaveCustomModel(nextUrl, defaultIdle, defaultMove, 0);

      setModelUrl(nextUrl);
      setClipNames(detected.allNames);
      setLoadingClips(true);
      setSelectedIdleAnim(defaultIdle);
      setSelectedMoveAnim(defaultMove);
      setSavedIdleAnim(defaultIdle);
      setSavedMoveAnim(defaultMove);
      setSelectedModelYOffset(0);
      setSavedModelYOffset(0);
      setPreviewMode(detected.moveClip ? "move" : "idle");

      setNotice(
        detected.allNames.length > 0
          ? `模型已上傳！共偵測到 ${detected.allNames.length} 個內建動畫，已自動配對動作，您可在下方下拉選單與高度滑桿隨時微調。`
          : "自訂 3D 模型已上傳（靜態模型，移動時套用基礎律動），全辦公室即時同步！"
      );
    } catch (err) {
      setError(
        formatSupabaseError(
          err,
          "上傳自訂 3D 模型失敗，請確認已執行 supabase/update_office_v9.sql"
        )
      );
    } finally {
      setUploadingModel(false);
      setUploadStage(null);
      e.target.value = "";
    }
  }

  async function handleResetToDefaultAvatar() {
    if (!modelUrl || resettingModel) return;
    setResettingModel(true);
    setError(null);
    setNotice(null);
    try {
      await onSaveCustomModel(null, null, null, 0);
      setModelUrl(null);
      setClipNames([]);
      setLoadingClips(false);
      setSelectedIdleAnim(null);
      setSelectedMoveAnim(null);
      setSavedIdleAnim(null);
      setSavedMoveAnim(null);
      setSelectedModelYOffset(0);
      setSavedModelYOffset(0);
      setNotice("已恢復系統預設 3D 角色造型！");
    } catch (err) {
      setError(formatSupabaseError(err, "恢復預設角色失敗"));
    } finally {
      setResettingModel(false);
    }
  }

  const effectiveIdleValue =
    selectedIdleAnim ?? autoDetected.idleClip ?? ANIM_NONE_SENTINEL;
  const effectiveMoveValue =
    selectedMoveAnim ?? autoDetected.moveClip ?? ANIM_NONE_SENTINEL;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-md">
      <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-slate-700/80 bg-slate-900/95 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-400">
              <Shirt className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">虛擬更衣室</h2>
              <p className="text-xs text-slate-400">
                更換服裝配色、上傳個人專屬 .glb 3D 模型與指定閒置／跑步動畫（全場景即時同步）
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {/* Live Stylized Preview Card */}
          <div className="flex items-center gap-4 rounded-2xl border border-slate-800 bg-slate-950/75 p-4">
            <div className="relative flex h-20 w-20 shrink-0 flex-col items-center justify-center rounded-2xl bg-gradient-to-b from-slate-100 to-slate-200 shadow-inner">
              {modelUrl ? (
                <div className="flex flex-col items-center justify-center text-indigo-600">
                  <Box className="h-9 w-9" />
                  <span className="mt-1 rounded bg-indigo-600 px-1.5 py-0.5 text-[9px] font-bold text-white">
                    3D GLB
                  </span>
                </div>
              ) : (
                <>
                  {role === "owner" && (
                    <Crown className="mb-0.5 h-4 w-4 text-amber-500 drop-shadow" />
                  )}
                  <div className="h-5 w-5 rounded-full bg-amber-100 ring-1 ring-slate-300" />
                  <div
                    className="relative mt-1 flex h-8 w-10 items-center justify-center rounded-t-xl rounded-b-md shadow"
                    style={{ backgroundColor: selectedColor }}
                  >
                    {role === "owner" && (
                      <>
                        <div className="h-5 w-2.5 rounded-b bg-white" />
                        <div className="absolute top-1.5 left-1.5 h-1.5 w-1.5 rounded-full bg-amber-300" />
                      </>
                    )}
                    {role === "manager" && (
                      <>
                        <div className="absolute top-0 h-2 w-4 rounded-b bg-white" />
                        <div className="absolute top-2.5 right-1.5 h-2 w-1.5 rounded-sm bg-slate-200" />
                      </>
                    )}
                  </div>
                  <div className="mt-0.5 flex gap-1">
                    <div className="h-2.5 w-3 rounded-b bg-slate-800" />
                    <div className="h-2.5 w-3 rounded-b bg-slate-800" />
                  </div>
                </>
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-bold text-white">
                  {displayName}
                </span>
                <span className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-indigo-300">
                  {role === "owner" ? (
                    <Crown className="h-3 w-3 text-amber-400" />
                  ) : role === "manager" ? (
                    <Shield className="h-3 w-3 text-cyan-400" />
                  ) : (
                    <User className="h-3 w-3 text-slate-400" />
                  )}
                  {formatRoleLabel(role)}
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                {modelUrl
                  ? "目前使用自訂 3D 角色模型（系統已自動統一標準高度並貼地對齊）"
                  : roleStyleDescription}
              </p>
              <div className="mt-1.5 font-mono text-[11px] text-slate-300">
                系統角色色碼：{selectedColor.toUpperCase()}
              </div>
            </div>
          </div>

          {/* Section 1: Custom 3D Avatar Model (.glb) + Live 3D Preview + Animation Clip Dropdowns */}
          <div className="space-y-3.5 rounded-2xl border border-indigo-500/30 bg-indigo-500/8 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-white">
                <Box className="h-4 w-4 text-cyan-400" />
                <span>自訂 3D 角色模型（.glb）</span>
              </div>
              {modelUrl && (
                <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                  已套用自訂模型
                </span>
              )}
            </div>

            <p className="text-[11px] leading-relaxed text-slate-400">
              支援 <span className="font-mono text-cyan-300">.glb</span> 格式（上限{" "}
              <span className="font-semibold text-cyan-200">50 MB</span>
              ），系統會自動標準化角色高度、相容遊戲解包動畫前綴（如{" "}
              <span className="font-mono text-slate-300">Cafe_Idle</span>、
              <span className="font-mono text-slate-300">Move_Ingame</span>
              ），並可手動指定閒置與移動姿勢。
            </p>

            {/* Upload Progress */}
            {uploadingModel && uploadStage && (
              <div className="flex items-center gap-2 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                <span>{uploadStage}</span>
              </div>
            )}

            {/* Live Interactive 3D Preview + Animation Selection Dropdowns */}
            {modelUrl && !uploadingModel && (
              <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-950/80 p-3">
                {/* Interactive Mini 3D Preview Canvas */}
                <div className="relative h-48 w-full overflow-hidden rounded-xl border border-slate-800/90">
                  <WardrobeModelPreview3D
                    url={modelUrl}
                    previewMode={previewMode}
                    idleAnimName={effectiveIdleValue}
                    moveAnimName={effectiveMoveValue}
                    modelYOffset={selectedModelYOffset}
                    onAnimationsLoaded={handleAnimationsLoaded}
                    onLoadError={handlePreviewLoadError}
                  />

                  {/* Preview Mode Switcher Pills */}
                  <div className="absolute bottom-2 left-2 flex items-center gap-1 rounded-xl border border-slate-700/80 bg-slate-950/85 p-1 backdrop-blur-md">
                    <button
                      type="button"
                      onClick={() => setPreviewMode("idle")}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-semibold transition ${
                        previewMode === "idle"
                          ? "bg-indigo-600 text-white shadow"
                          : "text-slate-300 hover:bg-slate-800 hover:text-white"
                      }`}
                    >
                      <User className="h-3 w-3" />
                      預覽閒置
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewMode("move")}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-semibold transition ${
                        previewMode === "move"
                          ? "bg-cyan-600 text-white shadow"
                          : "text-slate-300 hover:bg-slate-800 hover:text-white"
                      }`}
                    >
                      <Footprints className="h-3 w-3" />
                      預覽移動
                    </button>
                  </div>

                  <div className="pointer-events-none absolute top-2 right-2 rounded-lg bg-slate-950/75 px-2 py-0.5 text-[10px] text-slate-300 backdrop-blur">
                    拖曳可 360° 旋轉檢視
                  </div>
                </div>

                {/* Animation Clip Inspector & Manual Override Dropdowns */}
                {loadingClips ? (
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />
                    <span>正在透過 3D 引擎讀取模型內建動畫清單...</span>
                  </div>
                ) : clipNames.length > 0 ? (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <div className="inline-flex items-center gap-1.5 font-semibold text-emerald-300">
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        <span>
                          已讀取 {clipNames.length} 個內建動畫（可手動指定動作）
                        </span>
                      </div>
                      {modelConfigDirty && (
                        <span className="rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                          尚未儲存
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {/* Idle Animation Selector */}
                      <label className="block space-y-1">
                        <span className="block text-[11px] font-medium text-slate-300">
                          閒置姿勢（Idle 動畫）
                        </span>
                        <select
                          value={effectiveIdleValue}
                          onChange={(e) => {
                            setSelectedIdleAnim(e.target.value);
                            setPreviewMode("idle");
                          }}
                          className="w-full rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-white outline-none transition focus:border-indigo-400"
                        >
                          <option value={ANIM_NONE_SENTINEL}>
                            無 / 靜止站立
                          </option>
                          {clipNames.map((name) => (
                            <option key={name} value={name}>
                              {name}
                              {autoDetected.idleClip === name
                                ? " （自動偵測）"
                                : ""}
                            </option>
                          ))}
                        </select>
                      </label>

                      {/* Move Animation Selector */}
                      <label className="block space-y-1">
                        <span className="block text-[11px] font-medium text-slate-300">
                          跑步／移動姿勢（Move 動畫）
                        </span>
                        <select
                          value={effectiveMoveValue}
                          onChange={(e) => {
                            setSelectedMoveAnim(e.target.value);
                            setPreviewMode("move");
                          }}
                          className="w-full rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-white outline-none transition focus:border-cyan-400"
                        >
                          {clipNames.map((name) => (
                            <option key={name} value={name}>
                              {name}
                              {autoDetected.moveClip === name
                                ? " （自動偵測）"
                                : ""}
                            </option>
                          ))}
                          <option value={ANIM_NONE_SENTINEL}>
                            無 / 基礎律動（上下微彈跳）
                          </option>
                        </select>
                      </label>
                    </div>
                  </div>
                ) : (
                  <div className="text-[11px] font-medium text-sky-300">
                    ℹ️ 靜態模型（此檔案無內建骨架動畫，移動時自動套用基礎律動）
                  </div>
                )}

                {/* Vertical Height Fine-Tune Slider (`model_y_offset`: -0.50 ~ +0.50) */}
                <div className="space-y-2 border-t border-slate-800/90 pt-3">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <div className="inline-flex items-center gap-1.5 font-medium text-slate-200">
                      <ArrowUpDown className="h-3.5 w-3.5 text-cyan-400" />
                      <span>角色高度微調</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-semibold text-cyan-300">
                        {selectedModelYOffset > 0
                          ? `+${selectedModelYOffset.toFixed(2)}`
                          : selectedModelYOffset.toFixed(2)}
                      </span>
                      {Math.abs(selectedModelYOffset) > 0.001 && (
                        <button
                          type="button"
                          onClick={() => setSelectedModelYOffset(0)}
                          className="rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-300 transition hover:border-cyan-400/50 hover:text-white"
                        >
                          歸零
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type="range"
                    min={-0.5}
                    max={0.5}
                    step={0.01}
                    value={selectedModelYOffset}
                    onChange={(e) =>
                      setSelectedModelYOffset(
                        clampModelYOffsetLocal(parseFloat(e.target.value))
                      )
                    }
                    className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-cyan-400"
                  />
                  <div className="flex items-center justify-between text-[10px] text-slate-500">
                    <span>-0.50（壓低貼地）</span>
                    <span>0.00（自動貼地）</span>
                    <span>+0.50（抬高懸浮）</span>
                  </div>
                </div>

                {modelConfigDirty && (
                  <div className="flex justify-end pt-0.5">
                    <button
                      type="button"
                      disabled={savingAnims}
                      onClick={() => void handleSaveModelConfigOnly()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-60"
                    >
                      {savingAnims ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="h-3.5 w-3.5" />
                      )}
                      <span>即時套用模型與高度設定</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-cyan-500">
                {uploadingModel ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                <span>{modelUrl ? "更換 .glb 模型" : "上傳 .glb 3D 模型"}</span>
                <input
                  type="file"
                  accept=".glb,model/gltf-binary"
                  disabled={uploadingModel}
                  onChange={handleUploadGlb}
                  className="hidden"
                />
              </label>

              {modelUrl && (
                <button
                  type="button"
                  disabled={uploadingModel || resettingModel}
                  onClick={() => void handleResetToDefaultAvatar()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:border-rose-400/50 hover:text-rose-200 disabled:opacity-50"
                >
                  {resettingModel ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3.5 w-3.5" />
                  )}
                  <span>恢復系統預設角色</span>
                </button>
              )}
            </div>
          </div>

          {/* Section 2: Outfit Color Customization (for System Default Avatar) */}
          <div className="space-y-3">
            <div className="text-xs font-semibold text-slate-300">
              系統角色服裝色票
            </div>
            <div className="grid grid-cols-6 gap-2.5">
              {OUTFIT_PRESETS.map((swatch) => {
                const active =
                  selectedColor.toLowerCase() === swatch.hex.toLowerCase();
                return (
                  <button
                    key={swatch.hex}
                    type="button"
                    title={swatch.name}
                    onClick={() => setSelectedColor(swatch.hex)}
                    className={`relative flex h-10 w-full items-center justify-center rounded-xl transition hover:scale-105 ${
                      active
                        ? "ring-2 ring-white ring-offset-2 ring-offset-slate-900"
                        : "ring-1 ring-white/15"
                    }`}
                    style={{ backgroundColor: swatch.hex }}
                  >
                    {active && <Check className="h-4 w-4 text-white drop-shadow" />}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-950/60 px-4 py-3">
              <div className="flex items-center gap-2 text-xs text-slate-300">
                <Palette className="h-4 w-4 text-indigo-400" />
                <span>自訂服裝調色盤</span>
              </div>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="color"
                  value={selectedColor}
                  onChange={(e) => setSelectedColor(e.target.value)}
                  className="h-8 w-12 cursor-pointer rounded-lg border border-slate-700 bg-transparent"
                />
                <span className="font-mono text-xs text-slate-300">
                  {selectedColor.toUpperCase()}
                </span>
              </label>
            </div>
          </div>

          {notice && (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-200">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <span>{notice}</span>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          {/* Actions */}
          <div className="flex justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-700 px-4 py-2.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              關閉
            </button>
            <button
              type="button"
              disabled={saving || uploadingModel || savingAnims}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>儲存並套用設定</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
