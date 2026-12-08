"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { formatMemberDisplayName } from "@/lib/format";
import {
  getNotificationUserEnabled,
  playMessageChime,
  sendDesktopMessageNotification,
} from "@/lib/notifications";
import {
  decryptText,
  encryptText,
  ensureWorkspaceE2EEKey,
  isEncryptedPayload,
  loadWorkspaceE2EEKey,
  subscribeWorkspaceE2EEKeyChange,
} from "@/utils/crypto";
import type {
  ChannelMemberRow,
  ChatChannel,
  ChatMessage,
  MessageType,
  PresenceUserState,
  ToastMessage,
  WorkspaceMember,
} from "@/types/database";

export function formatMessagePreview(msg: ChatMessage | undefined): string {
  if (!msg) return "尚無訊息";
  switch (msg.message_type) {
    case "image":
      return "[圖片]";
    case "video":
      return "[影片]";
    case "audio":
      return "[語音訊息]";
    case "file":
      return msg.media_name ? `[檔案] ${msg.media_name}` : "[檔案]";
    default:
      return msg.content || "新訊息";
  }
}

interface UseChatSystemParams {
  workspaceId: string;
  inviteCode: string;
  joinPassword?: string | null;
  currentMember: WorkspaceMember;
  allMembers: WorkspaceMember[];
  peers?: Record<string, PresenceUserState>;
  isDrawerOpen: boolean;
  activeChannelId: string | null;
  setActiveChannelId: (id: string | null) => void;
  onOpenChannelFromNotification?: (channelId: string) => void;
}

