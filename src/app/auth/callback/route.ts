import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { ensureUserProfile } from "@/lib/profile-sync";

export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url);
  const { searchParams, origin } = requestUrl;

  const code = searchParams.get("code");
  const oauthError = searchParams.get("error");
  const oauthErrorDesc = searchParams.get("error_description");
  const rawNext = searchParams.get("next") ?? "/";
  const safeNext =
    rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/";

  const forwardedHost = request.headers.get("x-forwarded-host");
  const isLocalEnv = process.env.NODE_ENV === "development";
  const baseUrl =
    !isLocalEnv && forwardedHost ? `https://${forwardedHost}` : origin;

  const buildErrorRedirect = (
    errorCode: string,
    description?: string | null
  ) => {
    const errUrl = new URL("/", baseUrl);
    errUrl.searchParams.set("error", errorCode);
    if (description) {
      errUrl.searchParams.set("error_description", description);
    }
    const errRes = NextResponse.redirect(errUrl);
    errRes.headers.set("Cache-Control", "no-store, max-age=0");
    return errRes;
  };

  // 1. Surface OAuth provider errors explicitly (never fail silently)
  if (oauthError) {
    return buildErrorRedirect(
      oauthError,
      oauthErrorDesc || "Google OAuth 授權失敗或已取消，請重試"
    );
  }

  if (!code) {
    return buildErrorRedirect(
      "missing_oauth_code",
      "登入回呼缺少授權碼（code），請重新進行 Google 登入"
    );
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseKey) {
    return buildErrorRedirect(
      "supabase_not_configured",
      "伺服器尚未設定 Supabase 環境變數"
    );
  }

  // 2. Capture ALL cookies written by @supabase/ssr so they are attached directly to NextResponse.redirect
  const pendingCookies: {
    name: string;
    value: string;
    options: CookieOptions;
  }[] = [];

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value, options }) => {
          // Keep request cookies synchronized for subsequent server queries within this handler
          request.cookies.set(name, value);
          pendingCookies.push({ name, value, options });
        });
      },
    },
  });

  const { error: exchangeError } =
    await supabase.auth.exchangeCodeForSession(code);

  if (exchangeError) {
    return buildErrorRedirect(
      exchangeError.code || "oauth_exchange_failed",
      exchangeError.message || "交換登入憑證（Session）失敗，請重新登入"
    );
  }

  // 3. Confirm user session is active before syncing public.profiles
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return buildErrorRedirect(
      userError?.code || "session_verify_failed",
      userError?.message || "無法確認登入狀態，請重新登入"
    );
  }

  await ensureUserProfile(supabase, user);

  // 4. Attach ALL captured Set-Cookie headers directly onto the redirect response
  const redirectResponse = NextResponse.redirect(new URL(safeNext, baseUrl));
  redirectResponse.headers.set("Cache-Control", "no-store, max-age=0");
  pendingCookies.forEach(({ name, value, options }) => {
    redirectResponse.cookies.set(name, value, options);
  });

  return redirectResponse;
}
