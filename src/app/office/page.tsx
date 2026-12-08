import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserMembership } from "@/lib/workspace-server";
import { OfficeWorkspace } from "@/components/office/OfficeWorkspace";
import type { WorkspaceMember } from "@/types/database";

export const dynamic = "force-dynamic";

interface OfficePageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function OfficePage({ searchParams }: OfficePageProps) {
  const params = await searchParams;
  const workspaceId =
    typeof params.workspaceId === "string" ? params.workspaceId.trim() : null;

  const state = await resolveUserMembership(workspaceId);

  if (!state.user) redirect("/login");

  // Enforce explicit workspace selection: if no workspaceId or not an active member, return to Workspace Hub ("/")
  if (!workspaceId || !state.selectedActiveMembership) {
    redirect("/");
  }

  const supabase = await createClient();
  const membership = state.selectedActiveMembership;
  const workspace = membership.workspaces;

  const [{ data: members }, { data: secretRow }] = await Promise.all([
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

  const memberList = (members ?? []) as WorkspaceMember[];
  const baseCurrent =
    memberList.find((m) => m.id === membership.id) ?? membership;

  // When re-entering an office from the Workspace Hub after previously leaving,
  // sync is_clocked_in = true and append a clock_in attendance log so DB stays accurate.
  if (!baseCurrent.is_clocked_in) {
    await Promise.all([
      supabase
        .from("workspace_members")
        .update({ is_clocked_in: true })
        .eq("id", baseCurrent.id),
      supabase.from("attendance_logs").insert({
        workspace_id: workspace.id,
        member_id: baseCurrent.id,
        user_id: baseCurrent.user_id,
        action: "clock_in",
        note: "進入辦公室自動打卡上線",
      }),
    ]);
  }

  const syncedMemberList = memberList.map((m) =>
    m.id === baseCurrent.id ? { ...m, is_clocked_in: true } : m
  );

  const resolvedAvatarUrl =
    baseCurrent.profiles?.avatar_url || state.user.avatarUrl || null;

  const enrichedCurrent: WorkspaceMember = {
    ...baseCurrent,
    is_clocked_in: true,
    profiles: baseCurrent.profiles
      ? { ...baseCurrent.profiles, avatar_url: resolvedAvatarUrl }
      : state.profile
      ? { ...state.profile, avatar_url: resolvedAvatarUrl }
      : null,
  };

  return (
    <OfficeWorkspace
      key={workspace.id}
      workspace={workspace}
      workspaceJoinPassword={secretRow?.join_password ?? null}
      initialCurrentMember={enrichedCurrent}
      initialMembers={syncedMemberList}
      authAvatarUrl={resolvedAvatarUrl}
    />
  );
}
