"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import {
  buildDepartmentSeatRanges,
  normalizeDepartmentsConfig,
} from "@/lib/office-layout";
import {
  BANNER_BG_STYLE_OPTIONS,
  BANNER_COLOR_SWATCHES,
  BANNER_FONT_OPTIONS,
  DESK_THEME_OPTIONS,
  FLOOR_STYLE_OPTIONS,
  normalizeBannerStyle,
  WALL_COLOR_OPTIONS,
} from "@/lib/office-theme";
import {
  formatDateTime,
  formatMemberDisplayName,
  formatRoleLabel,
  formatSupabaseError,
} from "@/lib/format";
import { UserAvatar } from "@/components/common/UserAvatar";
import { getDescendantIds, OrgChartTree } from "./OrgChartTree";
import type {
  BannerBgStyle,
  BannerFontStyle,
  BannerStyle,
  DepartmentConfig,
  DeskTheme,
  FloorStyle,
  LeftScreenType,
  MemberRole,
  SeatId,
  WallColor,
  Workspace,
  WorkspaceMember,
} from "@/types/database";
import {
  ArrowLeft,
  ArrowLeftRight,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Coffee,
  Copy,
  Crown,
  Eye,
  EyeOff,
  Film,
  GitBranch,
  Image as ImageIcon,
  KeyRound,
  LayoutGrid,
  Loader2,
  MonitorPlay,
  Palette,
  PenLine,
  Plus,
  RefreshCw,
  Save,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type,
  Upload,
  UserCheck,
  UserMinus,
  Users,
  XCircle,
} from "lucide-react";

const DEPARTMENT_PRESETS = [
  "綜合部",
  "研發部",
  "設計部",
  "產品部",
  "行銷部",
  "業務部",
  "營運部",
  "財務行政部",
];

interface AdminDashboardProps {
  workspace: Workspace;
  currentMember: WorkspaceMember;
  initialMembers: WorkspaceMember[];
  initialJoinPassword: string;
}

