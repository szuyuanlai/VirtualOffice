export type MemberRole = "owner" | "manager" | "member";
export type MemberStatus = "pending" | "active" | "removed";
export type AttendanceAction = "clock_in" | "clock_out";
export type ChannelType = "direct" | "group";
export type MessageType = "text" | "image" | "video" | "file" | "audio";
export type OfficeZone = "desk" | "owner_office" | "lounge" | "meeting_room" | "hallway";
export type PresenceStatus = "online" | "dnd" | "away" | "in_meeting";
export type FloorStyle = "light_tile" | "warm_wood" | "marble";
export type WallColor = "pure_white" | "warm_cream" | "matte_gray" | "morandi_blue";
export type DeskTheme = "minimal_white" | "natural_oak" | "dark_walnut";
export type BannerFontStyle = "sans" | "serif" | "mono" | "rounded";
export type BannerBgStyle = "none_3d" | "dark_gold" | "minimal_white" | "neon_glow";
export type LeftScreenType = "image" | "video" | null;
export type RoomThemeZone = "lobby" | "boss" | "meeting";

export interface RoomColorSet {
  floor: string;
  wall: string;
  desk: string;
}

export interface RoomThemes {
  lobby: RoomColorSet;
  boss: RoomColorSet;
  meeting: RoomColorSet;
}

export interface DepartmentConfig {
  id: string;
  name: string;
  desk_count: number;
}

export interface BannerStyle {
  font: BannerFontStyle;
  color: string;
  bgStyle: BannerBgStyle;
}

// Dynamic seat IDs supporting scalable office capacity (e.g. SEAT-01 .. SEAT-30+)
export type SeatId = string;

export interface MeetingRoom {
  id: string;
  workspace_id: string;
  name: string;
  capacity?: number;
  created_by: string | null;
  is_active: boolean;
  created_at: string;
  closed_at: string | null;
}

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
  max_capacity?: number;
  poster_url?: string | null;
  whiteboard_text?: string;
  floor_style?: FloorStyle;
  wall_color?: WallColor;
  desk_theme?: DeskTheme;
  welcome_banner?: string;
  departments_config?: DepartmentConfig[];
  banner_text?: string;
  banner_style?: BannerStyle;
  left_screen_url?: string | null;
  left_screen_type?: LeftScreenType;
  room_themes?: RoomThemes;
  created_at: string;
  updated_at: string;
}

export type WallStickyNoteCategory = "公司建議" | "專案點子" | "團隊許願";
export type WallStickyNoteColor = "yellow" | "pink" | "blue" | "green";

export interface WallStickyNote {
  id: string;
  workspace_id: string;
  user_id: string;
  category: WallStickyNoteCategory;
  content: string;
  color: WallStickyNoteColor;
  created_at: string;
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
  department?: string;
  job_title?: string;
  outfit_color?: string;
  custom_model_url?: string | null;
  idle_anim_name?: string | null;
  move_anim_name?: string | null;
  model_y_offset?: number | null;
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
  avatar_url?: string | null;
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
  customModelUrl?: string | null;
  idleAnimName?: string | null;
  moveAnimName?: string | null;
  modelYOffset?: number | null;
  jobTitle: string;
  department: string;
  role: MemberRole;
  seatId: SeatId | null;
  x: number;
  z: number;
  zone: OfficeZone;
  activeMeetingRoomId: string | null;
  meetingSeatIndex?: number | null;
  status: PresenceStatus;
  statusNote: string;
  isDnd: boolean;
  statusUpdatedAt?: number;
  inMeetingAudio: boolean;
  meetingMuted?: boolean;
  isSharingScreen: boolean;
  updatedAt: number;
}

export interface ToastMessage {
  id: string;
  channelId: string;
  channelTitle: string;
  senderName: string;
  senderColor: string;
  senderAvatarUrl?: string | null;
  preview: string;
  kind?: "message" | "call";
  createdAt: number;
}
