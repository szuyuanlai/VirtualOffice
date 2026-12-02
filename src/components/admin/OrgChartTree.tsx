"use client";

import { useMemo } from "react";
import { formatRoleLabel } from "@/lib/format";
import { UserAvatar } from "@/components/common/UserAvatar";
import type { MemberRole, WorkspaceMember } from "@/types/database";
import { Crown, GitBranch, Shield, User } from "lucide-react";

interface OrgChartTreeProps {
  activeMembers: WorkspaceMember[];
  busyId: string | null;
  onChangeManager: (
    member: WorkspaceMember,
    newManagerId: string | null
  ) => Promise<void>;
}

/**
 * Computes all descendant member IDs of `rootId` (BFS with visited guard)
 * to prevent self-assignment or circular reporting chains in the Org Chart UI.
 */
export function getDescendantIds(
  rootId: string,
  members: WorkspaceMember[]
): Set<string> {
  const childrenByManager = new Map<string, string[]>();
  members.forEach((m) => {
    if (m.manager_id) {
      const list = childrenByManager.get(m.manager_id) ?? [];
      list.push(m.id);
      childrenByManager.set(m.manager_id, list);
    }
  });

  const descendants = new Set<string>();
  const queue = [...(childrenByManager.get(rootId) ?? [])];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (descendants.has(cur) || cur === rootId) continue;
    descendants.add(cur);
    const kids = childrenByManager.get(cur);
    if (kids) queue.push(...kids);
  }
  return descendants;
}

function RolePill({ role }: { role: MemberRole }) {
  if (role === "owner") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
        <Crown className="h-3 w-3" />
        {formatRoleLabel(role)}
      </span>
    );
  }
  if (role === "manager") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-300">
        <Shield className="h-3 w-3" />
        {formatRoleLabel(role)}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
      <User className="h-3 w-3" />
      {formatRoleLabel(role)}
    </span>
  );
}

