"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { performSafeLogout } from "@/lib/auth-client";
import {
  computeDynamicOfficeLayout,
  computeMeetingRoomLayout,
  detectDynamicZone,
  formatZoneLabel,
  getMemberSpawnPosition,
} from "@/lib/office-layout";
import { normalizeRoomThemes } from "@/lib/office-theme";
import { ensureWorkspaceE2EEKey } from "@/utils/crypto";
import { useOfficePresence } from "@/hooks/useOfficePresence";
import { useChatSystem } from "@/hooks/useChatSystem";
import { useWebRTC } from "@/hooks/useWebRTC";
import {
  formatRoleLabel,
  formatSupabaseError,
  getStatusIndicator,
} from "@/lib/format";
import {
  getDesktopNotificationPermission,
  getNotificationUserEnabled,
  playMessageChime,
  requestDesktopNotificationPermission,
  sendDesktopCallNotification,
  setNotificationUserEnabled,
  startCallRingtoneLoop,
  unlockAudioOnFirstGesture,
} from "@/lib/notifications";
import { UserAvatar } from "@/components/common/UserAvatar";
import { HudToolbar } from "./HudToolbar";
import { VirtualDeskModal } from "./VirtualDeskModal";
import { WardrobeModal } from "./WardrobeModal";
import { OwnerCustomizationModal } from "./OwnerCustomizationModal";
import { StickyNotesWallModal } from "./StickyNotesWallModal";
import { ColleagueActionPopover } from "./ColleagueActionPopover";
import { ClockedOutOverlay } from "./ClockedOutOverlay";
import { AttendanceHistoryModal } from "./AttendanceHistoryModal";
import { VirtualPhoneDrawer } from "@/components/chat/VirtualPhoneDrawer";
import { ChatToastContainer } from "@/components/chat/ChatToastContainer";
import { CallOverlay } from "@/components/rtc/CallOverlay";
import { MeetingRoomPanel } from "@/components/rtc/MeetingRoomPanel";
import { MeetingRoomLobbyModal } from "@/components/rtc/MeetingRoomLobbyModal";
import type {
  MeetingRoom,
  PresenceUserState,
  WallStickyNote,
  Workspace,
  WorkspaceMember,
} from "@/types/database";
import {
  AlertTriangle,
  Armchair,
  Bell,
  BellOff,
  Building2,
  Check,
  Copy,
  Crown,
  DoorOpen,
  Loader2,
  LogOut,
  MapPin,
  Palette,
  Presentation,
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

const MeetingRoomScene3D = dynamic(
  () => import("./MeetingRoomScene3D").then((m) => m.MeetingRoomScene3D),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-slate-950 text-slate-400">
        <Loader2 className="h-8 w-8 animate-spin text-cyan-400" />
        <p className="text-xs">正在切換至獨立 3D 會議室空間...</p>
      </div>
    ),
  }
);

const OwnerOfficeScene3D = dynamic(
  () => import("./OwnerOfficeScene3D").then((m) => m.OwnerOfficeScene3D),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-slate-950 text-slate-400">
        <Loader2 className="h-8 w-8 animate-spin text-amber-400" />
        <p className="text-xs">正在進入老闆專屬獨立辦公室...</p>
      </div>
    ),
  }
);

interface StatusPopupAlert {
  id: number;
  tone: "info" | "warning" | "danger";
  title: string;
  message: string;
}

interface OfficeWorkspaceProps {
  workspace: Workspace;
  workspaceJoinPassword?: string | null;
  initialCurrentMember: WorkspaceMember;
  initialMembers: WorkspaceMember[];
  authAvatarUrl?: string | null;
}

