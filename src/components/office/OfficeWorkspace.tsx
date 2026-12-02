"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { performSafeLogout } from "@/lib/auth-client";
import {
  detectZone,
  formatZoneLabel,
  getInitialSpawnPosition,
  getSeatAnchor,
  LOUNGE_BOUNDS,
  MEETING_ROOM_BOUNDS,
} from "@/lib/office-layout";
import { useOfficePresence } from "@/hooks/useOfficePresence";
import { useChatSystem } from "@/hooks/useChatSystem";
import { useWebRTC } from "@/hooks/useWebRTC";
import { formatRoleLabel, formatSupabaseError, getStatusIndicator } from "@/lib/format";
import {
  getDesktopNotificationPermission,
  playMessageChime,
  requestDesktopNotificationPermission,
  sendDesktopCallNotification,
  startCallRingtoneLoop,
  unlockAudioOnFirstGesture,
  type DesktopNotificationPermission,
} from "@/lib/notifications";
import { UserAvatar } from "@/components/common/UserAvatar";
import { PowerSaverView } from "./PowerSaverView";
import { HudToolbar } from "./HudToolbar";
import { VirtualDeskModal } from "./VirtualDeskModal";
import { WardrobeModal } from "./WardrobeModal";
import { ColleagueActionPopover } from "./ColleagueActionPopover";
import { ClockedOutOverlay } from "./ClockedOutOverlay";
import { AttendanceHistoryModal } from "./AttendanceHistoryModal";
import { VirtualPhoneDrawer } from "@/components/chat/VirtualPhoneDrawer";
import { ChatToastContainer } from "@/components/chat/ChatToastContainer";
import { CallOverlay } from "@/components/rtc/CallOverlay";
import { MeetingRoomPanel } from "@/components/rtc/MeetingRoomPanel";
import type { Workspace, WorkspaceMember } from "@/types/database";
import {
  Bell,
  BellOff,
  BellRing,
  Building2,
  Check,
  Copy,
  Loader2,
  LogOut,
  Sparkles,
  Users,
  VolumeX,
  X,
} from "lucide-react";

const OfficeScene3D = dynamic(
  () => import("./OfficeScene3D").then((m) => m.OfficeScene3D),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-slate-950 text-slate-400">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-400" />
        <p className="text-xs">正在載入 3D 虛擬辦公室...</p>
      </div>
    ),
  }
);

interface OfficeWorkspaceProps {
  workspace: Workspace;
  initialCurrentMember: WorkspaceMember;
  initialMembers: WorkspaceMember[];
  authAvatarUrl?: string | null;
}

