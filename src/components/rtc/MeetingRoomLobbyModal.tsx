"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { formatSupabaseError } from "@/lib/format";
import { UserAvatar } from "@/components/common/UserAvatar";
import type { MeetingRoom, PresenceUserState } from "@/types/database";
import {
  AlertCircle,
  DoorOpen,
  Loader2,
  Plus,
  Presentation,
  Users,
  X,
} from "lucide-react";

interface MeetingRoomLobbyModalProps {
  workspaceId: string;
  currentMemberId: string;
  rooms: MeetingRoom[];
  peers: Record<string, PresenceUserState>;
  onClose: () => void;
  onEnterRoom: (room: MeetingRoom) => void;
  onRoomCreated: (room: MeetingRoom) => void;
}

const CAPACITY_OPTIONS = [4, 6, 7, 8, 10, 12] as const;

function describeSeatingPattern(cap: number): string {
  if (cap % 2 === 1) {
    const side = Math.floor((cap - 1) / 2);
    return `左 ${side} + 右 ${side} + 主位 1`;
  }
  const side = cap / 2;
  return `左 ${side} + 右 ${side} 對稱`;
}

function getNextDefaultRoomName(rooms: MeetingRoom[]): string {
  const used = new Set(rooms.map((r) => r.name.trim()));
  let idx = 1;
  while (used.has(`會議室 ${idx}`)) {
    idx += 1;
  }
  return `會議室 ${idx}`;
}

export function MeetingRoomLobbyModal({
  workspaceId,
  currentMemberId,
  rooms,
  peers,
  onClose,
  onEnterRoom,
  onRoomCreated,
}: MeetingRoomLobbyModalProps) {
  const supabase = useMemo(() => createClient(), []);
  const defaultNextName = useMemo(() => getNextDefaultRoomName(rooms), [rooms]);

  const [showCreateForm, setShowCreateForm] = useState(rooms.length === 0);
  const [roomName, setRoomName] = useState(defaultNextName);
  const [capacity, setCapacity] = useState<number>(7);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (rooms.length === 0) {
      setShowCreateForm(true);
    }
  }, [rooms.length]);

  useEffect(() => {
    setRoomName(defaultNextName);
  }, [defaultNextName]);

  const peersByRoom = useMemo(() => {
    const map = new Map<string, PresenceUserState[]>();
    Object.values(peers).forEach((p) => {
      if (p.activeMeetingRoomId) {
        const list = map.get(p.activeMeetingRoomId) ?? [];
        list.push(p);
        map.set(p.activeMeetingRoomId, list);
      }
    });
    return map;
  }, [peers]);

  async function handleCreateAndEnter(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = roomName.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    setError(null);
    try {
      const { data, error: insErr } = await supabase
        .from("meeting_rooms")
        .insert({
          workspace_id: workspaceId,
          name: trimmed,
          capacity,
          created_by: currentMemberId,
          is_active: true,
        })
        .select("*")
        .single();

      if (insErr) throw insErr;
      const created = data as MeetingRoom;
      onRoomCreated(created);
      onEnterRoom(created);
    } catch (err) {
      setError(
        formatSupabaseError(
          err,
          "建立會議室失敗，請確認已執行 update_office_v4.sql"
        )
      );
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-md">
      <div className="w-full max-w-lg overflow-hidden rounded-3xl border border-slate-700/80 bg-slate-900/95 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-cyan-500/20 text-cyan-300">
              <DoorOpen className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">會議室選擇大廳</h2>
              <p className="text-xs text-slate-400">
                加入進行中的會議，或建立專屬獨立會議室（含語音與投影幕）
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 p-6">
          {/* Active Rooms List (when >= 1 active rooms exist) */}
          {rooms.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-300">
                  目前進行中的會議室 ({rooms.length})
                </span>
                {!showCreateForm && (
                  <button
                    type="button"
                    onClick={() => {
                      setRoomName(defaultNextName);
                      setShowCreateForm(true);
                    }}
                    className="inline-flex items-center gap-1 rounded-xl bg-indigo-600/20 px-3 py-1.5 text-xs font-semibold text-indigo-300 transition hover:bg-indigo-600/35"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新增會議室
                  </button>
                )}
              </div>

              <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                {rooms.map((room) => {
                  const attendees = peersByRoom.get(room.id) ?? [];
                  return (
                    <div
                      key={room.id}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-950/75 p-3.5 transition hover:border-cyan-500/40"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <Presentation className="h-4 w-4 shrink-0 text-cyan-400" />
                          <span className="truncate text-sm font-bold text-white">
                            {room.name}
                          </span>
                          <span className="shrink-0 rounded-full bg-cyan-500/15 px-2 py-0.5 text-[10px] font-semibold text-cyan-300">
                            {attendees.length} / {room.capacity ?? 7} 人開會中
                          </span>
                        </div>
                        {attendees.length > 0 && (
                          <div className="mt-2 flex items-center gap-1.5">
                            {attendees.slice(0, 5).map((p) => (
                              <UserAvatar
                                key={p.memberId}
                                name={p.displayName}
                                avatarUrl={p.avatarUrl}
                                avatarColor={p.avatarColor}
                                sizeClass="h-6 w-6"
                                textClass="text-[10px]"
                              />
                            ))}
                            {attendees.length > 5 && (
                              <span className="text-[10px] text-slate-400">
                                +{attendees.length - 5}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => onEnterRoom(room)}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-cyan-500"
                      >
                        <Users className="h-3.5 w-3.5" />
                        加入會議
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Create New Meeting Room Form */}
          {showCreateForm && (
            <form
              onSubmit={handleCreateAndEnter}
              className="space-y-3 rounded-2xl border border-indigo-500/30 bg-indigo-500/5 p-4"
            >
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold text-indigo-200">
                  {rooms.length === 0
                    ? "目前尚無進行中的會議，建立第一間會議室"
                    : "建立新會議室"}
                </div>
                {rooms.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowCreateForm(false)}
                    className="text-[11px] text-slate-400 hover:text-white"
                  >
                    收合
                  </button>
                )}
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] text-slate-300">
                  會議室名稱（可自訂修改）
                </label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                  placeholder={defaultNextName}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/90 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-300">
                  <span>會議人數上限（自動伸縮長桌與椅位）</span>
                  <span className="font-medium text-cyan-300">
                    {describeSeatingPattern(capacity)}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                  {CAPACITY_OPTIONS.map((cap) => {
                    const active = capacity === cap;
                    return (
                      <button
                        key={cap}
                        type="button"
                        onClick={() => setCapacity(cap)}
                        className={`rounded-xl border px-2 py-2 text-center text-xs font-bold transition ${
                          active
                            ? "border-cyan-400 bg-cyan-500/20 text-white ring-1 ring-cyan-400/50"
                            : "border-slate-700 bg-slate-950/80 text-slate-300 hover:border-slate-600 hover:text-white"
                        }`}
                      >
                        {cap} 人
                      </button>
                    );
                  })}
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={!roomName.trim() || creating}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
              >
                {creating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                <span>{creating ? "建立並進入中..." : "建立並進入會議室"}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
