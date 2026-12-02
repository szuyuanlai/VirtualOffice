import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserMembership } from "@/lib/workspace-server";
import { AdminDashboard } from "@/components/admin/AdminDashboard";
import type { WorkspaceMember } from "@/types/database";

export const dynamic = "force-dynamic";

interface AdminPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function AdminPage({ searchParams }: AdminPageProps) {
  const params = await searchParams;
  const workspaceId =
    typeof params.workspaceId === "string" ? params.workspaceId.trim() : null;

  const state = await resolveUserMembership(workspaceId);

  if (!state.user) redirect("/login");

  const targetMembership = workspaceId
    ? state.selectedActiveMembership
    : state.visibleMemberships.find(
        (m) => m.status === "active" && m.role === "owner"
      ) ?? null;

  if (!targetMembership) redirect("/");
  if (targetMembership.role !== "owner") {
    redirect(`/office?workspaceId=${encodeURIComponent(targetMembership.workspace_id)}`);
  }

  const supabase = await createClient();
  const workspace = targetMembership.workspaces;

  const [{ data: members }, { data: secret }] = await Promise.all([
    supabase
      .from("workspace_members")
      .select("*, profiles(*)")
      .eq("workspace_id", workspace.id)
      .order("joined_at", { ascending: true }),
    supabase
      .from("workspace_secrets")
      .select("join_password")
      .eq("workspace_id", workspace.id)
      .maybeSingle(),
  ]);

  return (
    <AdminDashboard
      key={workspace.id}
      workspace={workspace}
      currentMember={targetMembership}
      initialMembers={(members ?? []) as WorkspaceMember[]}
      initialJoinPassword={secret?.join_password ?? "（未設定）"}
    />
  );
}
