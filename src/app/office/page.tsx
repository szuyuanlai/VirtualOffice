import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserMembership } from "@/lib/workspace-server";
import { OfficeWorkspace } from "@/components/office/OfficeWorkspace";
import type { WorkspaceMember } from "@/types/database";

export const dynamic = "force-dynamic";

export default async function OfficePage() {
  const state = await resolveUserMembership();

  if (!state.user) redirect("/login");
  if (!state.activeMembership) redirect("/");

  const supabase = await createClient();
  const workspace = state.activeMembership.workspaces;

  const { data: members } = await supabase
    .from("workspace_members")
    .select("*, profiles(*)")
    .eq("workspace_id", workspace.id)
    .order("joined_at", { ascending: true });

  const memberList = (members ?? []) as WorkspaceMember[];
  const enrichedCurrent =
    memberList.find((m) => m.id === state.activeMembership!.id) ??
    state.activeMembership;

  return (
    <OfficeWorkspace
      workspace={workspace}
      initialCurrentMember={enrichedCurrent}
      initialMembers={memberList}
    />
  );
}
