"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { performSafeLogout } from "@/lib/auth-client";
import { Building2, Loader2, LogOut, UserX } from "lucide-react";

export default function RemovedPage() {
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const logoutLockRef = useRef(false);

  async function handleSignOut() {
    if (logoutLockRef.current || isLoggingOut) return;
    logoutLockRef.current = true;
    setIsLoggingOut(true);

    const supabase = createClient();
    await performSafeLogout({ supabase });
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 p-6">
      <div className="w-full max-w-md rounded-3xl border border-rose-500/20 bg-slate-900/85 p-8 text-center shadow-2xl">
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-400">
          <UserX className="h-8 w-8" />
        </div>
        <h1 className="text-xl font-bold text-white">您的辦公室連線已中斷</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-400">
          管理者已為您的帳號辦理軟離職（Soft Offboarding），您的專屬座位已釋出並已中斷即時連線。您在原公司留下的歷史訊息紀錄將保留並標示為「（已離職）」。
        </p>

        <div className="mt-6 flex flex-col gap-3">
          <Link
            href="/onboarding"
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-indigo-500"
          >
            <Building2 className="h-4 w-4" />
            加入其他公司或建立新辦公室
          </Link>
          <button
            type="button"
            disabled={isLoggingOut}
            onClick={() => void handleSignOut()}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 px-4 py-2.5 text-sm text-slate-300 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isLoggingOut ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <LogOut className="h-4 w-4" />
            )}
            {isLoggingOut ? "登出中..." : "登出帳號"}
          </button>
        </div>
      </div>
    </main>
  );
}
