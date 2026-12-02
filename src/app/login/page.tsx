"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { formatSupabaseError } from "@/lib/format";
import { resolveAuthenticatedDestination } from "@/lib/auth-client";
import {
  Building2,
  ShieldCheck,
  Sparkles,
  Mail,
  Lock,
  User,
  Loader2,
  AlertCircle,
} from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [checkingSession, setCheckingSession] = useState(false);
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [emailMode, setEmailMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [loadingEmail, setLoadingEmail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const oauthInFlightRef = useRef(false);
  const redirectingRef = useRef(false);
  const configured = isSupabaseConfigured();

  const navigateAfterAuthReady = useCallback(async () => {
    if (redirectingRef.current || !configured) return;
    redirectingRef.current = true;
    setCheckingSession(true);
    try {
      const supabase = createClient();
      const destination = await resolveAuthenticatedDestination(supabase);
      if (destination) {
        // Flush Next.js App Router client cache before transitioning
        router.refresh();
        router.replace(destination);
      } else {
        redirectingRef.current = false;
      }
    } catch {
      redirectingRef.current = false;
    } finally {
      setCheckingSession(false);
    }
  }, [configured, router]);

  // 1. Read OAuth callback error params & listen for SIGNED_IN / active session
  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const errCode = params.get("error");
      const errDesc = params.get("error_description");
      if (errCode || errDesc) {
        setError(
          errDesc
            ? `${errDesc}${errCode ? `（錯誤代碼：${errCode}）` : ""}`
            : `登入失敗（錯誤代碼：${errCode}），請重新嘗試`
        );
      }
    }

    if (!configured) return;

    const supabase = createClient();

    // Check if an authenticated session is already active (awaits getUser before DB queries)
    void navigateAfterAuthReady();

    // Listen for SIGNED_IN event to eliminate token hydration race conditions
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" && session?.user) {
        void navigateAfterAuthReady();
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [configured, navigateAfterAuthReady]);

  async function handleGoogleLogin() {
    // Strict synchronous double-click guard during 1~2s OAuth redirect window
    if (oauthInFlightRef.current || loadingGoogle) return;

    setError(null);
    if (!configured) {
      setError(
        "尚未設定 NEXT_PUBLIC_SUPABASE_URL 與 NEXT_PUBLIC_SUPABASE_ANON_KEY"
      );
      return;
    }

    oauthInFlightRef.current = true;
    setLoadingGoogle(true);
    try {
      const supabase = createClient();
      const redirectTo = `${window.location.origin}/auth/callback`;
      const { error: oauthErr } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
          queryParams: {
            access_type: "offline",
            prompt: "consent",
          },
        },
      });
      if (oauthErr) {
        setError(formatSupabaseError(oauthErr, "Google 登入初始化失敗"));
        oauthInFlightRef.current = false;
        setLoadingGoogle(false);
      }
      // On success, keep button locked as "跳轉中..." until browser navigates to Google
    } catch (e) {
      setError(formatSupabaseError(e, "Google 登入失敗，請稍後再試"));
      oauthInFlightRef.current = false;
      setLoadingGoogle(false);
    }
  }

  async function handleEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loadingEmail || loadingGoogle) return;
    setError(null);
    setNotice(null);
    if (!configured) {
      setError("尚未設定 Supabase 環境變數");
      return;
    }
    setLoadingEmail(true);
    try {
      const supabase = createClient();
      if (emailMode === "signup") {
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: {
              full_name: fullName.trim() || email.split("@")[0],
            },
          },
        });
        if (signUpErr) throw signUpErr;
        if (data.session && data.user) {
          await navigateAfterAuthReady();
        } else {
          setNotice(
            "註冊成功！請檢查信箱驗證信，或直接在 Supabase 關閉 Email Confirmation 後登入。"
          );
        }
      } else {
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (signInErr) throw signInErr;
        await navigateAfterAuthReady();
      }
    } catch (err) {
      setError(formatSupabaseError(err, "驗證失敗，請重試"));
    } finally {
      setLoadingEmail(false);
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-slate-950 p-6">
      {/* Ambient background glow */}
      <div className="pointer-events-none absolute -top-32 left-1/4 h-96 w-96 rounded-full bg-indigo-600/20 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-32 right-1/4 h-96 w-96 rounded-full bg-cyan-500/15 blur-3xl" />

      <div className="relative z-10 grid w-full max-w-4xl overflow-hidden rounded-3xl border border-slate-800/80 bg-slate-900/75 shadow-2xl backdrop-blur-xl md:grid-cols-2">
        {/* Left brand panel */}
        <div className="flex flex-col justify-between bg-gradient-to-br from-indigo-950/90 via-slate-900 to-slate-950 p-8 md:p-10">
          <div>
            <div className="mb-6 inline-flex items-center gap-2.5 rounded-2xl border border-indigo-400/20 bg-indigo-500/10 px-3.5 py-2 text-indigo-300">
              <Building2 className="h-5 w-5" />
              <span className="text-sm font-semibold tracking-wide">
                VirtualOffice
              </span>
            </div>
            <h1 className="text-3xl font-bold leading-tight text-white">
              打造有溫度的
              <span className="bg-gradient-to-r from-indigo-400 to-cyan-300 bg-clip-text text-transparent">
                {" "}
                3D 遠端虛擬辦公室
              </span>
            </h1>
            <p className="mt-4 text-sm leading-relaxed text-slate-300">
              結合空間存在感、分層隱私虛擬辦公桌、多媒體聊天室與低干擾
              WebRTC 語音投影會議室，讓遠端團隊默契無縫運作。
            </p>
          </div>

          <div className="mt-8 space-y-3 text-xs text-slate-300">
            <div className="flex items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-900/60 px-3.5 py-2.5">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>公司代碼 + 加入密碼雙重審核與軟離職資料保護</span>
            </div>
            <div className="flex items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-900/60 px-3.5 py-2.5">
              <Sparkles className="h-4 w-4 shrink-0 text-amber-400" />
              <span>單一帳號支援加入與切換多間虛擬辦公室，部門空間即時客製化</span>
            </div>
          </div>
        </div>

        {/* Right auth panel */}
        <div className="flex flex-col justify-center p-8 md:p-10">
          <h2 className="text-xl font-bold text-white">歡迎來到 VirtualOffice</h2>
          <p className="mt-1.5 text-sm text-slate-400">
            使用 Google 帳號登入後，將進入「選擇辦公室大廳」自由切換已加入的辦公室、加入新公司或建立團隊空間。
          </p>

          {error && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/15 px-3.5 py-3 text-xs leading-relaxed text-rose-100"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span className="break-words">{error}</span>
            </div>
          )}

          {notice && (
            <div className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-3 text-xs text-emerald-200">
              {notice}
            </div>
          )}

          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={loadingGoogle || checkingSession}
            className="mt-6 flex w-full items-center justify-center gap-3 rounded-2xl bg-white px-5 py-3.5 text-sm font-semibold text-slate-900 shadow-lg transition hover:bg-slate-100 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-65"
          >
            {loadingGoogle || checkingSession ? (
              <Loader2 className="h-5 w-5 animate-spin text-slate-700" />
            ) : (
              <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                />
              </svg>
            )}
            <span>
              {loadingGoogle
                ? "跳轉中..."
                : checkingSession
                ? "驗證登入狀態中..."
                : "使用 Google 帳號登入"}
            </span>
          </button>

          <div className="my-6 flex items-center gap-3">
            <div className="h-px flex-1 bg-slate-800" />
            <button
              type="button"
              disabled={loadingGoogle}
              onClick={() => setShowEmailForm((v) => !v)}
              className="text-xs text-slate-400 transition hover:text-indigo-300 disabled:opacity-50"
            >
              {showEmailForm ? "隱藏信箱測試登入" : "或使用信箱密碼登入（開發測試）"}
            </button>
            <div className="h-px flex-1 bg-slate-800" />
          </div>

          {showEmailForm && (
            <form onSubmit={handleEmailSubmit} className="space-y-3">
              <div className="flex rounded-xl bg-slate-950 p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setEmailMode("signin")}
                  className={`flex-1 rounded-lg py-1.5 font-medium transition ${
                    emailMode === "signin"
                      ? "bg-indigo-600 text-white"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  信箱登入
                </button>
                <button
                  type="button"
                  onClick={() => setEmailMode("signup")}
                  className={`flex-1 rounded-lg py-1.5 font-medium transition ${
                    emailMode === "signup"
                      ? "bg-indigo-600 text-white"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  註冊新帳號
                </button>
              </div>

              {emailMode === "signup" && (
                <div className="relative">
                  <User className="absolute left-3.5 top-3 h-4 w-4 text-slate-500" />
                  <input
                    type="text"
                    required
                    disabled={loadingEmail}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="顯示姓名（例如：王小明）"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950/70 py-2.5 pl-10 pr-3.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-60"
                  />
                </div>
              )}

              <div className="relative">
                <Mail className="absolute left-3.5 top-3 h-4 w-4 text-slate-500" />
                <input
                  type="email"
                  required
                  disabled={loadingEmail}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/70 py-2.5 pl-10 pr-3.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-60"
                />
              </div>

              <div className="relative">
                <Lock className="absolute left-3.5 top-3 h-4 w-4 text-slate-500" />
                <input
                  type="password"
                  required
                  minLength={6}
                  disabled={loadingEmail}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="密碼（至少 6 碼）"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/70 py-2.5 pl-10 pr-3.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-60"
                />
              </div>

              <button
                type="submit"
                disabled={loadingEmail || loadingGoogle}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loadingEmail && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>
                  {loadingEmail
                    ? "登入中..."
                    : emailMode === "signup"
                    ? "註冊並登入"
                    : "登入"}
                </span>
              </button>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