export function useChatSystem({
  workspaceId,
  inviteCode,
  joinPassword = null,
  currentMember,
  allMembers,
  peers,
  isDrawerOpen,
  activeChannelId,
  setActiveChannelId,
  onOpenChannelFromNotification,
}: UseChatSystemParams) {
  const supabase = useMemo(() => createClient(), []);
  const [channels, setChannels] = useState<ChatChannel[]>([]);
  const [channelMembers, setChannelMembers] = useState<ChannelMemberRow[]>([]);
  const [fetchedMembers, setFetchedMembers] = useState<WorkspaceMember[]>([]);
  const [messagesByChannel, setMessagesByChannel] = useState<
    Record<string, ChatMessage[]>
  >({});
  const [lastMessageByChannel, setLastMessageByChannel] = useState<
    Record<string, ChatMessage>
  >({});
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [loadingChannels, setLoadingChannels] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [e2eeReady, setE2eeReady] = useState(false);
  const [e2eeVersion, setE2eeVersion] = useState(0);
  const e2eeKeyRef = useRef<CryptoKey | null>(null);

  // Automatic silent E2EE key derivation in background (join_password || workspaceId + invite_code)
  useEffect(() => {
    let cancelled = false;
    const syncKey = async () => {
      const key =
        (await ensureWorkspaceE2EEKey(workspaceId, joinPassword, inviteCode)) ??
        (await loadWorkspaceE2EEKey(workspaceId));
      if (cancelled) return;
      e2eeKeyRef.current = key;
      setE2eeReady(Boolean(key));
      setE2eeVersion((v) => v + 1);
    };
    void syncKey();

    const unsub = subscribeWorkspaceE2EEKeyChange((changedWsId) => {
      if (changedWsId === workspaceId) {
        void syncKey();
      }
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [inviteCode, joinPassword, workspaceId]);

  const decryptMessageRow = useCallback(
    async (msg: ChatMessage): Promise<ChatMessage> => {
      if (!msg.content || !isEncryptedPayload(msg.content)) return msg;
      const key =
        e2eeKeyRef.current ??
        (await ensureWorkspaceE2EEKey(workspaceId, joinPassword, inviteCode)) ??
        (await loadWorkspaceE2EEKey(workspaceId));
      if (key && !e2eeKeyRef.current) {
        e2eeKeyRef.current = key;
      }
      const plain = await decryptText(msg.content, key);
      return { ...msg, content: plain };
    },
    [inviteCode, joinPassword, workspaceId]
  );

  const memberMap = useMemo(() => {
    const map = new Map<string, WorkspaceMember>();
    fetchedMembers.forEach((m) => map.set(m.id, m));
    allMembers.forEach((m) => {
      const prev = map.get(m.id);
      map.set(m.id, {
        ...prev,
        ...m,
        department: m.department?.trim() || prev?.department?.trim() || "綜合部",
        job_title: m.job_title ?? prev?.job_title ?? "",
      });
    });
    return map;
  }, [allMembers, fetchedMembers]);

  // Fresh refs to completely eliminate Stale Closures in Realtime listeners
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
  const peersRef = useRef(peers);
  peersRef.current = peers;
  const onOpenChannelRef = useRef(onOpenChannelFromNotification);
  onOpenChannelRef.current = onOpenChannelFromNotification;

  const getDirectPeerMemberFrom = useCallback(
    (
      ch: ChatChannel,
      cmList: ChannelMemberRow[],
      mMap: Map<string, WorkspaceMember>
    ): WorkspaceMember | null => {
      if (ch.type !== "direct") return null;
      const otherRow = cmList.find(
        (cm) => cm.channel_id === ch.id && cm.member_id !== currentMember.id
      );
      if (otherRow) {
        return mMap.get(otherRow.member_id) ?? null;
      }
      // Fallback: parse deterministic direct_key ("idA:idB")
      if (ch.direct_key) {
        const parts = ch.direct_key.split(":");
        const otherId = parts.find((p) => p !== currentMember.id);
        if (otherId) return mMap.get(otherId) ?? null;
      }
      return null;
    },
    [currentMember.id]
  );

  const getChannelTitleFrom = useCallback(
    (
      ch: ChatChannel,
      cmList: ChannelMemberRow[],
      mMap: Map<string, WorkspaceMember>
    ): string => {
      if (ch.type === "group") {
        return ch.name ? `# ${ch.name}` : "# 群組頻道";
      }
      const peer = getDirectPeerMemberFrom(ch, cmList, mMap);
      return formatMemberDisplayName(peer, "私訊對象");
    },
    [getDirectPeerMemberFrom]
  );

  const loadChannelsAndUnread = useCallback(async () => {
    setLoadingChannels(true);
    try {
      // Ensure Auth token is hydrated before querying RLS-protected chat tables
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;

      const [
        { data: chData },
        { data: cmData },
        { data: recentMsgs },
        { data: memberRows },
      ] = await Promise.all([
        supabase
          .from("channels")
          .select("*")
          .eq("workspace_id", workspaceId)
          .order("is_default", { ascending: false })
          .order("created_at", { ascending: true }),
        supabase.from("channel_members").select("*"),
        supabase
          .from("messages")
          .select("*")
          .eq("workspace_id", workspaceId)
          .order("created_at", { ascending: false })
          .limit(250),
        supabase
          .from("workspace_members")
          .select("*, profiles(*)")
          .eq("workspace_id", workspaceId),
      ]);

      const loadedChannels = (chData ?? []) as ChatChannel[];
      const loadedCMs = (cmData ?? []) as ChannelMemberRow[];
      if (memberRows) {
        setFetchedMembers(memberRows as WorkspaceMember[]);
      }
      setChannels(loadedChannels);
      setChannelMembers(loadedCMs);

      // Compute latest message preview per channel for left LINE sidebar (decrypting E2EE payloads)
      const latestRaw: ChatMessage[] = [];
      const seenCids = new Set<string>();
      ((recentMsgs ?? []) as ChatMessage[]).forEach((m) => {
        if (!seenCids.has(m.channel_id)) {
          seenCids.add(m.channel_id);
          latestRaw.push(m);
        }
      });
      const decryptedLatest = await Promise.all(
        latestRaw.map((m) => decryptMessageRow(m))
      );
      const latestMap: Record<string, ChatMessage> = {};
      decryptedLatest.forEach((m) => {
        latestMap[m.channel_id] = m;
      });
      setLastMessageByChannel((prev) => {
        const merged = { ...prev };
        Object.entries(latestMap).forEach(([cid, msg]) => {
          const cur = merged[cid];
          if (
            !cur ||
            new Date(msg.created_at).getTime() >=
              new Date(cur.created_at).getTime() ||
            isEncryptedPayload(cur.content) ||
            cur.content.startsWith("🔒 [")
          ) {
            merged[cid] = msg;
          }
        });
        return merged;
      });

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
  }, [
    currentMember.id,
    decryptMessageRow,
    setActiveChannelId,
    supabase,
    workspaceId,
  ]);

  const loadChannelsRef = useRef(loadChannelsAndUnread);
  loadChannelsRef.current = loadChannelsAndUnread;

  useEffect(() => {
    void loadChannelsAndUnread();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN") {
        void loadChannelsRef.current();
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [e2eeVersion, loadChannelsAndUnread, supabase]);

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
          const rawFetched = data as ChatMessage[];
          const fetched = await Promise.all(
            rawFetched.map((m) => decryptMessageRow(m))
          );
          if (cancelled) return;
          setMessagesByChannel((prev) => {
            // Keep any in-flight optimistic messages not yet confirmed in DB
            const inFlight = (prev[activeChannelId] ?? []).filter(
              (m) => m.isOptimistic
            );
            return {
              ...prev,
              [activeChannelId]: [...fetched, ...inFlight],
            };
          });
          if (fetched.length > 0) {
            const newest = fetched[fetched.length - 1];
            setLastMessageByChannel((prev) => ({
              ...prev,
              [activeChannelId]: newest,
            }));
          }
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
  }, [activeChannelId, decryptMessageRow, e2eeVersion, markChannelRead, supabase]);

  // Mark active channel read whenever drawer opens OR user returns to the browser tab
  useEffect(() => {
    if (isDrawerOpen && activeChannelId && !document.hidden) {
      void markChannelRead(activeChannelId);
    }

    const handleVisibility = () => {
      if (!document.hidden && drawerOpenRef.current && activeChannelRef.current) {
        void markChannelRead(activeChannelRef.current);
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", handleVisibility);
    };
  }, [activeChannelId, isDrawerOpen, markChannelRead]);

  const pushToast = useCallback((toast: ToastMessage) => {
    setToasts((prev) => [...prev.slice(-3), toast]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== toast.id));
    }, 6500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Helper: append optimistic message immediately (0ms perceived latency)
  const addOptimisticMessage = useCallback((optimistic: ChatMessage) => {
    setMessagesByChannel((prev) => ({
      ...prev,
      [optimistic.channel_id]: [
        ...(prev[optimistic.channel_id] ?? []),
        optimistic,
      ],
    }));
    setLastMessageByChannel((prev) => ({
      ...prev,
      [optimistic.channel_id]: optimistic,
    }));
  }, []);

  // Helper: replace optimistic placeholder with confirmed DB row (deduped by real id)
  const commitOptimisticMessage = useCallback(
    (tempId: string, confirmed: ChatMessage) => {
      setMessagesByChannel((prev) => {
        const list = prev[confirmed.channel_id] ?? [];
        const hasRealAlready = list.some((m) => m.id === confirmed.id);
        let nextList: ChatMessage[];
        if (hasRealAlready) {
          // Realtime already inserted the real row; simply drop the temp placeholder
          nextList = list.filter((m) => m.id !== tempId);
        } else {
          const idx = list.findIndex((m) => m.id === tempId);
          if (idx >= 0) {
            nextList = [...list];
            nextList[idx] = confirmed;
          } else {
            nextList = [...list, confirmed];
          }
        }
        return {
          ...prev,
          [confirmed.channel_id]: nextList,
        };
      });
      setLastMessageByChannel((prev) => ({
        ...prev,
        [confirmed.channel_id]: confirmed,
      }));
    },
    []
  );

  // Helper: roll back optimistic message on failure
  const rollbackOptimisticMessage = useCallback(
    (channelId: string, tempId: string) => {
      setMessagesByChannel((prev) => {
        const filtered = (prev[channelId] ?? []).filter((m) => m.id !== tempId);
        setLastMessageByChannel((lastPrev) => {
          if (lastPrev[channelId]?.id !== tempId) return lastPrev;
          const nextLast = filtered[filtered.length - 1];
          const copy = { ...lastPrev };
          if (nextLast) copy[channelId] = nextLast;
          else delete copy[channelId];
          return copy;
        });
        return {
          ...prev,
          [channelId]: filtered,
        };
      });
    },
    []
  );

  // Realtime subscription (zero stale closures; updates BOTH active chat & left sidebar preview)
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
          const rawMsg = payload.new as ChatMessage;
          if (!rawMsg?.id) return;

          void (async () => {
            const msg = await decryptMessageRow(rawMsg);
            const isFromMe = msg.sender_member_id === currentMember.id;

            setMessagesByChannel((prev) => {
              const existing = prev[msg.channel_id] ?? [];
              if (existing.some((m) => m.id === msg.id)) return prev;

              // If this is our own message arriving via Realtime before insert().select() resolves,
              // replace the matching optimistic placeholder instead of duplicating
              if (isFromMe) {
                const tempIdx = existing.findIndex(
                  (m) =>
                    m.isOptimistic &&
                    m.sender_member_id === msg.sender_member_id &&
                    m.message_type === msg.message_type &&
                    (msg.message_type === "text"
                      ? m.content === msg.content
                      : m.media_name === msg.media_name)
                );
                if (tempIdx >= 0) {
                  const replaced = [...existing];
                  replaced[tempIdx] = msg;
                  return {
                    ...prev,
                    [msg.channel_id]: replaced,
                  };
                }
              }

              return {
                ...prev,
                [msg.channel_id]: [...existing, msg],
              };
            });

            // Immediately refresh left-sidebar latest message preview & ordering
            setLastMessageByChannel((prev) => ({
              ...prev,
              [msg.channel_id]: msg,
            }));

            // If this message belongs to a newly created channel not yet in local list, reload channels
            if (!channelsRef.current.some((c) => c.id === msg.channel_id)) {
              void loadChannelsRef.current();
            }

            if (!isFromMe) {
              const isTabHidden =
                typeof document !== "undefined" && document.hidden;
              const isActivelyViewingThisChannel =
                !isTabHidden &&
                drawerOpenRef.current &&
                activeChannelRef.current === msg.channel_id;

              const popupEnabled = getNotificationUserEnabled();

              if (isActivelyViewingThisChannel) {
                void markChannelRead(msg.channel_id);
              } else {
                setUnreadCounts((prev) => ({
                  ...prev,
                  [msg.channel_id]: (prev[msg.channel_id] ?? 0) + 1,
                }));
              }

              // Respect user popup notification toggle (silent when OFF)
              if (popupEnabled) {
                playMessageChime();

                const sender = memberMapRef.current.get(msg.sender_member_id);
                const senderName = formatMemberDisplayName(sender, "同事");
                const senderAvatar =
                  peersRef.current?.[msg.sender_member_id]?.avatarUrl ||
                  sender?.profiles?.avatar_url ||
                  null;
                const ch = channelsRef.current.find(
                  (c) => c.id === msg.channel_id
                );
                const channelTitle = ch
                  ? getChannelTitleFrom(
                      ch,
                      channelMembersRef.current,
                      memberMapRef.current
                    )
                  : "新訊息";
                const preview = formatMessagePreview(msg);

                if (!isActivelyViewingThisChannel) {
                  pushToast({
                    id: msg.id,
                    channelId: msg.channel_id,
                    channelTitle,
                    senderName,
                    senderColor: sender?.profiles?.avatar_color || "#6366f1",
                    senderAvatarUrl: senderAvatar,
                    preview,
                    kind: "message",
                    createdAt: Date.now(),
                  });
                }

                if (isTabHidden) {
                  const desktopTitle =
                    ch?.type === "group"
                      ? `${channelTitle}（${senderName}）`
                      : senderName;
                  sendDesktopMessageNotification({
                    title: desktopTitle,
                    body: preview,
                    icon: senderAvatar,
                    tag: msg.channel_id,
                    onClick: () => {
                      onOpenChannelRef.current?.(msg.channel_id);
                    },
                  });
                }
              }
            }
          })();
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "channels",
          filter: `workspace_id=eq.${workspaceId}`,
        },
        (payload) => {
          const updated = payload.new as Partial<ChatChannel> | undefined;
          if (!updated?.id) return;
          setChannels((prev) =>
            prev.map((ch) =>
              ch.id === updated.id ? { ...ch, ...updated } : ch
            )
          );
        }
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "channel_members",
        },
        (payload) => {
          const inserted = payload.new as ChannelMemberRow | undefined;
          if (!inserted?.channel_id || !inserted?.member_id) return;
          if (inserted.member_id === currentMember.id) {
            // Current user was invited into a new group -> reload full channel list immediately
            void loadChannelsRef.current();
            return;
          }
          // Another colleague joined an existing channel we belong to -> update local member list live
          if (channelsRef.current.some((c) => c.id === inserted.channel_id)) {
            setChannelMembers((prev) => {
              if (
                prev.some(
                  (cm) =>
                    cm.channel_id === inserted.channel_id &&
                    cm.member_id === inserted.member_id
                )
              ) {
                return prev;
              }
              return [...prev, inserted];
            });
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [
    currentMember.id,
    decryptMessageRow,
    getChannelTitleFrom,
    markChannelRead,
    pushToast,
    supabase,
    workspaceId,
  ]);

  const sendTextMessage = useCallback(
    async (channelId: string, content: string) => {
      const trimmed = content.trim();
      if (!trimmed) return;

      const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const optimistic: ChatMessage = {
        id: tempId,
        workspace_id: workspaceId,
        channel_id: channelId,
        sender_member_id: currentMember.id,
        message_type: "text",
        content: trimmed,
        media_url: null,
        media_path: null,
        media_name: null,
        media_size: null,
        media_mime: null,
        audio_duration_sec: null,
        created_at: new Date().toISOString(),
        isOptimistic: true,
      };

      addOptimisticMessage(optimistic);

      try {
        // Automatic Client-Side E2EE: encrypt plaintext into `enc:v1:<iv>:<ciphertext>` BEFORE writing to Supabase
        const key =
          e2eeKeyRef.current ??
          (await ensureWorkspaceE2EEKey(workspaceId, joinPassword, inviteCode)) ??
          (await loadWorkspaceE2EEKey(workspaceId));
        if (key && !e2eeKeyRef.current) {
          e2eeKeyRef.current = key;
        }
        const payloadContent = key ? await encryptText(trimmed, key) : trimmed;

        const { data, error } = await supabase
          .from("messages")
          .insert({
            workspace_id: workspaceId,
            channel_id: channelId,
            sender_member_id: currentMember.id,
            message_type: "text",
            content: payloadContent,
          })
          .select("*")
          .single();

        if (error) throw error;
        const confirmed: ChatMessage = {
          ...(data as ChatMessage),
          content: trimmed,
        };
        commitOptimisticMessage(tempId, confirmed);
        void markChannelRead(channelId);
      } catch (err) {
        rollbackOptimisticMessage(channelId, tempId);
        throw err;
      }
    },
    [
      addOptimisticMessage,
      commitOptimisticMessage,
      currentMember.id,
      inviteCode,
      joinPassword,
      markChannelRead,
      rollbackOptimisticMessage,
      supabase,
      workspaceId,
    ]
  );

  const sendMediaFile = useCallback(
    async (channelId: string, file: File) => {
      let msgType: MessageType = "file";
      if (file.type.startsWith("image/")) msgType = "image";
      else if (file.type.startsWith("video/")) msgType = "video";
      else if (file.type.startsWith("audio/")) msgType = "audio";

      const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const localPreviewUrl = URL.createObjectURL(file);

      const optimistic: ChatMessage = {
        id: tempId,
        workspace_id: workspaceId,
        channel_id: channelId,
        sender_member_id: currentMember.id,
        message_type: msgType,
        content: "",
        media_url: localPreviewUrl,
        media_path: null,
        media_name: file.name,
        media_size: file.size,
        media_mime: file.type || "application/octet-stream",
        audio_duration_sec: null,
        created_at: new Date().toISOString(),
        isOptimistic: true,
      };

      addOptimisticMessage(optimistic);

      try {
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

        const { data, error: insertErr } = await supabase
          .from("messages")
          .insert({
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
          })
          .select("*")
          .single();

        if (insertErr) throw insertErr;
        commitOptimisticMessage(tempId, data as ChatMessage);
        void markChannelRead(channelId);
      } catch (err) {
        rollbackOptimisticMessage(channelId, tempId);
        throw err;
      } finally {
        URL.revokeObjectURL(localPreviewUrl);
      }
    },
    [
      addOptimisticMessage,
      commitOptimisticMessage,
      currentMember.id,
      markChannelRead,
      rollbackOptimisticMessage,
      supabase,
      workspaceId,
    ]
  );

  const sendVoiceMessage = useCallback(
    async (channelId: string, blob: Blob, durationSec: number) => {
      const ext = blob.type.includes("mp4") ? "m4a" : "webm";
      const fileName = `voice-${Date.now()}.${ext}`;
      const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const localPreviewUrl = URL.createObjectURL(blob);

      const optimistic: ChatMessage = {
        id: tempId,
        workspace_id: workspaceId,
        channel_id: channelId,
        sender_member_id: currentMember.id,
        message_type: "audio",
        content: "",
        media_url: localPreviewUrl,
        media_path: null,
        media_name: fileName,
        media_size: blob.size,
        media_mime: blob.type || "audio/webm",
        audio_duration_sec: Number(durationSec.toFixed(2)),
        created_at: new Date().toISOString(),
        isOptimistic: true,
      };

      addOptimisticMessage(optimistic);

      try {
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

        const { data, error: insertErr } = await supabase
          .from("messages")
          .insert({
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
          })
          .select("*")
          .single();

        if (insertErr) throw insertErr;
        commitOptimisticMessage(tempId, data as ChatMessage);
        void markChannelRead(channelId);
      } catch (err) {
        rollbackOptimisticMessage(channelId, tempId);
        throw err;
      } finally {
        URL.revokeObjectURL(localPreviewUrl);
      }
    },
    [
      addOptimisticMessage,
      commitOptimisticMessage,
      currentMember.id,
      markChannelRead,
      rollbackOptimisticMessage,
      supabase,
      workspaceId,
    ]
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

  // Update a custom group's name and/or avatar image (uploads avatar to `chat-media` & broadcasts via Realtime)
  const updateGroupChannel = useCallback(
    async (
      channelId: string,
      updates: {
        name?: string;
        avatarFile?: File | null;
        removeAvatar?: boolean;
      }
    ): Promise<ChatChannel> => {
      const target = channelsRef.current.find((c) => c.id === channelId);
      if (!target || target.type !== "group" || target.is_default) {
        throw new Error("僅自建群組頻道支援修改名稱與頭像");
      }

      const patch: { name?: string; avatar_url?: string | null } = {};

      if (typeof updates.name === "string") {
        const trimmedName = updates.name.trim();
        if (!trimmedName) {
          throw new Error("群組名稱不可為空白");
        }
        patch.name = trimmedName;
      }

      if (updates.avatarFile) {
        const file = updates.avatarFile;
        if (!file.type.startsWith("image/")) {
          throw new Error("群組頭像僅支援圖片檔案（PNG / JPG / WebP / GIF）");
        }
        if (file.size > 5 * 1024 * 1024) {
          throw new Error("群組頭像圖片不可超過 5 MB");
        }
        const rawExt = file.name.split(".").pop()?.toLowerCase() || "png";
        const safeExt = rawExt.replace(/[^a-z0-9]/g, "") || "png";
        const storagePath = `${workspaceId}/${channelId}/group-avatar-${Date.now()}.${safeExt}`;

        const { error: uploadErr } = await supabase.storage
          .from("chat-media")
          .upload(storagePath, file, {
            contentType: file.type || "image/png",
            upsert: false,
          });
        if (uploadErr) throw uploadErr;

        const { data: pubData } = supabase.storage
          .from("chat-media")
          .getPublicUrl(storagePath);
        patch.avatar_url = pubData.publicUrl;
      } else if (updates.removeAvatar) {
        patch.avatar_url = null;
      }

      if (Object.keys(patch).length === 0) {
        return target;
      }

      const { data, error } = await supabase
        .from("channels")
        .update(patch)
        .eq("id", channelId)
        .select("*")
        .single();

      if (error) throw error;
      const updatedChannel = data as ChatChannel;
      setChannels((prev) =>
        prev.map((ch) => (ch.id === channelId ? { ...ch, ...updatedChannel } : ch))
      );
      return updatedChannel;
    },
    [supabase, workspaceId]
  );

  // Invite additional workspace colleagues into a custom group channel
  const inviteMembersToGroup = useCallback(
    async (channelId: string, memberIds: string[]): Promise<number> => {
      const target = channelsRef.current.find((c) => c.id === channelId);
      if (!target || target.type !== "group" || target.is_default) {
        throw new Error("僅自建群組頻道支援邀請成員");
      }

      const existingIds = new Set(
        channelMembersRef.current
          .filter((cm) => cm.channel_id === channelId)
          .map((cm) => cm.member_id)
      );
      const uniqueNewIds = Array.from(new Set(memberIds)).filter(
        (id) => id && !existingIds.has(id)
      );
      if (uniqueNewIds.length === 0) return 0;

      const rows = uniqueNewIds.map((memberId) => ({
        channel_id: channelId,
        member_id: memberId,
      }));

      const { data, error } = await supabase
        .from("channel_members")
        .insert(rows)
        .select("*");

      if (error) throw error;
      const insertedRows = (data ?? []) as ChannelMemberRow[];
      if (insertedRows.length > 0) {
        setChannelMembers((prev) => {
          const seen = new Set(
            prev.map((cm) => `${cm.channel_id}:${cm.member_id}`)
          );
          const additions = insertedRows.filter(
            (cm) => !seen.has(`${cm.channel_id}:${cm.member_id}`)
          );
          return additions.length > 0 ? [...prev, ...additions] : prev;
        });
      }
      return insertedRows.length;
    },
    [supabase]
  );

  // Sort channels newest-message-first for the Desktop LINE left sidebar
  const sortedChannels = useMemo(() => {
    return [...channels].sort((a, b) => {
      const timeA = new Date(
        lastMessageByChannel[a.id]?.created_at ?? a.created_at
      ).getTime();
      const timeB = new Date(
        lastMessageByChannel[b.id]?.created_at ?? b.created_at
      ).getTime();
      return timeB - timeA;
    });
  }, [channels, lastMessageByChannel]);

  const totalUnread = useMemo(
    () => Object.values(unreadCounts).reduce((sum, n) => sum + n, 0),
    [unreadCounts]
  );

  const activeMessages = activeChannelId
    ? messagesByChannel[activeChannelId] ?? []
    : [];

  return {
    channels: sortedChannels,
    channelMembers,
    memberMap,
    activeMessages,
    lastMessageByChannel,
    unreadCounts,
    totalUnread,
    toasts,
    loadingChannels,
    loadingMessages,
    e2eeReady,
    reloadChannels: loadChannelsAndUnread,
    getChannelTitle: (ch: ChatChannel) =>
      getChannelTitleFrom(ch, channelMembers, memberMap),
    getDirectPeerMember: (ch: ChatChannel) =>
      getDirectPeerMemberFrom(ch, channelMembers, memberMap),
    sendTextMessage,
    sendMediaFile,
    sendVoiceMessage,
    markChannelRead,
    openOrCreateDM,
    createGroupChannel,
    updateGroupChannel,
    inviteMembersToGroup,
    dismissToast,
  };
}
