"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { performSafeLogout } from "@/lib/auth-client";
import { ensureUserProfile } from "@/lib/profile-sync";
import { formatRoleLabel, formatSupabaseError } from "@/lib/format";
import { EVEN_EMPLOYEE_DESK_OPTIONS } from "@/lib/office-layout";
import { deriveAndSaveWorkspaceE2EEKey } from "@/utils/crypto";
import { UserAvatar } from "@/components/common/UserAvatar";
import type { Profile, Workspace, WorkspaceMember } from "@/types/database";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  Plus,
  PlusCircle,
  Settings,
  Sparkles,
  Users,
  X,
} from "lucide-react";

type HubMembership = WorkspaceMember & { workspaces: Workspace };

interface WorkspaceHubClientProps {
  user: {
    id: string;
    email?: string;
    fullName: string;
    avatarUrl: string | null;
  };
  profile: Profile | null;
  initialMemberships: HubMembership[];
}

interface CreatedWorkspaceInfo {
  workspace_id: string;
  workspace_name: string;
  invite_code: string;
  join_password: string;
  member_id: string;
}

export function WorkspaceHubClient({
  user,
  profile,
  initialMemberships,
}: WorkspaceHubClientProps) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [memberships, setMemberships] =
    useState<HubMembership[]>(initialMemberships);
  const [enteringWorkspaceId, setEnteringWorkspaceId] = useState<string | null>(
    null
  );
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const logoutLockRef = useRef(false);

  // Modals: Join Other Office | Create New Office
  const [modalMode, setModalMode] = useState<"join" | "create" | null>(null);

  // Join form
  const [inviteCode, setInviteCode] = useState("");
  const [joinPassword, setJoinPassword] = useState("");
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  // Create form (even employee desks + 1 front manager desk)
  const [companyName, setCompanyName] = useState("");
  const [initialDeptName, setInitialDeptName] = useState("綜合部");
  const [initialEmployeeDesks, setInitialEmployeeDesks] = useState<number>(6);
  const [customJoinPassword, setCustomJoinPassword] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createdInfo, setCreatedInfo] = useState<CreatedWorkspaceInfo | null>(
    null
  );

  const [hubNotice, setHubNotice] = useState<string | null>(null);

  const reloadMemberships = useCallback(async () => {
    const { data, error } = await supabase
      .from("workspace_members")
      .select("*, workspaces(*)")
      .eq("user_id", user.id)
      .order("joined_at", { ascending: false });

    if (!error && data) {
      const visible = (data as HubMembership[]).filter(
        (m) => m.workspaces && m.status !== "removed"
      );
      setMemberships(visible);
    }
  }, [supabase, user.id]);

  // Realtime sync: if an Owner approves a pending application while user is on the Hub, card flips immediately!
  useEffect(() => {
    const ch = supabase
      .channel(`hub-memberships-${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "workspace_members",
          filter: `user_id=eq.${user.id}`,
        },
        () => {
          void reloadMemberships();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(ch);
    };
  }, [reloadMemberships, supabase, user.id]);

  const activeList = useMemo(
    () => memberships.filter((m) => m.status === "active"),
    [memberships]
  );
  const pendingList = useMemo(
    () => memberships.filter((m) => m.status === "pending"),
    [memberships]
  );

  async function handleEnterOffice(m: HubMembership) {
    if (enteringWorkspaceId) return;
    setEnteringWorkspaceId(m.workspace_id);
    try {
      // Best-effort clock-in attendance log & online status upon entering the selected office
      await supabase
        .from("workspace_members")
        .update({ is_clocked_in: true })
        .eq("id", m.id);
      await supabase.from("attendance_logs").insert({
        workspace_id: m.workspace_id,
        member_id: m.id,
        user_id: m.user_id,
        action: "clock_in",
        note: "從選擇辦公室介面進入空間",
      });
    } catch {
      // Proceed into the office even if attendance log had a transient issue
    }

    const targetUrl = `/office?workspaceId=${encodeURIComponent(m.workspace_id)}`;
    router.refresh();
    router.push(targetUrl);
    setTimeout(() => {
      if (window.location.pathname === "/") {
        window.location.assign(targetUrl);
      }
    }, 1000);
  }

  async function handleJoinSubmit(e: React.FormEvent) {
    e.preventDefault();
    setJoinError(null);

    const code = inviteCode.trim().toUpperCase();
    const pw = joinPassword.trim();
    if (!code || !pw) {
      setJoinError("請完整輸入公司代碼與加入密碼");
      return;
    }

    setJoining(true);
    try {
      const {
        data: { user: authUser },
        error: authErr,
      } = await supabase.auth.getUser();
      if (authErr || !authUser) {
        throw new Error("登入狀態已失效，請重新登入後再試");
      }
      await ensureUserProfile(supabase, authUser).catch(() => {});

      const { data, error: rpcErr } = await supabase.rpc(
        "join_workspace_with_code",
        {
          p_invite_code: code,
          p_join_password: pw,
        }
      );
      if (rpcErr) throw rpcErr;

      const res = data as {
        workspace_id?: string;
        workspace_name?: string;
        status?: string;
      } | null;

      // Client-Side E2EE: derive AES-GCM key locally from join_password + invite_code (never sent to Supabase)
      if (res?.workspace_id) {
        await deriveAndSaveWorkspaceE2EEKey(res.workspace_id, pw, code).catch(
          () => {}
        );
      }

      await reloadMemberships();
      setInviteCode("");
      setJoinPassword("");
      setModalMode(null);
      setHubNotice(
        `已送出加入「${res?.workspace_name || code}」的申請，目前狀態為「等待老闆審核中」（您仍可隨時進入其他已核准的辦公室）。`
      );
    } catch (err) {
      setJoinError(
        formatSupabaseError(err, "加入辦公室失敗，請確認公司代碼與加入密碼")
      );
    } finally {
      setJoining(false);
    }
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    setCreateError(null);
    const trimmedName = companyName.trim();
    if (!trimmedName) {
      setCreateError("請輸入公司或團隊名稱");
      return;
    }

    setCreating(true);
    try {
      const {
        data: { user: authUser },
        error: authErr,
      } = await supabase.auth.getUser();
      if (authErr || !authUser) {
        throw new Error("登入狀態已失效，請重新登入後再試");
      }
      await ensureUserProfile(supabase, authUser).catch(() => {});

      const cleanEmpDesks = Math.max(
        2,
        Math.min(28, Math.ceil(Math.max(2, initialEmployeeDesks) / 2) * 2)
      );
      const cleanTotalDesks = cleanEmpDesks + 1; // +1 Manager Desk
      const deptConfig = [
        {
          id: "dept-1",
          name: initialDeptName.trim() || "綜合部",
          desk_count: cleanTotalDesks,
        },
      ];

      const { data, error: rpcErr } = await supabase.rpc("create_workspace", {
        p_name: trimmedName,
        p_join_password: customJoinPassword.trim() || null,
        p_max_capacity: cleanTotalDesks,
        p_departments_config: deptConfig,
      });
      if (rpcErr) throw rpcErr;

      const created = data as CreatedWorkspaceInfo | null;
      if (!created?.workspace_id) {
        throw new Error("伺服器未回傳公司建立資料，請確認已執行最新 SQL 遷移檔");
      }

      // Client-Side E2EE: derive AES-GCM key locally from join_password + invite_code (never sent to Supabase)
      if (created.join_password && created.invite_code) {
        await deriveAndSaveWorkspaceE2EEKey(
          created.workspace_id,
          created.join_password,
          created.invite_code
        ).catch(() => {});
      }

      try {
        sessionStorage.setItem(
          "vo_just_created_workspace",
          JSON.stringify(created)
        );
      } catch {
        // Ignore storage error
      }

      await reloadMemberships();
      setCreatedInfo(created);
      setCompanyName("");
      setCustomJoinPassword("");
    } catch (err) {
      setCreateError(
        formatSupabaseError(
          err,
          "建立辦公室失敗，請確認已執行 update_multi_workspace.sql"
        )
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleSignOut() {
    if (logoutLockRef.current || isLoggingOut) return;
    logoutLockRef.current = true;
    setIsLoggingOut(true);
    await performSafeLogout({ supabase });
  }

  async function copyText(text: string, key: string) {
    await navigator.clipboard.writeText(text);
    setCopiedCode(key);
    setTimeout(() => setCopiedCode(null), 1600);
  }

  function formatMemberBadge(m: HubMembership): string {
    const roleText = m.job_title?.trim() || formatRoleLabel(m.role);
    if (m.role === "owner") {
      return `${roleText} · 老闆獨立辦公室`;
    }
    const dept = m.department?.trim() || "綜合部";
    const seat = m.seat_id ? m.seat_id : "流動工位區";
    return `${roleText} · ${dept} · ${seat}`;
  }

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-slate-950 text-slate-100">
      {/* Subtle Ambient Background */}
      <div className="pointer-events-none fixed -top-32 left-1/4 h-96 w-96 rounded-full bg-indigo-600/15 blur-3xl" />
      <div className="pointer-events-none fixed right-1/4 -bottom-32 h-96 w-96 rounded-full bg-cyan-500/12 blur-3xl" />

      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-500/20 text-indigo-400">
              <Building2 className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-white">VirtualOffice</h1>
              <p className="text-xs text-slate-400">
                辦公室選擇大廳 · Workspace Hub
              </p>
            </div>
          </div>

          {/* Right: Google Avatar, Name & Sign Out */}
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2.5 rounded-2xl border border-slate-800 bg-slate-900/80 py-1.5 pr-3.5 pl-1.5">
              <UserAvatar
                name={user.fullName}
                avatarUrl={user.avatarUrl}
                avatarColor={profile?.avatar_color}
                sizeClass="h-8 w-8"
                textClass="text-xs"
              />
              <div className="hidden leading-tight sm:block">
                <div className="max-w-[150px] truncate text-xs font-semibold text-white">
                  {user.fullName}
                </div>
                <div className="max-w-[170px] truncate text-[10px] text-slate-400">
                  {user.email || "已驗證帳號"}
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={isLoggingOut}
              onClick={() => void handleSignOut()}
              className="inline-flex items-center gap-1.5 rounded-2xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
            >
              {isLoggingOut ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LogOut className="h-3.5 w-3.5" />
              )}
              <span>{isLoggingOut ? "登出中..." : "登出帳號"}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 mx-auto max-w-6xl space-y-8 px-6 py-10">
        {/* Hero Action Strip */}
        <section className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold text-white">我的虛擬辦公室</h2>
            <p className="mt-1 text-sm text-slate-400">
              選擇一間已核准的辦公室立即上班，或隨時加入其他團隊／建立新的分公司空間。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setJoinError(null);
                setModalMode("join");
              }}
              className="inline-flex items-center gap-1.5 rounded-2xl border border-indigo-400/40 bg-indigo-500/15 px-4 py-2.5 text-xs font-bold text-indigo-200 transition hover:bg-indigo-500/25"
            >
              <LogIn className="h-4 w-4" />
              加入其他辦公室
            </button>

            <button
              type="button"
              onClick={() => {
                setCreateError(null);
                setCreatedInfo(null);
                setModalMode("create");
              }}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white shadow-lg transition hover:bg-indigo-500"
            >
              <PlusCircle className="h-4 w-4" />
              建立新辦公室
            </button>
          </div>
        </section>

        {hubNotice && (
          <div className="flex items-start justify-between gap-3 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3.5 text-xs text-emerald-200">
            <div className="flex items-start gap-2">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <span>{hubNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setHubNotice(null)}
              className="rounded p-0.5 opacity-70 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Empty State vs Card Grid */}
        {memberships.length === 0 ? (
          <section className="rounded-3xl border border-dashed border-slate-700/80 bg-slate-900/50 p-10 text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-indigo-500/15 text-indigo-400">
              <Building2 className="h-8 w-8" />
            </div>
            <h3 className="text-lg font-bold text-white">
              尚未加入任何虛擬辦公室
            </h3>
            <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-slate-400">
              您可以立即建立專屬公司的 3D 遠端虛擬辦公室成為老闆，或輸入公司代碼與加入密碼申請加入現有團隊。
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setCreateError(null);
                  setCreatedInfo(null);
                  setModalMode("create");
                }}
                className="inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-lg transition hover:bg-indigo-500"
              >
                <Plus className="h-4 w-4" />
                建立第一間辦公室
              </button>
              <button
                type="button"
                onClick={() => {
                  setJoinError(null);
                  setModalMode("join");
                }}
                className="inline-flex items-center gap-2 rounded-2xl border border-slate-700 bg-slate-900 px-5 py-3 text-sm font-semibold text-slate-200 transition hover:border-indigo-400/50 hover:text-white"
              >
                <LogIn className="h-4 w-4" />
                輸入代碼加入公司
              </button>
            </div>
          </section>
        ) : (
          <div className="space-y-6">
            {/* Summary Pill */}
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 font-semibold text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                可進入辦公室：{activeList.length} 間
              </span>
              {pendingList.length > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 font-semibold text-amber-300">
                  <Clock className="h-3.5 w-3.5" />
                  等待老闆審核中：{pendingList.length} 間
                </span>
              )}
            </div>

            {/* Workspace Cards */}
            <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {memberships.map((m) => {
                const ws = m.workspaces;
                const isActive = m.status === "active";
                const isPending = m.status === "pending";
                const isEntering = enteringWorkspaceId === m.workspace_id;

                return (
                  <div
                    key={m.id}
                    className={`flex flex-col justify-between rounded-3xl border p-6 shadow-xl transition ${
                      isActive
                        ? "border-slate-700/80 bg-slate-900/85 hover:border-indigo-500/50"
                        : "border-amber-500/30 bg-amber-500/5"
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-indigo-500/15 text-indigo-300">
                          {m.role === "owner" ? (
                            <Crown className="h-5 w-5 text-amber-400" />
                          ) : (
                            <Building2 className="h-5 w-5" />
                          )}
                        </div>

                        {isActive ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[10px] font-bold text-emerald-300">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                            正式成員
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-1 text-[10px] font-bold text-amber-300">
                            <Clock className="h-3 w-3" />
                            等待老闆審核中
                          </span>
                        )}
                      </div>

                      <h3 className="mt-4 truncate text-lg font-bold text-white">
                        {ws.name}
                      </h3>

                      {/* Invite code pill */}
                      <div className="mt-2 flex items-center gap-2">
                        <span className="rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-1 font-mono text-[11px] font-semibold tracking-wider text-indigo-300">
                          {ws.invite_code}
                        </span>
                        <button
                          type="button"
                          onClick={() => void copyText(ws.invite_code, m.id)}
                          title="複製公司代碼"
                          className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
                        >
                          {copiedCode === m.id ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>

                      {/* Role + Department + Seat summary */}
                      <div className="mt-3 rounded-2xl border border-slate-800/80 bg-slate-950/60 px-3.5 py-2.5 text-xs text-slate-300">
                        <div className="text-[10px] text-slate-500">
                          您的身份與座位
                        </div>
                        <div className="mt-0.5 font-semibold text-slate-100">
                          {formatMemberBadge(m)}
                        </div>
                      </div>
                    </div>

                    {/* Action Footer */}
                    <div className="mt-5 flex items-center gap-2">
                      {isActive ? (
                        <>
                          <button
                            type="button"
                            disabled={Boolean(enteringWorkspaceId)}
                            onClick={() => void handleEnterOffice(m)}
                            className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-4 py-3 text-xs font-bold text-white shadow transition hover:bg-indigo-500 disabled:opacity-60"
                          >
                            {isEntering ? (
                              <>
                                <Loader2 className="h-4 w-4 animate-spin" />
                                <span>進入辦公室中...</span>
                              </>
                            ) : (
                              <>
                                <span>進入辦公室</span>
                                <ArrowRight className="h-4 w-4" />
                              </>
                            )}
                          </button>

                          {m.role === "owner" && (
                            <Link
                              href={`/admin?workspaceId=${encodeURIComponent(
                                m.workspace_id
                              )}`}
                              title="直接開啟老闆管理後台"
                              className="inline-flex items-center justify-center rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3 text-amber-300 transition hover:bg-amber-500/20"
                            >
                              <Settings className="h-4 w-4" />
                            </Link>
                          )}
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled
                          className="flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs font-semibold text-amber-300/90"
                        >
                          <Clock className="h-4 w-4" />
                          <span>等待老闆核准中...</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>

      {/* Modal: Join Other Office */}
      {modalMode === "join" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-md">
          <div className="animate-popup-in w-full max-w-md rounded-3xl border border-slate-700/80 bg-slate-900 p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-300">
                  <LogIn className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">
                    加入其他辦公室
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    單一帳號可同時隸屬多間公司，彼此資料獨立
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleJoinSubmit} className="space-y-4">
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
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 font-mono text-sm uppercase tracking-wider text-white placeholder:font-sans placeholder:normal-case placeholder:tracking-normal placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  加入密碼 (join_password)
                </label>
                <div className="relative">
                  <KeyRound className="absolute top-3.5 left-3.5 h-4 w-4 text-slate-500" />
                  <input
                    type="password"
                    required
                    disabled={joining}
                    value={joinPassword}
                    onChange={(e) => {
                      setJoinPassword(e.target.value);
                      if (joinError) setJoinError(null);
                    }}
                    placeholder="請向該公司老闆索取加入密碼"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 py-3 pr-4 pl-10 text-sm text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              {joinError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 py-2.5 text-xs text-rose-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                  <span>{joinError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={joining}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
              >
                {joining && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>{joining ? "送出申請中..." : "驗證並送出加入申請"}</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Create New Office */}
      {modalMode === "create" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-md">
          <div className="animate-popup-in w-full max-w-md rounded-3xl border border-slate-700/80 bg-slate-900 p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/20 text-amber-300">
                  <PlusCircle className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">
                    建立新虛擬辦公室
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    隨時開設全新公司或分公司空間（日後可自由新增部門）
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setModalMode(null);
                  setCreatedInfo(null);
                }}
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {createdInfo ? (
              <div className="space-y-4">
                <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-4 text-xs text-emerald-200">
                  <div className="flex items-center gap-1.5 font-bold text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>「{createdInfo.workspace_name}」建立成功！</span>
                  </div>
                  <p className="mt-1 text-emerald-200/80">
                    您已成為該公司老闆（擁有獨立老闆辦公室）。請複製下方邀請資訊提供給團隊成員：
                  </p>
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5">
                    <div>
                      <div className="text-[10px] text-slate-400">公司代碼</div>
                      <div className="font-mono text-base font-bold text-indigo-300">
                        {createdInfo.invite_code}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(createdInfo.invite_code, "created-code")
                      }
                      className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                    >
                      {copiedCode === "created-code" ? "已複製" : "複製"}
                    </button>
                  </div>
                  <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5">
                    <div>
                      <div className="text-[10px] text-slate-400">加入密碼</div>
                      <div className="font-mono text-base font-bold text-amber-300">
                        {createdInfo.join_password}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(createdInfo.join_password, "created-pw")
                      }
                      className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                    >
                      {copiedCode === "created-pw" ? "已複製" : "複製"}
                    </button>
                  </div>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setModalMode(null);
                      setCreatedInfo(null);
                    }}
                    className="rounded-2xl border border-slate-700 px-4 py-3 text-xs font-semibold text-slate-300 hover:bg-slate-800"
                  >
                    先留在大廳
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = `/office?workspaceId=${encodeURIComponent(
                        createdInfo.workspace_id
                      )}`;
                      router.refresh();
                      router.push(target);
                    }}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-indigo-600 px-4 py-3 text-xs font-bold text-white hover:bg-indigo-500"
                  >
                    <span>立即進入新辦公室</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreateSubmit} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    公司 / 團隊名稱
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    disabled={creating}
                    value={companyName}
                    onChange={(e) => {
                      setCompanyName(e.target.value);
                      if (createError) setCreateError(null);
                    }}
                    placeholder="例如：星辰數位科技有限公司"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
                      初始部門名稱
                    </label>
                    <input
                      type="text"
                      maxLength={24}
                      disabled={creating}
                      value={initialDeptName}
                      onChange={(e) => setInitialDeptName(e.target.value)}
                      placeholder="綜合部"
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 flex items-center gap-1 text-xs font-medium text-slate-300">
                      <Users className="h-3.5 w-3.5 text-cyan-400" />
                      員工桌數（＋1 主管桌）
                    </label>
                    <select
                      disabled={creating}
                      value={initialEmployeeDesks}
                      onChange={(e) =>
                        setInitialEmployeeDesks(
                          Number.parseInt(e.target.value, 10) || 6
                        )
                      }
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 font-mono text-sm font-bold text-cyan-300 focus:border-indigo-500 focus:outline-none"
                    >
                      {EVEN_EMPLOYEE_DESK_OPTIONS.map((n) => (
                        <option key={n} value={n}>
                          {n} 員工桌 + 1 主管桌（共 {n + 1} 席）
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    自訂加入密碼（留空自動產生 8 碼密碼）
                  </label>
                  <input
                    type="text"
                    disabled={creating}
                    value={customJoinPassword}
                    onChange={(e) => setCustomJoinPassword(e.target.value)}
                    placeholder="選填"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                {createError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 py-2.5 text-xs text-rose-200"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                    <span>{createError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={creating}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
                >
                  {creating && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>{creating ? "建立辦公室中..." : "建立新虛擬辦公室"}</span>
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
