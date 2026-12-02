import { redirect } from "next/navigation";
import { resolveUserMembership } from "@/lib/workspace-server";
import { WorkspaceHubClient } from "@/components/hub/WorkspaceHubClient";
import { Building2, Database, KeyRound } from "lucide-react";

export const dynamic = "force-dynamic";

interface HomePageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function HomePage({ searchParams }: HomePageProps) {
  const params = await searchParams;
  const state = await resolveUserMembership();

  if (!state.configured) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-950 via-indigo-950/30 to-slate-950 p-6">
        <div className="w-full max-w-xl rounded-3xl border border-slate-800 bg-slate-900/80 p-8 shadow-2xl backdrop-blur">
          <div className="mb-6 flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-500/20 text-indigo-400">
              <Building2 className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-white">VirtualOffice</h1>
              <p className="text-sm text-slate-400">
                尚未偵測到 Supabase 環境變數設定
              </p>
            </div>
          </div>

          <div className="space-y-4 text-sm text-slate-300">
            <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-4">
              <div className="mb-2 flex items-center gap-2 font-semibold text-indigo-300">
                <Database className="h-4 w-4" />
                步驟 1：執行資料庫 Schema
              </div>
              <p className="text-slate-400">
                請至 Supabase Dashboard 的 SQL Editor 貼上並執行專案根目錄中的{" "}
                <code className="rounded bg-slate-800 px-1.5 py-0.5 text-indigo-300">
                  supabase/schema.sql
                </code>
                。
              </p>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-4">
              <div className="mb-2 flex items-center gap-2 font-semibold text-emerald-300">
                <KeyRound className="h-4 w-4" />
                步驟 2：設定 .env.local
              </div>
              <p className="mb-2 text-slate-400">
                複製{" "}
                <code className="rounded bg-slate-800 px-1.5 py-0.5 text-emerald-300">
                  .env.local.example
                </code>{" "}
                為{" "}
                <code className="rounded bg-slate-800 px-1.5 py-0.5 text-emerald-300">
                  .env.local
                </code>{" "}
                並填入您的 Supabase URL 與 Anon Key，再重新啟動開發伺服器。
              </p>
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (!state.user) {
    const errParam =
      typeof params.error === "string" ? params.error : undefined;
    const errDesc =
      typeof params.error_description === "string"
        ? params.error_description
        : undefined;
    if (errParam) {
      const qs = new URLSearchParams({ error: errParam });
      if (errDesc) qs.set("error_description", errDesc);
      redirect(`/login?${qs.toString()}`);
    }
    redirect("/login");
  }

  // Authenticated users ALWAYS land on the unified Workspace Hub (選擇辦公室介面)
  return (
    <WorkspaceHubClient
      user={state.user}
      profile={state.profile}
      initialMemberships={state.visibleMemberships}
    />
  );
}
