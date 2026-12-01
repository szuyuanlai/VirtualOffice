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
  const baseCurrent =
    memberList.find((m) => m.id === state.activeMembership!.id) ??
    state.activeMembership;

  // Ensure Google OAuth avatar from user_metadata is available even before profiles sync
  const resolvedAvatarUrl =
    baseCurrent.profiles?.avatar_url || state.user.avatarUrl || null;

  const enrichedCurrent: WorkspaceMember = {
    ...baseCurrent,
    profiles: baseCurrent.profiles
      ? { ...baseCurrent.profiles, avatar_url: resolvedAvatarUrl }
      : state.profile
      ? { ...state.profile, avatar_url: resolvedAvatarUrl }
      : null,
  };

  return (
    <OfficeWorkspace
      workspace={workspace}
      initialCurrentMember={enrichedCurrent}
      initialMembers={memberList}
      authAvatarUrl={resolvedAvatarUrl}
    />
  );
}