export function AdminDashboard({
  workspace,
  currentMember,
  initialMembers,
  initialJoinPassword,
}: AdminDashboardProps) {
  const [activeTab, setActiveTab] = useState<"members" | "org" | "wall">(
    "members"
  );
  const [members, setMembers] = useState<WorkspaceMember[]>(initialMembers);
  const [joinPassword, setJoinPassword] = useState(initialJoinPassword);
  const [showPassword, setShowPassword] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [resettingPw, setResettingPw] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [swapSourceMemberId, setSwapSourceMemberId] = useState<string | null>(
    null
  );
  const [confirmRemoveTarget, setConfirmRemoveTarget] =
    useState<WorkspaceMember | null>(null);

  // Dynamic Department-Based Desk Scaling state (1 Column = 1 Department)
  const initialDepts = useMemo(
    () =>
      normalizeDepartmentsConfig(
        workspace.departments_config,
        workspace.max_capacity ?? workspace.max_seats ?? 6
      ),
    [workspace.departments_config, workspace.max_capacity, workspace.max_seats]
  );
  const [savedDepts, setSavedDepts] = useState<DepartmentConfig[]>(initialDepts);
  const [deptDrafts, setDeptDrafts] = useState<DepartmentConfig[]>(initialDepts);
  const [savingDepts, setSavingDepts] = useState(false);

  // Editable custom job_title & department drafts keyed by member.id
  const [jobTitleDrafts, setJobTitleDrafts] = useState<Record<string, string>>(
    () => {
      const initial: Record<string, string> = {};
      initialMembers.forEach((m) => {
        initial[m.id] = m.job_title ?? "";
      });
      return initial;
    }
  );
  const [departmentDrafts, setDepartmentDrafts] = useState<
    Record<string, string>
  >(() => {
    const initial: Record<string, string> = {};
    initialMembers.forEach((m) => {
      initial[m.id] = m.department?.trim() || initialDepts[0]?.name || "綜合部";
    });
    return initial;
  });

  // North Wall Poster, Whiteboard, Company Signboard, West Multimedia Screen & 3D Space Decor state
  const [posterUrl, setPosterUrl] = useState<string>(
    workspace.poster_url ?? ""
  );
  const [uploadingPoster, setUploadingPoster] = useState(false);
  const [whiteboardText, setWhiteboardText] = useState<string>(
    workspace.whiteboard_text ?? ""
  );
  const [savingWhiteboard, setSavingWhiteboard] = useState(false);

  // North-Wall Top Company Name Signboard
  const [bannerText, setBannerText] = useState<string>(
    workspace.banner_text?.trim() || workspace.name
  );
  const [bannerStyle, setBannerStyle] = useState<BannerStyle>(() =>
    normalizeBannerStyle(workspace.banner_style)
  );
  const [savingBanner, setSavingBanner] = useState(false);

  // West-Wall 16:9 Large Multimedia Screen (Image / Video)
  const [leftScreenUrl, setLeftScreenUrl] = useState<string>(
    workspace.left_screen_url ?? ""
  );
  const [leftScreenType, setLeftScreenType] = useState<LeftScreenType>(
    workspace.left_screen_type ?? null
  );
  const [uploadingLeftScreen, setUploadingLeftScreen] = useState(false);

  const [floorStyle, setFloorStyle] = useState<FloorStyle>(
    workspace.floor_style ?? "light_tile"
  );
  const [wallColor, setWallColor] = useState<WallColor>(
    workspace.wall_color ?? "pure_white"
  );
  const [deskTheme, setDeskTheme] = useState<DeskTheme>(
    workspace.desk_theme ?? "natural_oak"
  );
  const [welcomeBanner, setWelcomeBanner] = useState<string>(
    workspace.welcome_banner ?? ""
  );
  const [savingDecor, setSavingDecor] = useState(false);

  const [banner, setBanner] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const supabase = useMemo(() => createClient(), []);

  const flashBanner = useCallback(
    (type: "success" | "error", text: string) => {
      setBanner({ type, text });
      setTimeout(() => {
        setBanner((prev) => (prev?.text === text ? null : prev));
      }, 4500);
    },
    []
  );

  const reloadMembers = useCallback(async () => {
    const { data, error } = await supabase
      .from("workspace_members")
      .select("*, profiles(*)")
      .eq("workspace_id", workspace.id)
      .order("joined_at", { ascending: true });
    if (!error && data) {
      const list = data as WorkspaceMember[];
      setMembers(list);
      setJobTitleDrafts((prev) => {
        const next = { ...prev };
        list.forEach((m) => {
          if (next[m.id] === undefined) {
            next[m.id] = m.job_title ?? "";
          }
        });
        return next;
      });
      setDepartmentDrafts((prev) => {
        const next = { ...prev };
        list.forEach((m) => {
          if (next[m.id] === undefined) {
            next[m.id] = m.department?.trim() || "綜合部";
          }
        });
        return next;
      });
    }
  }, [supabase, workspace.id]);

  // Live Realtime updates on workspace_members & workspaces (max_capacity)
  useEffect(() => {
    const channel = supabase
      .channel(`admin-members-${workspace.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "workspace_members",
          filter: `workspace_id=eq.${workspace.id}`,
        },
        () => {
          void reloadMembers();
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "workspaces",
          filter: `id=eq.${workspace.id}`,
        },
        (payload) => {
          const nextWs = payload.new as Partial<Workspace> | undefined;
          if (nextWs?.departments_config) {
            const norm = normalizeDepartmentsConfig(
              nextWs.departments_config,
              nextWs.max_capacity ?? nextWs.max_seats ?? 6
            );
            setSavedDepts(norm);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [reloadMembers, supabase, workspace.id]);

  const {
    totalCapacity: workspaceCapacity,
    ranges: departmentRanges,
    seatToDept,
  } = useMemo(() => buildDepartmentSeatRanges(savedDepts), [savedDepts]);

  const draftSeatPreview = useMemo(
    () => buildDepartmentSeatRanges(deptDrafts),
    [deptDrafts]
  );

  const pendingMembers = useMemo(
    () => members.filter((m) => m.status === "pending"),
    [members]
  );
  const activeMembers = useMemo(
    () => members.filter((m) => m.status === "active"),
    [members]
  );
  const removedMembers = useMemo(
    () => members.filter((m) => m.status === "removed"),
    [members]
  );

  // Owners have their own Private Suite and never occupy Lounge or department seats
  const loungeMembers = useMemo(
    () => activeMembers.filter((m) => m.role !== "owner" && !m.seat_id),
    [activeMembers]
  );

  const seatOccupantMap = useMemo(() => {
    const map = new Map<SeatId, WorkspaceMember>();
    activeMembers.forEach((m) => {
      if (m.seat_id) map.set(m.seat_id, m);
    });
    return map;
  }, [activeMembers]);

  async function copyText(text: string, key: string) {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  }

  async function handleResetPassword() {
    setResettingPw(true);
    try {
      const { data, error } = await supabase.rpc(
        "reset_workspace_join_password",
        {
          p_workspace_id: workspace.id,
        }
      );
      if (error) throw error;
      setJoinPassword(String(data));
      setShowPassword(true);
      flashBanner("success", "已成功重設公司加入密碼！舊密碼立即失效。");
    } catch (err) {
      flashBanner("error", formatSupabaseError(err, "重設密碼失敗"));
    } finally {
      setResettingPw(false);
    }
  }

  async function handleApprove(member: WorkspaceMember) {
    setBusyId(member.id);
    try {
      const { error } = await supabase.rpc("approve_member", {
        p_member_id: member.id,
      });
      if (error) throw error;
      await reloadMembers();
      flashBanner(
        "success",
        `已核准「${member.display_name}」加入，預設進入共享流動工位區（Lounge）。`
      );
    } catch (err) {
      flashBanner("error", formatSupabaseError(err, "審核失敗"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleReject(member: WorkspaceMember) {
    setBusyId(member.id);
    try {
      const { error } = await supabase.rpc("reject_pending_member", {
        p_member_id: member.id,
      });
      if (error) throw error;
      await reloadMembers();
      flashBanner("success", `已拒絕「${member.display_name}」的加入申請。`);
    } catch (err) {
      flashBanner("error", formatSupabaseError(err, "操作失敗"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleAssignOrSwapSeat(
    memberId: string,
    targetSeat: SeatId | null,
    targetDepartment?: string | null
  ) {
    setBusyId(memberId);
    try {
      const resolvedDept =
        targetDepartment ?? (targetSeat ? seatToDept.get(targetSeat)?.name ?? null : null);
      const { data, error } = await supabase.rpc("assign_or_swap_seat", {
        p_member_id: memberId,
        p_target_seat_id: targetSeat,
        p_target_department: resolvedDept,
      });
      if (error) throw error;
      await reloadMembers();
      const res = data as { action?: string } | null;
      if (res?.action === "swapped") {
        flashBanner(
          "success",
          `已完成座位對調（目標：${targetSeat}${resolvedDept ? ` · ${resolvedDept}` : ""}）！`
        );
      } else if (res?.action === "moved_to_lounge") {
        flashBanner("success", "已將該員工移至共享流動工位區（Lounge）。");
      } else {
        flashBanner(
          "success",
          `已指派座位 ${targetSeat}${resolvedDept ? `（${resolvedDept}）` : ""}！`
        );
      }
      setSwapSourceMemberId(null);
    } catch (err) {
      flashBanner("error", formatSupabaseError(err, "座位指派失敗"));
    } finally {
      setBusyId(null);
    }
  }

  function handleDepartmentCountChange(nextCount: number) {
    const clamped = Math.max(1, Math.min(12, Math.floor(nextCount || 1)));
    setDeptDrafts((prev) => {
      if (clamped === prev.length) return prev;
      if (clamped < prev.length) {
        return prev.slice(0, clamped);
      }
      const next = [...prev];
      const existingNames = new Set(prev.map((d) => d.name));
      for (let i = prev.length; i < clamped; i += 1) {
        const preset =
          DEPARTMENT_PRESETS.find((n) => !existingNames.has(n)) ??
          `部門 ${i + 1}`;
        existingNames.add(preset);
        next.push({
          id: `dept-${Date.now()}-${i + 1}`,
          name: preset,
          desk_count: 4,
        });
      }
      return next;
    });
  }

  async function handleSaveDepartmentsConfig() {
    if (deptDrafts.length === 0) return;
    const totalDesks = deptDrafts.reduce(
      (sum, d) => sum + Math.max(1, Math.min(50, d.desk_count)),
      0
    );
    if (totalDesks > 100) {
      flashBanner("error", "所有部門辦公桌總數不可超過 100 席，請調降桌數後重試。");
      return;
    }

    setSavingDepts(true);
    try {
      const cleanDepts: DepartmentConfig[] = deptDrafts.map((d, idx) => ({
        id: d.id || `dept-${idx + 1}`,
        name: d.name.trim() || `部門 ${idx + 1}`,
        desk_count: Math.max(1, Math.min(50, Math.floor(d.desk_count || 1))),
      }));

      // Build rename mapping (oldName -> newName) matched by stable department id
      const renamedMap: Record<string, string> = {};
      savedDepts.forEach((oldDept) => {
        const match = cleanDepts.find((c) => c.id === oldDept.id);
        if (match && match.name !== oldDept.name) {
          renamedMap[oldDept.name] = match.name;
        }
      });

      const { data, error } = await supabase.rpc(
        "update_workspace_departments_config",
        {
          p_workspace_id: workspace.id,
          p_departments: cleanDepts,
          p_renamed_map: renamedMap,
        }
      );
      if (error) throw error;

      const res = data as {
        total_capacity?: number;
        departments_config?: DepartmentConfig[];
        reassigned_count?: number;
        moved_to_lounge_count?: number;
      } | null;

      const appliedDepts = normalizeDepartmentsConfig(
        res?.departments_config ?? cleanDepts,
        res?.total_capacity ?? totalDesks
      );
      setSavedDepts(appliedDepts);
      setDeptDrafts(appliedDepts);
      await reloadMembers();

      const reassigned = res?.reassigned_count ?? 0;
      const movedLounge = res?.moved_to_lounge_count ?? 0;
      const totalApplied = res?.total_capacity ?? totalDesks;
      if (reassigned > 0 || movedLounge > 0) {
        const parts: string[] = [];
        if (reassigned > 0) parts.push(`部門內自動補位 ${reassigned} 人`);
        if (movedLounge > 0)
          parts.push(`超出部門桌數移入流動工位區 ${movedLounge} 人`);
        flashBanner(
          "success",
          `已套用 ${appliedDepts.length} 個部門、總計 ${totalApplied} 席辦公桌（自動調度：${parts.join("、")}），3D 大廳即時重繪完成！`
        );
      } else {
        flashBanner(
          "success",
          `已套用 ${appliedDepts.length} 個部門、總計 ${totalApplied} 席辦公桌（老闆獨立辦公室另計），3D 辦公室已即時同步！`
        );
      }
    } catch (err) {
      flashBanner(
        "error",
        formatSupabaseError(
          err,
          "套用部門規模失敗，請確認已執行 supabase/update_office_v5.sql"
        )
      );
    } finally {
      setSavingDepts(false);
    }
  }

  async function handleOrgProfileChange(
    member: WorkspaceMember,
    newRole: MemberRole,
    newManagerId: string | null,
    newJobTitle?: string,
    newDepartment?: string
  ) {
    setBusyId(member.id);
    try {
      const resolvedDept =
        (newDepartment !== undefined
          ? newDepartment
          : member.department ?? "綜合部"
        ).trim() || "綜合部";
      const resolvedTitle =
        newJobTitle !== undefined ? newJobTitle.trim() : member.job_title ?? "";

      const { error } = await supabase.rpc("update_member_org_profile", {
        p_member_id: member.id,
        p_role: newRole,
        p_manager_id: newRole === "owner" ? null : newManagerId,
        p_job_title: resolvedTitle,
        p_department: resolvedDept,
      });
      if (error) throw error;
      await reloadMembers();
      if (newJobTitle !== undefined) {
        setJobTitleDrafts((prev) => ({
          ...prev,
          [member.id]: resolvedTitle,
        }));
      }
      if (newDepartment !== undefined) {
        setDepartmentDrafts((prev) => ({
          ...prev,
          [member.id]: resolvedDept,
        }));
      }
      flashBanner(
        "success",
        `已更新「${member.display_name}」的部門、職稱、職位與從屬關係。`
      );
    } catch (err) {
      flashBanner("error", formatSupabaseError(err, "更新組織設定失敗"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleUploadPoster(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      flashBanner("error", "請選擇圖片檔案（PNG / JPG / WebP）作為公司海報");
      e.target.value = "";
      return;
    }

    setUploadingPoster(true);
    try {
      const ext = file.name.split(".").pop()?.toLowerCase() || "png";
      const storagePath = `${workspace.id}/poster-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from("workspace-assets")
        .upload(storagePath, file, {
          contentType: file.type,
          upsert: true,
        });
      if (upErr) throw upErr;

      const { data: pubData } = supabase.storage
        .from("workspace-assets")
        .getPublicUrl(storagePath);

      const nextUrl = pubData.publicUrl;
      const { error: wsErr } = await supabase
        .from("workspaces")
        .update({ poster_url: nextUrl })
        .eq("id", workspace.id);
      if (wsErr) throw wsErr;

      setPosterUrl(nextUrl);
      flashBanner(
        "success",
        "公司海報已上傳並即時同步至 3D 辦公室正前方主牆面！"
      );
    } catch (err) {
      flashBanner("error", formatSupabaseError(err, "上傳海報圖片失敗"));
    } finally {
      setUploadingPoster(false);
      e.target.value = "";
    }
  }

  async function handleClearPoster() {
    setUploadingPoster(true);
    try {
      const { error } = await supabase
        .from("workspaces")
        .update({ poster_url: null })
        .eq("id", workspace.id);
      if (error) throw error;
      setPosterUrl("");
      flashBanner("success", "已恢復為預設公司歡迎視覺海報。");
    } catch (err) {
      flashBanner("error", formatSupabaseError(err, "移除海報失敗"));
    } finally {
      setUploadingPoster(false);
    }
  }

  async function handleSaveDecor(e: React.FormEvent) {
    e.preventDefault();
    setSavingDecor(true);
    try {
      const { error } = await supabase
        .from("workspaces")
        .update({
          floor_style: floorStyle,
          wall_color: wallColor,
          desk_theme: deskTheme,
          welcome_banner: welcomeBanner.trim(),
        })
        .eq("id", workspace.id);
      if (error) throw error;
      flashBanner(
        "success",
        "空間裝潢（地板材質、牆面色調、桌風與迎賓標語）已儲存並即時同步至全體 3D 辦公室！"
      );
    } catch (err) {
      flashBanner(
        "error",
        formatSupabaseError(
          err,
          "儲存空間裝潢失敗，請確認已執行 supabase/update_office_v4.sql"
        )
      );
    } finally {
      setSavingDecor(false);
    }
  }

  async function handleSaveBanner(e: React.FormEvent) {
    e.preventDefault();
    setSavingBanner(true);
    try {
      const nextText = bannerText.trim() || workspace.name;
      const { error } = await supabase
        .from("workspaces")
        .update({
          banner_text: nextText,
          banner_style: bannerStyle,
        })
        .eq("id", workspace.id);
      if (error) throw error;
      setBannerText(nextText);
      flashBanner(
        "success",
        "大廳北側上方公司名稱招牌已更新並即時同步至 3D 空間！"
      );
    } catch (err) {
      flashBanner(
        "error",
        formatSupabaseError(
          err,
          "儲存公司招牌失敗，請確認已執行 supabase/update_office_v5.sql"
        )
      );
    } finally {
      setSavingBanner(false);
    }
  }

  async function handleUploadLeftScreen(
    e: React.ChangeEvent<HTMLInputElement>,
    expectedType: "image" | "video"
  ) {
    const file = e.target.files?.[0];
    if (!file) return;

    const isVideo =
      file.type === "video/mp4" ||
      file.type === "video/webm" ||
      file.type.startsWith("video/");
    const isImage = file.type.startsWith("image/");

    if (expectedType === "video" && !isVideo) {
      flashBanner("error", "請選擇 MP4 或 WebM 格式的影片檔案");
      e.target.value = "";
      return;
    }
    if (expectedType === "image" && !isImage) {
      flashBanner("error", "請選擇 PNG / JPG / WebP 圖片檔案");
      e.target.value = "";
      return;
    }

    setUploadingLeftScreen(true);
    try {
      const ext =
        file.name.split(".").pop()?.toLowerCase() ||
        (expectedType === "video" ? "mp4" : "png");
      const storagePath = `${workspace.id}/left-screen-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from("workspace-assets")
        .upload(storagePath, file, {
          contentType: file.type,
          upsert: true,
        });
      if (upErr) throw upErr;

      const { data: pub } = supabase.storage
        .from("workspace-assets")
        .getPublicUrl(storagePath);

      const nextUrl = pub.publicUrl;
      const { error: wsErr } = await supabase
        .from("workspaces")
        .update({
          left_screen_url: nextUrl,
          left_screen_type: expectedType,
        })
        .eq("id", workspace.id);
      if (wsErr) throw wsErr;

      setLeftScreenUrl(nextUrl);
      setLeftScreenType(expectedType);
      flashBanner(
        "success",
        expectedType === "video"
          ? "影片已上傳至左側 16:9 大布幕，所有在線成員的 3D 辦公室將立即循環播放！"
          : "圖片已上傳至左側 16:9 大布幕並即時同步至 3D 辦公室！"
      );
    } catch (err) {
      flashBanner(
        "error",
        formatSupabaseError(
          err,
          "上傳大布幕媒體失敗，請確認已執行 supabase/update_office_v5.sql（支援圖片與 MP4/WebM）"
        )
      );
    } finally {
      setUploadingLeftScreen(false);
      e.target.value = "";
    }
  }

  async function handleClearLeftScreen() {
    setUploadingLeftScreen(true);
    try {
      const { error } = await supabase
        .from("workspaces")
        .update({ left_screen_url: null, left_screen_type: null })
        .eq("id", workspace.id);
      if (error) throw error;
      setLeftScreenUrl("");
      setLeftScreenType(null);
      flashBanner("success", "已清除左側牆面大布幕內容並恢復待機畫面。");
    } catch (err) {
      flashBanner("error", formatSupabaseError(err, "清除大布幕失敗"));
    } finally {
      setUploadingLeftScreen(false);
    }
  }

  async function handleSaveWhiteboard(e: React.FormEvent) {
    e.preventDefault();
    setSavingWhiteboard(true);
    try {
      const { error } = await supabase
        .from("workspaces")
        .update({ whiteboard_text: whiteboardText })
        .eq("id", workspace.id);
      if (error) throw error;
      flashBanner(
        "success",
        "白板公告已更新，全體在線成員的 3D 辦公室白板將即時刷新！"
      );
    } catch (err) {
      flashBanner("error", formatSupabaseError(err, "儲存白板公告失敗"));
    } finally {
      setSavingWhiteboard(false);
    }
  }

  async function handleConfirmSoftOffboard() {
    if (!confirmRemoveTarget) return;
    const target = confirmRemoveTarget;
    setBusyId(target.id);
    try {
      const { error } = await supabase.rpc("soft_offboard_member", {
        p_member_id: target.id,
      });
      if (error) throw error;

      const ctrlChannel = supabase.channel(`workspace:${workspace.id}:control`);
      await ctrlChannel.subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          await ctrlChannel.send({
            type: "broadcast",
            event: "force_disconnect",
            payload: {
              memberId: target.id,
              userId: target.user_id,
              reason: "soft_offboard",
            },
          });
          setTimeout(() => {
            supabase.removeChannel(ctrlChannel);
          }, 500);
        }
      });

      await reloadMembers();
      setConfirmRemoveTarget(null);
      flashBanner(
        "success",
        `已為「${target.display_name}」完成軟離職：座位已釋出並強制中斷即時連線，歷史訊息保留為「${target.display_name}（已離職）」。`
      );
    } catch (err) {
      flashBanner("error", formatSupabaseError(err, "軟離職失敗"));
    } finally {
      setBusyId(null);
    }
  }

  const swapSourceMember = useMemo(
    () => activeMembers.find((m) => m.id === swapSourceMemberId) ?? null,
    [activeMembers, swapSourceMemberId]
  );

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top Navigation */}
      <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href={`/office?workspaceId=${workspace.id}`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-300 transition hover:border-indigo-500/40 hover:text-white"
            >
              <ArrowLeft className="h-4 w-4" />
              返回 3D 辦公室
            </Link>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs font-medium text-slate-400 transition hover:border-slate-700 hover:text-white"
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              切換辦公室
            </Link>
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
                <Crown className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-base font-bold text-white">
                  老闆管理後台 — {workspace.name}
                </h1>
                <p className="text-xs text-slate-400">
                  成員審核、職稱與組織關係樹、動態座位、3D 主牆面海報與公告白板
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-2xl border border-slate-800 bg-slate-900/90 p-1 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab("members")}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-semibold transition ${
                activeTab === "members"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              員工與座位 ({activeMembers.length})
              {pendingMembers.length > 0 && (
                <span className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-slate-950">
                  {pendingMembers.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("org")}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-semibold transition ${
                activeTab === "org"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <GitBranch className="h-3.5 w-3.5" />
              組織從屬關係樹
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("wall")}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-semibold transition ${
                activeTab === "wall"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Palette className="h-3.5 w-3.5" />
              裝潢與牆面管理
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-8 px-6 py-8">
        {banner && (
          <div
            className={`flex items-center justify-between rounded-2xl border px-4 py-3 text-sm ${
              banner.type === "success"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                : "border-rose-500/30 bg-rose-500/10 text-rose-200"
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs opacity-70 hover:opacity-100"
            >
              關閉
            </button>
          </div>
        )}

        {activeTab === "org" ? (
          <OrgChartTree
            activeMembers={activeMembers}
            busyId={busyId}
            onChangeManager={async (member, newManagerId) => {
              await handleOrgProfileChange(member, member.role, newManagerId);
            }}
          />
        ) : activeTab === "wall" ? (
          /* TAB 3: Office Decor Customization + Wall Poster & Whiteboard Management */
          <div className="space-y-6">
            {/* 3D Office Decor & Theme Studio */}
            <section className="rounded-3xl border border-amber-500/30 bg-slate-900/70 p-6">
              <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="flex items-center gap-2 text-lg font-bold text-white">
                    <Palette className="h-5 w-5 text-amber-400" />
                    3D 空間裝潢客製化（全員 Realtime 即時同步）
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    自訂地板材質、牆面色調、辦公桌風格與大廳迎賓標語，儲存後立即同步套用至全公司成員的 3D 辦公室、會議室與老闆辦公室。
                  </p>
                </div>
              </div>

              <form onSubmit={handleSaveDecor} className="space-y-5">
                <div className="grid gap-5 lg:grid-cols-3">
                  {/* Floor Style */}
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-slate-200">
                      地板材質 (floor_style)
                    </div>
                    <div className="space-y-2">
                      {FLOOR_STYLE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setFloorStyle(opt.id)}
                          className={`flex w-full items-center gap-3 rounded-2xl border p-2.5 text-left transition ${
                            floorStyle === opt.id
                              ? "border-amber-400 bg-amber-500/15 text-white"
                              : "border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700"
                          }`}
                        >
                          <span
                            className="h-9 w-12 shrink-0 rounded-xl border border-white/15"
                            style={{ background: opt.swatch }}
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-bold">{opt.label}</div>
                            <div className="truncate text-[10px] text-slate-400">
                              {opt.desc}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Wall Color */}
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-slate-200">
                      牆面色調 (wall_color)
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {WALL_COLOR_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setWallColor(opt.id)}
                          className={`flex flex-col items-center gap-1.5 rounded-2xl border p-3 text-center transition ${
                            wallColor === opt.id
                              ? "border-amber-400 bg-amber-500/15 text-white"
                              : "border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700"
                          }`}
                        >
                          <span
                            className="h-8 w-8 rounded-full border border-slate-500/40 shadow"
                            style={{ backgroundColor: opt.mainHex }}
                          />
                          <div className="text-xs font-bold">{opt.label}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Desk Theme */}
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-slate-200">
                      辦公桌風格 (desk_theme)
                    </div>
                    <div className="space-y-2">
                      {DESK_THEME_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setDeskTheme(opt.id)}
                          className={`flex w-full items-center gap-3 rounded-2xl border p-2.5 text-left transition ${
                            deskTheme === opt.id
                              ? "border-amber-400 bg-amber-500/15 text-white"
                              : "border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700"
                          }`}
                        >
                          <span
                            className="h-9 w-12 shrink-0 rounded-xl border border-white/15"
                            style={{ backgroundColor: opt.occupiedHex }}
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-bold">{opt.label}</div>
                            <div className="truncate text-[10px] text-slate-400">
                              {opt.desc}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Lobby Welcome Banner + Save */}
                <div className="flex flex-wrap items-end gap-3 pt-1">
                  <div className="min-w-[240px] flex-1">
                    <label className="mb-1.5 block text-xs font-bold text-slate-200">
                      大廳迎賓標語 (welcome_banner)
                    </label>
                    <input
                      type="text"
                      maxLength={60}
                      value={welcomeBanner}
                      onChange={(e) => setWelcomeBanner(e.target.value)}
                      placeholder="例如：星辰數位 · 共創卓越遠端工作文化（將展示於 3D 北側主牆上方）"
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-xs text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={savingDecor}
                    className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-amber-400 disabled:opacity-60"
                  >
                    {savingDecor ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    <span>儲存並即時同步裝潢</span>
                  </button>
                </div>
              </form>
            </section>

            {/* NEW Section: North-Wall Top Customizable Company Signboard */}
            <section className="rounded-3xl border border-indigo-500/30 bg-slate-900/70 p-6">
              <div className="mb-5">
                <h2 className="flex items-center gap-2 text-lg font-bold text-white">
                  <Type className="h-5 w-5 text-indigo-400" />
                  大廳正面公司名稱招牌（懸掛於北側海報與白板正上方）
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  自由設定大廳北牆最上方的公司名稱文字、字體風格、文字顏色與招牌底板樣式，採高解析動態畫布即時繪製。
                </p>
              </div>

              {/* Live Signboard Preview */}
              <div
                className={`mb-5 flex min-h-[96px] items-center justify-center rounded-2xl px-6 py-4 text-center transition ${
                  bannerStyle.bgStyle === "dark_gold"
                    ? "border-2 border-amber-400 bg-gradient-to-r from-slate-950 via-slate-900 to-slate-950 shadow-xl"
                    : bannerStyle.bgStyle === "minimal_white"
                    ? "border-2 border-slate-300 bg-white shadow-lg"
                    : bannerStyle.bgStyle === "neon_glow"
                    ? "border-2 border-cyan-400/80 bg-[#090d1f] shadow-[0_0_25px_rgba(56,189,248,0.3)]"
                    : "border border-dashed border-slate-700 bg-slate-200/90"
                }`}
              >
                <span
                  className="text-2xl font-bold tracking-wide sm:text-3xl"
                  style={{
                    color: bannerStyle.color,
                    fontFamily:
                      BANNER_FONT_OPTIONS.find((f) => f.id === bannerStyle.font)
                        ?.cssFamily ?? "sans-serif",
                    textShadow:
                      bannerStyle.bgStyle === "neon_glow"
                        ? `0 0 14px ${bannerStyle.color}, 0 0 28px ${bannerStyle.color}`
                        : bannerStyle.bgStyle === "none_3d"
                        ? "2px 3px 0 rgba(15,23,42,0.32)"
                        : "none",
                  }}
                >
                  {bannerText.trim() || workspace.name}
                </span>
              </div>

              <form onSubmit={handleSaveBanner} className="space-y-5">
                <div className="grid gap-4 lg:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-slate-200">
                      招牌顯示文字 (banner_text)
                    </label>
                    <input
                      type="text"
                      maxLength={32}
                      value={bannerText}
                      onChange={(e) => setBannerText(e.target.value)}
                      placeholder={workspace.name}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-slate-200">
                      文字顏色
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      {BANNER_COLOR_SWATCHES.map((swatch) => {
                        const selected =
                          bannerStyle.color.toLowerCase() ===
                          swatch.hex.toLowerCase();
                        return (
                          <button
                            key={swatch.hex}
                            type="button"
                            onClick={() =>
                              setBannerStyle((prev) => ({
                                ...prev,
                                color: swatch.hex,
                              }))
                            }
                            title={swatch.label}
                            className={`flex h-9 w-9 items-center justify-center rounded-full border-2 transition ${
                              selected
                                ? "scale-110 border-amber-400 ring-2 ring-amber-400/50"
                                : "border-slate-600 hover:scale-105"
                            }`}
                            style={{ backgroundColor: swatch.hex }}
                          >
                            {selected && (
                              <Check
                                className={`h-4 w-4 ${
                                  swatch.hex === "#ffffff" ||
                                  swatch.hex === "#fbbf24"
                                    ? "text-slate-900"
                                    : "text-white"
                                }`}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="grid gap-4 lg:grid-cols-2">
                  <div>
                    <div className="mb-2 text-xs font-bold text-slate-200">
                      字體風格
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {BANNER_FONT_OPTIONS.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() =>
                            setBannerStyle((prev) => ({
                              ...prev,
                              font: f.id as BannerFontStyle,
                            }))
                          }
                          className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                            bannerStyle.font === f.id
                              ? "border-indigo-400 bg-indigo-500/20 text-white"
                              : "border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700"
                          }`}
                          style={{ fontFamily: f.cssFamily }}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="mb-2 text-xs font-bold text-slate-200">
                      招牌底框風格
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {BANNER_BG_STYLE_OPTIONS.map((bg) => (
                        <button
                          key={bg.id}
                          type="button"
                          onClick={() =>
                            setBannerStyle((prev) => ({
                              ...prev,
                              bgStyle: bg.id as BannerBgStyle,
                              color:
                                bg.id === "minimal_white" &&
                                prev.color === "#ffffff"
                                  ? "#0f172a"
                                  : bg.id !== "minimal_white" &&
                                    bg.id !== "none_3d" &&
                                    prev.color === "#0f172a"
                                  ? "#ffffff"
                                  : prev.color,
                            }))
                          }
                          className={`rounded-xl border px-3 py-2 text-left transition ${
                            bannerStyle.bgStyle === bg.id
                              ? "border-amber-400 bg-amber-500/15 text-white"
                              : "border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700"
                          }`}
                        >
                          <div className="text-xs font-bold">{bg.label}</div>
                          <div className="mt-0.5 truncate text-[10px] text-slate-400">
                            {bg.desc}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingBanner}
                    className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
                  >
                    {savingBanner ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    <span>儲存並即時更新北側公司招牌</span>
                  </button>
                </div>
              </form>
            </section>

            {/* NEW Section: West-Wall Large 16:9 Multimedia Screen (Image or Looping Video) */}
            <section className="rounded-3xl border border-cyan-500/30 bg-slate-900/70 p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="flex items-center gap-2 text-lg font-bold text-white">
                    <MonitorPlay className="h-5 w-5 text-cyan-400" />
                    左側牆面 16:9 大型多媒體布幕（支援圖片或影片播放）
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    上傳公司形象海報圖片或 MP4 / WebM 宣傳影片至西側牆面大布幕。影片將於 3D 大廳自動循環靜音播放，員工點擊 3D 布幕可自由切換聲音。
                  </p>
                </div>
                <span className="rounded-full bg-slate-800 px-3 py-1 text-xs font-semibold text-cyan-300">
                  目前模式：
                  {leftScreenUrl && leftScreenType === "video"
                    ? "影片循環播放中"
                    : leftScreenUrl && leftScreenType === "image"
                    ? "圖片滿版展示中"
                    : "預設待機畫面"}
                </span>
              </div>

              <div className="mb-4 flex aspect-video max-h-[340px] w-full items-center justify-center overflow-hidden rounded-2xl border border-slate-700 bg-slate-950">
                {leftScreenUrl && leftScreenType === "video" ? (
                  <video
                    key={leftScreenUrl}
                    src={leftScreenUrl}
                    controls
                    loop
                    muted
                    playsInline
                    crossOrigin="anonymous"
                    className="h-full w-full object-contain"
                  />
                ) : leftScreenUrl && leftScreenType === "image" ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={leftScreenUrl}
                    alt="左側牆面多媒體布幕預覽"
                    crossOrigin="anonymous"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="p-6 text-center">
                    <MonitorPlay className="mx-auto mb-2 h-10 w-10 text-slate-600" />
                    <p className="text-xs text-slate-400">
                      尚未上傳左側大布幕媒體，3D 大廳西側牆面目前顯示預設待機畫面
                    </p>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-indigo-500">
                  {uploadingLeftScreen ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ImageIcon className="h-4 w-4" />
                  )}
                  <span>上傳展示圖片 (image/*)</span>
                  <input
                    type="file"
                    accept="image/*"
                    disabled={uploadingLeftScreen}
                    onChange={(e) => void handleUploadLeftScreen(e, "image")}
                    className="hidden"
                  />
                </label>

                <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-cyan-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-cyan-500">
                  {uploadingLeftScreen ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Film className="h-4 w-4" />
                  )}
                  <span>上傳宣傳影片 (MP4 / WebM)</span>
                  <input
                    type="file"
                    accept="video/mp4,video/webm"
                    disabled={uploadingLeftScreen}
                    onChange={(e) => void handleUploadLeftScreen(e, "video")}
                    className="hidden"
                  />
                </label>

                {leftScreenUrl && (
                  <button
                    type="button"
                    disabled={uploadingLeftScreen}
                    onClick={() => void handleClearLeftScreen()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    一鍵清除布幕
                  </button>
                )}
              </div>
            </section>

            <div className="grid gap-6 lg:grid-cols-2">
            {/* Left: Company Poster / Logo Frame Upload */}
            <section className="flex flex-col rounded-3xl border border-slate-800 bg-slate-900/60 p-6">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="flex items-center gap-2 text-lg font-bold text-white">
                    <ImageIcon className="h-5 w-5 text-indigo-400" />
                    左牆面：公司海報／Logo 展示框
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    建議比例 16:8 或 16:9 橫式高解析圖片，上傳後會自動貼合於 3D 辦公室北側主牆左半邊。
                  </p>
                </div>
              </div>

              <div className="relative mb-4 flex aspect-[16/8.5] w-full items-center justify-center overflow-hidden rounded-2xl border border-slate-700 bg-slate-950">
                {posterUrl ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={posterUrl}
                    alt="公司海報預覽"
                    crossOrigin="anonymous"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="p-6 text-center">
                    <ImageIcon className="mx-auto mb-2 h-10 w-10 text-slate-600" />
                    <p className="text-xs font-medium text-slate-400">
                      尚未上傳自訂海報（3D 牆面目前顯示預設「{workspace.name}」歡迎海報）
                    </p>
                  </div>
                )}
              </div>

              <div className="mt-auto flex flex-wrap items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-indigo-500">
                  {uploadingPoster ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="h-4 w-4" />
                  )}
                  <span>
                    {uploadingPoster ? "上傳同步中..." : "上傳公司 Logo／海報圖片"}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    disabled={uploadingPoster}
                    onChange={handleUploadPoster}
                    className="hidden"
                  />
                </label>

                {posterUrl && (
                  <button
                    type="button"
                    disabled={uploadingPoster}
                    onClick={() => void handleClearPoster()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    恢復預設海報
                  </button>
                )}
              </div>
            </section>

            {/* Right: Editable Office Whiteboard */}
            <section className="flex flex-col rounded-3xl border border-slate-800 bg-slate-900/60 p-6">
              <div className="mb-4">
                <h2 className="flex items-center gap-2 text-lg font-bold text-white">
                  <PenLine className="h-5 w-5 text-cyan-400" />
                  右牆面：可編輯公告白板
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  支援繁體中文與多行項目符號排版，儲存後會以高解析動態畫布即時繪製到 3D 辦公室白板。
                </p>
              </div>

              <form
                onSubmit={handleSaveWhiteboard}
                className="flex flex-1 flex-col gap-4"
              >
                <textarea
                  rows={8}
                  maxLength={600}
                  value={whiteboardText}
                  onChange={(e) => setWhiteboardText(e.target.value)}
                  placeholder={
                    "範例：\n• 本週五下午 15:00 全體進會議室進行季度同步\n• Q4 產品上線倒數 5 天，辛苦大家！\n• 歡迎新夥伴加入共享流動工位區"
                  }
                  className="flex-1 resize-none rounded-2xl border border-slate-700 bg-white p-4 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                />

                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-500">
                    字數：{whiteboardText.length} / 600
                  </span>
                  <button
                    type="submit"
                    disabled={savingWhiteboard}
                    className="inline-flex items-center gap-2 rounded-xl bg-cyan-600 px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-cyan-500 disabled:opacity-60"
                  >
                    {savingWhiteboard ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    <span>儲存並即時更新 3D 白板</span>
                  </button>
                </div>
              </form>
            </section>
            </div>
          </div>
        ) : (
          /* TAB 1: Credentials, Pending Queue, 10-Seat Map, Employee Directory (with Job Title), Soft Offboarding */
          <>
            {/* Section 1: Company Invite Credentials & One-Click Reset */}
            <section className="grid gap-4 md:grid-cols-3">
              <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
                <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-400">
                  <Building2 className="h-4 w-4 text-indigo-400" />
                  公司代碼 (invite_code)
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xl font-bold tracking-wider text-indigo-300">
                    {workspace.invite_code}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText(workspace.invite_code, "code")}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                  >
                    {copiedKey === "code" ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    複製
                  </button>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 md:col-span-2">
                <div className="mb-2 flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
                    <KeyRound className="h-4 w-4 text-amber-400" />
                    公司加入密碼 (join_password — 僅老闆可見)
                  </div>
                  <button
                    type="button"
                    onClick={handleResetPassword}
                    disabled={resettingPw}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/25 disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${
                        resettingPw ? "animate-spin" : ""
                      }`}
                    />
                    一鍵重設加入密碼
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="font-mono text-xl font-bold tracking-wider text-amber-300">
                    {showPassword ? joinPassword : "••••••••"}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
                    >
                      {showPassword ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                      {showPassword ? "隱藏" : "顯示"}
                    </button>
                    <button
                      type="button"
                      onClick={() => copyText(joinPassword, "pw")}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                    >
                      {copiedKey === "pw" ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      複製密碼
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Section 2: Pending Approval Queue */}
            <section className="rounded-3xl border border-slate-800 bg-slate-900/60 p-6">
              <div className="mb-4 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <Clock className="h-5 w-5 text-amber-400" />
                  <h2 className="text-lg font-bold text-white">
                    待審核加入申請 ({pendingMembers.length})
                  </h2>
                </div>
                <span className="text-xs text-slate-400">
                  核准後自動進入共享流動工位區（Lounge）並加入 # 公司大廳
                </span>
              </div>

              {pendingMembers.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-800 py-8 text-center text-sm text-slate-500">
                  目前沒有等待審核的成員申請
                </div>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {pendingMembers.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between gap-4 rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <UserAvatar
                          name={m.display_name}
                          avatarUrl={m.profiles?.avatar_url}
                          avatarColor={m.profiles?.avatar_color}
                          sizeClass="h-9 w-9"
                        />
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-white">
                            {m.display_name}
                          </div>
                          <div className="truncate text-xs text-slate-400">
                            {m.profiles?.email || "無信箱資訊"} · 申請於{" "}
                            {formatDateTime(m.joined_at)}
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === m.id}
                          onClick={() => handleApprove(m)}
                          className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                        >
                          {busyId === m.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          )}
                          核准
                        </button>
                        <button
                          type="button"
                          disabled={busyId === m.id}
                          onClick={() => handleReject(m)}
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          拒絕
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Section 2.5: Department & Desk Count Scaling (1 Column = 1 Department, Owner Suite separate) */}
            <section className="rounded-3xl border border-slate-800 bg-slate-900/60 p-6">
              <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="flex items-center gap-2 text-lg font-bold text-white">
                    <SlidersHorizontal className="h-5 w-5 text-cyan-400" />
                    部門與辦公桌規模設定（一排一個部門 · 總桌數{" "}
                    {draftSeatPreview.totalCapacity} 席）
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-400">
                    3D 主大廳將依下方設定為每個部門獨立生成一排辦公區（最前方 1
                    張 2 倍寬主管大桌 + 後方面對面併桌員工桌），即使無人入座也會完整顯示實體空桌；
                    <strong className="text-amber-300">
                      老闆獨立辦公室另計，不佔用部門桌數
                    </strong>
                    。縮編或刪除部門時，超編員工將自動補入部門空位或移至流動工位區。
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs">
                    <span className="text-slate-400">部門數量</span>
                    <input
                      type="number"
                      min={1}
                      max={12}
                      disabled={savingDepts}
                      value={deptDrafts.length}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value, 10);
                        if (!Number.isNaN(val)) {
                          handleDepartmentCountChange(val);
                        }
                      }}
                      className="w-12 rounded-lg bg-slate-900 px-1.5 py-0.5 text-center font-mono font-bold text-cyan-300 focus:outline-none"
                    />
                    <span className="text-slate-400">個部門</span>
                  </div>

                  <button
                    type="button"
                    disabled={savingDepts || deptDrafts.length >= 12}
                    onClick={() =>
                      handleDepartmentCountChange(deptDrafts.length + 1)
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-400/40 bg-indigo-500/15 px-3 py-2 text-xs font-semibold text-indigo-200 transition hover:bg-indigo-500/25 disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新增部門
                  </button>

                  <button
                    type="button"
                    disabled={savingDepts}
                    onClick={() => void handleSaveDepartmentsConfig()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-600 px-4 py-2 text-xs font-bold text-white shadow transition hover:bg-cyan-500 disabled:opacity-50"
                  >
                    {savingDepts ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    <span>套用規模變更</span>
                  </button>
                </div>
              </div>

              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                {deptDrafts.map((dept, idx) => {
                  const previewRange = draftSeatPreview.ranges[idx];
                  const firstSeat = previewRange?.seatIds[0] ?? "SEAT-01";
                  const lastSeat =
                    previewRange?.seatIds[previewRange.seatIds.length - 1] ??
                    firstSeat;
                  return (
                    <div
                      key={dept.id}
                      className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-950/75 p-4"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded-lg bg-indigo-500/20 px-2 py-0.5 text-[11px] font-bold text-indigo-300">
                          第 {idx + 1} 排部門
                        </span>
                        <span className="font-mono text-[11px] text-slate-400">
                          {firstSeat}
                          {lastSeat !== firstSeat ? ` ~ ${lastSeat}` : ""}
                        </span>
                        {deptDrafts.length > 1 && (
                          <button
                            type="button"
                            disabled={savingDepts}
                            onClick={() =>
                              setDeptDrafts((prev) =>
                                prev.filter((_, i) => i !== idx)
                              )
                            }
                            title="刪除此部門"
                            className="rounded-lg p-1 text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <div className="col-span-2">
                          <label className="mb-1 block text-[10px] text-slate-400">
                            部門名稱
                          </label>
                          <input
                            type="text"
                            maxLength={24}
                            list="vo-department-presets"
                            value={dept.name}
                            onChange={(e) => {
                              const nextName = e.target.value;
                              setDeptDrafts((prev) =>
                                prev.map((d, i) =>
                                  i === idx ? { ...d, name: nextName } : d
                                )
                              );
                            }}
                            placeholder="例如：研發部"
                            className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-white placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] text-slate-400">
                            辦公桌數
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={50}
                            value={dept.desk_count}
                            onChange={(e) => {
                              const val = Number.parseInt(e.target.value, 10);
                              setDeptDrafts((prev) =>
                                prev.map((d, i) =>
                                  i === idx
                                    ? {
                                        ...d,
                                        desk_count: Number.isNaN(val)
                                          ? 1
                                          : Math.max(1, Math.min(50, val)),
                                      }
                                    : d
                                )
                              );
                            }}
                            className="w-full rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-2 text-center font-mono text-xs font-bold text-cyan-300 focus:border-cyan-500 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="text-[10px] text-slate-500">
                        含前排主管大桌 1 席（{firstSeat}）＋ 面對面員工桌{" "}
                        {Math.max(0, dept.desk_count - 1)} 席
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Section 3: Department-Partitioned Dynamic Seat Map + Shared Lounge */}
            <section className="rounded-3xl border border-slate-800 bg-slate-900/60 p-6">
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="flex items-center gap-2 text-lg font-bold text-white">
                    <ArrowLeftRight className="h-5 w-5 text-indigo-400" />
                    動態座位圖（依部門分區 · 共 {departmentRanges.length} 部門 /{" "}
                    {workspaceCapacity} 席 + 流動工位區）
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    點擊任意在座或流動工位員工啟動「快速移動／對調」，再點選目標部門座位即可指派並自動同步所屬部門。
                  </p>
                </div>
                {swapSourceMember && (
                  <div className="flex items-center gap-2 rounded-xl border border-indigo-400/40 bg-indigo-500/15 px-3.5 py-2 text-xs text-indigo-200">
                    <span>
                      正在移動 / 對調：
                      <strong>{swapSourceMember.display_name}</strong>（
                      {swapSourceMember.seat_id || "流動工位"}）— 請點選目標座位
                    </span>
                    <button
                      type="button"
                      onClick={() => setSwapSourceMemberId(null)}
                      className="rounded bg-indigo-500/30 px-2 py-0.5 text-white hover:bg-indigo-500/50"
                    >
                      取消
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-5">
                {departmentRanges.map((range, deptIdx) => {
                  const seatedInDept = range.seatIds.filter((sid) =>
                    seatOccupantMap.has(sid)
                  ).length;
                  return (
                    <div
                      key={range.id}
                      className="rounded-2xl border border-slate-800 bg-slate-950/50 p-4"
                    >
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded-lg bg-indigo-600/25 px-2 py-0.5 text-xs font-bold text-indigo-300">
                            第 {deptIdx + 1} 排
                          </span>
                          <h3 className="text-sm font-bold text-white">
                            {range.name}
                          </h3>
                          <span className="font-mono text-xs text-slate-400">
                            ({range.seatIds[0]}
                            {range.seatIds.length > 1
                              ? ` ~ ${range.seatIds[range.seatIds.length - 1]}`
                              : ""}
                            )
                          </span>
                        </div>
                        <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-[11px] font-semibold text-slate-300">
                          已入座 {seatedInDept} / {range.desk_count} 席
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
                        {range.seatIds.map((seatId, sIdx) => {
                          const occupant = seatOccupantMap.get(seatId);
                          const isManagerDesk = sIdx === 0;
                          const isSelectedSource =
                            occupant && occupant.id === swapSourceMemberId;
                          const canDropHere =
                            Boolean(swapSourceMemberId) &&
                            occupant?.id !== swapSourceMemberId;

                          return (
                            <button
                              key={seatId}
                              type="button"
                              onClick={() => {
                                if (swapSourceMemberId) {
                                  if (occupant?.id === swapSourceMemberId) {
                                    setSwapSourceMemberId(null);
                                  } else {
                                    void handleAssignOrSwapSeat(
                                      swapSourceMemberId,
                                      seatId,
                                      range.name
                                    );
                                  }
                                } else if (occupant) {
                                  setSwapSourceMemberId(occupant.id);
                                }
                              }}
                              className={`flex min-h-[104px] flex-col justify-between rounded-2xl border p-3 text-left transition ${
                                isSelectedSource
                                  ? "border-indigo-400 bg-indigo-500/20 ring-2 ring-indigo-400/50"
                                  : canDropHere
                                  ? "border-cyan-400/60 bg-cyan-500/10 hover:bg-cyan-500/20"
                                  : occupant
                                  ? "border-slate-700 bg-slate-900/90 hover:border-indigo-500/50"
                                  : "border-dashed border-slate-800 bg-slate-950/40 hover:border-slate-700"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-mono text-xs font-bold text-slate-300">
                                  {seatId}
                                </span>
                                {isManagerDesk ? (
                                  <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[9px] font-bold text-cyan-300">
                                    主管大桌
                                  </span>
                                ) : occupant ? (
                                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                                ) : (
                                  <span className="text-[10px] text-slate-600">
                                    空位
                                  </span>
                                )}
                              </div>

                              {occupant ? (
                                <div className="mt-2">
                                  <div className="truncate text-sm font-semibold text-white">
                                    {occupant.display_name}
                                  </div>
                                  <div className="mt-0.5 truncate text-[11px] text-slate-400">
                                    {occupant.job_title?.trim() ||
                                      formatRoleLabel(occupant.role)}
                                    {canDropHere && (
                                      <span className="ml-1 text-cyan-300">
                                        · 對調
                                      </span>
                                    )}
                                  </div>
                                </div>
                              ) : (
                                <div className="mt-2 text-xs text-slate-500">
                                  {canDropHere ? (
                                    <span className="font-medium text-cyan-300">
                                      點擊指派至此空位
                                    </span>
                                  ) : (
                                    "尚未指派"
                                  )}
                                </div>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Shared Lounge Buffer Box */}
              <div className="mt-4 rounded-2xl border border-teal-500/25 bg-teal-500/5 p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-teal-300">
                    <Coffee className="h-4 w-4" />
                    共享流動工位區（Lounge 擴編緩衝區 · 目前{" "}
                    {loungeMembers.length} 人）
                  </div>
                  {swapSourceMember && swapSourceMember.seat_id && (
                    <button
                      type="button"
                      onClick={() =>
                        handleAssignOrSwapSeat(swapSourceMember.id, null)
                      }
                      className="rounded-xl bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-500"
                    >
                      將 {swapSourceMember.display_name} 移回流動工位（釋出{" "}
                      {swapSourceMember.seat_id}）
                    </button>
                  )}
                </div>

                {loungeMembers.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    目前所有在職員工均已分配專屬座位；新審核通過的同仁將自動出現在此區域。
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {loungeMembers.map((m) => {
                      const selected = swapSourceMemberId === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() =>
                            setSwapSourceMemberId(selected ? null : m.id)
                          }
                          className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                            selected
                              ? "border-indigo-400 bg-indigo-500/25 text-white"
                              : "border-teal-500/30 bg-slate-900/80 text-teal-100 hover:border-indigo-400"
                          }`}
                        >
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{
                              backgroundColor:
                                m.profiles?.avatar_color || "#14b8a6",
                            }}
                          />
                          <span>{m.display_name}</span>
                          <span className="text-[10px] text-slate-400">
                            {selected ? "（請點上方空位）" : "點擊分配座位"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>

            {/* Section 4: Active Employee Directory (Custom Job Title, Role, Direct Manager w/ Cycle Guard, Seat, Soft Offboarding) */}
            <section className="rounded-3xl border border-slate-800 bg-slate-900/60 p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <Users className="h-5 w-5 text-indigo-400" />
                  <h2 className="text-lg font-bold text-white">
                    在職員工名單、職稱與權限管理 ({activeMembers.length})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab("org")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500/15 px-3 py-1.5 text-xs font-semibold text-indigo-300 hover:bg-indigo-500/25"
                >
                  <GitBranch className="h-3.5 w-3.5" />
                  切換至視覺化組織樹
                </button>
              </div>

              <datalist id="vo-department-presets">
                {Array.from(
                  new Set([
                    ...savedDepts.map((d) => d.name),
                    ...DEPARTMENT_PRESETS,
                  ])
                ).map((dept) => (
                  <option key={dept} value={dept} />
                ))}
              </datalist>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[1120px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-800 text-xs text-slate-400">
                      <th className="pb-3 font-medium">員工</th>
                      <th className="pb-3 font-medium">所屬部門 (3D 排位)</th>
                      <th className="pb-3 font-medium">自訂職稱 (job_title)</th>
                      <th className="pb-3 font-medium">系統權限角色</th>
                      <th className="pb-3 font-medium">直屬主管（防循環）</th>
                      <th className="pb-3 font-medium">專屬座位 / 流動工位</th>
                      <th className="pb-3 text-right font-medium">管理動作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {activeMembers.map((m) => {
                      const isSelf = m.id === currentMember.id;
                      const draftTitle = jobTitleDrafts[m.id] ?? m.job_title ?? "";
                      const titleDirty =
                        draftTitle.trim() !== (m.job_title ?? "").trim();
                      const draftDept =
                        departmentDrafts[m.id] ?? m.department?.trim() ?? "綜合部";
                      const deptDirty =
                        (draftDept.trim() || "綜合部") !==
                        (m.department?.trim() || "綜合部");
                      const descendants = getDescendantIds(m.id, activeMembers);
                      const eligibleManagers = activeMembers.filter(
                        (cand) => cand.id !== m.id && !descendants.has(cand.id)
                      );

                      return (
                        <tr key={m.id} className="hover:bg-slate-800/30">
                          <td className="py-3.5 pr-4">
                            <div className="flex items-center gap-3">
                              <UserAvatar
                                name={m.display_name}
                                avatarUrl={m.profiles?.avatar_url}
                                avatarColor={m.profiles?.avatar_color}
                                sizeClass="h-9 w-9"
                              />
                              <div>
                                <div className="flex items-center gap-1.5 font-semibold text-white">
                                  <span>{m.display_name}</span>
                                  {isSelf && (
                                    <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] text-indigo-300">
                                      自己
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs text-slate-400">
                                  {m.profiles?.email || "—"}
                                </div>
                              </div>
                            </div>
                          </td>

                          {/* Department Editor (drives dynamic 3D department column layout) */}
                          <td className="py-3.5 pr-4">
                            {m.role === "owner" ? (
                              <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-300">
                                <Crown className="h-3 w-3" />
                                老闆獨立辦公室
                              </span>
                            ) : (
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  list="vo-department-presets"
                                  maxLength={24}
                                  value={draftDept}
                                  onChange={(e) =>
                                    setDepartmentDrafts((prev) => ({
                                      ...prev,
                                      [m.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="綜合部"
                                  className="w-28 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-600 focus:border-teal-500 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  disabled={!deptDirty || busyId === m.id}
                                  onClick={() =>
                                    void handleOrgProfileChange(
                                      m,
                                      m.role,
                                      m.manager_id,
                                      undefined,
                                      draftDept
                                    )
                                  }
                                  title="儲存部門（即時同步 3D 部門列排位）"
                                  className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-teal-500 disabled:cursor-not-allowed disabled:opacity-35"
                                >
                                  <Save className="h-3 w-3" />
                                  存
                                </button>
                              </div>
                            )}
                          </td>

                          {/* Custom Job Title Editor */}
                          <td className="py-3.5 pr-4">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                maxLength={32}
                                value={draftTitle}
                                onChange={(e) =>
                                  setJobTitleDrafts((prev) => ({
                                    ...prev,
                                    [m.id]: e.target.value,
                                  }))
                                }
                                placeholder="例如：資深工程師"
                                className="w-36 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-600 focus:border-indigo-500 focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={!titleDirty || busyId === m.id}
                                onClick={() =>
                                  void handleOrgProfileChange(
                                    m,
                                    m.role,
                                    m.manager_id,
                                    draftTitle
                                  )
                                }
                                title="儲存自訂職稱"
                                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-35"
                              >
                                <Save className="h-3 w-3" />
                                存
                              </button>
                            </div>
                          </td>

                          <td className="py-3.5 pr-4">
                            <select
                              aria-label="調整職位"
                              disabled={busyId === m.id}
                              value={m.role}
                              onChange={(e) =>
                                void handleOrgProfileChange(
                                  m,
                                  e.target.value as MemberRole,
                                  m.manager_id
                                )
                              }
                              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
                            >
                              <option value="owner">老闆 (owner)</option>
                              <option value="manager">主管 (manager)</option>
                              <option value="member">員工 (member)</option>
                            </select>
                          </td>

                          <td className="py-3.5 pr-4">
                            {m.role === "owner" ? (
                              <span className="inline-flex items-center gap-1 text-xs text-amber-400">
                                <Shield className="h-3.5 w-3.5" />
                                最高管理權限
                              </span>
                            ) : (
                              <select
                                aria-label="指派直屬主管"
                                disabled={busyId === m.id}
                                value={m.manager_id || ""}
                                onChange={(e) =>
                                  void handleOrgProfileChange(
                                    m,
                                    m.role,
                                    e.target.value || null
                                  )
                                }
                                className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
                              >
                                <option value="">
                                  不指定（直屬公司頂層）
                                </option>
                                {eligibleManagers.map((cand) => (
                                  <option key={cand.id} value={cand.id}>
                                    {cand.display_name}（
                                    {cand.job_title?.trim() ||
                                      formatRoleLabel(cand.role)}
                                    ）
                                  </option>
                                ))}
                              </select>
                            )}
                          </td>

                          <td className="py-3.5 pr-4">
                            {m.role === "owner" ? (
                              <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-300">
                                <Crown className="h-3 w-3" />
                                老闆獨立辦公室（另計）
                              </span>
                            ) : (
                              <select
                                aria-label="指派或對調座位"
                                disabled={busyId === m.id}
                                value={m.seat_id || ""}
                                onChange={(e) => {
                                  const nextSid = (e.target.value ||
                                    null) as SeatId | null;
                                  void handleAssignOrSwapSeat(
                                    m.id,
                                    nextSid,
                                    nextSid
                                      ? seatToDept.get(nextSid)?.name ?? null
                                      : null
                                  );
                                }}
                                className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
                              >
                                <option value="">共享流動工位區 (Lounge)</option>
                                {departmentRanges.map((range) => (
                                  <optgroup
                                    key={range.id}
                                    label={`${range.name}（${range.desk_count} 席）`}
                                  >
                                    {range.seatIds.map((sid, idx) => {
                                      const occ = seatOccupantMap.get(sid);
                                      const tag = idx === 0 ? " [主管桌]" : "";
                                      const label =
                                        occ && occ.id !== m.id
                                          ? `${sid}${tag}（與 ${occ.display_name} 對調）`
                                          : `${sid}${tag}`;
                                      return (
                                        <option key={sid} value={sid}>
                                          {label}
                                        </option>
                                      );
                                    })}
                                  </optgroup>
                                ))}
                              </select>
                            )}
                          </td>

                          <td className="py-3.5 text-right">
                            {isSelf ? (
                              <span className="text-xs text-slate-500">—</span>
                            ) : (
                              <button
                                type="button"
                                disabled={busyId === m.id}
                                onClick={() => setConfirmRemoveTarget(m)}
                                className="inline-flex items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
                              >
                                <UserMinus className="h-3.5 w-3.5" />
                                軟離職移除
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Section 5: Soft-Offboarded Archive */}
            <section className="rounded-3xl border border-slate-800/80 bg-slate-900/40 p-6">
              <div className="mb-4 flex items-center gap-2.5">
                <UserCheck className="h-5 w-5 text-slate-400" />
                <h2 className="text-base font-bold text-slate-200">
                  軟離職歸檔名單 ({removedMembers.length})
                </h2>
              </div>
              {removedMembers.length === 0 ? (
                <p className="text-xs text-slate-500">
                  尚無離職紀錄。執行軟離職後，員工紀錄不會被刪除，歷史訊息將永久保留並顯示為「姓名（已離職）」。
                </p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {removedMembers.map((m) => (
                    <div
                      key={m.id}
                      className="rounded-2xl border border-slate-800 bg-slate-950/60 p-4 text-xs"
                    >
                      <div className="font-semibold text-slate-300">
                        {formatMemberDisplayName(m)}
                      </div>
                      <div className="mt-1 text-slate-500">
                        原信箱：{m.profiles?.email || "—"}
                      </div>
                      <div className="mt-0.5 text-slate-500">
                        離職時間：
                        {m.removed_at ? formatDateTime(m.removed_at) : "—"}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {/* Soft Offboarding Confirmation Modal */}
      {confirmRemoveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl border border-rose-500/30 bg-slate-900 p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-white">
              確認執行軟離職（Soft Offboarding）？
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-300">
              確定要將{" "}
              <strong className="text-rose-300">
                {confirmRemoveTarget.display_name}
              </strong>{" "}
              標記為已離職嗎？系統將執行以下作業：
            </p>
            <ul className="mt-3 space-y-1.5 rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs text-slate-400">
              <li>• 資料庫紀錄不會刪除，僅將狀態改為 status = removed</li>
              <li>
                • 清空座位編號（
                {confirmRemoveTarget.seat_id || "目前位於流動工位"}）並釋出空間
              </li>
              <li>• 透過 Supabase Realtime 立即強制中斷其當前辦公室連線</li>
              <li>
                • 其過去發送的聊天紀錄完整保留，名稱顯示為「
                {confirmRemoveTarget.display_name}（已離職）」
              </li>
            </ul>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmRemoveTarget(null)}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busyId === confirmRemoveTarget.id}
                onClick={handleConfirmSoftOffboard}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {busyId === confirmRemoveTarget.id && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                確認辦理軟離職
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
