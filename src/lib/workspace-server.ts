import { createClient } from "@/lib/supabase/server";
import type { Profile, Workspace, WorkspaceMember } from "@/types/database";

export type MembershipWithWorkspace = WorkspaceMember & {
  workspaces: Workspace;
};

export interface MembershipResolution {
  configured: boolean;
  user: {
    id: string;
    email?: string;
    fullName: string;
    avatarUrl: string | null;
  } | null;
  profile: Profile | null;
  allMemberships: MembershipWithWorkspace[];
  visibleMemberships: MembershipWithWorkspace[];
  selectedActiveMembership: MembershipWithWorkspace | null;
  activeMembership: MembershipWithWorkspace | null;
  pendingMembership: MembershipWithWorkspace | null;
  removedMembership: MembershipWithWorkspace | null;
}

export async function resolveUserMembership(
  targetWorkspaceId?: string | null
): Promise<MembershipResolution> {
  const configured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );

  if (!configured) {
    return {
      configured: false,
      user: null,
      profile: null,
      allMemberships: [],
      visibleMemberships: [],
      selectedActiveMembership: null,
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
      allMemberships: [],
      visibleMemberships: [],
      selectedActiveMembership: null,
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
      .order("joined_at", { ascending: false }),
  ]);

  const rows = ((memberships ?? []) as MembershipWithWorkspace[]).filter((m) =>
    Boolean(m.workspaces)
  );

  const visibleMemberships = rows.filter((m) => m.status !== "removed");

  const selectedActiveMembership = targetWorkspaceId
    ? rows.find(
        (m) => m.workspace_id === targetWorkspaceId && m.status === "active"
      ) ?? null
    : null;

  const activeMembership =
    selectedActiveMembership ??
    rows.find((m) => m.status === "active") ??
    null;
  const pendingMembership = rows.find((m) => m.status === "pending") ?? null;
  const removedMembership = rows.find((m) => m.status === "removed") ?? null;

  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const authAvatarUrl =
    (typeof meta.avatar_url === "string" && meta.avatar_url.trim()) ||
    (typeof meta.picture === "string" && meta.picture.trim()) ||
    null;

  const typedProfile = (profile as Profile | null) ?? null;
  const fullName =
    typedProfile?.full_name?.trim() ||
    (typeof meta.full_name === "string" && meta.full_name.trim()) ||
    (typeof meta.name === "string" && meta.name.trim()) ||
    user.email?.split("@")[0] ||
    "使用者";

  return {
    configured: true,
    user: {
      id: user.id,
      email: user.email,
      fullName,
      avatarUrl: typedProfile?.avatar_url || authAvatarUrl,
    },
    profile: typedProfile,
    allMemberships: rows,
    visibleMemberships,
    selectedActiveMembership,
    activeMembership,
    pendingMembership,
    removedMembership,
  };
}