function OrgNodeBranch({
  member,
  childrenMap,
  activeMembers,
  busyId,
  visited,
  onChangeManager,
}: {
  member: WorkspaceMember;
  childrenMap: Map<string, WorkspaceMember[]>;
  activeMembers: WorkspaceMember[];
  busyId: string | null;
  visited: Set<string>;
  onChangeManager: (
    member: WorkspaceMember,
    newManagerId: string | null
  ) => Promise<void>;
}) {
  const kids = (childrenMap.get(member.id) ?? []).filter(
    (k) => !visited.has(k.id)
  );
  const nextVisited = new Set(visited);
  nextVisited.add(member.id);

  const descendants = useMemo(
    () => getDescendantIds(member.id, activeMembers),
    [activeMembers, member.id]
  );

  // Eligible direct managers: any active member who is NOT self and NOT a descendant
  const eligibleManagers = useMemo(
    () =>
      activeMembers.filter(
        (cand) => cand.id !== member.id && !descendants.has(cand.id)
      ),
    [activeMembers, descendants, member.id]
  );

  const borderAccent =
    member.role === "owner"
      ? "border-amber-500/45 bg-amber-500/5"
      : member.role === "manager"
      ? "border-cyan-500/40 bg-cyan-500/5"
      : "border-slate-700/90 bg-slate-950/80";

  return (
    <li className="relative flex flex-col items-center">
      {/* Org Node Card */}
      <div
        className={`w-60 rounded-2xl border p-3.5 shadow-lg transition ${borderAccent}`}
      >
        <div className="flex items-center gap-2.5">
          <UserAvatar
            name={member.display_name}
            avatarUrl={member.profiles?.avatar_url}
            avatarColor={member.profiles?.avatar_color}
            sizeClass="h-10 w-10"
            textClass="text-xs"
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-bold text-white">
              {member.display_name}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1">
              <RolePill role={member.role} />
              {member.role !== "owner" && (
                <span className="truncate rounded-md bg-teal-500/15 px-1.5 py-0.5 text-[10px] font-medium text-teal-300">
                  {member.department?.trim() || "綜合部"}
                </span>
              )}
              {member.job_title?.trim() && (
                <span className="truncate rounded-md bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-medium text-indigo-200">
                  {member.job_title}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="mt-2.5 flex items-center justify-between text-[10px] text-slate-400">
          <span>座位：{member.seat_id || "流動工位"}</span>
          <span>直屬下屬：{kids.length} 人</span>
        </div>

        {/* Inline Direct Manager Selector with Cycle Guard */}
        <div className="mt-2.5 border-t border-slate-800/80 pt-2.5">
          {member.role === "owner" ? (
            <div className="text-[11px] font-medium text-amber-300/90">
              最高頂層節點（公司老闆）
            </div>
          ) : (
            <label className="block">
              <span className="mb-1 block text-[10px] text-slate-400">
                直屬主管（防循環檢核）
              </span>
              <select
                disabled={busyId === member.id}
                value={member.manager_id || ""}
                onChange={(e) =>
                  void onChangeManager(member, e.target.value || null)
                }
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-white focus:border-indigo-500 focus:outline-none disabled:opacity-50"
              >
                <option value="">直屬於公司頂層（未指定主管）</option>
                {eligibleManagers.map((cand) => (
                  <option key={cand.id} value={cand.id}>
                    {cand.display_name}（
                    {cand.job_title?.trim() || formatRoleLabel(cand.role)}）
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>

      {/* Recursive Subtree with Visual Connector Lines */}
      {kids.length > 0 && (
        <div className="flex flex-col items-center">
          <div className="h-6 w-px bg-slate-700" />
          <ul className="relative flex flex-wrap justify-center gap-6 pt-5 before:absolute before:top-0 before:right-12 before:left-12 before:h-px before:bg-slate-700">
            {kids.map((child) => (
              <div key={child.id} className="relative flex flex-col items-center">
                <div className="absolute -top-5 h-5 w-px bg-slate-700" />
                <OrgNodeBranch
                  member={child}
                  childrenMap={childrenMap}
                  activeMembers={activeMembers}
                  busyId={busyId}
                  visited={nextVisited}
                  onChangeManager={onChangeManager}
                />
              </div>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

export function OrgChartTree({
  activeMembers,
  busyId,
  onChangeManager,
}: OrgChartTreeProps) {
  const { roots, childrenMap } = useMemo(() => {
    const idSet = new Set(activeMembers.map((m) => m.id));
    const map = new Map<string, WorkspaceMember[]>();

    // Determine primary owner so unassigned non-owners visually attach cleanly under Owner if desired,
    // OR keep explicit manager_id hierarchy with Owners at top!
    const owners = activeMembers.filter((m) => m.role === "owner");
    const primaryOwnerId = owners[0]?.id ?? null;

    const rootNodes: WorkspaceMember[] = [];

    activeMembers.forEach((m) => {
      if (m.role === "owner") {
        rootNodes.push(m);
        return;
      }

      const validManagerId =
        m.manager_id && idSet.has(m.manager_id) && m.manager_id !== m.id
          ? m.manager_id
          : null;

      const parentId = validManagerId ?? primaryOwnerId;
      if (parentId && parentId !== m.id) {
        const list = map.get(parentId) ?? [];
        list.push(m);
        map.set(parentId, list);
      } else {
        rootNodes.push(m);
      }
    });

    // Sort children: managers before members, then alphabetically
    map.forEach((list, key) => {
      list.sort((a, b) => {
        const order = { owner: 0, manager: 1, member: 2 };
        if (order[a.role] !== order[b.role]) return order[a.role] - order[b.role];
        return a.display_name.localeCompare(b.display_name, "zh-Hant");
      });
      map.set(key, list);
    });

    return { roots: rootNodes, childrenMap: map };
  }, [activeMembers]);

  return (
    <section className="rounded-3xl border border-slate-800 bg-slate-900/60 p-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-white">
            <GitBranch className="h-5 w-5 text-indigo-400" />
            組織從屬關係樹（Org Chart）
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            以老闆為頂層節點展開各部門主管與轄下同仁。可直接在節點卡片變更直屬主管，系統自動攔截自己指定自己或循環依賴。
          </p>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-slate-400">
          <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 px-2 py-1 text-amber-300">
            <Crown className="h-3 w-3" /> 老闆
          </span>
          <span className="inline-flex items-center gap-1 rounded-lg bg-cyan-500/15 px-2 py-1 text-cyan-300">
            <Shield className="h-3 w-3" /> 主管
          </span>
          <span className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-slate-300">
            <User className="h-3 w-3" /> 員工
          </span>
        </div>
      </div>

      {roots.length === 0 ? (
        <p className="py-12 text-center text-sm text-slate-500">
          尚無在職組織成員
        </p>
      ) : (
        <div className="overflow-x-auto pb-4">
          <ul className="flex min-w-max justify-center gap-10 px-4">
            {roots.map((root) => (
              <OrgNodeBranch
                key={root.id}
                member={root}
                childrenMap={childrenMap}
                activeMembers={activeMembers}
                busyId={busyId}
                visited={new Set()}
                onChangeManager={onChangeManager}
              />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
