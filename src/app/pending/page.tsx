import { redirect } from "next/navigation";
import { resolveUserMembership } from "@/lib/workspace-server";
import { PendingApprovalClient } from "@/components/auth/PendingApprovalClient";

export const dynamic = "force-dynamic";

export default async function PendingPage() {
  const state = await resolveUserMembership();

  if (!state.user) redirect("/login");
  if (state.activeMembership) redirect("/office");
  if (!state.pendingMembership) {
    if (state.removedMembership) redirect("/removed");
    redirect("/onboarding");
  }

  return (
    <PendingApprovalClient
      memberId={state.pendingMembership.id}
      workspaceName={state.pendingMembership.workspaces.name}
      inviteCode={state.pendingMembership.workspaces.invite_code}
      joinedAt={state.pendingMembership.joined_at}
    />
  );
}
