"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { performSafeLogout } from "@/lib/auth-client";
import {
  Building2,
  CheckCircle2,
  Clock,
  Loader2,
  LogOut,
  RefreshCw,
} from "lucide-react";

interface PendingApprovalClientProps {
  memberId: string;
  workspaceName: string;
  inviteCode: string;
  joinedAt: string;
}

export function PendingApprovalClient({
  memberId,
  workspaceName,
  inviteCode,
  joinedAt,
}: PendingApprovalClientProps) {
  const router = useRouter();
  const [approved, setApproved] = useState(false);
  const [checking, setChecking] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const logoutLockRef = useRef(false);

  useEffect(() => {
    const supabase = createClient();

    const channel = supabase
      .channel(`pending-member-${memberId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "workspace_members",
          filter: `id=eq.${memberId}`,
        },
        (payload) => {
          const nextStatus = (payload.new as { status?: string })?.status;
          if (nextStatus === "active") {
            setApproved(true);
            setTimeout(() => {
              router.refresh();
              router.replace("/office");
            }, 900);
          } else if (nextStatus === "removed") {
            router.refresh();
            router.replace("/removed");
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "workspace_members",
          filter: `id=eq.${memberId}`,
        },
        () => {
          router.refresh();
          router.replace("/onboarding");
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [memberId, router]);

  async function handleManualRefresh() {
    setChecking(true);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        window.location.replace("/");
        return;
      }

      const { data } = await supabase
        .from("workspace_members")
        .select("status")
        .eq("id", memberId)
        .maybeSingle();

      router.refresh();
      if (!data) {
        router.replace("/onboarding");
      } else if (data.status === "active") {
        setApproved(true);
        router.replace("/office");
      } else if (data.status === "removed") {
        router.replace("/removed");
      }
    } finally {
      setChecking(false);
    }
  }

  async function handleSignOut() {
    if (logoutLockRef.current || isLoggingOut) return;
    logoutLockRef.current = true;
    setIsLoggingOut(true);

    const supabase = createClient();
    await performSafeLogout({
      supabase,
      onResetState: () => {
        setApproved(false);
      },
    });
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 p-6">
      <div className="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900/80 p-8 text-center shadow-2xl backdrop-blur-xl">
        <div
          className={`mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl ${
            approved
              ? "bg-emerald-500/20 text-emerald-400"
              : "bg-amber-500/15 text-amber-400"
          }`}
        >
          {approved ? (
            <CheckCircle2 className="h-8 w-8" />
          ) : (
            <Clock className="h-8 w-8 animate-pulse" />
          )}
        </div>

        <h1 className="text-xl font-bold text-white">
          {approved ? "審核已通過！" : "等待管理者審核中"}
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          {approved
            ? "正在為您開啟虛擬辦公室大門..."
            : "您的加入申請已送出。老闆核准後，畫面將自動帶您進入辦公室，之後每日登入不需再次審核。"}
        </p>

        <div className="mt-6 rounded-2xl border border-slate-800 bg-slate-950/70 p-4 text-left text-xs">
          <div className="flex items-center gap-2 text-slate-300">
            <Building2 className="h-4 w-4 text-indigo-400" />
            <span className="font-semibold">{workspaceName}</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-slate-400">
            <span>公司代碼</span>
            <span className="font-mono text-indigo-300">{inviteCode}</span>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-slate-400">
            <span>申請時間</span>
            <span>{new Date(joinedAt).toLocaleString("zh-TW")}</span>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-slate-400">
            <span>目前狀態</span>
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-amber-300">
              pending（待審核）
            </span>
          </div>
        </div>

        <div className="mt-6 flex gap-3">
          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={checking || isLoggingOut}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${checking ? "animate-spin" : ""}`} />
            重新檢查狀態
          </button>
          <button
            type="button"
            disabled={isLoggingOut}
            onClick={() => void handleSignOut()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 px-4 py-2.5 text-sm text-slate-300 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isLoggingOut ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <LogOut className="h-4 w-4" />
            )}
            {isLoggingOut ? "登出中..." : "登出"}
          </button>
        </div>
      </div>
    </main>
  );
}
