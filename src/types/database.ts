export type MemberRole = "owner" | "manager" | "member";
export type MemberStatus = "pending" | "active" | "removed";
export type AttendanceAction = "clock_in" | "clock_out";
export type ChannelType = "direct" | "group";
export type MessageType = "text" | "image" | "video" | "file" | "audio";
export type OfficeZone = "desk" | "lounge" | "meeting_room" | "hallway";
export type PresenceStatus = "online" | "dnd" | "away" | "in_meeting";

export type SeatId =
  | "SEAT-01"
  | "SEAT-02"
  | "SEAT-03"
  | "SEAT-04"
  | "SEAT-05"
  | "SEAT-06"
  | "SEAT-07"
  | "SEAT-08"
  | "SEAT-09"
  | "SEAT-10";

export interface Profile {
  id: string;
  email: string | null;
  full_name: string;
  avatar_url: string | null;
  avatar_color: string;
  created_at: string;
  updated_at: string;
}

export interface Workspace {
  id: string;
  name: string;
  invite_code: string;
  created_by: string;
  max_seats: number;
  poster_url?: string | null;
  whiteboard_text?: string;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceMember {
  id: string;
  workspace_id: string;
  user_id: string;
  role: MemberRole;
  status: MemberStatus;
  seat_id: SeatId | null;
  manager_id: string | null;
  display_name: string;
  job_title?: string;
  outfit_color?: string;
  sticky_note: string;
  status_note: string;
  is_dnd: boolean;
  dnd_until: string | null;
  is_clocked_in: boolean;
  joined_at: string;
  approved_at: string | null;
  removed_at: string | null;
  updated_at: string;
  profiles?: Profile | null;
}

export interface DeskTodo {
  id: string;
  workspace_id: string;
  member_id: string;
  title: string;
  is_completed: boolean;
  priority: "low" | "medium" | "high";
  due_date: string;
  created_at: string;
}

export interface DeskEvent {
  id: string;
  workspace_id: string;
  member_id: string;
  title: string;
  description: string;
  start_time: string;
  end_time: string;
  created_at: string;
}

export interface DeskSubmission {
  id: string;
  workspace_id: string;
  member_id: string;
  file_name: string;
  file_path: string;
  file_size: number;
  mime_type: string;
  note: string;
  created_at: string;
}

export interface AttendanceLog {
  id: string;
  workspace_id: string;
  member_id: string;
  user_id: string;
  action: AttendanceAction;
  note: string;
  clocked_at: string;
}

export interface ChatChannel {
  id: string;
  workspace_id: string;
  name: string | null;
  type: ChannelType;
  is_default: boolean;
  direct_key: string | null;
  created_by: string | null;
  created_at: string;
}

export interface ChannelMemberRow {
  channel_id: string;
  member_id: string;
  last_read_at: string;
  joined_at: string;
}

export interface ChatMessage {
  id: string;
  workspace_id: string;
  channel_id: string;
  sender_member_id: string;
  message_type: MessageType;
  content: string;
  media_url: string | null;
  media_path: string | null;
  media_name: string | null;
  media_size: number | null;
  media_mime: string | null;
  audio_duration_sec: number | null;
  created_at: string;
  isOptimistic?: boolean;
}

export interface PresenceUserState {
  memberId: string;
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  avatarColor: string;
  outfitColor: string;
  jobTitle: string;
  role: MemberRole;
  seatId: SeatId | null;
  x: number;
  z: number;
  zone: OfficeZone;
  status: PresenceStatus;
  statusNote: string;
  isDnd: boolean;
  inMeetingAudio: boolean;
  isSharingScreen: boolean;
  updatedAt: number;
}

export interface ToastMessage {
  id: string;
  channelId: string;
  channelTitle: string;
  senderName: string;
  senderColor: string;
  preview: string;
  createdAt: number;
}
