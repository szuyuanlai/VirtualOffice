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
  isClockedIn: boolean;
  position: [number, number];
  zone: OfficeZone;
  isDnd: boolean;
  statusNote: string;
  inMeetingAudio: boolean;
  isSharingScreen: boolean;
}

export function useOfficePresence({
  workspaceId,
  currentMember,
  isClockedIn,
  position,
  zone,
  isDnd,
  statusNote,
  inMeetingAudio,
  isSharingScreen,
}: UseOfficePresenceParams) {
  const supabase = useMemo(() => createClient(), []);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const lastTrackAtRef = useRef<number>(0);
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [peers, setPeers] = useState<Record<string, PresenceUserState>>({});

  const computeStatus = useCallback((): PresenceStatus => {
    if (isDnd) return "dnd";
    if (zone === "meeting_room") return "in_meeting";
    if (statusNote.includes("離席") || statusNote.includes("午休")) {
      return "away";
    }
    return "online";
  }, [isDnd, zone, statusNote]);

  const buildPayload = useCallback((): PresenceUserState => {
    return {
      memberId: currentMember.id,
      userId: currentMember.user_id,
      displayName: currentMember.display_name,
      avatarUrl: currentMember.profiles?.avatar_url ?? null,
      avatarColor: currentMember.profiles?.avatar_color ?? "#6366f1",
      role: currentMember.role,
      seatId: currentMember.seat_id,
      x: Number(position[0].toFixed(2)),
      z: Number(position[1].toFixed(2)),
      zone,
      status: computeStatus(),
      statusNote,
      isDnd,
      inMeetingAudio,
      isSharingScreen,
      updatedAt: Date.now(),
    };
  }, [
    computeStatus,
    currentMember.display_name,
    currentMember.id,
    currentMember.profiles?.avatar_color,
    currentMember.profiles?.avatar_url,
    currentMember.role,
    currentMember.seat_id,
    currentMember.user_id,
    inMeetingAudio,
    isDnd,
    isSharingScreen,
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
          // Pick latest entry per member key
          const latest = entries[entries.length - 1];
          if (latest && latest.memberId) {
            next[key] = latest;
          }
        }
      });
      setPeers(next);
    };

    ch.on("presence", { event: "sync" }, syncPresence)
      .on("presence", { event: "join" }, syncPresence)
      .on("presence", { event: "leave" }, syncPresence)
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          lastTrackAtRef.current = Date.now();
          await ch.track(latestPayloadRef.current);
        }
      });

    channelRef.current = ch;

    return () => {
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

  // Throttled broadcast whenever position or status fields change
  useEffect(() => {
    if (!isClockedIn || !channelRef.current) return;

    const now = Date.now();
    const elapsed = now - lastTrackAtRef.current;
    const payload = buildPayload();

    const push = () => {
      lastTrackAtRef.current = Date.now();
      if (channelRef.current) {
        void channelRef.current.track(latestPayloadRef.current);
      }
    };

    if (elapsed >= 90) {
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
  }, [buildPayload, isClockedIn]);

  const onlineList = useMemo(() => Object.values(peers), [peers]);

  return {
    peers,
    onlineList,
  };
}
