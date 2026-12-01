"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { formatMemberDisplayName } from "@/lib/format";
import type {
  ChannelMemberRow,
  ChatChannel,
  ChatMessage,
  MessageType,
  ToastMessage,
  WorkspaceMember,
} from "@/types/database";

interface UseChatSystemParams {
  workspaceId: string;
  currentMember: WorkspaceMember;
  allMembers: WorkspaceMember[];
  isDrawerOpen: boolean;
  activeChannelId: string | null;
  setActiveChannelId: (id: string | null) => void;
}

export function useChatSystem({
  workspaceId,
  currentMember,
  allMembers,
  isDrawerOpen,
  activeChannelId,
  setActiveChannelId,
}: UseChatSystemParams) {
  const supabase = useMemo(() => createClient(), []);
  const [channels, setChannels] = useState<ChatChannel[]>([]);
  const [channelMembers, setChannelMembers] = useState<ChannelMemberRow[]>([]);
  const [messagesByChannel, setMessagesByChannel] = useState<
    Record<string, ChatMessage[]>
  >({});
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [loadingChannels, setLoadingChannels] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const memberMap = useMemo(() => {
    const map = new Map<string, WorkspaceMember>();
    allMembers.forEach((m) => map.set(m.id, m));
    return map;
  }, [allMembers]);

  const activeChannelRef = useRef(activeChannelId);
  activeChannelRef.current = activeChannelId;
  const drawerOpenRef = useRef(isDrawerOpen);
  drawerOpenRef.current = isDrawerOpen;
  const channelsRef = useRef(channels);
  channelsRef.current = channels;
  const channelMembersRef = useRef(channelMembers);
  channelMembersRef.current = channelMembers;
  const memberMapRef = useRef(memberMap);
  memberMapRef.current = memberMap;

  const getChannelTitle = useCallback(
    (
      ch: ChatChannel,
      cmList: ChannelMemberRow[],
      mMap: Map<string, WorkspaceMember>
    ): string => {
      if (ch.type === "group") {
        return ch.name ? `# ${ch.name}` : "# 群組頻道";
      }
      const otherRow = cmList.find(
        (cm) => cm.channel_id === ch.id && cm.member_id !== currentMember.id
      );
      if (otherRow) {
        const other = mMap.get(otherRow.member_id);
        return formatMemberDisplayName(other, "私訊對象");
      }
      return "1對1 私訊";
    },
    [currentMember.id]
  );

  const loadChannelsAndUnread = useCallback(async () => {
    setLoadingChannels(true);
    try {
      // Ensure Auth token is hydrated before querying RLS-protected chat tables
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;

      const [{ data: chData }, { data: cmData }] = await Promise.all([
        supabase
          .from("channels")
          .select("*")
          .eq("workspace_id", workspaceId)
          .order("is_default", { ascending: false })
          .order("created_at", { ascending: true }),
        supabase.from("channel_members").select("*"),
      ]);

      const loadedChannels = (chData ?? []) as ChatChannel[];
      const loadedCMs = (cmData ?? []) as ChannelMemberRow[];
      setChannels(loadedChannels);
      setChannelMembers(loadedCMs);

      // Compute unread counts per channel via channel_members.last_read_at
      const myMemberships = loadedCMs.filter(
        (cm) => cm.member_id === currentMember.id
      );

      if (myMemberships.length > 0) {
        const countResults = await Promise.all(
          myMemberships.map(async (cm) => {
            const { count } = await supabase
              .from("messages")
              .select("id", { count: "exact", head: true })
              .eq("channel_id", cm.channel_id)
              .neq("sender_member_id", currentMember.id)
              .gt("created_at", cm.last_read_at);
            return [cm.channel_id, count ?? 0] as const;
          })
        );
        const nextUnread: Record<string, number> = {};
        countResults.forEach(([cid, cnt]) => {
          nextUnread[cid] = cnt;
        });
        setUnreadCounts(nextUnread);
      }

      if (!activeChannelRef.current && loadedChannels.length > 0) {
        setActiveChannelId(loadedChannels[0].id);
      }
    } finally {
      setLoadingChannels(false);
    }
  }, [currentMember.id, setActiveChannelId, supabase, workspaceId]);

  useEffect(() => {
    void loadChannelsAndUnread();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN") {
        void loadChannelsAndUnread();
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [loadChannelsAndUnread, supabase]);

  const markChannelRead = useCallback(
    async (channelId: string) => {
      const nowIso = new Date().toISOString();
      setUnreadCounts((prev) => ({ ...prev, [channelId]: 0 }));
      setChannelMembers((prev) =>
        prev.map((cm) =>
          cm.channel_id === channelId && cm.member_id === currentMember.id
            ? { ...cm, last_read_at: nowIso }
            : cm
        )
      );
      await supabase
        .from("channel_members")
        .update({ last_read_at: nowIso })
        .eq("channel_id", channelId)
        .eq("member_id", currentMember.id);
    },
    [currentMember.id, supabase]
  );

  // Load messages when activeChannelId changes
  useEffect(() => {
    if (!activeChannelId) return;
    let cancelled = false;
    setLoadingMessages(true);

    void (async () => {
      try {
        const { data } = await supabase
          .from("messages")
          .select("*")
          .eq("channel_id", activeChannelId)
          .order("created_at", { ascending: true })
          .limit(200);

        if (!cancelled && data) {
          setMessagesByChannel((prev) => ({
            ...prev,
            [activeChannelId]: data as ChatMessage[],
          }));
        }
        if (!cancelled && drawerOpenRef.current) {
          void markChannelRead(activeChannelId);
        }
      } finally {
        if (!cancelled) setLoadingMessages(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeChannelId, markChannelRead, supabase]);

  // Mark active channel read whenever drawer opens
  useEffect(() => {
    if (isDrawerOpen && activeChannelId) {
      void markChannelRead(activeChannelId);
    }
  }, [activeChannelId, isDrawerOpen, markChannelRead]);

  const pushToast = useCallback((toast: ToastMessage) => {
    setToasts((prev) => [...prev.slice(-3), toast]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== toast.id));
    }, 4000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Realtime subscription for incoming messages & newly created channels
  useEffect(() => {
    const channel = supabase
      .channel(`chat:${workspaceId}:${currentMember.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `workspace_id=eq.${workspaceId}`,
        },
        (payload) => {
          const msg = payload.new as ChatMessage;
          if (!msg?.id) return;

          setMessagesByChannel((prev) => {
            const existing = prev[msg.channel_id] ?? [];
            if (existing.some((m) => m.id === msg.id)) return prev;
            return {
              ...prev,
              [msg.channel_id]: [...existing, msg],
            };
          });

          const isFromMe = msg.sender_member_id === currentMember.id;
          const isViewingThisChannel =
            drawerOpenRef.current &&
            activeChannelRef.current === msg.channel_id;

          if (!isFromMe) {
            if (isViewingThisChannel) {
              void markChannelRead(msg.channel_id);
            } else {
              setUnreadCounts((prev) => ({
                ...prev,
                [msg.channel_id]: (prev[msg.channel_id] ?? 0) + 1,
              }));
            }

            // Always show translucent 4s Toast even during DND!
            const sender = memberMapRef.current.get(msg.sender_member_id);
            const senderName = formatMemberDisplayName(sender, "同事");
            const ch = channelsRef.current.find((c) => c.id === msg.channel_id);
            const channelTitle = ch
              ? getChannelTitle(
                  ch,
                  channelMembersRef.current,
                  memberMapRef.current
                )
              : "新訊息";

            let preview = msg.content;
            if (msg.message_type === "image") preview = "[圖片訊息]";
            else if (msg.message_type === "video") preview = "[影片訊息]";
            else if (msg.message_type === "audio") preview = "[語音訊息]";
            else if (msg.message_type === "file") {
              preview = `[檔案] ${msg.media_name || "附件"}`;
            }

            if (!isViewingThisChannel) {
              pushToast({
                id: msg.id,
                channelId: msg.channel_id,
                channelTitle,
                senderName,
                senderColor: sender?.profiles?.avatar_color || "#6366f1",
                preview,
                createdAt: Date.now(),
              });
            }
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "channel_members",
          filter: `member_id=eq.${currentMember.id}`,
        },
        () => {
          void loadChannelsAndUnread();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [
    currentMember.id,
    getChannelTitle,
    loadChannelsAndUnread,
    markChannelRead,
    pushToast,
    supabase,
    workspaceId,
  ]);

  const sendTextMessage = useCallback(
    async (channelId: string, content: string) => {
      const trimmed = content.trim();
      if (!trimmed) return;
      const { error } = await supabase.from("messages").insert({
        workspace_id: workspaceId,
        channel_id: channelId,
        sender_member_id: currentMember.id,
        message_type: "text",
        content: trimmed,
      });
      if (error) throw error;
      void markChannelRead(channelId);
    },
    [currentMember.id, markChannelRead, supabase, workspaceId]
  );

  const sendMediaFile = useCallback(
    async (channelId: string, file: File) => {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const storagePath = `${workspaceId}/${channelId}/${Date.now()}-${safeName}`;

      const { error: uploadErr } = await supabase.storage
        .from("chat-media")
        .upload(storagePath, file, {
          contentType: file.type || "application/octet-stream",
          upsert: false,
        });
      if (uploadErr) throw uploadErr;

      const { data: pubData } = supabase.storage
        .from("chat-media")
        .getPublicUrl(storagePath);

      let msgType: MessageType = "file";
      if (file.type.startsWith("image/")) msgType = "image";
      else if (file.type.startsWith("video/")) msgType = "video";
      else if (file.type.startsWith("audio/")) msgType = "audio";

      const { error: insertErr } = await supabase.from("messages").insert({
        workspace_id: workspaceId,
        channel_id: channelId,
        sender_member_id: currentMember.id,
        message_type: msgType,
        content: "",
        media_url: pubData.publicUrl,
        media_path: storagePath,
        media_name: file.name,
        media_size: file.size,
        media_mime: file.type || "application/octet-stream",
      });
      if (insertErr) throw insertErr;
      void markChannelRead(channelId);
    },
    [currentMember.id, markChannelRead, supabase, workspaceId]
  );

  const sendVoiceMessage = useCallback(
    async (channelId: string, blob: Blob, durationSec: number) => {
      const ext = blob.type.includes("mp4") ? "m4a" : "webm";
      const fileName = `voice-${Date.now()}.${ext}`;
      const storagePath = `${workspaceId}/${channelId}/${fileName}`;

      const { error: uploadErr } = await supabase.storage
        .from("chat-media")
        .upload(storagePath, blob, {
          contentType: blob.type || "audio/webm",
          upsert: false,
        });
      if (uploadErr) throw uploadErr;

      const { data: pubData } = supabase.storage
        .from("chat-media")
        .getPublicUrl(storagePath);

      const { error: insertErr } = await supabase.from("messages").insert({
        workspace_id: workspaceId,
        channel_id: channelId,
        sender_member_id: currentMember.id,
        message_type: "audio",
        content: "",
        media_url: pubData.publicUrl,
        media_path: storagePath,
        media_name: fileName,
        media_size: blob.size,
        media_mime: blob.type || "audio/webm",
        audio_duration_sec: Number(durationSec.toFixed(2)),
      });
      if (insertErr) throw insertErr;
      void markChannelRead(channelId);
    },
    [currentMember.id, markChannelRead, supabase, workspaceId]
  );

  const openOrCreateDM = useCallback(
    async (otherMemberId: string): Promise<string> => {
      const { data, error } = await supabase.rpc(
        "get_or_create_direct_channel",
        {
          p_workspace_id: workspaceId,
          p_other_member_id: otherMemberId,
        }
      );
      if (error) throw error;
      const channelId = String(data);
      await loadChannelsAndUnread();
      setActiveChannelId(channelId);
      return channelId;
    },
    [loadChannelsAndUnread, setActiveChannelId, supabase, workspaceId]
  );

  const createGroupChannel = useCallback(
    async (name: string, memberIds: string[]): Promise<string> => {
      const { data, error } = await supabase.rpc("create_group_channel", {
        p_workspace_id: workspaceId,
        p_name: name,
        p_member_ids: memberIds,
      });
      if (error) throw error;
      const channelId = String(data);
      await loadChannelsAndUnread();
      setActiveChannelId(channelId);
      return channelId;
    },
    [loadChannelsAndUnread, setActiveChannelId, supabase, workspaceId]
  );

  const totalUnread = useMemo(
    () => Object.values(unreadCounts).reduce((sum, n) => sum + n, 0),
    [unreadCounts]
  );

  const activeMessages = activeChannelId
    ? messagesByChannel[activeChannelId] ?? []
    : [];

  return {
    channels,
    channelMembers,
    activeMessages,
    unreadCounts,
    totalUnread,
    toasts,
    loadingChannels,
    loadingMessages,
    getChannelTitle: (ch: ChatChannel) =>
      getChannelTitle(ch, channelMembers, memberMap),
    sendTextMessage,
    sendMediaFile,
    sendVoiceMessage,
    markChannelRead,
    openOrCreateDM,
    createGroupChannel,
    dismissToast,
  };
}
