"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { ALL_SEAT_IDS } from "@/lib/office-layout";
import {
  formatDateTime,
  formatMemberDisplayName,
  formatRoleLabel,
} from "@/lib/format";
import type {
  MemberRole,
  SeatId,
  Workspace,
  WorkspaceMember,
} from "@/types/database";
import {
  ArrowLeft,
  ArrowLeftRight,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Coffee,
  Copy,
  Crown,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  Shield,
  UserCheck,
  UserMinus,
  Users,
  XCircle,
} from "lucide-react";

interface AdminDashboardProps {
  workspace: Workspace;
  currentMember: WorkspaceMember;
  initialMembers: WorkspaceMember[];
  initialJoinPassword: string;
}

export function AdminDashboard({
  workspace,
  currentMember,
  initialMembers,
  initialJoinPassword,
}: AdminDashboardProps) {
  const [members, setMembers] = useState<WorkspaceMember[]>(initialMembers);
  const [joinPassword, setJoinPassword] = useState(initialJoinPassword);
  const [showPassword, setShowPassword] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [resettingPw, setResettingPw] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [swapSourceMemberId, setSwapSourceMemberId] = useState<string | null>(
    null
  );
  const [confirmRemoveTarget, setConfirmRemoveTarget] =
    useState<WorkspaceMember | null>(null);
  const [banner, setBanner] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const supabase = useMemo(() => createClient(), []);

  const flashBanner = useCallback(
    (type: "success" | "error", text: string) => {
      setBanner({ type, text });
      setTimeout(() => {
        setBanner((prev) => (prev?.text === text ? null : prev));
      }, 4500);
    },
    []
  );

  const reloadMembers = useCallback(async () => {
    const { data, error } = await supabase
      .from("workspace_members")
      .select("*, profiles(*)")
      .eq("workspace_id", workspace.id)
      .order("joined_at", { ascending: true });
    if (!error && data) {
      setMembers(data as WorkspaceMember[]);
    }
  }, [supabase, workspace.id]);

  // Live Realtime updates on workspace_members
  useEffect(() => {
    const channel = supabase
      .channel(`admin-members-${workspace.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "workspace_members",
          filter: `workspace_id=eq.${workspace.id}`,
        },
        () => {
          void reloadMembers();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [reloadMembers, supabase, workspace.id]);

  const pendingMembers = useMemo(
    () => members.filter((m) => m.status === "pending"),
    [members]
  );
  const activeMembers = useMemo(
    () => members.filter((m) => m.status === "active"),
    [members]
  );
  const removedMembers = useMemo(
    () => members.filter((m) => m.status === "removed"),
    [members]
  );

  const loungeMembers = useMemo(
    () => activeMembers.filter((m) => !m.seat_id),
    [activeMembers]
  );

  const seatOccupantMap = useMemo(() => {
    const map = new Map<SeatId, WorkspaceMember>();
    activeMembers.forEach((m) => {
      if (m.seat_id) map.set(m.seat_id, m);
    });
    return map;
  }, [activeMembers]);

  const managerCandidates = useMemo(
    () =>
      activeMembers.filter((m) => m.role === "owner" || m.role === "manager"),
    [activeMembers]
  );

  async function copyText(text: string, key: string) {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  }

  async function handleResetPassword() {
    setResettingPw(true);
    try {
      const { data, error } = await supabase.rpc(
        "reset_workspace_join_password",
        {
          p_workspace_id: workspace.id,
        }
      );
      if (error) throw error;
      setJoinPassword(String(data));
      setShowPassword(true);
      flashBanner("success", "已成功重設公司加入密碼！舊密碼立即失效。");
    } catch (err) {
      flashBanner(
        "error",
        err instanceof Error ? err.message : "重設密碼失敗"
      );
    } finally {
      setResettingPw(false);
    }
  }

  async function handleApprove(member: WorkspaceMember) {
    setBusyId(member.id);
    try {
      const { error } = await supabase.rpc("approve_member", {
        p_member_id: member.id,
      });
      if (error) throw error;
      await reloadMembers();
      flashBanner(
        "success",
        `已核准「${member.display_name}」加入，預設進入共享流動工位區（Lounge）。`
      );
    } catch (err) {
      flashBanner("error", err instanceof Error ? err.message : "審核失敗");
    } finally {
      setBusyId(null);
    }
  }

  async function handleReject(member: WorkspaceMember) {
    setBusyId(member.id);
    try {
      const { error } = await supabase.rpc("reject_pending_member", {
        p_member_id: member.id,
      });
      if (error) throw error;
      await reloadMembers();
      flashBanner("success", `已拒絕「${member.display_name}」的加入申請。`);
    } catch (err) {
      flashBanner("error", err instanceof Error ? err.message : "操作失敗");
    } finally {
      setBusyId(null);
    }
  }

  async function handleAssignOrSwapSeat(
    memberId: string,
    targetSeat: SeatId | null
  ) {
    setBusyId(memberId);
    try {
      const { data, error } = await supabase.rpc("assign_or_swap_seat", {
        p_member_id: memberId,
        p_target_seat_id: targetSeat,
      });
      if (error) throw error;
      await reloadMembers();
      const res = data as { action?: string } | null;
      if (res?.action === "swapped") {
        flashBanner("success", `已完成座位對調（目標：${targetSeat}）！`);
      } else if (res?.action === "moved_to_lounge") {
        flashBanner("success", "已將該員工移至共享流動工位區（Lounge）。");
      } else {
        flashBanner("success", `已指派座位 ${targetSeat}！`);
      }
      setSwapSourceMemberId(null);
    } catch (err) {
      flashBanner("error", err instanceof Error ? err.message : "座位指派失敗");
    } finally {
      setBusyId(null);
    }
  }

  async function handleRoleAndManagerChange(
    member: WorkspaceMember,
    newRole: MemberRole,
    newManagerId: string | null
  ) {
    setBusyId(member.id);
    try {
      const { error } = await supabase.rpc("update_member_role_and_manager", {
        p_member_id: member.id,
        p_role: newRole,
        p_manager_id: newRole === "owner" ? null : newManagerId,
      });
      if (error) throw error;
      await reloadMembers();
      flashBanner("success", `已更新「${member.display_name}」的職位與直屬主管。`);
    } catch (err) {
      flashBanner("error", err instanceof Error ? err.message : "更新職位失敗");
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmSoftOffboard() {
    if (!confirmRemoveTarget) return;
    const target = confirmRemoveTarget;
    setBusyId(target.id);
    try {
      const { error } = await supabase.rpc("soft_offboard_member", {
        p_member_id: target.id,
      });
      if (error) throw error;

      // Broadcast instant force_disconnect over Realtime control channel
      const ctrlChannel = supabase.channel(`workspace:${workspace.id}:control`);
      await ctrlChannel.subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          await ctrlChannel.send({
            type: "broadcast",
            event: "force_disconnect",
            payload: {
              memberId: target.id,
              userId: target.user_id,
              reason: "soft_offboard",
            },
          });
          setTimeout(() => {
            supabase.removeChannel(ctrlChannel);
          }, 500);
        }
      });

      await reloadMembers();
      setConfirmRemoveTarget(null);
      flashBanner(
        "success",
        `已為「${target.display_name}」完成軟離職：座位已釋出並強制中斷即時連線，歷史訊息保留為「${target.display_name}（已離職）」。`
      );
    } catch (err) {
      flashBanner("error", err instanceof Error ? err.message : "軟離職失敗");
    } finally {
      setBusyId(null);
    }
  }

  const swapSourceMember = useMemo(
    () => activeMembers.find((m) => m.id === swapSourceMemberId) ?? null,
    [activeMembers, swapSourceMemberId]
  );

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top Navigation */}
      <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-4">
            <Link
              href="/office"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-300 transition hover:border-indigo-500/40 hover:text-white"
            >
              <ArrowLeft className="h-4 w-4" />
              返回 3D 辦公室
            </Link>
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
                <Crown className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-base font-bold text-white">
                  老闆管理後台 — {workspace.name}
                </h1>
                <p className="text-xs text-slate-400">
                  成員審核、職位與直屬主管、10 席動態座位配置、軟離職與密碼管理
                </p>
              </div>
            </div>
          </div>

          <div className="hidden items-center gap-3 text-xs text-slate-400 sm:flex">
            <span className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1">
              在職員工：<strong className="text-white">{activeMembers.length}</strong>
            </span>
            <span className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1">
              待審核：
              <strong
                className={
                  pendingMembers.length > 0 ? "text-amber-400" : "text-white"
                }
              >
                {pendingMembers.length}
              </strong>
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-8 px-6 py-8">
        {banner && (
          <div
            className={`flex items-center justify-between rounded-2xl border px-4 py-3 text-sm ${
              banner.type === "success"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                : "border-rose-500/30 bg-rose-500/10 text-rose-200"
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs opacity-70 hover:opacity-100"
            >
              關閉
            </button>
          </div>
        )}

        {/* Section 1: Company Invite Credentials & One-Click Reset */}
        <section className="grid gap-4 md:grid-cols-3">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-400">
              <Building2 className="h-4 w-4 text-indigo-400" />
              公司代碼 (invite_code)
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xl font-bold tracking-wider text-indigo-300">
                {workspace.invite_code}
              </span>
              <button
                type="button"
                onClick={() => copyText(workspace.invite_code, "code")}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
              >
                {copiedKey === "code" ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                複製
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 md:col-span-2">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
                <KeyRound className="h-4 w-4 text-amber-400" />
                公司加入密碼 (join_password — 僅老闆可見)
              </div>
              <button
                type="button"
                onClick={handleResetPassword}
                disabled={resettingPw}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/25 disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${resettingPw ? "animate-spin" : ""}`}
                />
                一鍵重設加入密碼
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="font-mono text-xl font-bold tracking-wider text-amber-300">
                {showPassword ? joinPassword : "••••••••"}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
                >
                  {showPassword ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                  {showPassword ? "隱藏" : "顯示"}
                </button>
                <button
                  type="button"
                  onClick={() => copyText(joinPassword, "pw")}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                >
                  {copiedKey === "pw" ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  複製密碼
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: Pending Approval Queue */}
        <section className="rounded-3xl border border-slate-800 bg-slate-900/60 p-6">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Clock className="h-5 w-5 text-amber-400" />
              <h2 className="text-lg font-bold text-white">
                待審核加入申請 ({pendingMembers.length})
              </h2>
            </div>
            <span className="text-xs text-slate-400">
              核准後自動進入共享流動工位區（Lounge）並加入 # 公司大廳
            </span>
          </div>

          {pendingMembers.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-800 py-8 text-center text-sm text-slate-500">
              目前沒有等待審核的成員申請
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {pendingMembers.map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-4 rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-white">
                      {m.display_name}
                    </div>
                    <div className="truncate text-xs text-slate-400">
                      {m.profiles?.email || "無信箱資訊"} · 申請於{" "}
                      {formatDateTime(m.joined_at)}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === m.id}
                      onClick={() => handleApprove(m)}
                      className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                    >
                      {busyId === m.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}
                      核准
                    </button>
                    <button
                      type="button"
                      disabled={busyId === m.id}
                      onClick={() => handleReject(m)}
                      className="inline-flex items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      拒絕
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Section 3: 10 Dedicated Seat Anchors + Shared Lounge Interactive Map */}
        <section className="rounded-3xl border border-slate-800 bg-slate-900/60 p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-bold text-white">
                <ArrowLeftRight className="h-5 w-5 text-indigo-400" />
                動態座位圖（10 個專屬座位錨點 + 共享流動工位區）
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                點擊任意在座員工可啟動「快速對調／移動」，再點擊目標座位（空位直接移動，有人則自動對調）或點選流動工位區釋出座位。
              </p>
            </div>
            {swapSourceMember && (
              <div className="flex items-center gap-2 rounded-xl border border-indigo-400/40 bg-indigo-500/15 px-3.5 py-2 text-xs text-indigo-200">
                <span>
                  正在移動 / 對調：<strong>{swapSourceMember.display_name}</strong>（
                  {swapSourceMember.seat_id || "流動工位"}）— 請點選目標座位
                </span>
                <button
                  type="button"
                  onClick={() => setSwapSourceMemberId(null)}
                  className="rounded bg-indigo-500/30 px-2 py-0.5 text-white hover:bg-indigo-500/50"
                >
                  取消
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {ALL_SEAT_IDS.map((seatId) => {
              const occupant = seatOccupantMap.get(seatId);
              const isSelectedSource =
                occupant && occupant.id === swapSourceMemberId;
              const canDropHere =
                Boolean(swapSourceMemberId) &&
                occupant?.id !== swapSourceMemberId;

              return (
                <button
                  key={seatId}
                  type="button"
                  onClick={() => {
                    if (swapSourceMemberId) {
                      if (occupant?.id === swapSourceMemberId) {
                        setSwapSourceMemberId(null);
                      } else {
                        void handleAssignOrSwapSeat(swapSourceMemberId, seatId);
                      }
                    } else if (occupant) {
                      setSwapSourceMemberId(occupant.id);
                    }
                  }}
                  className={`flex min-h-[104px] flex-col justify-between rounded-2xl border p-3.5 text-left transition ${
                    isSelectedSource
                      ? "border-indigo-400 bg-indigo-500/20 ring-2 ring-indigo-400/50"
                      : canDropHere
                      ? "border-cyan-400/60 bg-cyan-500/10 hover:bg-cyan-500/20"
                      : occupant
                      ? "border-slate-700 bg-slate-950/70 hover:border-indigo-500/50"
                      : "border-dashed border-slate-800 bg-slate-950/30 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-slate-400">
                      {seatId}
                    </span>
                    {occupant ? (
                      <span className="h-2 w-2 rounded-full bg-emerald-400" />
                    ) : (
                      <span className="text-[10px] text-slate-600">空位</span>
                    )}
                  </div>

                  {occupant ? (
                    <div className="mt-2">
                      <div className="truncate text-sm font-semibold text-white">
                        {occupant.display_name}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        {formatRoleLabel(occupant.role)}
                        {canDropHere && (
                          <span className="ml-1.5 text-cyan-300">· 點擊對調</span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2 text-xs text-slate-500">
                      {canDropHere ? (
                        <span className="font-medium text-cyan-300">
                          點擊指派至此空位
                        </span>
                      ) : (
                        "尚未指派"
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          {/* Shared Lounge Buffer Box */}
          <div className="mt-4 rounded-2xl border border-teal-500/25 bg-teal-500/5 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-teal-300">
                <Coffee className="h-4 w-4" />
                共享流動工位區（Lounge 擴編緩衝區 · 目前 {loungeMembers.length} 人）
              </div>
              {swapSourceMember && swapSourceMember.seat_id && (
                <button
                  type="button"
                  onClick={() =>
                    handleAssignOrSwapSeat(swapSourceMember.id, null)
                  }
                  className="rounded-xl bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-500"
                >
                  將 {swapSourceMember.display_name} 移回流動工位（釋出{" "}
                  {swapSourceMember.seat_id}）
                </button>
              )}
            </div>

            {loungeMembers.length === 0 ? (
              <p className="text-xs text-slate-400">
                目前所有在職員工均已分配專屬座位；新審核通過的同仁將自動出現在此區域。
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {loungeMembers.map((m) => {
                  const selected = swapSourceMemberId === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() =>
                        setSwapSourceMemberId(selected ? null : m.id)
                      }
                      className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                        selected
                          ? "border-indigo-400 bg-indigo-500/25 text-white"
                          : "border-teal-500/30 bg-slate-900/80 text-teal-100 hover:border-indigo-400"
                      }`}
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{
                          backgroundColor:
                            m.profiles?.avatar_color || "#14b8a6",
                        }}
                      />
                      <span>{m.display_name}</span>
                      <span className="text-[10px] text-slate-400">
                        {selected ? "（請點上方空位）" : "點擊分配座位"}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Section 4: Active Employee Directory (Role, Direct Manager, Seat, Soft Offboarding) */}
        <section className="rounded-3xl border border-slate-800 bg-slate-900/60 p-6">
          <div className="mb-4 flex items-center gap-2.5">
            <Users className="h-5 w-5 text-indigo-400" />
            <h2 className="text-lg font-bold text-white">
              在職員工名單與權限管理 ({activeMembers.length})
            </h2>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-xs text-slate-400">
                  <th className="pb-3 font-medium">員工</th>
                  <th className="pb-3 font-medium">職位角色</th>
                  <th className="pb-3 font-medium">直屬主管（辦公桌檢視權限）</th>
                  <th className="pb-3 font-medium">專屬座位 / 流動工位</th>
                  <th className="pb-3 text-right font-medium">管理動作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {activeMembers.map((m) => {
                  const isSelf = m.id === currentMember.id;
                  return (
                    <tr key={m.id} className="hover:bg-slate-800/30">
                      <td className="py-3.5 pr-4">
                        <div className="flex items-center gap-3">
                          <div
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                            style={{
                              backgroundColor:
                                m.profiles?.avatar_color || "#6366f1",
                            }}
                          >
                            {m.display_name.slice(0, 1)}
                          </div>
                          <div>
                            <div className="flex items-center gap-1.5 font-semibold text-white">
                              <span>{m.display_name}</span>
                              {isSelf && (
                                <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] text-indigo-300">
                                  自己
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-400">
                              {m.profiles?.email || "—"}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 pr-4">
                        <select
                          aria-label="調整職位"
                          disabled={busyId === m.id}
                          value={m.role}
                          onChange={(e) =>
                            handleRoleAndManagerChange(
                              m,
                              e.target.value as MemberRole,
                              m.manager_id
                            )
                          }
                          className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
                        >
                          <option value="owner">老闆 (owner)</option>
                          <option value="manager">主管 (manager)</option>
                          <option value="member">員工 (member)</option>
                        </select>
                      </td>

                      <td className="py-3.5 pr-4">
                        {m.role === "owner" ? (
                          <span className="inline-flex items-center gap-1 text-xs text-amber-400">
                            <Shield className="h-3.5 w-3.5" />
                            最高管理權限
                          </span>
                        ) : (
                          <select
                            aria-label="指派直屬主管"
                            disabled={busyId === m.id}
                            value={m.manager_id || ""}
                            onChange={(e) =>
                              handleRoleAndManagerChange(
                                m,
                                m.role,
                                e.target.value || null
                              )
                            }
                            className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
                          >
                            <option value="">不指定（所有主管與老闆皆可看）</option>
                            {managerCandidates
                              .filter((cand) => cand.id !== m.id)
                              .map((cand) => (
                                <option key={cand.id} value={cand.id}>
                                  {cand.display_name}（{formatRoleLabel(cand.role)}）
                                </option>
                              ))}
                          </select>
                        )}
                      </td>

                      <td className="py-3.5 pr-4">
                        <select
                          aria-label="指派或對調座位"
                          disabled={busyId === m.id}
                          value={m.seat_id || ""}
                          onChange={(e) =>
                            handleAssignOrSwapSeat(
                              m.id,
                              (e.target.value || null) as SeatId | null
                            )
                          }
                          className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
                        >
                          <option value="">共享流動工位區 (Lounge)</option>
                          {ALL_SEAT_IDS.map((sid) => {
                            const occ = seatOccupantMap.get(sid);
                            const label =
                              occ && occ.id !== m.id
                                ? `${sid}（與 ${occ.display_name} 對調）`
                                : sid;
                            return (
                              <option key={sid} value={sid}>
                                {label}
                              </option>
                            );
                          })}
                        </select>
                      </td>

                      <td className="py-3.5 text-right">
                        {isSelf ? (
                          <span className="text-xs text-slate-500">—</span>
                        ) : (
                          <button
                            type="button"
                            disabled={busyId === m.id}
                            onClick={() => setConfirmRemoveTarget(m)}
                            className="inline-flex items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
                          >
                            <UserMinus className="h-3.5 w-3.5" />
                            軟離職移除
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Section 5: Soft-Offboarded Archive */}
        <section className="rounded-3xl border border-slate-800/80 bg-slate-900/40 p-6">
          <div className="mb-4 flex items-center gap-2.5">
            <UserCheck className="h-5 w-5 text-slate-400" />
            <h2 className="text-base font-bold text-slate-200">
              軟離職歸檔名單 ({removedMembers.length})
            </h2>
          </div>
          {removedMembers.length === 0 ? (
            <p className="text-xs text-slate-500">
              尚無離職紀錄。執行軟離職後，員工紀錄不會被刪除，歷史訊息將永久保留並顯示為「姓名（已離職）」。
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {removedMembers.map((m) => (
                <div
                  key={m.id}
                  className="rounded-2xl border border-slate-800 bg-slate-950/60 p-4 text-xs"
                >
                  <div className="font-semibold text-slate-300">
                    {formatMemberDisplayName(m)}
                  </div>
                  <div className="mt-1 text-slate-500">
                    原信箱：{m.profiles?.email || "—"}
                  </div>
                  <div className="mt-0.5 text-slate-500">
                    離職時間：
                    {m.removed_at ? formatDateTime(m.removed_at) : "—"}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>

      {/* Soft Offboarding Confirmation Modal */}
      {confirmRemoveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl border border-rose-500/30 bg-slate-900 p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-white">
              確認執行軟離職（Soft Offboarding）？
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-300">
              確定要將{" "}
              <strong className="text-rose-300">
                {confirmRemoveTarget.display_name}
              </strong>{" "}
              標記為已離職嗎？系統將執行以下作業：
            </p>
            <ul className="mt-3 space-y-1.5 rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs text-slate-400">
              <li>• 資料庫紀錄不會刪除，僅將狀態改為 status = removed</li>
              <li>
                • 清空座位編號（
                {confirmRemoveTarget.seat_id || "目前位於流動工位"}）並釋出空間
              </li>
              <li>• 透過 Supabase Realtime 立即強制中斷其當前辦公室連線</li>
              <li>
                • 其過去發送的聊天紀錄完整保留，名稱顯示為「
                {confirmRemoveTarget.display_name}（已離職）」
              </li>
            </ul>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmRemoveTarget(null)}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busyId === confirmRemoveTarget.id}
                onClick={handleConfirmSoftOffboard}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {busyId === confirmRemoveTarget.id && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                確認辦理軟離職
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
