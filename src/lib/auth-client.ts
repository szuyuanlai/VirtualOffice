"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { ensureUserProfile } from "@/lib/profile-sync";

export interface SafeLogoutOptions {
  supabase: SupabaseClient;
  onBeforeSignOut?: () => void;
  onResetState?: () => void;
}

/**
 * Executes a strict, deterministic logout sequence to prevent "need to logout twice":
 * 1. Caller locks UI (`isLoggingOut = true`) before invoking this helper.
 * 2. Actively unsubscribe & remove ALL Supabase Realtime channels (preventing lingering sockets).
 * 3. Immediately clear all local React user/profile/member/workspace state.
 * 4. Call `supabase.auth.signOut({ scope: 'local' })` to purge local session & SSR cookies immediately.
 * 5. Hard full-page redirect via `window.location.replace('/')` to flush JS memory & Next.js router cache.
 */
export async function performSafeLogout({
  supabase,
  onBeforeSignOut,
  onResetState,
}: SafeLogoutOptions): Promise<void> {
  try {
    onBeforeSignOut?.();
  } catch {
    // Continue teardown even if media cleanup throws
  }

  // Step 2: Actively remove all active Supabase Realtime channels
  try {
    await Promise.race([
      supabase.removeAllChannels(),
      new Promise<void>((resolve) => setTimeout(resolve, 800)),
    ]);
  } catch {
    // Ignore channel teardown errors
  }

  // Step 3: Immediately reset all React user/profile/member/workspace states to null
  try {
    onResetState?.();
  } catch {
    // Ignore state callback errors
  }

  try {
    sessionStorage.removeItem("vo_just_created_workspace");
  } catch {
    // Ignore storage errors
  }

  // Step 4: Purge local Supabase session & cookies immediately (no remote round-trip hang)
  try {
    await Promise.race([
      supabase.auth.signOut({ scope: "local" }),
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);
  } catch {
    // Proceed to hard redirect regardless
  }

  // Step 5: Hard full-page redirect to clear memory & Next.js App Router client cache
  window.location.replace("/");
}

/**
 * Safely resolves the post-login destination AFTER confirming the Auth token is ready
 * via `supabase.auth.getUser()`, preventing RLS/empty-row race conditions.
 */
export async function resolveAuthenticatedDestination(
  supabase: SupabaseClient
): Promise<string | null> {
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return null;
  }

  // Best-effort profile sync before querying workspace_members
  try {
    await ensureUserProfile(supabase, user);
  } catch {
    // Non-fatal; DB trigger & RPCs also handle profile upsert
  }

  const { data: memberships } = await supabase
    .from("workspace_members")
    .select("status")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false });

  const rows = (memberships ?? []) as { status: string }[];
  if (rows.some((r) => r.status === "active")) return "/office";
  if (rows.some((r) => r.status === "pending")) return "/pending";
  if (rows.some((r) => r.status === "removed")) return "/removed";
  return "/onboarding";
}