export function OfficeWorkspace({
  workspace,
  initialCurrentMember,
  initialMembers,
  authAvatarUrl = null,
}: OfficeWorkspaceProps) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [workspaceState, setWorkspaceState] = useState<Workspace | null>(
    workspace
  );
  const [allMembers, setAllMembers] =
    useState<WorkspaceMember[]>(initialMembers);
  const [currentMemberState, setCurrentMemberState] =
    useState<WorkspaceMember | null>(initialCurrentMember);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const logoutLockRef = useRef(false);

  // Non-null fallbacks solely for unconditional hook calls while tearing down on logout
  const activeWorkspace = workspaceState ?? workspace;
  const currentMember = currentMemberState ?? initialCurrentMember;

  // Spatial position & teleport
  const [myPosition, setMyPosition] = useState<[number, number]>(() =>
    getInitialSpawnPosition(
      initialCurrentMember.seat_id,
      initialCurrentMember.id
    )
  );
  const [teleportSeq, setTeleportSeq] = useState(0);

  // UI Modes & Status
  const [powerSaver, setPowerSaver] = useState(false);
  const [isClockedIn, setIsClockedIn] = useState(
    initialCurrentMember.is_clocked_in
  );
  const [clockBusy, setClockBusy] = useState(false);
  const [isDnd, setIsDnd] = useState(initialCurrentMember.is_dnd);
  const [statusNote, setStatusNote] = useState(
    initialCurrentMember.status_note || "在線工作中"
  );
  const [myOutfitColor, setMyOutfitColor] = useState(
    initialCurrentMember.outfit_color || "#3b82f6"
  );

  // Modals & Drawers
  const [deskTargetId, setDeskTargetId] = useState<string | null>(null);
  const [wardrobeOpen, setWardrobeOpen] = useState(false);
  const [colleaguePopoverId, setColleaguePopoverId] = useState<string | null>(
    null
  );
  const [chatOpen, setChatOpen] = useState(false);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [attendanceModalOpen, setAttendanceModalOpen] = useState(false);
  const [notifPermission, setNotifPermission] =
    useState<DesktopNotificationPermission>("unsupported");
  const [welcomeCreds, setWelcomeCreds] = useState<{
    workspace_id: string;
    workspace_name: string;
    invite_code: string;
    join_password: string;
  } | null>(null);
  const [copiedWelcome, setCopiedWelcome] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("vo_just_created_workspace");
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        workspace_id?: string;
        workspace_name?: string;
        invite_code?: string;
        join_password?: string;
      };
      if (
        parsed.workspace_id === workspace.id &&
        parsed.invite_code &&
        parsed.join_password
      ) {
        setWelcomeCreds({
          workspace_id: parsed.workspace_id,
          workspace_name: parsed.workspace_name || workspace.name,
          invite_code: parsed.invite_code,
          join_password: parsed.join_password,
        });
      }
      sessionStorage.removeItem("vo_just_created_workspace");
    } catch {
      // Ignore storage read error
    }
  }, [workspace.id, workspace.name]);

  const currentZone = useMemo(
    () => detectZone(myPosition[0], myPosition[1]),
    [myPosition]
  );

  const activeMembers = useMemo(
    () => allMembers.filter((m) => m.status === "active"),
    [allMembers]
  );

  // WebRTC Voice & Meeting Room Projection Engine
  const webrtc = useWebRTC({
    workspaceId: activeWorkspace.id,
    currentMember,
    isClockedIn: isClockedIn && !isLoggingOut,
    isDnd,
    currentZone,
  });

  // Realtime Spatial Presence Engine
  const { peers, onlineList } = useOfficePresence({
    workspaceId: activeWorkspace.id,
    currentMember,
    authAvatarUrl,
    outfitColor: myOutfitColor,
    isClockedIn: isClockedIn && !isLoggingOut,
    position: myPosition,
    zone: currentZone,
    isDnd,
    statusNote,
    inMeetingAudio: webrtc.inMeetingAudio,
    isSharingScreen: Boolean(webrtc.localScreenStream),
  });

  // Sync initial desktop notification permission & unlock Web AudioContext on first user interaction
  useEffect(() => {
    setNotifPermission(getDesktopNotificationPermission());
    return unlockAudioOnFirstGesture();
  }, []);

  const handleRequestNotificationPermission = useCallback(async () => {
    const perm = await requestDesktopNotificationPermission();
    setNotifPermission(perm);
    if (perm === "granted") {
      playMessageChime();
    }
  }, []);

  // Multimedia Chat & Unread Toast / Background Desktop Notification Engine
  const chat = useChatSystem({
    workspaceId: activeWorkspace.id,
    currentMember,
    allMembers,
    peers,
    isDrawerOpen: chatOpen,
    activeChannelId,
    setActiveChannelId,
    onOpenChannelFromNotification: (channelId) => {
      setActiveChannelId(channelId);
      setChatOpen(true);
    },
  });

  // Dynamic browser tab title unread counter
  useEffect(() => {
    if (chat.totalUnread > 0) {
      document.title = `(${chat.totalUnread}) 新訊息 - VirtualOffice`;
    } else {
      document.title = "VirtualOffice - 遠端虛擬辦公室";
    }
    return () => {
      document.title = "VirtualOffice - 遠端虛擬辦公室";
    };
  }, [chat.totalUnread]);

  const peersLatestRef = useRef(peers);
  peersLatestRef.current = peers;
  const allMembersLatestRef = useRef(allMembers);
  allMembersLatestRef.current = allMembers;

  // Synthesized incoming call ringtone + high-priority background desktop call notification (respects DND)
  useEffect(() => {
    const incoming = webrtc.incomingCall;
    if (!incoming || isDnd) return;

    const stopRingtone = startCallRingtoneLoop();
    let callDesktopNotif: Notification | null = null;

    if (typeof document !== "undefined" && document.hidden) {
      const callerAvatar =
        peersLatestRef.current[incoming.fromMemberId]?.avatarUrl ||
        allMembersLatestRef.current.find((m) => m.id === incoming.fromMemberId)
          ?.profiles?.avatar_url ||
        null;

      callDesktopNotif = sendDesktopCallNotification({
        callerName: incoming.fromName,
        callerAvatarUrl: callerAvatar,
        callerMemberId: incoming.fromMemberId,
        onClick: () => {
          // Bring focus straight back to VirtualOffice where CallOverlay is prominently visible
          setDeskTargetId(null);
          setWardrobeOpen(false);
        },
      });
    }

    return () => {
      stopRingtone();
      callDesktopNotif?.close();
    };
  }, [isDnd, webrtc.incomingCall]);

  const meetingRoomPeers = useMemo(
    () => onlineList.filter((p) => p.zone === "meeting_room"),
    [onlineList]
  );

  // Reload members helper
  const refreshMembers = useCallback(async () => {
    const { data } = await supabase
      .from("workspace_members")
      .select("*, profiles(*)")
      .eq("workspace_id", workspace.id)
      .order("joined_at", { ascending: true });
    if (data) {
      const list = data as WorkspaceMember[];
      setAllMembers(list);
      const mine = list.find((m) => m.id === currentMember.id);
      if (mine) {
        if (mine.status === "removed") {
          webrtc.cleanupAll();
          setIsClockedIn(false);
          router.push("/removed");
          router.refresh();
          return;
        }
        setCurrentMemberState(mine);
      }
    }
  }, [currentMember.id, router, supabase, webrtc, workspace.id]);

  // Realtime sync of workspace_members + Soft Offboarding Forced Disconnect
  useEffect(() => {
    const dbChannel = supabase
      .channel(`office-members-${workspace.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "workspace_members",
          filter: `workspace_id=eq.${workspace.id}`,
        },
        (payload) => {
          const updated = payload.new as Partial<WorkspaceMember> | undefined;
          if (
            updated &&
            updated.id === currentMember.id &&
            updated.status === "removed"
          ) {
            webrtc.cleanupAll();
            setIsClockedIn(false);
            router.push("/removed");
            router.refresh();
            return;
          }
          void refreshMembers();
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
          if (nextWs?.id) {
            setWorkspaceState((prev) =>
              prev ? { ...prev, ...nextWs } : prev
            );
          }
        }
      )
      .subscribe();

    const ctrlChannel = supabase
      .channel(`workspace:${workspace.id}:control`)
      .on("broadcast", { event: "force_disconnect" }, ({ payload }) => {
        if (
          payload?.memberId === currentMember.id ||
          payload?.userId === currentMember.user_id
        ) {
          webrtc.cleanupAll();
          setIsClockedIn(false);
          router.push("/removed");
          router.refresh();
        }
      })
      .subscribe();

    return () => {
      supabase.removeChannel(dbChannel);
      supabase.removeChannel(ctrlChannel);
    };
  }, [
    currentMember.id,
    currentMember.user_id,
    refreshMembers,
    router,
    supabase,
    webrtc,
    workspace.id,
  ]);

  // Update status_note & DND mode in DB
  const handleUpdateStatus = useCallback(
    async (nextNote: string, nextDnd: boolean) => {
      setStatusNote(nextNote);
      setIsDnd(nextDnd);
      setCurrentMemberState((prev) =>
        prev ? { ...prev, status_note: nextNote, is_dnd: nextDnd } : prev
      );
      setAllMembers((prev) =>
        prev.map((m) =>
          m.id === currentMember.id
            ? { ...m, status_note: nextNote, is_dnd: nextDnd }
            : m
        )
      );
      await supabase
        .from("workspace_members")
        .update({ status_note: nextNote, is_dnd: nextDnd })
        .eq("id", currentMember.id);
    },
    [currentMember.id, supabase]
  );

  // Update outfit_color in DB & Realtime Presence
  const handleSaveOutfitColor = useCallback(
    async (newColor: string) => {
      const { error } = await supabase
        .from("workspace_members")
        .update({ outfit_color: newColor })
        .eq("id", currentMember.id);
      if (error) {
        throw new Error(formatSupabaseError(error, "更新服裝顏色失敗"));
      }
      setMyOutfitColor(newColor);
      setCurrentMemberState((prev) =>
        prev ? { ...prev, outfit_color: newColor } : prev
      );
      setAllMembers((prev) =>
        prev.map((m) =>
          m.id === currentMember.id ? { ...m, outfit_color: newColor } : m
        )
      );
    },
    [currentMember.id, supabase]
  );

  // Quick Teleport
  const handleTeleport = useCallback(
    (target: "seat" | "lounge" | "meeting_room") => {
      let nextPos: [number, number];
      if (target === "seat") {
        const anchor = getSeatAnchor(currentMember.seat_id);
        nextPos = anchor
          ? anchor.spawnPos
          : getInitialSpawnPosition(null, currentMember.id);
      } else if (target === "lounge") {
        nextPos = LOUNGE_BOUNDS.teleportPos;
      } else {
        nextPos = MEETING_ROOM_BOUNDS.teleportPos;
      }
      setMyPosition(nextPos);
      setTeleportSeq((s) => s + 1);
    },
    [currentMember.id, currentMember.seat_id]
  );

  // Attendance Clock-In / Clock-Out
  const handleClockOut = useCallback(async () => {
    setClockBusy(true);
    try {
      webrtc.cleanupAll();
      await supabase.from("attendance_logs").insert({
        workspace_id: workspace.id,
        member_id: currentMember.id,
        user_id: currentMember.user_id,
        action: "clock_out",
        note: "下班打卡登出空間",
      });
      await supabase
        .from("workspace_members")
        .update({ is_clocked_in: false })
        .eq("id", currentMember.id);
      setIsClockedIn(false);
    } finally {
      setClockBusy(false);
    }
  }, [
    currentMember.id,
    currentMember.user_id,
    supabase,
    webrtc,
    workspace.id,
  ]);

  const handleClockIn = useCallback(async () => {
    setClockBusy(true);
    try {
      await supabase.from("attendance_logs").insert({
        workspace_id: workspace.id,
        member_id: currentMember.id,
        user_id: currentMember.user_id,
        action: "clock_in",
        note: "上班打卡進入空間",
      });
      await supabase
        .from("workspace_members")
        .update({ is_clocked_in: true })
        .eq("id", currentMember.id);
      setMyPosition(
        getInitialSpawnPosition(currentMember.seat_id, currentMember.id)
      );
      setTeleportSeq((s) => s + 1);
      setIsClockedIn(true);
    } finally {
      setClockBusy(false);
    }
  }, [
    currentMember.id,
    currentMember.seat_id,
    currentMember.user_id,
    supabase,
    workspace.id,
  ]);

  const handleSignOut = useCallback(async () => {
    if (logoutLockRef.current || isLoggingOut) return;
    logoutLockRef.current = true;
    setIsLoggingOut(true);

    await performSafeLogout({
      supabase,
      onBeforeSignOut: () => {
        webrtc.cleanupAll();
        setIsClockedIn(false);
      },
      onResetState: () => {
        setWorkspaceState(null);
        setCurrentMemberState(null);
        setAllMembers([]);
        setWelcomeCreds(null);
        setDeskTargetId(null);
        setColleaguePopoverId(null);
        setChatOpen(false);
      },
    });
  }, [isLoggingOut, supabase, webrtc]);

  const handleStartDM = useCallback(
    async (otherMemberId: string) => {
      setColleaguePopoverId(null);
      await chat.openOrCreateDM(otherMemberId);
      setChatOpen(true);
    },
    [chat]
  );

  const handleStartPrivateCall = useCallback(
    (otherMemberId: string, name: string) => {
      setColleaguePopoverId(null);
      void webrtc.startPrivateCall(otherMemberId, name);
    },
    [webrtc]
  );

  const deskTargetMember = useMemo(
    () => allMembers.find((m) => m.id === deskTargetId) ?? null,
    [allMembers, deskTargetId]
  );

  const colleaguePopoverMember = useMemo(
    () => activeMembers.find((m) => m.id === colleaguePopoverId) ?? null,
    [activeMembers, colleaguePopoverId]
  );

  const myStatusIndicator = useMemo(
    () => getStatusIndicator(isDnd, statusNote),
    [isDnd, statusNote]
  );

  const myAvatarUrl = currentMember.profiles?.avatar_url || authAvatarUrl;

  const hasOpenModal = Boolean(
    deskTargetMember ||
      wardrobeOpen ||
      colleaguePopoverMember ||
      attendanceModalOpen ||
      !isClockedIn ||
      webrtc.incomingCall
  );

  // Immediately show clean logout screen once local states are reset to null
  if (isLoggingOut || !workspaceState || !currentMemberState) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center gap-3 bg-slate-950 text-slate-300">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-400" />
        <p className="text-sm font-medium">正在清除連線並安全登出...</p>
      </div>
    );
  }

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-slate-950 select-none">
      {/* Top Floating Workspace Header */}
      <header className="pointer-events-none fixed top-4 right-4 left-4 z-20 flex items-center justify-between gap-3">
        <div className="pointer-events-auto flex items-center gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/85 px-4 py-2.5 shadow-xl backdrop-blur-xl">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-400">
            <Building2 className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold text-white">{workspace.name}</h1>
              <span className="rounded-lg bg-indigo-500/15 px-2 py-0.5 text-[10px] font-semibold text-indigo-300">
                {formatZoneLabel(currentZone)}
              </span>
            </div>
            <p className="hidden text-[10px] text-slate-400 md:block">
              {powerSaver
                ? "省電純介面模式 · 3D 渲染已關閉"
                : "點擊地板或使用方向鍵 / WASD 移動 · 點擊辦公桌檢視螢幕 · 點擊同事發起通話"}
            </p>
          </div>
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          <div className="hidden items-center gap-1.5 rounded-2xl border border-slate-800 bg-slate-900/85 px-3 py-2 text-xs text-slate-300 backdrop-blur-xl lg:flex">
            <VolumeX className="h-3.5 w-3.5 text-slate-400" />
            <span>全場預設靜音</span>
          </div>
          <div className="hidden items-center gap-1.5 rounded-2xl border border-slate-800 bg-slate-900/85 px-3 py-2 text-xs text-slate-200 backdrop-blur-xl sm:flex">
            <Users className="h-3.5 w-3.5 text-emerald-400" />
            <span>{onlineList.length} 人在線</span>
          </div>

          {/* Desktop Notification Permission Bell Button (User-gesture gated) */}
          {notifPermission === "default" && (
            <button
              type="button"
              onClick={() => void handleRequestNotificationPermission()}
              title="點擊允許瀏覽器於背景工作時發送螢幕右下角系統桌面通知"
              className="inline-flex items-center gap-1.5 rounded-2xl border border-amber-400/50 bg-amber-500/20 px-3 py-2 text-xs font-semibold text-amber-200 shadow-lg backdrop-blur-xl transition hover:bg-amber-500/30"
            >
              <BellRing className="h-3.5 w-3.5 animate-pulse text-amber-300" />
              <span>開啟桌面通知</span>
            </button>
          )}
          {notifPermission === "granted" && (
            <div
              title="系統桌面通知已啟用：切換分頁或縮小視窗時將於螢幕右下角提醒"
              className="hidden items-center gap-1.5 rounded-2xl border border-emerald-500/30 bg-slate-900/85 px-3 py-2 text-xs text-emerald-300 backdrop-blur-xl md:flex"
            >
              <Bell className="h-3.5 w-3.5 text-emerald-400" />
              <span>桌面通知已開啟</span>
            </div>
          )}
          {notifPermission === "denied" && (
            <div
              title="瀏覽器已封鎖通知權限，請點擊網址列左側圖示重新允許通知"
              className="hidden items-center gap-1.5 rounded-2xl border border-slate-800 bg-slate-900/85 px-3 py-2 text-xs text-slate-500 backdrop-blur-xl md:flex"
            >
              <BellOff className="h-3.5 w-3.5" />
              <span>通知已封鎖</span>
            </div>
          )}

          {/* Logged-in User Google Avatar + Name + Role Badge */}
          <button
            type="button"
            onClick={() => setDeskTargetId(currentMember.id)}
            title="檢視我的虛擬辦公桌"
            className="flex items-center gap-2.5 rounded-2xl border border-slate-800 bg-slate-900/90 py-1.5 pr-3 pl-1.5 text-left shadow-lg backdrop-blur-xl transition hover:border-indigo-500/40 hover:bg-slate-800/90"
          >
            <UserAvatar
              name={currentMember.display_name}
              avatarUrl={myAvatarUrl}
              avatarColor={currentMember.profiles?.avatar_color}
              sizeClass="h-8 w-8"
              textClass="text-xs"
              statusDotClass={myStatusIndicator.dotClass}
            />
            <div className="hidden leading-tight sm:block">
              <div className="max-w-[110px] truncate text-xs font-semibold text-white">
                {currentMember.display_name}
              </div>
              <div className="text-[10px] text-slate-400">
                {currentMember.job_title?.trim() || formatRoleLabel(currentMember.role)}
                {currentMember.seat_id ? ` · ${currentMember.seat_id}` : ""}
              </div>
            </div>
          </button>

          <button
            type="button"
            disabled={isLoggingOut}
            onClick={() => void handleSignOut()}
            title="登出帳號"
            className="inline-flex items-center gap-1.5 rounded-2xl border border-slate-800 bg-slate-900/85 p-2.5 text-slate-400 backdrop-blur-xl transition hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isLoggingOut ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <LogOut className="h-4 w-4" />
            )}
          </button>
        </div>
      </header>

      {/* One-time Welcome Banner showing newly created invite_code & join_password */}
      {welcomeCreds && (
        <div className="fixed top-20 left-1/2 z-30 w-[92vw] max-w-lg -translate-x-1/2 rounded-3xl border border-emerald-500/35 bg-slate-900/95 p-4 shadow-2xl backdrop-blur-xl">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-300">
              <Sparkles className="h-4 w-4" />
              <span>歡迎來到「{welcomeCreds.workspace_name}」！邀請資訊如下：</span>
            </div>
            <button
              type="button"
              onClick={() => setWelcomeCreds(null)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs">
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(welcomeCreds.invite_code);
                setCopiedWelcome("code");
                setTimeout(() => setCopiedWelcome(null), 1600);
              }}
              className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2 text-left hover:border-indigo-500/40"
            >
              <div>
                <div className="text-[10px] text-slate-400">公司代碼</div>
                <div className="font-mono font-bold text-indigo-300">
                  {welcomeCreds.invite_code}
                </div>
              </div>
              {copiedWelcome === "code" ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-slate-400" />
              )}
            </button>
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(welcomeCreds.join_password);
                setCopiedWelcome("pw");
                setTimeout(() => setCopiedWelcome(null), 1600);
              }}
              className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2 text-left hover:border-amber-500/40"
            >
              <div>
                <div className="text-[10px] text-slate-400">加入密碼</div>
                <div className="font-mono font-bold text-amber-300">
                  {welcomeCreds.join_password}
                </div>
              </div>
              {copiedWelcome === "pw" ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-slate-400" />
              )}
            </button>
          </div>
        </div>
      )}

      {/* Main Viewport: 3D Virtual Office OR Zero-WebGL Power Saver UI */}
      <main className="h-full w-full">
        {powerSaver ? (
          <PowerSaverView
            currentMember={currentMember}
            activeMembers={activeMembers}
            peers={peers}
            currentZone={currentZone}
            activeProjectionPresenter={webrtc.activeProjectionPresenter}
            onClickDesk={(m) => setDeskTargetId(m.id)}
            onStartDM={(id) => void handleStartDM(id)}
            onStartCall={handleStartPrivateCall}
            onTeleport={handleTeleport}
          />
        ) : (
          <OfficeScene3D
            workspaceName={workspaceState.name}
            posterUrl={workspaceState.poster_url}
            whiteboardText={workspaceState.whiteboard_text}
            currentMember={currentMember}
            myOutfitColor={myOutfitColor}
            activeMembers={activeMembers}
            myPosition={myPosition}
            teleportSeq={teleportSeq}
            peers={peers}
            activeProjectionStream={webrtc.activeProjectionStream}
            hideHtmlOverlays={hasOpenModal}
            onMovePosition={setMyPosition}
            onClickDesk={(m) => setDeskTargetId(m.id)}
            onClickColleague={(m) => setColleaguePopoverId(m.id)}
            onClickWardrobe={() => setWardrobeOpen(true)}
          />
        )}
      </main>

      {/* Meeting Room Panel (Unlocked when entering Meeting Room zone) */}
      <MeetingRoomPanel
        inMeetingRoom={isClockedIn && currentZone === "meeting_room"}
        meetingRoomPeers={meetingRoomPeers}
        inMeetingAudio={webrtc.inMeetingAudio}
        meetingMuted={webrtc.meetingMuted}
        isSharingScreen={Boolean(webrtc.localScreenStream)}
        activeProjectionStream={webrtc.activeProjectionStream}
        activeProjectionPresenter={webrtc.activeProjectionPresenter}
        onJoinAudio={() => void webrtc.joinMeetingAudio()}
        onLeaveAudio={webrtc.leaveMeetingAudio}
        onToggleMute={webrtc.toggleMeetingMute}
        onStartScreenShare={() =>
          void webrtc.startScreenShare(
            meetingRoomPeers.map((p) => p.memberId)
          )
        }
        onStopScreenShare={() => void webrtc.stopScreenShare()}
      />

      {/* WebRTC 1-on-1 Private Voice Call Overlays & Hidden Audio Elements */}
      <CallOverlay
        incomingCall={webrtc.incomingCall}
        activePrivateCall={webrtc.activePrivateCall}
        privateMuted={webrtc.privateMuted}
        privateRemoteStream={webrtc.privateRemoteStream}
        meetingRemoteAudioStreams={webrtc.meetingRemoteAudioStreams}
        callNotice={webrtc.callNotice}
        onAcceptCall={() => void webrtc.acceptIncomingCall()}
        onRejectCall={() => void webrtc.rejectIncomingCall()}
        onEndCall={() => void webrtc.endPrivateCall()}
        onToggleMute={webrtc.togglePrivateMute}
      />

      {/* Colleague Quick Interaction Popover */}
      {colleaguePopoverMember && (
        <ColleagueActionPopover
          member={colleaguePopoverMember}
          presence={peers[colleaguePopoverMember.id]}
          onClose={() => setColleaguePopoverId(null)}
          onInspectDesk={() => {
            setColleaguePopoverId(null);
            setDeskTargetId(colleaguePopoverMember.id);
          }}
          onStartDM={() => void handleStartDM(colleaguePopoverMember.id)}
          onStartPrivateCall={() =>
            handleStartPrivateCall(
              colleaguePopoverMember.id,
              colleaguePopoverMember.display_name
            )
          }
        />
      )}

      {/* Virtual Desk Modal (Self/Manager/Owner Private View vs Colleague Blurred Privacy View) */}
      {deskTargetMember && (
        <VirtualDeskModal
          workspaceId={workspace.id}
          currentMember={currentMember}
          targetMember={deskTargetMember}
          livePresence={peers[deskTargetMember.id]}
          onClose={() => setDeskTargetId(null)}
          onStartDM={(id) => void handleStartDM(id)}
          onStartCall={handleStartPrivateCall}
          onMemberUpdated={(partial) => {
            setAllMembers((prev) =>
              prev.map((m) =>
                m.id === partial.id ? { ...m, ...partial } : m
              )
            );
            if (partial.id === currentMember.id) {
              setCurrentMemberState((prev) =>
                prev ? { ...prev, ...partial } : prev
              );
            }
          }}
        />
      )}

      {/* Virtual Smartphone Desktop-LINE Chat Drawer */}
      <VirtualPhoneDrawer
        open={chatOpen}
        onClose={() => setChatOpen(false)}
        currentMember={currentMember}
        allMembers={allMembers}
        peers={peers}
        channels={chat.channels}
        activeChannelId={activeChannelId}
        onSelectChannel={(id) => setActiveChannelId(id)}
        getChannelTitle={chat.getChannelTitle}
        getDirectPeerMember={chat.getDirectPeerMember}
        lastMessageByChannel={chat.lastMessageByChannel}
        messages={chat.activeMessages}
        unreadCounts={chat.unreadCounts}
        loadingChannels={chat.loadingChannels}
        loadingMessages={chat.loadingMessages}
        onSendText={chat.sendTextMessage}
        onSendMedia={chat.sendMediaFile}
        onSendVoice={chat.sendVoiceMessage}
        onOpenDM={chat.openOrCreateDM}
        onCreateGroup={chat.createGroupChannel}
      />

      {/* Wardrobe Modal (Outfit Color Customization) */}
      {wardrobeOpen && (
        <WardrobeModal
          role={currentMember.role}
          displayName={currentMember.display_name}
          currentColor={myOutfitColor}
          onClose={() => setWardrobeOpen(false)}
          onSaveColor={handleSaveOutfitColor}
        />
      )}

      {/* Bottom-Right Translucent 4s New Message Toasts (Active Even in DND!) */}
      <ChatToastContainer
        toasts={chat.toasts}
        onClickToast={(channelId, toastId) => {
          chat.dismissToast(toastId);
          setActiveChannelId(channelId);
          setChatOpen(true);
        }}
        onDismiss={chat.dismissToast}
      />

      {/* Persistent Bottom HUD Toolbar */}
      {isClockedIn && (
        <HudToolbar
          currentMember={currentMember}
          currentZone={currentZone}
          powerSaver={powerSaver}
          onTogglePowerSaver={() => setPowerSaver((v) => !v)}
          isDnd={isDnd}
          statusNote={statusNote}
          onUpdateStatus={handleUpdateStatus}
          onTeleport={handleTeleport}
          onOpenMyDesk={() => setDeskTargetId(currentMember.id)}
          onOpenWardrobe={() => setWardrobeOpen(true)}
          onClockOut={() => void handleClockOut()}
          onOpenAttendanceHistory={() => setAttendanceModalOpen(true)}
          chatOpen={chatOpen}
          totalUnread={chat.totalUnread}
          onToggleChat={() => setChatOpen((v) => !v)}
        />
      )}

      {/* Clocked Out Rest Overlay (Removes Avatar from 3D Space) */}
      {!isClockedIn && (
        <ClockedOutOverlay
          workspaceName={workspaceState.name}
          memberName={currentMemberState.display_name}
          loading={clockBusy}
          loggingOut={isLoggingOut}
          onClockIn={() => void handleClockIn()}
          onOpenHistory={() => setAttendanceModalOpen(true)}
          onSignOut={() => void handleSignOut()}
        />
      )}

      {/* Attendance History Modal */}
      {attendanceModalOpen && (
        <AttendanceHistoryModal
          memberId={currentMember.id}
          onClose={() => setAttendanceModalOpen(false)}
        />
      )}
    </div>
  );
}
