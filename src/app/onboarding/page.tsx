"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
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
} from "lucide-react";

interface CreatedWorkspaceInfo {
  workspace_id: string;
  workspace_name: string;
  invite_code: string;
  join_password: string;
}

export default function OnboardingPage() {
  const router = useRouter();
  const [tab, setTab] = useState<"join" | "create">("join");

  // Join form
  const [inviteCode, setInviteCode] = useState("");
  const [joinPassword, setJoinPassword] = useState("");
  const [joining, setJoining] = useState(false);

  // Create form
  const [companyName, setCompanyName] = useState("");
  const [customJoinPassword, setCustomJoinPassword] = useState("");
  const [creating, setCreating] = useState(false);
  const [createdInfo, setCreatedInfo] = useState<CreatedWorkspaceInfo | null>(
    null
  );
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setJoining(true);
    try {
      const supabase = createClient();
      const { data, error: rpcErr } = await supabase.rpc(
        "join_workspace_with_code",
        {
          p_invite_code: inviteCode.trim().toUpperCase(),
          p_join_password: joinPassword.trim(),
        }
      );
      if (rpcErr) throw rpcErr;
      const result = data as { status?: string } | null;
      if (result?.status === "active") {
        router.push("/office");
      } else {
        router.push("/pending");
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "加入公司失敗，請檢查代碼與密碼");
    } finally {
      setJoining(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const supabase = createClient();
      const { data, error: rpcErr } = await supabase.rpc("create_workspace", {
        p_name: companyName.trim(),
        p_join_password: customJoinPassword.trim() || null,
      });
      if (rpcErr) throw rpcErr;
      setCreatedInfo(data as CreatedWorkspaceInfo);
    } catch (err) {
      setError(err instanceof Error ? err.message : "建立公司失敗");
    } finally {
      setCreating(false);
    }
  }

  async function handleCopy(text: string, field: string) {
    await navigator.clipboard.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 1800);
  }

  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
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
            onClick={handleSignOut}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 px-3 py-1.5 text-xs text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
            登出
          </button>
        </div>

        {createdInfo ? (
          <div className="space-y-5">
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5">
              <p className="text-sm font-semibold text-emerald-300">
                公司「{createdInfo.workspace_name}」建立成功！
              </p>
              <p className="mt-1 text-xs text-emerald-200/80">
                您已自動指派為老闆（Owner）並入座 SEAT-01。請將以下資訊提供給同仁申請加入，之後亦可於老闆後台隨時查看或一鍵重設密碼。
              </p>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-950/70 px-4 py-3">
                <div>
                  <div className="text-xs text-slate-400">公司代碼 (invite_code)</div>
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
                  <div className="text-xs text-slate-400">加入密碼 (join_password)</div>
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

            <button
              type="button"
              onClick={() => {
                router.push("/office");
                router.refresh();
              }}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-indigo-500"
            >
              <span>立即進入虛擬辦公室</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <>
            <div className="mb-6 grid grid-cols-2 gap-2 rounded-2xl bg-slate-950/80 p-1.5">
              <button
                type="button"
                onClick={() => {
                  setTab("join");
                  setError(null);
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
                onClick={() => {
                  setTab("create");
                  setError(null);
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

            {error && (
              <div className="mb-4 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-3 text-xs text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span>{error}</span>
              </div>
            )}

            {tab === "join" ? (
              <form onSubmit={handleJoin} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    公司代碼 (invite_code)
                  </label>
                  <input
                    type="text"
                    required
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    placeholder="例如：VO-8F2K9A"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-4 py-3 font-mono text-sm uppercase tracking-wider text-white placeholder:font-sans placeholder:normal-case placeholder:tracking-normal placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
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
                      value={joinPassword}
                      onChange={(e) => setJoinPassword(e.target.value)}
                      placeholder="請向公司老闆索取加入密碼"
                      className="w-full rounded-xl border border-slate-700 bg-slate-950/80 py-3 pl-10 pr-4 text-sm text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>

                <p className="rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-2.5 text-xs text-slate-400">
                  驗證通過後將送出加入申請，待老闆審核通過即可進入共享流動工位區或專屬座位。
                </p>

                <button
                  type="submit"
                  disabled={joining}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
                >
                  {joining && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>驗證並送出加入申請</span>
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
                    maxLength={80}
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="例如：星辰數位科技有限公司"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    自訂加入密碼（留空將自動產生高強度密碼）
                  </label>
                  <input
                    type="text"
                    value={customJoinPassword}
                    onChange={(e) => setCustomJoinPassword(e.target.value)}
                    placeholder="選填，留空則系統隨機產生 8 碼密碼"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <p className="rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-2.5 text-xs text-slate-400">
                  辦公室預設包含 10 個專屬座位錨點（SEAT-01 ~ SEAT-10）、1
                  個共享流動工位區（Lounge）、多人會議室與「# 公司大廳」群組頻道。
                </p>

                <button
                  type="submit"
                  disabled={creating}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
                >
                  {creating && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>建立虛擬辦公室</span>
                </button>
              </form>
            )}
          </>
        )}
      </div>
    </main>
  );
}
