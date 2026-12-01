import type { MemberRole, WorkspaceMember } from "@/types/database";

/**
 * Formats a member's display name.
 * Soft-offboarded (status === 'removed') employees preserve historical records
 * and are always displayed as "姓名（已離職）".
 */
export function formatMemberDisplayName(
  member: Pick<WorkspaceMember, "display_name" | "status"> | null | undefined,
  fallback = "未知成員"
): string {
  if (!member) return fallback;
  const baseName = member.display_name?.trim() || fallback;
  if (member.status === "removed") {
    return `${baseName}（已離職）`;
  }
  return baseName;
}

export function formatRoleLabel(role: MemberRole): string {
  switch (role) {
    case "owner":
      return "老闆";
    case "manager":
      return "主管";
    case "member":
      return "員工";
  }
}

export function canViewerAccessPrivateDesk(
  viewer: WorkspaceMember,
  target: WorkspaceMember
): boolean {
  if (viewer.status !== "active") return false;
  if (viewer.id === target.id) return true;
  if (viewer.role === "owner") return true;
  if (viewer.role === "manager") {
    if (target.manager_id === viewer.id) return true;
    if (target.role === "member" && target.manager_id === null) return true;
  }
  return false;
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("zh-TW", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("zh-TW", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

interface SupabaseLikeError {
  message?: string;
  code?: string;
  details?: string | null;
  hint?: string | null;
}

/**
 * Extracts a concrete, user-visible error message from Supabase PostgrestError,
 * AuthError, native Error, or unknown thrown values.
 * Note: Supabase PostgrestError is a plain object, NOT `instanceof Error`.
 */
export function formatSupabaseError(err: unknown, fallback: string): string {
  if (!err) return fallback;
  if (typeof err === "string") return err.trim() || fallback;

  if (typeof err === "object") {
    const e = err as SupabaseLikeError;
    const rawMsg = typeof e.message === "string" ? e.message.trim() : "";
    const code = typeof e.code === "string" ? e.code.trim() : "";
    const details = typeof e.details === "string" ? e.details.trim() : "";
    const hint = typeof e.hint === "string" ? e.hint.trim() : "";

    let guidance = "";
    if (code === "PGRST202" || code === "42883") {
      guidance =
        "（資料庫尚未建立或更新 RPC 函式，請至 Supabase SQL Editor 執行 supabase/fix_create_workspace.sql）";
    } else if (code === "42P01") {
      guidance =
        "（資料庫資料表尚未建立，請先至 Supabase SQL Editor 執行 supabase/schema.sql）";
    } else if (code === "42501") {
      guidance =
        "（RLS 或函式執行權限不足，請至 Supabase SQL Editor 執行 supabase/fix_create_workspace.sql）";
    } else if (code === "23503") {
      guidance =
        "（外鍵關聯錯誤：使用者個人資料尚未同步至 public.profiles，請重新整理或執行修正 SQL）";
    }

    const parts: string[] = [];
    if (rawMsg) parts.push(rawMsg);
    if (code) parts.push(`[錯誤代碼: ${code}]`);
    if (details && details !== rawMsg) parts.push(`細節: ${details}`);
    if (hint) parts.push(`提示: ${hint}`);
    if (guidance) parts.push(guidance);

    if (parts.length > 0) {
      return parts.join(" ");
    }
  }

  return fallback;
}
