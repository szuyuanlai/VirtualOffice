"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { WorkspaceMember } from "@/types/database";
import type { RealtimeChannel } from "@supabase/supabase-js";

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

export interface IncomingPrivateCall {
  fromMemberId: string;
  fromName: string;
}

export interface ActivePrivateCall {
  peerMemberId: string;
  peerName: string;
  status: "calling" | "connecting" | "connected";
}

export interface RemoteScreenShare {
  presenterMemberId: string;
  presenterName: string;
  stream: MediaStream;
}

interface UseWebRTCParams {
  workspaceId: string;
  currentMember: WorkspaceMember;
  isClockedIn: boolean;
  isDnd: boolean;
  activeMeetingRoomId: string | null;
}

export function useWebRTC({
  workspaceId,
  currentMember,
  isClockedIn,
  isDnd,
  activeMeetingRoomId,
}: UseWebRTCParams) {
  const supabase = useMemo(() => createClient(), []);
  const signalChannelRef = useRef<RealtimeChannel | null>(null);

  // Private 1-on-1 call state
  const [incomingCall, setIncomingCall] = useState<IncomingPrivateCall | null>(
    null
  );
  const [activePrivateCall, setActivePrivateCall] =
    useState<ActivePrivateCall | null>(null);
  const [privateMuted, setPrivateMuted] = useState(false);
  const [callNotice, setCallNotice] = useState<string | null>(null);

  const privatePcRef = useRef<RTCPeerConnection | null>(null);
  const privateLocalStreamRef = useRef<MediaStream | null>(null);
  const [privateRemoteStream, setPrivateRemoteStream] =
    useState<MediaStream | null>(null);

  // Meeting room multi-user voice + projection screen state
  const [inMeetingAudio, setInMeetingAudio] = useState(false);
  const [meetingMuted, setMeetingMuted] = useState(false);
  const [meetingRemoteAudioStreams, setMeetingRemoteAudioStreams] = useState<
    Record<string, MediaStream>
  >({});
  const [localScreenStream, setLocalScreenStream] =
    useState<MediaStream | null>(null);
  const [remoteScreenShare, setRemoteScreenShare] =
    useState<RemoteScreenShare | null>(null);

  const meetingLocalAudioRef = useRef<MediaStream | null>(null);
  const localScreenStreamRef = useRef<MediaStream | null>(null);
  const meetingPcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const meetingPeerNamesRef = useRef<Map<string, string>>(new Map());

  // Fresh refs for signaling callbacks
  const isDndRef = useRef(isDnd);
  isDndRef.current = isDnd;
  const activeMeetingRoomIdRef = useRef(activeMeetingRoomId);
  activeMeetingRoomIdRef.current = activeMeetingRoomId;
  const activePrivateCallRef = useRef(activePrivateCall);
  activePrivateCallRef.current = activePrivateCall;
  const inMeetingAudioRef = useRef(inMeetingAudio);
  inMeetingAudioRef.current = inMeetingAudio;

  const showNotice = useCallback((msg: string) => {
    setCallNotice(msg);
    setTimeout(() => {
      setCallNotice((prev) => (prev === msg ? null : prev));
    }, 4500);
  }, []);

  const sendSignal = useCallback(
    async (event: string, payload: Record<string, unknown>) => {
      if (!signalChannelRef.current) return;
      await signalChannelRef.current.send({
        type: "broadcast",
        event,
        payload: {
          ...payload,
          fromMemberId: currentMember.id,
          fromName: currentMember.display_name,
        },
      });
    },
    [currentMember.display_name, currentMember.id]
  );

  // Clean up 1-on-1 private call resources
  const cleanupPrivateCall = useCallback(() => {
    if (privatePcRef.current) {
      privatePcRef.current.close();
      privatePcRef.current = null;
    }
    if (privateLocalStreamRef.current) {
      privateLocalStreamRef.current.getTracks().forEach((t) => t.stop());
      privateLocalStreamRef.current = null;
    }
    setPrivateRemoteStream(null);
    setActivePrivateCall(null);
    setPrivateMuted(false);
  }, []);

  // Clean up all meeting room peers & streams
  const cleanupMeetingRoom = useCallback(
    (notifyPeers = true, overrideRoomId?: string | null) => {
      const targetRoomId = overrideRoomId ?? activeMeetingRoomIdRef.current;
      if (notifyPeers && signalChannelRef.current && targetRoomId) {
        void sendSignal("meeting_leave", { roomId: targetRoomId });
      }
      meetingPcsRef.current.forEach((pc) => pc.close());
      meetingPcsRef.current.clear();

      if (meetingLocalAudioRef.current) {
        meetingLocalAudioRef.current.getTracks().forEach((t) => t.stop());
        meetingLocalAudioRef.current = null;
      }
      if (localScreenStreamRef.current) {
        localScreenStreamRef.current.getTracks().forEach((t) => t.stop());
        localScreenStreamRef.current = null;
      }
      setLocalScreenStream(null);
      setRemoteScreenShare(null);
      setMeetingRemoteAudioStreams({});
      setInMeetingAudio(false);
      setMeetingMuted(false);
    },
    [sendSignal]
  );

  // Helper: create or retrieve a Meeting Room RTCPeerConnection for a peer
  const getOrCreateMeetingPc = useCallback(
    (peerMemberId: string, peerName?: string): RTCPeerConnection => {
      if (peerName) {
        meetingPeerNamesRef.current.set(peerMemberId, peerName);
      }
      const existing = meetingPcsRef.current.get(peerMemberId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(RTC_CONFIG);

      pc.onicecandidate = (e) => {
        if (e.candidate && activeMeetingRoomIdRef.current) {
          void sendSignal("meeting_ice", {
            toMemberId: peerMemberId,
            roomId: activeMeetingRoomIdRef.current,
            candidate: e.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (e) => {
        const stream = e.streams[0] ?? new MediaStream([e.track]);
        if (e.track.kind === "video") {
          const presenterName =
            meetingPeerNamesRef.current.get(peerMemberId) || "會議室成員";
          setRemoteScreenShare({
            presenterMemberId: peerMemberId,
            presenterName,
            stream,
          });
          e.track.onended = () => {
            setRemoteScreenShare((prev) =>
              prev?.presenterMemberId === peerMemberId ? null : prev
            );
          };
        } else if (e.track.kind === "audio") {
          setMeetingRemoteAudioStreams((prev) => ({
            ...prev,
            [peerMemberId]: stream,
          }));
        }
      };

      pc.onconnectionstatechange = () => {
        if (
          pc.connectionState === "failed" ||
          pc.connectionState === "closed"
        ) {
          meetingPcsRef.current.delete(peerMemberId);
          setMeetingRemoteAudioStreams((prev) => {
            const copy = { ...prev };
            delete copy[peerMemberId];
            return copy;
          });
        }
      };

      // Attach local meeting mic if active
      if (meetingLocalAudioRef.current) {
        meetingLocalAudioRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, meetingLocalAudioRef.current!);
        });
      }

      // Attach local projection screen if actively presenting
      if (localScreenStreamRef.current) {
        localScreenStreamRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, localScreenStreamRef.current!);
        });
      }

      meetingPcsRef.current.set(peerMemberId, pc);
      return pc;
    },
    [sendSignal]
  );

  const sendMeetingOffer = useCallback(
    async (peerMemberId: string, peerName?: string) => {
      if (!activeMeetingRoomIdRef.current) return;
      const pc = getOrCreateMeetingPc(peerMemberId, peerName);
      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true,
      });
      await pc.setLocalDescription(offer);
      await sendSignal("meeting_offer", {
        toMemberId: peerMemberId,
        roomId: activeMeetingRoomIdRef.current,
        sdp: offer,
      });
    },
    [getOrCreateMeetingPc, sendSignal]
  );

  // Create Private 1-to-1 PeerConnection
  const createPrivatePeerConnection = useCallback(
    async (peerMemberId: string) => {
      const pc = new RTCPeerConnection(RTC_CONFIG);

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        throw new Error("無法取得麥克風權限，請於瀏覽器允許麥克風存取");
      }

      privateLocalStreamRef.current = stream;
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          void sendSignal("private_ice", {
            toMemberId: peerMemberId,
            candidate: e.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (e) => {
        const remoteStream = e.streams[0] ?? new MediaStream([e.track]);
        setPrivateRemoteStream(remoteStream);
        setActivePrivateCall((prev) =>
          prev ? { ...prev, status: "connected" } : null
        );
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "connected") {
          setActivePrivateCall((prev) =>
            prev ? { ...prev, status: "connected" } : null
          );
        } else if (
          pc.connectionState === "failed" ||
          pc.connectionState === "disconnected"
        ) {
          cleanupPrivateCall();
          showNotice("私密語音通話已中斷");
        }
      };

      privatePcRef.current = pc;
      return pc;
    },
    [cleanupPrivateCall, sendSignal, showNotice]
  );

  // Subscribe to Realtime Signaling Channel
  useEffect(() => {
    if (!isClockedIn) {
      cleanupPrivateCall();
      cleanupMeetingRoom(false);
      if (signalChannelRef.current) {
        supabase.removeChannel(signalChannelRef.current);
        signalChannelRef.current = null;
      }
      return;
    }

    const ch = supabase.channel(`workspace:${workspaceId}:rtc`, {
      config: { broadcast: { self: false } },
    });

    // --- 1-to-1 Private Call Signaling ---
    ch.on("broadcast", { event: "private_call_request" }, ({ payload }) => {
      if (payload.toMemberId !== currentMember.id) return;

      // DND AUTOMATIC INTERCEPTION
      if (isDndRef.current) {
        void sendSignal("private_call_busy", {
          toMemberId: payload.fromMemberId,
          reason: "dnd",
        });
        return;
      }

      if (activePrivateCallRef.current || inMeetingAudioRef.current) {
        void sendSignal("private_call_busy", {
          toMemberId: payload.fromMemberId,
          reason: "busy",
        });
        return;
      }

      setIncomingCall({
        fromMemberId: payload.fromMemberId,
        fromName: payload.fromName,
      });
    });

    ch.on("broadcast", { event: "private_call_busy" }, ({ payload }) => {
      if (payload.toMemberId !== currentMember.id) return;
      cleanupPrivateCall();
      if (payload.reason === "dnd") {
        showNotice(
          `${payload.fromName} 目前開啟「勿擾模式／專注中」，系統已自動攔截語音通話。建議改傳文字訊息！`
        );
      } else {
        showNotice(`${payload.fromName} 目前正在通話或會議中，忙碌中`);
      }
    });

    ch.on("broadcast", { event: "private_call_reject" }, ({ payload }) => {
      if (payload.toMemberId !== currentMember.id) return;
      cleanupPrivateCall();
      showNotice(`${payload.fromName} 婉拒了私密語音通話`);
    });

    ch.on("broadcast", { event: "private_call_accept" }, async ({ payload }) => {
      if (payload.toMemberId !== currentMember.id) return;
      try {
        setActivePrivateCall({
          peerMemberId: payload.fromMemberId,
          peerName: payload.fromName,
          status: "connecting",
        });
        const pc = await createPrivatePeerConnection(payload.fromMemberId);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await sendSignal("private_offer", {
          toMemberId: payload.fromMemberId,
          sdp: offer,
        });
      } catch (err) {
        cleanupPrivateCall();
        showNotice(err instanceof Error ? err.message : "無法建立語音連線");
      }
    });

    ch.on("broadcast", { event: "private_offer" }, async ({ payload }) => {
      if (payload.toMemberId !== currentMember.id) return;
      try {
        const pc =
          privatePcRef.current ??
          (await createPrivatePeerConnection(payload.fromMemberId));
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await sendSignal("private_answer", {
          toMemberId: payload.fromMemberId,
          sdp: answer,
        });
      } catch (err) {
        cleanupPrivateCall();
        showNotice(err instanceof Error ? err.message : "接聽語音失敗");
      }
    });

    ch.on("broadcast", { event: "private_answer" }, async ({ payload }) => {
      if (payload.toMemberId !== currentMember.id) return;
      if (privatePcRef.current) {
        await privatePcRef.current.setRemoteDescription(
          new RTCSessionDescription(payload.sdp)
        );
      }
    });

    ch.on("broadcast", { event: "private_ice" }, async ({ payload }) => {
      if (payload.toMemberId !== currentMember.id) return;
      if (privatePcRef.current && payload.candidate) {
        try {
          await privatePcRef.current.addIceCandidate(
            new RTCIceCandidate(payload.candidate)
          );
        } catch {
          // Ignore late ICE candidates
        }
      }
    });

    ch.on("broadcast", { event: "private_hangup" }, ({ payload }) => {
      if (payload.toMemberId !== currentMember.id) return;
      setIncomingCall((prev) =>
        prev?.fromMemberId === payload.fromMemberId ? null : prev
      );
      if (activePrivateCallRef.current?.peerMemberId === payload.fromMemberId) {
        cleanupPrivateCall();
        showNotice(`${payload.fromName} 已結束通話`);
      }
    });

    // --- Room-Scoped Meeting Room Multi-User Voice & Virtual Projection Screen Signaling ---
    ch.on("broadcast", { event: "meeting_join" }, async ({ payload }) => {
      if (
        !activeMeetingRoomIdRef.current ||
        payload.roomId !== activeMeetingRoomIdRef.current
      ) {
        return;
      }
      const peerId = payload.fromMemberId as string;
      const peerName = payload.fromName as string;
      if (!peerId || peerId === currentMember.id) return;

      meetingPeerNamesRef.current.set(peerId, peerName);

      if (inMeetingAudioRef.current || localScreenStreamRef.current) {
        await sendMeetingOffer(peerId, peerName);
      }
    });

    ch.on("broadcast", { event: "meeting_offer" }, async ({ payload }) => {
      if (payload.toMemberId !== currentMember.id) return;
      if (
        !activeMeetingRoomIdRef.current ||
        payload.roomId !== activeMeetingRoomIdRef.current
      ) {
        return;
      }
      const peerId = payload.fromMemberId as string;
      const peerName = payload.fromName as string;

      try {
        const pc = getOrCreateMeetingPc(peerId, peerName);
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await sendSignal("meeting_answer", {
          toMemberId: peerId,
          roomId: activeMeetingRoomIdRef.current,
          sdp: answer,
        });
      } catch {
        // Ignore renegotiation race
      }
    });

    ch.on("broadcast", { event: "meeting_answer" }, async ({ payload }) => {
      if (payload.toMemberId !== currentMember.id) return;
      if (
        !activeMeetingRoomIdRef.current ||
        payload.roomId !== activeMeetingRoomIdRef.current
      ) {
        return;
      }
      const pc = meetingPcsRef.current.get(payload.fromMemberId);
      if (pc && pc.signalingState === "have-local-offer") {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      }
    });

    ch.on("broadcast", { event: "meeting_ice" }, async ({ payload }) => {
      if (payload.toMemberId !== currentMember.id) return;
      if (
        !activeMeetingRoomIdRef.current ||
        payload.roomId !== activeMeetingRoomIdRef.current
      ) {
        return;
      }
      const pc = meetingPcsRef.current.get(payload.fromMemberId);
      if (pc && payload.candidate) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
        } catch {
          // Ignore late candidate
        }
      }
    });

    ch.on("broadcast", { event: "meeting_leave" }, ({ payload }) => {
      if (
        payload.roomId &&
        activeMeetingRoomIdRef.current &&
        payload.roomId !== activeMeetingRoomIdRef.current
      ) {
        return;
      }
      const peerId = payload.fromMemberId as string;
      const pc = meetingPcsRef.current.get(peerId);
      if (pc) {
        pc.close();
        meetingPcsRef.current.delete(peerId);
      }
      setMeetingRemoteAudioStreams((prev) => {
        const copy = { ...prev };
        delete copy[peerId];
        return copy;
      });
      setRemoteScreenShare((prev) =>
        prev?.presenterMemberId === peerId ? null : prev
      );
    });

    ch.on("broadcast", { event: "meeting_screen_stopped" }, ({ payload }) => {
      if (
        payload.roomId &&
        activeMeetingRoomIdRef.current &&
        payload.roomId !== activeMeetingRoomIdRef.current
      ) {
        return;
      }
      const peerId = payload.fromMemberId as string;
      setRemoteScreenShare((prev) =>
        prev?.presenterMemberId === peerId ? null : prev
      );
    });

    ch.subscribe();
    signalChannelRef.current = ch;

    return () => {
      cleanupPrivateCall();
      cleanupMeetingRoom(false);
      supabase.removeChannel(ch);
      if (signalChannelRef.current === ch) {
        signalChannelRef.current = null;
      }
    };
  }, [
    cleanupMeetingRoom,
    cleanupPrivateCall,
    createPrivatePeerConnection,
    currentMember.id,
    getOrCreateMeetingPc,
    isClockedIn,
    sendMeetingOffer,
    sendSignal,
    showNotice,
    supabase,
    workspaceId,
  ]);

  // Track room transitions cleanly (announce join in new room, teardown previous room)
  const prevRoomRef = useRef<string | null>(null);
  useEffect(() => {
    const prevRoom = prevRoomRef.current;
    prevRoomRef.current = activeMeetingRoomId;

    if (!isClockedIn) return;

    if (prevRoom && prevRoom !== activeMeetingRoomId) {
      cleanupMeetingRoom(true, prevRoom);
    }

    if (activeMeetingRoomId) {
      void sendSignal("meeting_join", { roomId: activeMeetingRoomId });
    }
  }, [activeMeetingRoomId, cleanupMeetingRoom, isClockedIn, sendSignal]);

  // --- Public Actions: 1-on-1 Private Call ---
  const startPrivateCall = useCallback(
    async (targetMemberId: string, targetName: string) => {
      if (activePrivateCallRef.current) {
        showNotice("您目前正在通話中，請先掛斷當前通話");
        return;
      }
      if (inMeetingAudioRef.current) {
        showNotice("您目前在會議室語音中，請先離開會議語音");
        return;
      }
      setActivePrivateCall({
        peerMemberId: targetMemberId,
        peerName: targetName,
        status: "calling",
      });
      await sendSignal("private_call_request", {
        toMemberId: targetMemberId,
      });
    },
    [sendSignal, showNotice]
  );

  const acceptIncomingCall = useCallback(async () => {
    if (!incomingCall) return;
    const caller = incomingCall;
    setIncomingCall(null);
    setActivePrivateCall({
      peerMemberId: caller.fromMemberId,
      peerName: caller.fromName,
      status: "connecting",
    });
    try {
      await createPrivatePeerConnection(caller.fromMemberId);
      await sendSignal("private_call_accept", {
        toMemberId: caller.fromMemberId,
      });
    } catch (err) {
      cleanupPrivateCall();
      showNotice(err instanceof Error ? err.message : "無法接聽語音通話");
    }
  }, [
    cleanupPrivateCall,
    createPrivatePeerConnection,
    incomingCall,
    sendSignal,
    showNotice,
  ]);

  const rejectIncomingCall = useCallback(async () => {
    if (!incomingCall) return;
    await sendSignal("private_call_reject", {
      toMemberId: incomingCall.fromMemberId,
    });
    setIncomingCall(null);
  }, [incomingCall, sendSignal]);

  const endPrivateCall = useCallback(async () => {
    if (activePrivateCallRef.current) {
      await sendSignal("private_hangup", {
        toMemberId: activePrivateCallRef.current.peerMemberId,
      });
    }
    cleanupPrivateCall();
  }, [cleanupPrivateCall, sendSignal]);

  const togglePrivateMute = useCallback(() => {
    if (!privateLocalStreamRef.current) return;
    setPrivateMuted((prev) => {
      const next = !prev;
      privateLocalStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = !next;
      });
      return next;
    });
  }, []);

  // --- Public Actions: Meeting Room Multi-User Voice & Screen Share ---
  const joinMeetingAudio = useCallback(async () => {
    if (!activeMeetingRoomIdRef.current) {
      showNotice("請先進入會議室以解鎖多人語音");
      return;
    }
    if (activePrivateCallRef.current) {
      await endPrivateCall();
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      meetingLocalAudioRef.current = stream;
      setInMeetingAudio(true);
      setMeetingMuted(false);

      for (const [peerId, pc] of meetingPcsRef.current.entries()) {
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));
        await sendMeetingOffer(peerId);
      }

      await sendSignal("meeting_join", {
        roomId: activeMeetingRoomIdRef.current,
      });
    } catch {
      showNotice("無法啟用麥克風，請確認瀏覽器麥克風權限");
    }
  }, [endPrivateCall, sendMeetingOffer, sendSignal, showNotice]);

  const leaveMeetingAudio = useCallback(() => {
    if (meetingLocalAudioRef.current) {
      meetingLocalAudioRef.current.getTracks().forEach((t) => t.stop());
      meetingLocalAudioRef.current = null;
    }
    setInMeetingAudio(false);
    setMeetingMuted(false);

    if (!localScreenStreamRef.current) {
      meetingPcsRef.current.forEach((pc) => pc.close());
      meetingPcsRef.current.clear();
      setMeetingRemoteAudioStreams({});
      if (activeMeetingRoomIdRef.current) {
        void sendSignal("meeting_leave", {
          roomId: activeMeetingRoomIdRef.current,
        });
      }
    }
  }, [sendSignal]);

  const toggleMeetingMute = useCallback(() => {
    if (!meetingLocalAudioRef.current) return;
    setMeetingMuted((prev) => {
      const next = !prev;
      meetingLocalAudioRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = !next;
      });
      return next;
    });
  }, []);

  const stopScreenShare = useCallback(async () => {
    if (localScreenStreamRef.current) {
      localScreenStreamRef.current.getTracks().forEach((t) => t.stop());
      localScreenStreamRef.current = null;
    }
    setLocalScreenStream(null);
    if (activeMeetingRoomIdRef.current) {
      await sendSignal("meeting_screen_stopped", {
        roomId: activeMeetingRoomIdRef.current,
      });
    }
  }, [sendSignal]);

  const startScreenShare = useCallback(
    async (meetingRoomMemberIds: string[]) => {
      if (!activeMeetingRoomIdRef.current) {
        showNotice("僅在會議室內可使用虛擬投影幕分享螢幕");
        return;
      }
      try {
        const displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: 15 },
          audio: false,
        });
        localScreenStreamRef.current = displayStream;
        setLocalScreenStream(displayStream);

        const videoTrack = displayStream.getVideoTracks()[0];
        if (videoTrack) {
          videoTrack.onended = () => {
            void stopScreenShare();
          };
        }

        // Send video track to every member currently in the Meeting Room
        const targets = meetingRoomMemberIds.filter(
          (id) => id !== currentMember.id
        );
        for (const peerId of targets) {
          const pc = getOrCreateMeetingPc(peerId);
          displayStream.getTracks().forEach((track) => {
            const alreadyAdded = pc
              .getSenders()
              .some((s) => s.track?.id === track.id);
            if (!alreadyAdded) {
              pc.addTrack(track, displayStream);
            }
          });
          await sendMeetingOffer(peerId);
        }
      } catch {
        showNotice("已取消螢幕分享或瀏覽器不支援 getDisplayMedia");
      }
    },
    [
      currentMember.id,
      getOrCreateMeetingPc,
      sendMeetingOffer,
      showNotice,
      stopScreenShare,
    ]
  );

  // Active projection stream (either our own local share or a colleague's remote share)
  const activeProjectionStream = localScreenStream ?? remoteScreenShare?.stream ?? null;
  const activeProjectionPresenter = localScreenStream
    ? `${currentMember.display_name}（您正在投影）`
    : remoteScreenShare?.presenterName ?? null;

  return {
    // 1-on-1 Private Voice
    incomingCall,
    activePrivateCall,
    privateMuted,
    privateRemoteStream,
    callNotice,
    startPrivateCall,
    acceptIncomingCall,
    rejectIncomingCall,
    endPrivateCall,
    togglePrivateMute,
    // Meeting Room Voice & Virtual Projection Screen
    inMeetingAudio,
    meetingMuted,
    meetingRemoteAudioStreams,
    localScreenStream,
    remoteScreenShare,
    activeProjectionStream,
    activeProjectionPresenter,
    joinMeetingAudio,
    leaveMeetingAudio,
    toggleMeetingMute,
    startScreenShare,
    stopScreenShare,
    cleanupAll: () => {
      cleanupPrivateCall();
      cleanupMeetingRoom(true);
    },
  };
}
