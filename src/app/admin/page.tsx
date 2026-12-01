import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserMembership } from "@/lib/workspace-server";
import { AdminDashboard } from "@/components/admin/AdminDashboard";
import type { WorkspaceMember } from "@/types/database";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const state = await resolveUserMembership();

  if (!state.user) redirect("/login");
  if (!state.activeMembership) redirect("/");
  if (state.activeMembership.role !== "owner") {
    redirect("/office");
  }

  const supabase = await createClient();
  const workspace = state.activeMembership.workspaces;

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
      workspace={workspace}
      currentMember={state.activeMembership}
      initialMembers={(members ?? []) as WorkspaceMember[]}
      initialJoinPassword={secret?.join_password ?? "（未設定）"}
    />
  );
}
