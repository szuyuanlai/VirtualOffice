"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { formatSupabaseError } from "@/lib/format";
import { ensureUserProfile } from "@/lib/profile-sync";
import { deriveAndSaveWorkspaceE2EEKey } from "@/utils/crypto";
import {
  performSafeLogout,
  resolveAuthenticatedDestination,
} from "@/lib/auth-client";
import {
  Building2,
  KeyRound,
  PlusCircle,
  LogIn,
  LogOut,
  Check,
  Copy,
  Loader2,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  PauseCircle,
  Users,
} from "lucide-react";

const CAPACITY_PRESETS = [5, 10, 20, 30] as const;

interface CreatedWorkspaceInfo {
  workspace_id: string;
  workspace_name: string;
  invite_code: string;
  join_password: string;
  member_id: string;
  max_capacity?: number;
}

const JUST_CREATED_STORAGE_KEY = "vo_just_created_workspace";

export default function OnboardingPage() {
  const router = useRouter();
  const [tab, setTab] = useState<"join" | "create">("create");

  // Join form
  const [inviteCode, setInviteCode] = useState("");
  const [joinPassword, setJoinPassword] = useState("");
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  // Create form
  const [companyName, setCompanyName] = useState("");
  const [maxCapacity, setMaxCapacity] = useState<number>(10);
  const [customJoinPassword, setCustomJoinPassword] = useState("");
  const [creating, setCreating] = useState(false);
  const [createStage, setCreateStage] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);

  // Success & auto-redirect state
  const [createdInfo, setCreatedInfo] = useState<CreatedWorkspaceInfo | null>(
    null
  );
  const [redirectPaused, setRedirectPaused] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const logoutLockRef = useRef(false);

  // Guard only against unauthenticated access; multi-workspace users may freely create/join additional offices
  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    let cancelled = false;
    const supabase = createClient();

    const verifyAuth = async () => {
      const dest = await resolveAuthenticatedDestination(supabase);
      if (cancelled) return;
      if (!dest) {
        router.replace("/login");
      }
    };

    void verifyAuth();
    return () => {
      cancelled = true;
    };
  }, [router]);

  const enterOfficeNow = useCallback(() => {
    if (redirectTimerRef.current) {
      clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = null;
    }
    setRedirecting(true);
    const targetUrl = createdInfo?.workspace_id
      ? `/office?workspaceId=${encodeURIComponent(createdInfo.workspace_id)}`
      : "/";
    router.refresh();
    router.replace(targetUrl);
    setTimeout(() => {
      if (window.location.pathname === "/onboarding") {
        window.location.assign(targetUrl);
      }
    }, 1200);
  }, [createdInfo?.workspace_id, router]);

  // Automatic redirect after successful workspace creation
  useEffect(() => {
    if (!createdInfo || redirectPaused) return;
    redirectTimerRef.current = setTimeout(() => {
      enterOfficeNow();
    }, 1600);

    return () => {
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
        redirectTimerRef.current = null;
      }
    };
  }, [createdInfo, redirectPaused, enterOfficeNow]);

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    setJoinError(null);

    if (!isSupabaseConfigured()) {
      setJoinError(
        "尚未設定 NEXT_PUBLIC_SUPABASE_URL 與 NEXT_PUBLIC_SUPABASE_ANON_KEY 環境變數"
      );
      return;
    }

    const code = inviteCode.trim().toUpperCase();
    const pw = joinPassword.trim();
    if (!code || !pw) {
      setJoinError("請完整輸入公司代碼與加入密碼");
      return;
    }

    setJoining(true);
    try {
      const supabase = createClient();

      // 1. Verify active session
      const {
        data: { user },
        error: authErr,
      } = await supabase.auth.getUser();
      if (authErr) throw authErr;
      if (!user) {
        throw new Error("登入狀態已失效，請重新登入後再試");
      }

      // 2. Best-effort client profile upsert; SECURITY DEFINER RPC also atomically upserts public.profiles
      const { error: profileErr } = await ensureUserProfile(supabase, user);
      if (profileErr) {
        console.warn(
          "[VirtualOffice] client profiles upsert skipped, delegating to SECURITY DEFINER RPC:",
          profileErr
        );
      }

      // 3. Call atomic SECURITY DEFINER RPC (validates code+password bypassing non-member RLS,
      //    upserts profiles, and inserts workspace_members with status = 'pending')
      const { data, error: rpcErr } = await supabase.rpc(
        "join_workspace_with_code",
        {
          p_invite_code: code,
          p_join_password: pw,
        }
      );
      if (rpcErr) throw rpcErr;

      const result = data as {
        status?: string;
        member_id?: string;
        workspace_id?: string;
      } | null;
      if (!result || !result.member_id) {
        throw new Error("伺服器未回傳加入結果，請確認已執行 supabase/fix_create_workspace.sql 後重試");
      }

      // Client-Side E2EE: derive AES-GCM key locally from join_password + invite_code
      if (result.workspace_id) {
        await deriveAndSaveWorkspaceE2EEKey(result.workspace_id, pw, code).catch(
          () => {}
        );
      }

      // 4. Verify current session can read back the created membership row before navigating
      const { error: verifyErr } = await supabase
        .from("workspace_members")
        .select("id, status")
        .eq("id", result.member_id)
        .maybeSingle();
      if (verifyErr) {
        throw verifyErr;
      }

      router.refresh();
      const targetPath = "/";
      router.replace(targetPath);
      setTimeout(() => {
        if (window.location.pathname === "/onboarding") {
          window.location.assign(targetPath);
        }
      }, 1000);
    } catch (err) {
      console.error("[VirtualOffice] join_workspace_with_code failed:", err);
      setJoinError(
        formatSupabaseError(err, "加入公司失敗，請檢查公司代碼與加入密碼")
      );
    } finally {
      setJoining(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreateError(null);

    if (!isSupabaseConfigured()) {
      setCreateError(
        "尚未設定 NEXT_PUBLIC_SUPABASE_URL 與 NEXT_PUBLIC_SUPABASE_ANON_KEY 環境變數"
      );
      return;
    }

    const trimmedName = companyName.trim();
    if (!trimmedName) {
      setCreateError("請輸入公司或團隊名稱");
      return;
    }

    setCreating(true);
    setCreateStage("正在驗證登入狀態並同步使用者資料...");
    try {
      const supabase = createClient();

      // 1. Confirm user is authenticated
      const {
        data: { user },
        error: authErr,
      } = await supabase.auth.getUser();
      if (authErr) throw authErr;
      if (!user) {
        throw new Error("登入狀態已失效，請重新登入後再建立公司");
      }

      // 2. Best-effort client profile upsert; SECURITY DEFINER RPC also atomically upserts public.profiles
      const { error: profileErr } = await ensureUserProfile(supabase, user);
      if (profileErr) {
        console.warn(
          "[VirtualOffice] client profiles upsert skipped, delegating to SECURITY DEFINER RPC:",
          profileErr
        );
      }

      // 3. Atomically create workspace + owner member + #公司大廳 via SECURITY DEFINER RPC
      setCreateStage("正在建立公司與初始化 3D 虛擬辦公室...");
      const { data, error: rpcErr } = await supabase.rpc("create_workspace", {
        p_name: trimmedName,
        p_join_password: customJoinPassword.trim() || null,
        p_max_capacity: maxCapacity,
      });
      if (rpcErr) throw rpcErr;

      const created = data as CreatedWorkspaceInfo | null;
      if (!created || !created.workspace_id || !created.member_id) {
        throw new Error(
          "資料庫未回傳有效的公司建立資訊，請確認 Supabase RPC create_workspace 是否已執行修正 SQL"
        );
      }

      // 4. Verify membership record is readable by current session before redirecting
      setCreateStage("正在驗證辦公室權限並準備跳轉...");
      const { data: verifyMember, error: verifyErr } = await supabase
        .from("workspace_members")
        .select("id, status, workspace_id")
        .eq("id", created.member_id)
        .maybeSingle();

      if (verifyErr) {
        throw verifyErr;
      }
      if (!verifyMember || verifyMember.status !== "active") {
        throw new Error(
          "公司已建立但無法讀取老闆成員權限（可能受 RLS 政策影響），請執行 supabase/fix_create_workspace.sql 後重試"
        );
      }

      // Client-Side E2EE: derive AES-GCM key locally from join_password + invite_code
      if (created.join_password && created.invite_code) {
        await deriveAndSaveWorkspaceE2EEKey(
          created.workspace_id,
          created.join_password,
          created.invite_code
        ).catch(() => {});
      }

      // 5. Save credentials briefly so /office can also show a copyable welcome banner
      try {
        sessionStorage.setItem(
          JUST_CREATED_STORAGE_KEY,
          JSON.stringify(created)
        );
      } catch {
        // Ignore storage quota / privacy mode issues
      }

      // 6. Revalidate Next.js Server Component state and trigger auto-redirect
      router.refresh();
      setRedirectPaused(false);
      setCreatedInfo(created);
    } catch (err) {
      console.error("[VirtualOffice] create_workspace failed:", err);
      setCreateError(
        formatSupabaseError(err, "建立虛擬辦公室失敗，請稍後再試")
      );
    } finally {
      setCreating(false);
      setCreateStage(null);
    }
  }

  async function handleCopy(text: string, field: string) {
    await navigator.clipboard.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 1800);
  }

  async function handleSignOut() {
    if (logoutLockRef.current || isLoggingOut) return;
    logoutLockRef.current = true;
    setIsLoggingOut(true);

    const supabase = createClient();
    await performSafeLogout({
      supabase,
      onResetState: () => {
        setCreatedInfo(null);
        setCompanyName("");
        setCustomJoinPassword("");
        setInviteCode("");
        setJoinPassword("");
      },
    });
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center bg-slate-950 p-6">
      <div className="pointer-events-none absolute top-0 left-1/3 h-80 w-80 rounded-full bg-indigo-600/15 blur-3xl" />

      <div className="relative z-10 w-full max-w-xl rounded-3xl border border-slate-800 bg-slate-900/80 p-8 shadow-2xl backdrop-blur-xl">
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-500/20 text-indigo-400">
              <Building2 className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">設定您的虛擬辦公室</h1>
              <p className="text-xs text-slate-400">
                加入現有公司或建立專屬團隊空間
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isLoggingOut}
            onClick={() => void handleSignOut()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 px-3 py-1.5 text-xs text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isLoggingOut ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <LogOut className="h-3.5 w-3.5" />
            )}
            {isLoggingOut ? "登出中..." : "登出"}
          </button>
        </div>

        {createdInfo ? (
          <div className="space-y-5">
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5">
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                <CheckCircle2 className="h-5 w-5 shrink-0" />
                <span>公司「{createdInfo.workspace_name}」建立成功！</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-emerald-200/85">
                {redirectPaused
                  ? "已暫停自動跳轉。您可先複製下方代碼與密碼，之後也可於辦公室歡迎列或老闆後台隨時查看。"
                  : "您已自動指派為老闆（Owner）並入座 SEAT-01，正在自動為您導向虛擬辦公室主畫面..."}
              </p>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-950/70 px-4 py-3">
                <div>
                  <div className="text-xs text-slate-400">
                    公司代碼 (invite_code)
                  </div>
                  <div className="mt-0.5 font-mono text-lg font-bold tracking-wider text-indigo-300">
                    {createdInfo.invite_code}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(createdInfo.invite_code, "code")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700"
                >
                  {copiedField === "code" ? (
                    <Check className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                  複製
                </button>
              </div>

              <div className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-950/70 px-4 py-3">
                <div>
                  <div className="text-xs text-slate-400">
                    加入密碼 (join_password)
                  </div>
                  <div className="mt-0.5 font-mono text-lg font-bold tracking-wider text-amber-300">
                    {createdInfo.join_password}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(createdInfo.join_password, "pw")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700"
                >
                  {copiedField === "pw" ? (
                    <Check className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                  複製
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-2.5 sm:flex-row">
              <button
                type="button"
                disabled={redirecting}
                onClick={enterOfficeNow}
                className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
              >
                {redirecting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>正在進入虛擬辦公室...</span>
                  </>
                ) : (
                  <>
                    <span>立即進入虛擬辦公室</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>

              {!redirectPaused && !redirecting && (
                <button
                  type="button"
                  onClick={() => setRedirectPaused(true)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-slate-700 px-4 py-3 text-xs font-medium text-slate-300 hover:bg-slate-800"
                >
                  <PauseCircle className="h-4 w-4" />
                  先停留在這頁
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="mb-6 grid grid-cols-2 gap-2 rounded-2xl bg-slate-950/80 p-1.5">
              <button
                type="button"
                disabled={joining || creating}
                onClick={() => {
                  setTab("join");
                  setCreateError(null);
                }}
                className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold transition ${
                  tab === "join"
                    ? "bg-indigo-600 text-white shadow"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <LogIn className="h-4 w-4" />
                加入公司
              </button>
              <button
                type="button"
                disabled={joining || creating}
                onClick={() => {
                  setTab("create");
                  setJoinError(null);
                }}
                className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold transition ${
                  tab === "create"
                    ? "bg-indigo-600 text-white shadow"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <PlusCircle className="h-4 w-4" />
                建立公司
              </button>
            </div>

            {tab === "join" ? (
              <form onSubmit={handleJoin} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    公司代碼 (invite_code)
                  </label>
                  <input
                    type="text"
                    required
                    disabled={joining}
                    value={inviteCode}
                    onChange={(e) => {
                      setInviteCode(e.target.value);
                      if (joinError) setJoinError(null);
                    }}
                    placeholder="例如：VO-8F2K9A"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-4 py-3 font-mono text-sm uppercase tracking-wider text-white placeholder:font-sans placeholder:normal-case placeholder:tracking-normal placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-60"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    加入密碼 (join_password)
                  </label>
                  <div className="relative">
                    <KeyRound className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-500" />
                    <input
                      type="password"
                      required
                      disabled={joining}
                      value={joinPassword}
                      onChange={(e) => {
                        setJoinPassword(e.target.value);
                        if (joinError) setJoinError(null);
                      }}
                      placeholder="請向公司老闆索取加入密碼"
                      className="w-full rounded-xl border border-slate-700 bg-slate-950/80 py-3 pl-10 pr-4 text-sm text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-60"
                    />
                  </div>
                </div>

                <p className="rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-2.5 text-xs text-slate-400">
                  驗證通過後將送出加入申請，待老闆審核通過即可進入共享流動工位區或專屬座位。
                </p>

                {/* Concrete error banner directly above submit button */}
                {joinError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-xs leading-relaxed text-rose-100"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                    <div className="min-w-0 break-words">
                      <div className="font-semibold text-rose-200">
                        加入公司失敗
                      </div>
                      <div className="mt-0.5">{joinError}</div>
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={joining}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {joining && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>
                    {joining ? "驗證代碼與送出申請中..." : "驗證並送出加入申請"}
                  </span>
                </button>
              </form>
            ) : (
              <form onSubmit={handleCreate} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    公司 / 團隊名稱
                  </label>
                  <input
                    type="text"
                    required
                    disabled={creating}
                    maxLength={80}
                    value={companyName}
                    onChange={(e) => {
                      setCompanyName(e.target.value);
                      if (createError) setCreateError(null);
                    }}
                    placeholder="例如：星辰數位科技有限公司"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-60"
                  />
                </div>

                <div>
                  <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-300">
                    <Users className="h-3.5 w-3.5 text-indigo-400" />
                    辦公室人數規模（專屬座位上限，日後可於老闆後台隨時調整）
                  </label>
                  <div className="grid grid-cols-4 gap-2">
                    {CAPACITY_PRESETS.map((cap) => {
                      const active = maxCapacity === cap;
                      return (
                        <button
                          key={cap}
                          type="button"
                          disabled={creating}
                          onClick={() => setMaxCapacity(cap)}
                          className={`rounded-xl border px-3 py-2.5 text-center transition disabled:opacity-60 ${
                            active
                              ? "border-indigo-400 bg-indigo-600/25 text-white ring-1 ring-indigo-400/50"
                              : "border-slate-700 bg-slate-950/75 text-slate-300 hover:border-slate-600 hover:text-white"
                          }`}
                        >
                          <div className="text-sm font-bold">{cap} 人</div>
                          <div className="mt-0.5 text-[10px] text-slate-400">
                            SEAT-01~{String(cap).padStart(2, "0")}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    自訂加入密碼（留空將自動產生高強度密碼）
                  </label>
                  <input
                    type="text"
                    disabled={creating}
                    value={customJoinPassword}
                    onChange={(e) => {
                      setCustomJoinPassword(e.target.value);
                      if (createError) setCreateError(null);
                    }}
                    placeholder="選填，留空則系統隨機產生 8 碼密碼"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-60"
                  />
                </div>

                <p className="rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-2.5 text-xs text-slate-400">
                  將初始化 {maxCapacity} 個專屬座位錨點（SEAT-01 ~ SEAT-
                  {String(maxCapacity).padStart(2, "0")}）、老闆專屬玻璃獨立辦公室、依部門動態延伸的辦公區、共享流動工位區、獨立 3D 多人會議室與「# 公司大廳」頻道。
                </p>

                {/* Concrete error banner directly above submit button */}
                {createError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-xs leading-relaxed text-rose-100"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                    <div className="min-w-0 break-words">
                      <div className="font-semibold text-rose-200">
                        建立虛擬辦公室失敗
                      </div>
                      <div className="mt-0.5">{createError}</div>
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={creating}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {creating && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>
                    {creating
                      ? createStage || "建立虛擬辦公室中..."
                      : "建立虛擬辦公室"}
                  </span>
                </button>
              </form>
            )}
          </>
        )}
      </div>
    </main>
  );
}
