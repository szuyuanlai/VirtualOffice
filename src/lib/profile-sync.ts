import type { SupabaseClient, User } from "@supabase/supabase-js";

const AVATAR_PALETTE = [
  "#6366f1",
  "#ec4899",
  "#14b8a6",
  "#f59e0b",
  "#8b5cf6",
  "#06b6d4",
  "#10b981",
  "#f97316",
  "#3b82f6",
];

function pickDeterministicColor(uid: string): string {
  let hash = 0;
  for (let i = 0; i < uid.length; i += 1) {
    hash = (hash * 31 + uid.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

/**
 * Ensures a row exists in `public.profiles` for the authenticated user
 * (important for Google OAuth logins or users created prior to DB trigger setup)
 * so Foreign Keys referencing `public.profiles(id)` never fail.
 */
export async function ensureUserProfile(
  supabase: SupabaseClient,
  user: User
): Promise<{ error: unknown | null }> {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const rawFullName =
    (typeof meta.full_name === "string" && meta.full_name.trim()) ||
    (typeof meta.name === "string" && meta.name.trim()) ||
    (user.email ? user.email.split("@")[0].trim() : "") ||
    "新成員";

  const rawAvatar =
    (typeof meta.avatar_url === "string" && meta.avatar_url.trim()) ||
    (typeof meta.picture === "string" && meta.picture.trim()) ||
    null;

  const { error } = await supabase.from("profiles").upsert(
    {
      id: user.id,
      email: user.email ?? null,
      full_name: rawFullName,
      avatar_url: rawAvatar,
      avatar_color: pickDeterministicColor(user.id),
    },
    { onConflict: "id" }
  );

  return { error: error ?? null };
}