export function OfficeWorkspace({
  workspace,
  workspaceJoinPassword = null,
  initialCurrentMember,
  initialMembers,
  authAvatarUrl = null,
}: OfficeWorkspaceProps) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [workspaceState, setWorkspaceState] = useState<Workspace | null>(
    workspace
  );
  const [resolvedJoinPassword, setResolvedJoinPassword] = useState<
    string | null
  >(workspaceJoinPassword ?? null);
  const [allMembers, setAllMembers] =
    useState<WorkspaceMember[]>(initialMembers);
  const [currentMemberState, setCurrentMemberState] =
    useState<WorkspaceMember | null>(initialCurrentMember);
  const [isLeavingOffice, setIsLeavingOffice] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const leaveLockRef = useRef(false);
  const logoutLockRef = useRef(false);

  // Non-null fallbacks solely for unconditional hook calls while tearing down on leave/logout
  const activeWorkspace = workspaceState ?? workspace;
  const currentMember = currentMemberState ?? initialCurrentMember;

  // Fully automatic background E2EE key derivation on entering office (zero manual password input)
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let effectivePassword = workspaceJoinPassword?.trim() || "";
      if (!effectivePassword) {
        const { data: secretRow } = await supabase
          .from("workspace_secrets")
          .select("join_password")
          .eq("workspace_id", activeWorkspace.id)
          .maybeSingle();
        if (cancelled) return;
        effectivePassword = secretRow?.join_password?.trim() || "";
        if (effectivePassword) {
          setResolvedJoinPassword(effectivePassword);
        }
      }
      await ensureWorkspaceE2EEKey(
        activeWorkspace.id,
        effectivePassword || activeWorkspace.id,
        activeWorkspace.invite_code
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [
    activeWorkspace.id,
    activeWorkspace.invite_code,
    supabase,
    workspaceJoinPassword,
  ]);

  const activeMembers = useMemo(
    () => allMembers.filter((m) => m.status === "active"),
    [allMembers]
  );

  const workspaceCapacity =
    activeWorkspace.max_capacity ?? activeWorkspace.max_seats ?? 7;

  // Normalized Three-Zone Independent Room Color Themes (lobby / boss / meeting)
  const roomThemes = useMemo(
    () => normalizeRoomThemes(activeWorkspace.room_themes),
    [activeWorkspace.room_themes]
  );

  // Dynamic programmatic 3D Office Layout (strictly 1 Column = 1 Department from departments_config)
  const layout = useMemo(
    () =>
      computeDynamicOfficeLayout(
        activeMembers,
        workspaceCapacity,
        activeWorkspace.departments_config
      ),
    [activeMembers, activeWorkspace.departments_config, workspaceCapacity]
  );

  // Main Office Spatial position & teleport
  const [myPosition, setMyPosition] = useState<[number, number]>(() => {
    const initActive = initialMembers.filter((m) => m.status === "active");
    const initLayout = computeDynamicOfficeLayout(
      initActive,
      workspace.max_capacity ?? workspace.max_seats ?? 6,
      workspace.departments_config
    );
    return getMemberSpawnPosition(initLayout, initialCurrentMember);
  });
  const [teleportSeq, setTeleportSeq] = useState(0);

  // Relocate avatar smoothly when seat_id / department / role is changed dynamically by Owner Admin
  const prevSeatSigRef = useRef(
    `${initialCurrentMember.seat_id ?? ""}|${initialCurrentMember.department ?? ""}|${initialCurrentMember.role}`
  );
  useEffect(() => {
    const nextSig = `${currentMember.seat_id ?? ""}|${currentMember.department ?? ""}|${currentMember.role}`;
    if (nextSig !== prevSeatSigRef.current) {
      prevSeatSigRef.current = nextSig;
      setMyPosition(getMemberSpawnPosition(layout, currentMember));
      setTeleportSeq((s) => s + 1);
    }
  }, [
    currentMember,
    currentMember.department,
    currentMember.role,
    currentMember.seat_id,
    layout,
  ]);

  // Attendance & Status
  const [isClockedIn, setIsClockedIn] = useState(
    initialCurrentMember.is_clocked_in
  );
  const [clockBusy, setClockBusy] = useState(false);
  const [isDnd, setIsDnd] = useState(initialCurrentMember.is_dnd);
  const [statusNote, setStatusNote] = useState(
    initialCurrentMember.status_note || "在線工作中"
  );
  const lastLocalStatusWriteAtRef = useRef<number>(0);
  const [myOutfitColor, setMyOutfitColor] = useState(
    initialCurrentMember.outfit_color || "#3b82f6"
  );
  const [myCustomModelUrl, setMyCustomModelUrl] = useState<string | null>(
    initialCurrentMember.custom_model_url ?? null
  );
  const [myIdleAnimName, setMyIdleAnimName] = useState<string | null>(
    initialCurrentMember.idle_anim_name ?? null
  );
  const [myMoveAnimName, setMyMoveAnimName] = useState<string | null>(
    initialCurrentMember.move_anim_name ?? null
  );
  const [myModelYOffset, setMyModelYOffset] = useState<number>(
    typeof initialCurrentMember.model_y_offset === "number"
      ? initialCurrentMember.model_y_offset
      : 0
  );

  // East-Wall Anonymous Sticky Notes Board State
  const [wallStickyNotes, setWallStickyNotes] = useState<WallStickyNote[]>([]);
  const [stickyWallOpen, setStickyWallOpen] = useState(false);

  // Independent Owner Private Office State
  const [inOwnerOffice, setInOwnerOffice] = useState(false);
  const [ownerCustomModalOpen, setOwnerCustomModalOpen] = useState(false);

  // Multi-room Meeting System State (with click-to-sit seat index & leave confirm modal)
  const [meetingRooms, setMeetingRooms] = useState<MeetingRoom[]>([]);
  const [meetingLobbyOpen, setMeetingLobbyOpen] = useState(false);
  const [activeMeetingRoom, setActiveMeetingRoom] =
    useState<MeetingRoom | null>(null);
  const [myMeetingSeatIndex, setMyMeetingSeatIndex] = useState<number | null>(
    null
  );
  const [myMeetingPos, setMyMeetingPos] = useState<[number, number]>([0, 2]);
  const [meetingTeleportSeq, setMeetingTeleportSeq] = useState(0);
  const [leaveMeetingConfirmOpen, setLeaveMeetingConfirmOpen] = useState(false);
  const [leavingMeeting, setLeavingMeeting] = useState(false);
  const [projectionExpanded, setProjectionExpanded] = useState(false);

  // Modals & Drawers
  const [deskTargetId, setDeskTargetId] = useState<string | null>(null);
  const [wardrobeOpen, setWardrobeOpen] = useState(false);
  const [colleaguePopoverId, setColleaguePopoverId] = useState<string | null>(
    null
  );
  const [chatOpen, setChatOpen] = useState(false);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [attendanceModalOpen, setAttendanceModalOpen] = useState(false);

  // Popup Notification Toggle State (localStorage persisted) + Status Popup Alert
  const [notifEnabled, setNotifEnabled] = useState(true);
  const [statusPopupAlert, setStatusPopupAlert] =
    useState<StatusPopupAlert | null>(null);
  const statusPopupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );

  const showStatusPopup = useCallback(
    (tone: "info" | "warning" | "danger", title: string, message: string) => {
      if (statusPopupTimerRef.current) {
        clearTimeout(statusPopupTimerRef.current);
      }
      const id = Date.now();
      setStatusPopupAlert({ id, tone, title, message });
      statusPopupTimerRef.current = setTimeout(() => {
        setStatusPopupAlert((prev) => (prev?.id === id ? null : prev));
      }, 2600);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (statusPopupTimerRef.current) {
        clearTimeout(statusPopupTimerRef.current);
      }
    };
  }, []);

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
    () =>
      detectDynamicZone(
        layout,
        myPosition[0],
        myPosition[1],
        Boolean(activeMeetingRoom),
        inOwnerOffice
      ),
    [activeMeetingRoom, inOwnerOffice, layout, myPosition]
  );

  // WebRTC Voice & Independent Meeting Room Projection Engine
  const webrtc = useWebRTC({
    workspaceId: activeWorkspace.id,
    currentMember,
    isClockedIn: isClockedIn && !isLoggingOut,
    isDnd,
    activeMeetingRoomId: activeMeetingRoom?.id ?? null,
  });

  // Realtime Spatial Presence Engine (syncs main-office coords OR meeting room chair/coords + mic mute state)
  const { peers, onlineList } = useOfficePresence({
    workspaceId: activeWorkspace.id,
    currentMember,
    authAvatarUrl,
    outfitColor: myOutfitColor,
    customModelUrl: myCustomModelUrl,
    idleAnimName: myIdleAnimName,
    moveAnimName: myMoveAnimName,
    modelYOffset: myModelYOffset,
    isClockedIn: isClockedIn && !isLoggingOut,
    position: activeMeetingRoom ? myMeetingPos : myPosition,
    zone: currentZone,
    activeMeetingRoomId: activeMeetingRoom?.id ?? null,
    meetingSeatIndex: activeMeetingRoom ? myMeetingSeatIndex : null,
    isDnd,
    statusNote,
    inMeetingAudio: webrtc.inMeetingAudio,
    meetingMuted: webrtc.meetingMuted,
    isSharingScreen: Boolean(webrtc.localScreenStream),
  });

  // Sync initial popup notification preference & unlock Web AudioContext
  useEffect(() => {
    setNotifEnabled(getNotificationUserEnabled());
    return unlockAudioOnFirstGesture();
  }, []);

  const handleTogglePopupNotification = useCallback(async () => {
    const nextEnabled = !notifEnabled;
    setNotifEnabled(nextEnabled);
    setNotificationUserEnabled(nextEnabled);

    if (nextEnabled) {
      playMessageChime();
      showStatusPopup(
        "info",
        "彈窗通知已開啟",
        "已開啟彈窗通知，收到訊息將即時跳出提醒"
      );
      if (getDesktopNotificationPermission() === "default") {
        void requestDesktopNotificationPermission();
      }
    } else {
      showStatusPopup(
        "danger",
        "彈窗通知已關閉",
        "已關閉彈窗通知，將不會跳出新訊息浮窗提醒"
      );
    }
  }, [notifEnabled, showStatusPopup]);

  // Multimedia Chat & Floating Interactive Popup Notification Engine
  const chat = useChatSystem({
    workspaceId: activeWorkspace.id,
    inviteCode: activeWorkspace.invite_code,
    joinPassword: resolvedJoinPassword,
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

  // Synthesized incoming call ringtone + desktop call notification (respects DND & popup toggle)
  useEffect(() => {
    const incoming = webrtc.incomingCall;
    if (!incoming || isDnd) return;

    const stopRingtone = startCallRingtoneLoop();
    let callDesktopNotif: Notification | null = null;

    if (
      typeof document !== "undefined" &&
      document.hidden &&
      getNotificationUserEnabled()
    ) {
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
          setDeskTargetId(null);
          setWardrobeOpen(false);
          setMeetingLobbyOpen(false);
          setOwnerCustomModalOpen(false);
        },
      });
    }

    return () => {
      stopRingtone();
      callDesktopNotif?.close();
    };
  }, [isDnd, webrtc.incomingCall]);

  // Active attendees inside the current independent Meeting Room (with instant self fallback + live mic state)
  const meetingRoomPeers = useMemo<PresenceUserState[]>(() => {
    if (!activeMeetingRoom) return [];
    const inRoom = onlineList
      .filter((p) => p.activeMeetingRoomId === activeMeetingRoom.id)
      .map((p) =>
        p.memberId === currentMember.id
          ? {
              ...p,
              meetingSeatIndex: myMeetingSeatIndex,
              inMeetingAudio: webrtc.inMeetingAudio,
              meetingMuted: webrtc.meetingMuted,
              isSharingScreen: Boolean(webrtc.localScreenStream),
            }
          : p
      );

    if (inRoom.some((p) => p.memberId === currentMember.id)) {
      return inRoom;
    }

    const selfExisting = onlineList.find(
      (p) => p.memberId === currentMember.id
    );
    const selfFallback: PresenceUserState = selfExisting
      ? {
          ...selfExisting,
          zone: "meeting_room",
          activeMeetingRoomId: activeMeetingRoom.id,
          meetingSeatIndex: myMeetingSeatIndex,
          inMeetingAudio: webrtc.inMeetingAudio,
          meetingMuted: webrtc.meetingMuted,
          isSharingScreen: Boolean(webrtc.localScreenStream),
        }
      : {
          memberId: currentMember.id,
          userId: currentMember.user_id,
          displayName: currentMember.display_name,
          role: currentMember.role,
          jobTitle: currentMember.job_title || "",
          department: currentMember.department || "綜合部",
          avatarColor: currentMember.profiles?.avatar_color || "#6366f1",
          avatarUrl: currentMember.profiles?.avatar_url || authAvatarUrl || null,
          outfitColor: myOutfitColor,
          customModelUrl: myCustomModelUrl,
          idleAnimName: myIdleAnimName,
          moveAnimName: myMoveAnimName,
          modelYOffset: myModelYOffset,
          seatId: currentMember.seat_id,
          x: myMeetingPos[0],
          z: myMeetingPos[1],
          zone: "meeting_room",
          activeMeetingRoomId: activeMeetingRoom.id,
          meetingSeatIndex: myMeetingSeatIndex,
          status: isDnd ? "dnd" : "online",
          isDnd,
          statusNote,
          inMeetingAudio: webrtc.inMeetingAudio,
          meetingMuted: webrtc.meetingMuted,
          isSharingScreen: Boolean(webrtc.localScreenStream),
          updatedAt: Date.now(),
        };
    return [selfFallback, ...inRoom];
  }, [
    activeMeetingRoom,
    authAvatarUrl,
    currentMember.department,
    currentMember.display_name,
    currentMember.id,
    currentMember.job_title,
    currentMember.profiles?.avatar_color,
    currentMember.profiles?.avatar_url,
    currentMember.role,
    currentMember.seat_id,
    currentMember.user_id,
    isDnd,
    myMeetingPos,
    myMeetingSeatIndex,
    myCustomModelUrl,
    myIdleAnimName,
    myMoveAnimName,
    myModelYOffset,
    myOutfitColor,
    onlineList,
    statusNote,
    webrtc.inMeetingAudio,
    webrtc.localScreenStream,
    webrtc.meetingMuted,
  ]);

  // Reload active meeting rooms helper
  const refreshMeetingRooms = useCallback(async () => {
    const { data, error } = await supabase
      .from("meeting_rooms")
      .select("*")
      .eq("workspace_id", workspace.id)
      .eq("is_active", true)
      .order("created_at", { ascending: true });
    if (!error && data) {
      setMeetingRooms(data as MeetingRoom[]);
    }
  }, [supabase, workspace.id]);

  // Reload East-wall anonymous sticky notes helper
  const refreshWallStickyNotes = useCallback(async () => {
    const { data, error } = await supabase
      .from("wall_sticky_notes")
      .select("*")
      .eq("workspace_id", workspace.id)
      .order("created_at", { ascending: false })
      .limit(80);
    if (!error && data) {
      setWallStickyNotes(data as WallStickyNote[]);
    }
  }, [supabase, workspace.id]);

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
        setMyCustomModelUrl(mine.custom_model_url ?? null);
        setMyIdleAnimName(mine.idle_anim_name ?? null);
        setMyMoveAnimName(mine.move_anim_name ?? null);
        setMyModelYOffset(
          typeof mine.model_y_offset === "number" ? mine.model_y_offset : 0
        );
        // Sync externally updated status (e.g. from another tab) without stomping an in-flight local write
        if (Date.now() - lastLocalStatusWriteAtRef.current > 1500) {
          setStatusNote(mine.status_note || "在線工作中");
          setIsDnd(Boolean(mine.is_dnd));
        }
      }
    }
  }, [currentMember.id, router, supabase, webrtc, workspace.id]);

  // Load initial active meeting rooms & anonymous sticky notes on mount
  useEffect(() => {
    void refreshMeetingRooms();
    void refreshWallStickyNotes();
  }, [refreshMeetingRooms, refreshWallStickyNotes]);

  // Realtime sync of workspace_members, workspaces (decor/poster/whiteboard/capacity), meeting_rooms + Soft Offboarding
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
          if (updated?.id) {
            setAllMembers((prev) =>
              prev.map((m) =>
                m.id === updated.id ? { ...m, ...updated } : m
              )
            );
            if (
              updated.id === currentMember.id &&
              Date.now() - lastLocalStatusWriteAtRef.current > 1500
            ) {
              if (typeof updated.status_note === "string") {
                setStatusNote(updated.status_note || "在線工作中");
              }
              if (typeof updated.is_dnd === "boolean") {
                setIsDnd(updated.is_dnd);
              }
            }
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
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "meeting_rooms",
          filter: `workspace_id=eq.${workspace.id}`,
        },
        (payload) => {
          const updatedRoom = payload.new as Partial<MeetingRoom> | undefined;
          if (updatedRoom?.id && updatedRoom.is_active === false) {
            setActiveMeetingRoom((prev) =>
              prev?.id === updatedRoom.id ? null : prev
            );
          }
          void refreshMeetingRooms();
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "wall_sticky_notes",
          filter: `workspace_id=eq.${workspace.id}`,
        },
        () => {
          void refreshWallStickyNotes();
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
    refreshMeetingRooms,
    refreshMembers,
    refreshWallStickyNotes,
    router,
    supabase,
    webrtc,
    workspace.id,
  ]);

  // Update status_note & DND mode in DB + immediate local & Presence sync
  const handleUpdateStatus = useCallback(
    async (nextNote: string, nextDnd: boolean) => {
      const normalizedNote = nextNote.trim() || "在線工作中";
      const nowIso = new Date().toISOString();
      lastLocalStatusWriteAtRef.current = Date.now();
      setStatusNote(normalizedNote);
      setIsDnd(nextDnd);
      setCurrentMemberState((prev) =>
        prev
          ? {
              ...prev,
              status_note: normalizedNote,
              is_dnd: nextDnd,
              updated_at: nowIso,
            }
          : prev
      );
      setAllMembers((prev) =>
        prev.map((m) =>
          m.id === currentMember.id
            ? {
                ...m,
                status_note: normalizedNote,
                is_dnd: nextDnd,
                updated_at: nowIso,
              }
            : m
        )
      );
      await supabase
        .from("workspace_members")
        .update({ status_note: normalizedNote, is_dnd: nextDnd })
        .eq("id", currentMember.id);
    },
    [currentMember.id, supabase]
  );

  // Close room if we were the last remaining participant inside it
  const closeMeetingRoomIfEmpty = useCallback(
    async (roomId: string) => {
      const othersInRoom = Object.values(peersLatestRef.current).filter(
        (p) =>
          p.memberId !== currentMember.id && p.activeMeetingRoomId === roomId
      );
      if (othersInRoom.length === 0) {
        setMeetingRooms((prev) => prev.filter((r) => r.id !== roomId));
        await supabase
          .from("meeting_rooms")
          .update({
            is_active: false,
            closed_at: new Date().toISOString(),
          })
          .eq("id", roomId);
      }
    },
    [currentMember.id, supabase]
  );

  // Enter an independent 3D Meeting Room (picks first unoccupied chair + sets status to 開會中)
  const handleEnterMeetingRoom = useCallback(
    (room: MeetingRoom) => {
      if (activeMeetingRoom && activeMeetingRoom.id !== room.id) {
        webrtc.leaveMeetingAudio();
        void webrtc.stopScreenShare();
        void closeMeetingRoomIfEmpty(activeMeetingRoom.id);
      }
      setInOwnerOffice(false);
      setOwnerCustomModalOpen(false);
      setMeetingLobbyOpen(false);
      setLeaveMeetingConfirmOpen(false);
      setProjectionExpanded(false);

      const roomSpec = computeMeetingRoomLayout(room.capacity ?? 7);
      const takenSeats = new Set<number>();
      Object.values(peersLatestRef.current).forEach((p) => {
        if (
          p.memberId !== currentMember.id &&
          p.activeMeetingRoomId === room.id &&
          typeof p.meetingSeatIndex === "number"
        ) {
          takenSeats.add(p.meetingSeatIndex);
        }
      });
      const initialChair =
        roomSpec.chairs.find((c) => !takenSeats.has(c.index)) ??
        roomSpec.chairs[0];

      setMyMeetingSeatIndex(initialChair.index);
      setMyMeetingPos([initialChair.x, initialChair.z]);
      setMeetingTeleportSeq((s) => s + 1);
      setActiveMeetingRoom(room);
      setMeetingRooms((prev) =>
        prev.some((r) => r.id === room.id) ? prev : [...prev, room]
      );
      void handleUpdateStatus("開會中", isDnd);
    },
    [
      activeMeetingRoom,
      closeMeetingRoomIfEmpty,
      currentMember.id,
      handleUpdateStatus,
      isDnd,
      webrtc,
    ]
  );

  // Leave current independent 3D Meeting Room -> restore main office & 在線工作中
  const handleLeaveMeetingRoom = useCallback(
    async (customReturnPos?: [number, number]) => {
      if (!activeMeetingRoom || leavingMeeting) return;
      const roomToLeave = activeMeetingRoom;
      setLeavingMeeting(true);
      setLeaveMeetingConfirmOpen(false);
      setProjectionExpanded(false);
      try {
        webrtc.leaveMeetingAudio();
        await webrtc.stopScreenShare();
        await closeMeetingRoomIfEmpty(roomToLeave.id);
        setActiveMeetingRoom(null);
        setMyMeetingSeatIndex(null);
        await handleUpdateStatus("在線工作中", isDnd);
        setMyPosition(customReturnPos ?? layout.meetingDoor.returnPos);
        setTeleportSeq((s) => s + 1);
      } finally {
        setLeavingMeeting(false);
      }
    },
    [
      activeMeetingRoom,
      closeMeetingRoomIfEmpty,
      handleUpdateStatus,
      isDnd,
      layout.meetingDoor.returnPos,
      leavingMeeting,
      webrtc,
    ]
  );

  const handleCancelLeaveMeeting = useCallback(() => {
    setLeaveMeetingConfirmOpen(false);
    if (activeMeetingRoom && myMeetingSeatIndex === null) {
      const roomSpec = computeMeetingRoomLayout(activeMeetingRoom.capacity ?? 7);
      setMyMeetingPos(roomSpec.exitDoor.returnPos);
      setMeetingTeleportSeq((s) => s + 1);
    }
  }, [activeMeetingRoom, myMeetingSeatIndex]);

  // Triggered when clicking or walking near North-Left Owner Office Door
  const handleTriggerOwnerDoor = useCallback(() => {
    if (currentMember.role === "owner") {
      setInOwnerOffice(true);
    } else {
      showStatusPopup(
        "warning",
        "無法進入老闆辦公室",
        "此為老闆專屬辦公室，僅限公司老闆進入"
      );
      setMyPosition(layout.ownerDoor.returnPos);
      setTeleportSeq((s) => s + 1);
    }
  }, [currentMember.role, layout.ownerDoor.returnPos, showStatusPopup]);

  const handleExitOwnerOffice = useCallback(() => {
    setInOwnerOffice(false);
    setOwnerCustomModalOpen(false);
    setMyPosition(layout.ownerDoor.returnPos);
    setTeleportSeq((s) => s + 1);
  }, [layout.ownerDoor.returnPos]);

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

  // Update custom 3D `.glb` model URL + Idle/Move animation overrides + vertical height offset in DB & Presence
  const handleSaveCustomModel = useCallback(
    async (
      modelUrl: string | null,
      idleAnimName?: string | null,
      moveAnimName?: string | null,
      modelYOffset?: number
    ) => {
      const nextIdle = modelUrl ? idleAnimName ?? null : null;
      const nextMove = modelUrl ? moveAnimName ?? null : null;
      const nextYOffset =
        modelUrl && typeof modelYOffset === "number" && Number.isFinite(modelYOffset)
          ? Math.max(-0.5, Math.min(0.5, Number(modelYOffset.toFixed(2))))
          : 0;

      const { error } = await supabase
        .from("workspace_members")
        .update({
          custom_model_url: modelUrl,
          idle_anim_name: nextIdle,
          move_anim_name: nextMove,
          model_y_offset: nextYOffset,
        })
        .eq("id", currentMember.id);
      if (error) {
        throw new Error(
          formatSupabaseError(
            error,
            "更新自訂 3D 模型或高度／動作設定失敗，請確認已執行 supabase/update_office_v9.sql"
          )
        );
      }
      setMyCustomModelUrl(modelUrl);
      setMyIdleAnimName(nextIdle);
      setMyMoveAnimName(nextMove);
      setMyModelYOffset(nextYOffset);
      setCurrentMemberState((prev) =>
        prev
          ? {
              ...prev,
              custom_model_url: modelUrl,
              idle_anim_name: nextIdle,
              move_anim_name: nextMove,
              model_y_offset: nextYOffset,
            }
          : prev
      );
      setAllMembers((prev) =>
        prev.map((m) =>
          m.id === currentMember.id
            ? {
                ...m,
                custom_model_url: modelUrl,
                idle_anim_name: nextIdle,
                move_anim_name: nextMove,
                model_y_offset: nextYOffset,
              }
            : m
        )
      );
    },
    [currentMember.id, supabase]
  );

  // Quick Teleport (Owner "老闆辦公室" button enters Owner Private Office; Lounge returns to main office)
  const handleTeleport = useCallback(
    (target: "seat" | "lounge") => {
      if (target === "seat" && currentMember.role === "owner") {
        if (activeMeetingRoom) {
          void handleLeaveMeetingRoom().then(() => setInOwnerOffice(true));
          return;
        }
        setInOwnerOffice(true);
        return;
      }

      const nextPos: [number, number] =
        target === "seat"
          ? getMemberSpawnPosition(layout, currentMember)
          : layout.lounge.teleportPos;

      if (inOwnerOffice) {
        setInOwnerOffice(false);
        setOwnerCustomModalOpen(false);
      }
      if (activeMeetingRoom) {
        void handleLeaveMeetingRoom(nextPos);
        return;
      }
      setMyPosition(nextPos);
      setTeleportSeq((s) => s + 1);
    },
    [
      activeMeetingRoom,
      currentMember,
      handleLeaveMeetingRoom,
      inOwnerOffice,
      layout,
    ]
  );

  // Leave Office (Bottom-Left HUD): records clock_out, unsubscribes Realtime channels,
  // resets active workspace state and returns to Workspace Hub ("/") WITHOUT calling signOut()!
  const handleLeaveOffice = useCallback(async () => {
    if (leaveLockRef.current || isLeavingOffice || isLoggingOut) return;
    leaveLockRef.current = true;
    setIsLeavingOffice(true);
    setClockBusy(true);
    try {
      if (activeMeetingRoom) {
        try {
          await closeMeetingRoomIfEmpty(activeMeetingRoom.id);
        } catch {
          // Best-effort empty room cleanup
        }
        setActiveMeetingRoom(null);
        setMyMeetingSeatIndex(null);
      }
      setInOwnerOffice(false);
      setOwnerCustomModalOpen(false);
      setLeaveMeetingConfirmOpen(false);
      webrtc.cleanupAll();

      // Record leave / clock-out attendance for this office
      try {
        await supabase.from("attendance_logs").insert({
          workspace_id: workspace.id,
          member_id: currentMember.id,
          user_id: currentMember.user_id,
          action: "clock_out",
          note: "離開辦公室並返回選擇大廳",
        });
        await supabase
          .from("workspace_members")
          .update({ is_clocked_in: false, status_note: "在線工作中" })
          .eq("id", currentMember.id);
      } catch {
        // Proceed leaving even if attendance log fails transiently
      }

      // Actively tear down all Realtime channels for this workspace (NO signOut!)
      try {
        await Promise.race([
          supabase.removeAllChannels(),
          new Promise<void>((resolve) => setTimeout(resolve, 700)),
        ]);
      } catch {
        // Ignore channel cleanup errors
      }

      setIsClockedIn(false);
      setWorkspaceState(null);
      setCurrentMemberState(null);
      setAllMembers([]);

      router.refresh();
      router.replace("/");
      setTimeout(() => {
        if (window.location.pathname !== "/") {
          window.location.assign("/");
        }
      }, 900);
    } finally {
      setClockBusy(false);
    }
  }, [
    activeMeetingRoom,
    closeMeetingRoomIfEmpty,
    currentMember.id,
    currentMember.user_id,
    isLeavingOffice,
    isLoggingOut,
    router,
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
      setMyPosition(getMemberSpawnPosition(layout, currentMember));
      setTeleportSeq((s) => s + 1);
      setIsClockedIn(true);
    } finally {
      setClockBusy(false);
    }
  }, [currentMember, layout, supabase, workspace.id]);

  const handleSignOut = useCallback(async () => {
    if (logoutLockRef.current || isLoggingOut) return;
    logoutLockRef.current = true;
    setIsLoggingOut(true);

    if (activeMeetingRoom) {
      try {
        await closeMeetingRoomIfEmpty(activeMeetingRoom.id);
      } catch {
        // Best-effort room cleanup during sign out
      }
    }

    await performSafeLogout({
      supabase,
      onBeforeSignOut: () => {
        webrtc.cleanupAll();
        setIsClockedIn(false);
        setActiveMeetingRoom(null);
        setInOwnerOffice(false);
      },
      onResetState: () => {
        setWorkspaceState(null);
        setCurrentMemberState(null);
        setAllMembers([]);
        setWelcomeCreds(null);
        setDeskTargetId(null);
        setColleaguePopoverId(null);
        setMeetingLobbyOpen(false);
        setOwnerCustomModalOpen(false);
        setLeaveMeetingConfirmOpen(false);
        setChatOpen(false);
      },
    });
  }, [
    activeMeetingRoom,
    closeMeetingRoomIfEmpty,
    isLoggingOut,
    supabase,
    webrtc,
  ]);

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
      stickyWallOpen ||
      meetingLobbyOpen ||
      ownerCustomModalOpen ||
      leaveMeetingConfirmOpen ||
      projectionExpanded ||
      colleaguePopoverMember ||
      attendanceModalOpen ||
      !isClockedIn ||
      webrtc.incomingCall
  );

  // Immediately show clean transition screen once leaving office or signing out
  if (isLeavingOffice || isLoggingOut || !workspaceState || !currentMemberState) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center gap-3 bg-slate-950 text-slate-300">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-400" />
        <p className="text-sm font-medium">
          {isLeavingOffice
            ? "正在記錄離開時間並返回「選擇辦公室大廳」..."
            : "正在清除連線並安全登出帳號..."}
        </p>
      </div>
    );
  }

  const mySeatBadgeText =
    currentMember.role === "owner"
      ? inOwnerOffice
        ? "目前位置：老闆專屬辦公室"
        : "前往：老闆專屬辦公室"
      : currentMember.seat_id
      ? `我的座位：${currentMember.seat_id}`
      : "目前位置：流動工位區";

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-slate-950 select-none">
      {/* Top Floating Workspace Header */}
      <header className="pointer-events-none fixed top-4 right-4 left-4 z-20 flex flex-wrap items-start justify-between gap-2.5">
        {/* Top-Left: Company Pill + Persistent Personal Seat Badge */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/88 px-3.5 py-2 shadow-xl backdrop-blur-xl">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-400">
              {activeMeetingRoom ? (
                <Presentation className="h-4 w-4 text-cyan-300" />
              ) : inOwnerOffice ? (
                <Crown className="h-4 w-4 text-amber-400" />
              ) : (
                <Building2 className="h-4 w-4" />
              )}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-bold text-white">
                  {workspaceState.name}
                </h1>
                <span
                  className={`rounded-lg px-2 py-0.5 text-[10px] font-semibold ${
                    activeMeetingRoom
                      ? "bg-cyan-500/20 text-cyan-300"
                      : inOwnerOffice
                      ? "bg-amber-500/20 text-amber-300"
                      : "bg-indigo-500/15 text-indigo-300"
                  }`}
                >
                  {activeMeetingRoom
                    ? `會議中：${activeMeetingRoom.name}（${activeMeetingRoom.capacity ?? 7}人）`
                    : inOwnerOffice
                    ? "老闆專屬獨立辦公室"
                    : formatZoneLabel(currentZone)}
                </span>
              </div>
              <p className="hidden text-[10px] text-slate-400 xl:block">
                {activeMeetingRoom
                  ? "點擊空椅子即可入座 · 點擊左側大門可確認離開會議室"
                  : inOwnerOffice
                  ? "點擊「裝潢與空間客製化」調整地板／牆色／桌風 · 點擊左側大門返回主辦公室"
                  : workspaceState.welcome_banner?.trim() ||
                    "點擊地板或 WASD 移動 · 左門：老闆辦公室｜海報｜白板｜右門：會議室"}
              </p>
            </div>
          </div>

          {/* Persistent Top-Left Personal Seat / Location Badge */}
          <button
            type="button"
            onClick={() => handleTeleport("seat")}
            title={
              currentMember.role === "owner"
                ? "點擊進入老闆專屬獨立辦公室"
                : "點擊快速返回我的專屬座位"
            }
            className={`inline-flex items-center gap-2 rounded-2xl border px-3.5 py-2.5 text-xs font-semibold shadow-xl backdrop-blur-xl transition ${
              currentMember.role === "owner"
                ? "border-amber-400/50 bg-slate-950/90 text-amber-300 hover:bg-slate-900"
                : currentMember.seat_id
                ? "border-emerald-400/45 bg-slate-950/90 text-emerald-300 hover:bg-slate-900"
                : "border-teal-400/45 bg-slate-950/90 text-teal-300 hover:bg-slate-900"
            }`}
          >
            {currentMember.role === "owner" ? (
              <Crown className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            ) : currentMember.seat_id ? (
              <Armchair className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            ) : (
              <MapPin className="h-3.5 w-3.5 shrink-0 text-teal-400" />
            )}
            <span>{mySeatBadgeText}</span>
            {currentMember.role !== "owner" && currentMember.department && (
              <span className="rounded-md bg-slate-800/90 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                {currentMember.department}
              </span>
            )}
          </button>
        </div>

        {/* Top-Right HUD Controls */}
        <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-2">
          {/* Owner Private Office Controls: Customization Studio + Exit Suite */}
          {inOwnerOffice && !activeMeetingRoom && (
            <>
              <button
                type="button"
                onClick={() => setOwnerCustomModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-2xl bg-amber-500 px-3.5 py-2 text-xs font-bold text-slate-950 shadow-xl transition hover:bg-amber-400"
              >
                <Palette className="h-3.5 w-3.5" />
                <span>裝潢與空間客製化</span>
              </button>
              <button
                type="button"
                onClick={handleExitOwnerOffice}
                className="inline-flex items-center gap-1.5 rounded-2xl border border-amber-400/50 bg-slate-900/95 px-3.5 py-2 text-xs font-bold text-amber-200 shadow-xl transition hover:bg-slate-800"
              >
                <DoorOpen className="h-3.5 w-3.5" />
                <span>返回主辦公室</span>
              </button>
            </>
          )}

          {/* Prominent Leave Meeting Room Button (opens confirmation dialog) */}
          {activeMeetingRoom && (
            <button
              type="button"
              disabled={leavingMeeting}
              onClick={() => setLeaveMeetingConfirmOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-2xl border border-rose-400/60 bg-rose-600 px-3.5 py-2 text-xs font-bold text-white shadow-xl transition hover:bg-rose-500 disabled:opacity-60"
            >
              {leavingMeeting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <DoorOpen className="h-3.5 w-3.5" />
              )}
              <span>離開會議室</span>
            </button>
          )}

          {!activeMeetingRoom && !inOwnerOffice && (
            <div className="hidden items-center gap-1.5 rounded-2xl border border-slate-800 bg-slate-900/85 px-3 py-2 text-xs text-slate-300 backdrop-blur-xl 2xl:flex">
              <VolumeX className="h-3.5 w-3.5 text-slate-400" />
              <span>全場預設靜音</span>
            </div>
          )}

          <div className="hidden items-center gap-1.5 rounded-2xl border border-slate-800 bg-slate-900/85 px-3 py-2 text-xs text-slate-200 backdrop-blur-xl sm:flex">
            <Users className="h-3.5 w-3.5 text-emerald-400" />
            <span>{onlineList.length} 人在線</span>
          </div>

          {/* High-Contrast Popup Notification Toggle:
              ON = Black bg + Yellow text | OFF = Black bg + Red text */}
          <button
            type="button"
            onClick={() => void handleTogglePopupNotification()}
            title={
              notifEnabled
                ? "目前：彈窗通知已開啟（點擊關閉浮窗提醒）"
                : "目前：彈窗通知已關閉（點擊重新開啟）"
            }
            className={`inline-flex items-center gap-1.5 rounded-2xl px-3 py-2 text-xs font-bold shadow-lg transition ${
              notifEnabled
                ? "border border-amber-400/60 bg-zinc-950 text-amber-400 hover:border-amber-300 hover:bg-zinc-900"
                : "border border-red-500/70 bg-zinc-950 text-red-400 hover:border-red-400 hover:bg-zinc-900"
            }`}
          >
            {notifEnabled ? (
              <>
                <Bell className="h-3.5 w-3.5 text-amber-400" />
                <span>通知：開啟</span>
              </>
            ) : (
              <>
                <BellOff className="h-3.5 w-3.5 text-red-400" />
                <span>通知：已關閉</span>
              </>
            )}
          </button>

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
                {currentMember.job_title?.trim() ||
                  formatRoleLabel(currentMember.role)}
                {currentMember.seat_id ? ` · ${currentMember.seat_id}` : ""}
              </div>
            </div>
          </button>

          <button
            type="button"
            disabled={isLoggingOut}
            onClick={() => void handleSignOut()}
            title="登出 Google 帳號並返回登入頁"
            className="inline-flex items-center gap-1.5 rounded-2xl border border-rose-500/35 bg-slate-900/90 px-3 py-2 text-xs font-semibold text-rose-300 backdrop-blur-xl transition hover:bg-rose-500/20 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isLoggingOut ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <LogOut className="h-3.5 w-3.5" />
            )}
            <span className="hidden md:inline">登出帳號</span>
          </button>
        </div>
      </header>

      {/* Center-Top Status Popup Alert (Notification ON/OFF with Red Text when OFF, or Owner-Only Door Guard) */}
      {statusPopupAlert && (
        <div
          role="alert"
          className={`animate-popup-in fixed top-20 left-1/2 z-50 flex w-[92vw] max-w-md -translate-x-1/2 items-start gap-3 rounded-2xl border px-4 py-3.5 shadow-2xl backdrop-blur-xl ${
            statusPopupAlert.tone === "danger"
              ? "border-red-500/75 bg-zinc-950/95 text-red-400"
              : statusPopupAlert.tone === "warning"
              ? "border-amber-400/65 bg-zinc-950/95 text-amber-300"
              : "border-emerald-400/55 bg-slate-900/95 text-emerald-200"
          }`}
        >
          <div className="mt-0.5 shrink-0">
            {statusPopupAlert.tone === "danger" ? (
              <BellOff className="h-5 w-5 text-red-400" />
            ) : statusPopupAlert.tone === "warning" ? (
              <AlertTriangle className="h-5 w-5 text-amber-400" />
            ) : (
              <Bell className="h-5 w-5 text-emerald-400" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div
              className={`text-xs font-bold ${
                statusPopupAlert.tone === "danger"
                  ? "text-red-400"
                  : statusPopupAlert.tone === "warning"
                  ? "text-amber-300"
                  : "text-emerald-300"
              }`}
            >
              {statusPopupAlert.title}
            </div>
            <p
              className={`mt-0.5 text-xs leading-relaxed font-medium ${
                statusPopupAlert.tone === "danger"
                  ? "text-red-400"
                  : statusPopupAlert.tone === "warning"
                  ? "text-amber-200"
                  : "text-slate-200"
              }`}
            >
              {statusPopupAlert.message}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setStatusPopupAlert(null)}
            className="rounded-lg p-1 opacity-70 transition hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* One-time Welcome Banner showing newly created invite_code & join_password */}
      {welcomeCreds && (
        <div className="fixed top-20 left-1/2 z-30 w-[92vw] max-w-lg -translate-x-1/2 rounded-3xl border border-emerald-500/35 bg-slate-900/95 p-4 shadow-2xl backdrop-blur-xl">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-300">
              <Sparkles className="h-4 w-4" />
              <span>
                歡迎來到「{welcomeCreds.workspace_name}」！邀請資訊如下：
              </span>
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

      {/* Main Viewport: Independent 3D Meeting Room | Independent Owner Suite | Main Dynamic 3D Office */}
      <main className="h-full w-full">
        {activeMeetingRoom ? (
          <MeetingRoomScene3D
            room={activeMeetingRoom}
            roomTheme={roomThemes.meeting}
            floorStyle={workspaceState.floor_style}
            wallColor={workspaceState.wall_color}
            deskTheme={workspaceState.desk_theme}
            currentMember={currentMember}
            myOutfitColor={myOutfitColor}
            myCustomModelUrl={myCustomModelUrl}
            myIdleAnimName={myIdleAnimName}
            myMoveAnimName={myMoveAnimName}
            myModelYOffset={myModelYOffset}
            myStatusNote={statusNote}
            myIsDnd={isDnd}
            mySeatIndex={myMeetingSeatIndex}
            myPosition={myMeetingPos}
            teleportSeq={meetingTeleportSeq}
            attendees={meetingRoomPeers}
            activeMembers={activeMembers}
            activeProjectionStream={webrtc.activeProjectionStream}
            hideHtmlOverlays={hasOpenModal}
            onMovePosition={(nextPos, seatIdx) => {
              setMyMeetingPos(nextPos);
              setMyMeetingSeatIndex(seatIdx);
            }}
            onClickColleague={(m) => setColleaguePopoverId(m.id)}
            onRequestLeaveMeeting={() => setLeaveMeetingConfirmOpen(true)}
            onExpandProjection={() => setProjectionExpanded(true)}
          />
        ) : inOwnerOffice ? (
          <OwnerOfficeScene3D
            workspaceName={workspaceState.name}
            posterUrl={workspaceState.poster_url}
            welcomeBanner={workspaceState.welcome_banner}
            roomTheme={roomThemes.boss}
            floorStyle={workspaceState.floor_style}
            wallColor={workspaceState.wall_color}
            deskTheme={workspaceState.desk_theme}
            currentMember={currentMember}
            myOutfitColor={myOutfitColor}
            myCustomModelUrl={myCustomModelUrl}
            myIdleAnimName={myIdleAnimName}
            myMoveAnimName={myMoveAnimName}
            myModelYOffset={myModelYOffset}
            statusNote={statusNote}
            isDnd={isDnd}
            hideHtmlOverlays={hasOpenModal}
            onClickExecutiveDesk={() => setDeskTargetId(currentMember.id)}
            onOpenCustomization={() => setOwnerCustomModalOpen(true)}
            onExitOwnerOffice={handleExitOwnerOffice}
          />
        ) : (
          <OfficeScene3D
            layout={layout}
            workspaceName={workspaceState.name}
            posterUrl={workspaceState.poster_url}
            whiteboardText={workspaceState.whiteboard_text}
            welcomeBanner={workspaceState.welcome_banner}
            bannerText={workspaceState.banner_text}
            bannerStyle={workspaceState.banner_style}
            leftScreenUrl={workspaceState.left_screen_url}
            leftScreenType={workspaceState.left_screen_type}
            wallStickyNotes={wallStickyNotes}
            roomTheme={roomThemes.lobby}
            floorStyle={workspaceState.floor_style}
            wallColor={workspaceState.wall_color}
            deskTheme={workspaceState.desk_theme}
            activeMeetingCount={meetingRooms.length}
            currentMember={currentMember}
            myOutfitColor={myOutfitColor}
            myCustomModelUrl={myCustomModelUrl}
            myIdleAnimName={myIdleAnimName}
            myMoveAnimName={myMoveAnimName}
            myModelYOffset={myModelYOffset}
            myStatusNote={statusNote}
            myIsDnd={isDnd}
            activeMembers={activeMembers}
            myPosition={myPosition}
            teleportSeq={teleportSeq}
            peers={peers}
            hideHtmlOverlays={hasOpenModal}
            onMovePosition={setMyPosition}
            onClickDesk={(m) => setDeskTargetId(m.id)}
            onClickColleague={(m) => setColleaguePopoverId(m.id)}
            onTriggerOwnerDoor={handleTriggerOwnerDoor}
            onTriggerMeetingDoor={() => setMeetingLobbyOpen(true)}
            onOpenStickyWall={() => setStickyWallOpen(true)}
          />
        )}
      </main>

      {/* Independent Meeting Room Voice & Projection Panel */}
      <MeetingRoomPanel
        inMeetingRoom={isClockedIn && Boolean(activeMeetingRoom)}
        roomName={activeMeetingRoom?.name}
        meetingRoomPeers={meetingRoomPeers}
        inMeetingAudio={webrtc.inMeetingAudio}
        meetingMuted={webrtc.meetingMuted}
        isSharingScreen={Boolean(webrtc.localScreenStream)}
        activeProjectionStream={webrtc.activeProjectionStream}
        activeProjectionPresenter={webrtc.activeProjectionPresenter}
        projectionExpanded={projectionExpanded}
        onExpandProjection={() => setProjectionExpanded(true)}
        onCloseProjection={() => setProjectionExpanded(false)}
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

      {/* Leave Meeting Room Confirmation Modal (triggered by Left Exit Door or HUD button) */}
      {leaveMeetingConfirmOpen && activeMeetingRoom && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-md">
          <div className="animate-popup-in w-full max-w-sm rounded-3xl border border-cyan-500/40 bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-cyan-500/20 text-cyan-300">
                <DoorOpen className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">
                  確定要離開會議室嗎？
                </h3>
                <p className="mt-0.5 text-xs text-slate-400">
                  目前位置：{activeMeetingRoom.name}
                </p>
              </div>
            </div>
            <p className="mt-3 rounded-2xl border border-slate-800 bg-slate-950/70 p-3 text-xs leading-relaxed text-slate-300">
              離開後將退出本會議室語音與投影連線、返回主辦公室大廳，並自動將您的狀態恢復為「在線工作中」。若室內已無其他同仁，系統將自動關閉此會議室。
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={handleCancelLeaveMeeting}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-white"
              >
                取消
              </button>
              <button
                type="button"
                disabled={leavingMeeting}
                onClick={() => void handleLeaveMeetingRoom()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-rose-500 disabled:opacity-60"
              >
                {leavingMeeting && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                確認離開
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Owner Office Visual Decor & Space Customization Studio Panel */}
      {ownerCustomModalOpen && currentMember.role === "owner" && (
        <OwnerCustomizationModal
          workspace={workspaceState}
          onClose={() => setOwnerCustomModalOpen(false)}
          onWorkspaceUpdated={(partial) => {
            setWorkspaceState((prev) =>
              prev ? { ...prev, ...partial } : prev
            );
          }}
          onCapacityApplied={refreshMembers}
        />
      )}

      {/* Multi-Room Meeting Lobby Modal (with dynamic capacity selector) */}
      {meetingLobbyOpen && (
        <MeetingRoomLobbyModal
          workspaceId={workspaceState.id}
          currentMemberId={currentMember.id}
          rooms={meetingRooms}
          peers={peers}
          onClose={() => setMeetingLobbyOpen(false)}
          onEnterRoom={handleEnterMeetingRoom}
          onRoomCreated={(room) => {
            setMeetingRooms((prev) =>
              prev.some((r) => r.id === room.id) ? prev : [...prev, room]
            );
          }}
        />
      )}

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
          inviteCode={workspaceState.invite_code}
          joinPassword={resolvedJoinPassword}
          currentMember={currentMember}
          targetMember={deskTargetMember}
          livePresence={peers[deskTargetMember.id]}
          selfStatusNote={statusNote}
          selfIsDnd={isDnd}
          onUpdateStatus={handleUpdateStatus}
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
        memberMap={chat.memberMap}
        peers={peers}
        channels={chat.channels}
        channelMembers={chat.channelMembers}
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
        onUpdateGroup={chat.updateGroupChannel}
        onInviteGroupMembers={chat.inviteMembersToGroup}
      />

      {/* East-Wall Anonymous Sticky Notes Modal */}
      {stickyWallOpen && (
        <StickyNotesWallModal
          workspaceId={workspaceState.id}
          workspaceName={workspaceState.name}
          currentUserId={currentMember.user_id}
          currentMemberRole={currentMember.role}
          notes={wallStickyNotes}
          onClose={() => setStickyWallOpen(false)}
          onNoteCreated={(note) => {
            setWallStickyNotes((prev) =>
              prev.some((n) => n.id === note.id) ? prev : [note, ...prev]
            );
          }}
          onNoteDeleted={(noteId) => {
            setWallStickyNotes((prev) => prev.filter((n) => n.id !== noteId));
          }}
        />
      )}

      {/* Wardrobe Modal (Outfit Color + Custom 3D .glb Avatar Model & Animation Selector — accessed via Bottom HUD) */}
      {wardrobeOpen && (
        <WardrobeModal
          workspaceId={workspaceState.id}
          userId={currentMember.user_id}
          role={currentMember.role}
          displayName={currentMember.display_name}
          currentColor={myOutfitColor}
          currentModelUrl={myCustomModelUrl}
          currentIdleAnim={myIdleAnimName}
          currentMoveAnim={myMoveAnimName}
          currentModelYOffset={myModelYOffset}
          onClose={() => setWardrobeOpen(false)}
          onSaveColor={handleSaveOutfitColor}
          onSaveCustomModel={handleSaveCustomModel}
        />
      )}

      {/* Bottom-Right Interactive Floating Notification Popup Cards (with Avatar & 查看回覆 button) */}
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
          workspaceId={workspaceState.id}
          currentMember={currentMember}
          currentZone={currentZone}
          inMeetingRoom={Boolean(activeMeetingRoom)}
          isDnd={isDnd}
          statusNote={statusNote}
          leavingOffice={isLeavingOffice}
          onUpdateStatus={handleUpdateStatus}
          onTeleport={handleTeleport}
          onOpenMeetingLobby={() => setMeetingLobbyOpen(true)}
          onOpenMyDesk={() => setDeskTargetId(currentMember.id)}
          onOpenWardrobe={() => setWardrobeOpen(true)}
          onLeaveOffice={() => void handleLeaveOffice()}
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
          onBackToHub={() => void handleLeaveOffice()}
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
