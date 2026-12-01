import { createClient } from "@/lib/supabase/server";
import type { Profile, Workspace, WorkspaceMember } from "@/types/database";

export interface MembershipResolution {
  configured: boolean;
  user: { id: string; email?: string; avatarUrl: string | null } | null;
  profile: Profile | null;
  activeMembership: (WorkspaceMember & { workspaces: Workspace }) | null;
  pendingMembership: (WorkspaceMember & { workspaces: Workspace }) | null;
  removedMembership: (WorkspaceMember & { workspaces: Workspace }) | null;
}

export async function resolveUserMembership(): Promise<MembershipResolution> {
  const configured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );

  if (!configured) {
    return {
      configured: false,
      user: null,
      profile: null,
      activeMembership: null,
      pendingMembership: null,
      removedMembership: null,
    };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      configured: true,
      user: null,
      profile: null,
      activeMembership: null,
      pendingMembership: null,
      removedMembership: null,
    };
  }

  const [{ data: profile }, { data: memberships }] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
    supabase
      .from("workspace_members")
      .select("*, workspaces(*)")
      .eq("user_id", user.id)
      .order("updated_at", { ascending: false }),
  ]);

  const rows = (memberships ?? []) as (WorkspaceMember & {
    workspaces: Workspace;
  })[];

  const activeMembership =
    rows.find((m) => m.status === "active" && m.workspaces) ?? null;
  const pendingMembership =
    rows.find((m) => m.status === "pending" && m.workspaces) ?? null;
  const removedMembership =
    rows.find((m) => m.status === "removed" && m.workspaces) ?? null;

  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const authAvatarUrl =
    (typeof meta.avatar_url === "string" && meta.avatar_url.trim()) ||
    (typeof meta.picture === "string" && meta.picture.trim()) ||
    null;

  return {
    configured: true,
    user: { id: user.id, email: user.email, avatarUrl: authAvatarUrl },
    profile: (profile as Profile | null) ?? null,
    activeMembership,
    pendingMembership,
    removedMembership,
  };
}
