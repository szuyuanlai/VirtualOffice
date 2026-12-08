"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type {
  OfficeZone,
  PresenceStatus,
  PresenceUserState,
  WorkspaceMember,
} from "@/types/database";
import type { RealtimeChannel } from "@supabase/supabase-js";

interface UseOfficePresenceParams {
  workspaceId: string;
  currentMember: WorkspaceMember;
  authAvatarUrl?: string | null;
  outfitColor: string;
  customModelUrl?: string | null;
  idleAnimName?: string | null;
  moveAnimName?: string | null;
  modelYOffset?: number | null;
  isClockedIn: boolean;
  position: [number, number];
  zone: OfficeZone;
  activeMeetingRoomId: string | null;
  meetingSeatIndex?: number | null;
  isDnd: boolean;
  statusNote: string;
  inMeetingAudio: boolean;
  meetingMuted?: boolean;
  isSharingScreen: boolean;
}

export function useOfficePresence({
  workspaceId,
  currentMember,
  authAvatarUrl = null,
  outfitColor,
  customModelUrl = null,
  idleAnimName = null,
  moveAnimName = null,
  modelYOffset = 0,
  isClockedIn,
  position,
  zone,
  activeMeetingRoomId,
  meetingSeatIndex = null,
  isDnd,
  statusNote,
  inMeetingAudio,
  meetingMuted = false,
  isSharingScreen,
}: UseOfficePresenceParams) {
  const supabase = useMemo(() => createClient(), []);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const isSubscribedRef = useRef<boolean>(false);
  const lastTrackAtRef = useRef<number>(0);
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastStatusSigRef = useRef<string>(`${isDnd}|${statusNote}`);
  const statusUpdatedAtRef = useRef<number>(Date.now());
  const [peers, setPeers] = useState<Record<string, PresenceUserState>>({});

  // Track exact timestamp whenever statusNote or isDnd actually changes
  const currentStatusSig = `${isDnd}|${statusNote}`;
  if (currentStatusSig !== lastStatusSigRef.current) {
    lastStatusSigRef.current = currentStatusSig;
    statusUpdatedAtRef.current = Date.now();
  }

  const computeStatus = useCallback((): PresenceStatus => {
    if (isDnd) return "dnd";
    const normalized = (statusNote || "").trim() || "在線工作中";
    if (normalized !== "在線工作中") {
      return "away";
    }
    return "online";
  }, [isDnd, statusNote]);

  const buildPayload = useCallback((): PresenceUserState => {
    return {
      memberId: currentMember.id,
      userId: currentMember.user_id,
      displayName: currentMember.display_name,
      avatarUrl: currentMember.profiles?.avatar_url ?? authAvatarUrl ?? null,
      avatarColor: currentMember.profiles?.avatar_color ?? "#6366f1",
      outfitColor: outfitColor || currentMember.outfit_color || "#3b82f6",
      customModelUrl: customModelUrl ?? currentMember.custom_model_url ?? null,
      idleAnimName: idleAnimName ?? currentMember.idle_anim_name ?? null,
      moveAnimName: moveAnimName ?? currentMember.move_anim_name ?? null,
      modelYOffset: modelYOffset ?? currentMember.model_y_offset ?? 0,
      jobTitle: currentMember.job_title ?? "",
      department: currentMember.department ?? "綜合部",
      role: currentMember.role,
      seatId: currentMember.seat_id,
      x: Number(position[0].toFixed(2)),
      z: Number(position[1].toFixed(2)),
      zone,
      activeMeetingRoomId,
      meetingSeatIndex,
      status: computeStatus(),
      statusNote,
      isDnd,
      statusUpdatedAt: statusUpdatedAtRef.current,
      inMeetingAudio,
      meetingMuted,
      isSharingScreen,
      updatedAt: Date.now(),
    };
  }, [
    activeMeetingRoomId,
    authAvatarUrl,
    computeStatus,
    currentMember.department,
    currentMember.display_name,
    currentMember.id,
    currentMember.job_title,
    currentMember.custom_model_url,
    currentMember.idle_anim_name,
    currentMember.move_anim_name,
    currentMember.model_y_offset,
    currentMember.outfit_color,
    customModelUrl,
    idleAnimName,
    moveAnimName,
    modelYOffset,
    currentMember.profiles?.avatar_color,
    currentMember.profiles?.avatar_url,
    currentMember.role,
    currentMember.seat_id,
    currentMember.user_id,
    inMeetingAudio,
    isDnd,
    isSharingScreen,
    meetingMuted,
    meetingSeatIndex,
    outfitColor,
    position,
    statusNote,
    zone,
  ]);

  const latestPayloadRef = useRef<PresenceUserState>(buildPayload());
  latestPayloadRef.current = buildPayload();

  // Join or leave presence channel based on isClockedIn
  useEffect(() => {
    if (!isClockedIn) {
      if (channelRef.current) {
        void channelRef.current.untrack();
        supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
      setPeers({});
      return;
    }

    const ch = supabase.channel(`office:${workspaceId}:presence`, {
      config: {
        presence: {
          key: currentMember.id,
        },
      },
    });

    const syncPresence = () => {
      const state = ch.presenceState<PresenceUserState>();
      const next: Record<string, PresenceUserState> = {};
      Object.entries(state).forEach(([key, entries]) => {
        if (entries && entries.length > 0) {
          // Pick freshest entry by updatedAt so rapid mic/seat updates never regress to stale frames
          const latest = entries.reduce((best, item) =>
            (item?.updatedAt ?? 0) >= (best?.updatedAt ?? 0) ? item : best
          );
          if (latest && latest.memberId) {
            next[key] = latest;
          }
        }
      });
      // Always keep our own presence entry aligned with the latest local state (zero stale echo regression)
      const selfLatest = latestPayloadRef.current;
      if (
        !next[currentMember.id] ||
        (selfLatest.statusUpdatedAt ?? 0) >=
          (next[currentMember.id].statusUpdatedAt ?? 0)
      ) {
        next[currentMember.id] = {
          ...(next[currentMember.id] ?? selfLatest),
          ...selfLatest,
        };
      }
      setPeers(next);
    };

    isSubscribedRef.current = false;

    ch.on("presence", { event: "sync" }, syncPresence)
      .on("presence", { event: "join" }, syncPresence)
      .on("presence", { event: "leave" }, syncPresence)
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          isSubscribedRef.current = true;
          lastTrackAtRef.current = Date.now();
          await ch.track(latestPayloadRef.current);
        } else if (status === "CLOSED" || status === "CHANNEL_ERROR") {
          isSubscribedRef.current = false;
        }
      });

    channelRef.current = ch;

    return () => {
      isSubscribedRef.current = false;
      if (pendingTimerRef.current) {
        clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
      void ch.untrack();
      supabase.removeChannel(ch);
      if (channelRef.current === ch) {
        channelRef.current = null;
      }
    };
  }, [currentMember.id, isClockedIn, supabase, workspaceId]);

  const lastTrackedStatusRef = useRef<string>(currentStatusSig);

  // Throttled broadcast for coords; IMMEDIATE broadcast + optimistic local sync for status/DND changes
  useEffect(() => {
    if (!isClockedIn) return;

    const payload = buildPayload();
    setPeers((prev) => ({
      ...prev,
      [currentMember.id]: payload,
    }));

    if (!channelRef.current || !isSubscribedRef.current) return;

    const statusChanged = lastTrackedStatusRef.current !== currentStatusSig;
    lastTrackedStatusRef.current = currentStatusSig;

    const now = Date.now();
    const elapsed = now - lastTrackAtRef.current;

    const push = () => {
      lastTrackAtRef.current = Date.now();
      if (channelRef.current && isSubscribedRef.current) {
        void channelRef.current.track(latestPayloadRef.current);
      }
    };

    if (statusChanged || elapsed >= 90) {
      if (pendingTimerRef.current) {
        clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
      lastTrackAtRef.current = now;
      void channelRef.current.track(payload);
    } else if (!pendingTimerRef.current) {
      pendingTimerRef.current = setTimeout(() => {
        pendingTimerRef.current = null;
        push();
      }, 90 - elapsed);
    }
  }, [buildPayload, currentMember.id, currentStatusSig, isClockedIn]);

  const onlineList = useMemo(() => Object.values(peers), [peers]);

  return {
    peers,
    onlineList,
  };
}
