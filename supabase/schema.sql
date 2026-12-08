-- ============================================================================
-- VirtualOffice Complete PostgreSQL Schema for Supabase
-- Includes:
--   Phase 1: Auth Profiles, Workspaces, Secrets, Members, Soft Offboarding,
--            10-Seat Anchors + Lounge Buffer, Virtual Desk Privacy (RLS),
--            Owner Admin RPCs (Approve, Role/Manager, Seat Assign/Swap, Reset PW)
--   Phase 2: Attendance Logs, Multimedia Chat (DM/Group/Unread/Voice/Files),
--            Supabase Realtime Publication, Storage Buckets & Policies
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Custom Enum Types
-- ----------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE public.member_role AS ENUM ('owner', 'manager', 'member');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.member_status AS ENUM ('pending', 'active', 'removed');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.attendance_action AS ENUM ('clock_in', 'clock_out');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.channel_type AS ENUM ('direct', 'group');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.message_type AS ENUM ('text', 'image', 'video', 'file', 'audio');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ----------------------------------------------------------------------------
-- 2. Core Tables
-- ----------------------------------------------------------------------------

-- 2.1 User Profiles (synced with auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  full_name TEXT NOT NULL DEFAULT '新成員',
  avatar_url TEXT,
  avatar_color TEXT NOT NULL DEFAULT '#6366f1',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2.2 Workspaces (Companies)
CREATE TABLE IF NOT EXISTS public.workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  invite_code TEXT NOT NULL UNIQUE,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  max_seats INT NOT NULL DEFAULT 10,
  max_capacity INT NOT NULL DEFAULT 10 CHECK (max_capacity BETWEEN 1 AND 100),
  poster_url TEXT,
  whiteboard_text TEXT NOT NULL DEFAULT '',
  floor_style TEXT NOT NULL DEFAULT 'light_tile' CHECK (floor_style IN ('light_tile', 'warm_wood', 'marble')),
  wall_color TEXT NOT NULL DEFAULT 'pure_white' CHECK (wall_color IN ('pure_white', 'warm_cream', 'matte_gray', 'morandi_blue')),
  desk_theme TEXT NOT NULL DEFAULT 'natural_oak' CHECK (desk_theme IN ('minimal_white', 'natural_oak', 'dark_walnut')),
  welcome_banner TEXT NOT NULL DEFAULT '',
  departments_config JSONB NOT NULL DEFAULT '[{"id": "dept-1", "name": "綜合部", "desk_count": 7}]'::jsonb,
  banner_text TEXT NOT NULL DEFAULT '',
  banner_style JSONB NOT NULL DEFAULT '{"font": "sans", "color": "#ffffff", "bgStyle": "dark_gold"}'::jsonb,
  left_screen_url TEXT,
  left_screen_type TEXT CHECK (left_screen_type IS NULL OR left_screen_type IN ('image', 'video')),
  room_themes JSONB NOT NULL DEFAULT '{"lobby":{"floor":"#f1f5f9","wall":"#ffffff","desk":"#ffffff"},"boss":{"floor":"#e2e8f0","wall":"#f8fafc","desk":"#5c4033"},"meeting":{"floor":"#eef2f6","wall":"#ffffff","desk":"#f8fafc"}}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.workspaces REPLICA IDENTITY FULL;

-- 2.3 Workspace Secrets (strictly readable ONLY by workspace owner)
CREATE TABLE IF NOT EXISTS public.workspace_secrets (
  workspace_id UUID PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,
  join_password TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2.4 Workspace Members (with dynamic dedicated seats + NULL for shared Lounge)
CREATE TABLE IF NOT EXISTS public.workspace_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role public.member_role NOT NULL DEFAULT 'member',
  status public.member_status NOT NULL DEFAULT 'pending',
  seat_id TEXT CHECK (
    seat_id IS NULL OR seat_id ~ '^SEAT-[0-9]{2,3}$'
  ),
  manager_id UUID REFERENCES public.workspace_members(id) ON DELETE SET NULL,
  display_name TEXT NOT NULL DEFAULT '新成員',
  department TEXT NOT NULL DEFAULT '綜合部',
  job_title TEXT NOT NULL DEFAULT '',
  outfit_color TEXT NOT NULL DEFAULT '#3b82f6',
  custom_model_url TEXT,
  idle_anim_name TEXT,
  move_anim_name TEXT,
  model_y_offset DOUBLE PRECISION NOT NULL DEFAULT 0,
  sticky_note TEXT NOT NULL DEFAULT '',
  status_note TEXT NOT NULL DEFAULT '在線工作中',
  is_dnd BOOLEAN NOT NULL DEFAULT FALSE,
  dnd_until TIMESTAMPTZ,
  is_clocked_in BOOLEAN NOT NULL DEFAULT TRUE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_at TIMESTAMPTZ,
  removed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, user_id)
);

-- Enforce unique dedicated seat per workspace ONLY for active members
-- (NULL = Lounge allows unlimited members; removed members release their seat)
CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_members_active_seat
  ON public.workspace_members (workspace_id, seat_id)
  WHERE seat_id IS NOT NULL AND status = 'active';

CREATE INDEX IF NOT EXISTS idx_workspace_members_user_id
  ON public.workspace_members (user_id);

CREATE INDEX IF NOT EXISTS idx_workspace_members_workspace_status
  ON public.workspace_members (workspace_id, status);

-- Enable full replica identity for reliable Realtime row update payload
ALTER TABLE public.workspace_members REPLICA IDENTITY FULL;

-- 2.5 Virtual Desk: Personal Todos
CREATE TABLE IF NOT EXISTS public.desk_todos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  member_id UUID NOT NULL REFERENCES public.workspace_members(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 4000),
  is_completed BOOLEAN NOT NULL DEFAULT FALSE,
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
  due_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_desk_todos_member ON public.desk_todos (member_id, due_date);

-- 2.6 Virtual Desk: Personal Calendar Events
CREATE TABLE IF NOT EXISTS public.desk_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  member_id UUID NOT NULL REFERENCES public.workspace_members(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 4000),
  description TEXT NOT NULL DEFAULT '',
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_time >= start_time)
);

CREATE INDEX IF NOT EXISTS idx_desk_events_member ON public.desk_events (member_id, start_time);

-- 2.7 Virtual Desk: File Submissions
CREATE TABLE IF NOT EXISTS public.desk_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  member_id UUID NOT NULL REFERENCES public.workspace_members(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  file_size BIGINT NOT NULL DEFAULT 0,
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_desk_submissions_member ON public.desk_submissions (member_id, created_at DESC);

-- 2.8 Attendance Logs (Clock In / Clock Out)
CREATE TABLE IF NOT EXISTS public.attendance_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  member_id UUID NOT NULL REFERENCES public.workspace_members(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  action public.attendance_action NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  clocked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_attendance_logs_member_time
  ON public.attendance_logs (member_id, clocked_at DESC);

-- 2.9 Chat Channels (1-to-1 Direct & Group Channels)
CREATE TABLE IF NOT EXISTS public.channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  name TEXT,
  avatar_url TEXT,
  type public.channel_type NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  direct_key TEXT,
  created_by UUID REFERENCES public.workspace_members(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.channels REPLICA IDENTITY FULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_channels_workspace_direct_key
  ON public.channels (workspace_id, direct_key)
  WHERE direct_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_channels_workspace ON public.channels (workspace_id);

-- 2.10 Channel Members (with last_read_at for unread red dot badge calculation)
CREATE TABLE IF NOT EXISTS public.channel_members (
  channel_id UUID NOT NULL REFERENCES public.channels(id) ON DELETE CASCADE,
  member_id UUID NOT NULL REFERENCES public.workspace_members(id) ON DELETE CASCADE,
  last_read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (channel_id, member_id)
);

CREATE INDEX IF NOT EXISTS idx_channel_members_member ON public.channel_members (member_id);

-- 2.11 Chat Messages (Text, Image, Video, File, Voice Audio)
-- Uses ON DELETE RESTRICT on sender_member_id so soft-offboarded history is preserved forever
CREATE TABLE IF NOT EXISTS public.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  channel_id UUID NOT NULL REFERENCES public.channels(id) ON DELETE CASCADE,
  sender_member_id UUID NOT NULL REFERENCES public.workspace_members(id) ON DELETE RESTRICT,
  message_type public.message_type NOT NULL DEFAULT 'text',
  content TEXT NOT NULL DEFAULT '',
  media_url TEXT,
  media_path TEXT,
  media_name TEXT,
  media_size BIGINT,
  media_mime TEXT,
  audio_duration_sec NUMERIC(6,2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_channel_created
  ON public.messages (channel_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_messages_workspace_created
  ON public.messages (workspace_id, created_at DESC);

-- 2.12 Independent 3D Meeting Rooms (multi-room lobby + dynamic capacity + auto-close when empty)
CREATE TABLE IF NOT EXISTS public.meeting_rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  capacity INT NOT NULL DEFAULT 7 CHECK (capacity BETWEEN 2 AND 20),
  created_by UUID REFERENCES public.workspace_members(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_meeting_rooms_workspace_active
  ON public.meeting_rooms (workspace_id, is_active, created_at ASC);

ALTER TABLE public.meeting_rooms REPLICA IDENTITY FULL;

-- ----------------------------------------------------------------------------
-- 3. Automatic Triggers (Updated At, Auth Profile Sync, Self-Update Guard)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_workspaces_updated_at ON public.workspaces;
CREATE TRIGGER trg_workspaces_updated_at
  BEFORE UPDATE ON public.workspaces
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_workspace_secrets_updated_at ON public.workspace_secrets;
CREATE TRIGGER trg_workspace_secrets_updated_at
  BEFORE UPDATE ON public.workspace_secrets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_workspace_members_updated_at ON public.workspace_members;
CREATE TRIGGER trg_workspace_members_updated_at
  BEFORE UPDATE ON public.workspace_members
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Automatically create profile on new Supabase Auth sign-up (Google OAuth / Email)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_colors TEXT[] := ARRAY[
    '#6366f1', '#ec4899', '#14b8a6', '#f59e0b',
    '#8b5cf6', '#06b6d4', '#10b981', '#f97316', '#3b82f6'
  ];
  v_idx INT;
  v_name TEXT;
  v_avatar TEXT;
BEGIN
  v_idx := 1 + (abs(hashtext(NEW.id::text)) % array_length(v_colors, 1));
  v_name := COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(trim(NEW.raw_user_meta_data ->> 'name'), ''),
    NULLIF(split_part(COALESCE(NEW.email, ''), '@', 1), ''),
    '新成員'
  );
  v_avatar := COALESCE(
    NEW.raw_user_meta_data ->> 'avatar_url',
    NEW.raw_user_meta_data ->> 'picture'
  );

  INSERT INTO public.profiles (id, email, full_name, avatar_url, avatar_color)
  VALUES (NEW.id, NEW.email, v_name, v_avatar, v_colors[v_idx])
  ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email,
        full_name = COALESCE(NULLIF(public.profiles.full_name, ''), EXCLUDED.full_name),
        avatar_url = COALESCE(EXCLUDED.avatar_url, public.profiles.avatar_url),
        updated_at = NOW();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Guard trigger: prevent non-owners from mutating privileged columns via direct UPDATE
CREATE OR REPLACE FUNCTION public.guard_workspace_member_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_owner BOOLEAN;
BEGIN
  -- Allow privileged SECURITY DEFINER RPCs (when auth.uid() is null or caller is owner)
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.workspace_members
    WHERE workspace_id = OLD.workspace_id
      AND user_id = auth.uid()
      AND role = 'owner'
      AND status = 'active'
  ) INTO v_is_owner;

  IF NOT v_is_owner THEN
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.seat_id IS DISTINCT FROM OLD.seat_id
       OR NEW.manager_id IS DISTINCT FROM OLD.manager_id
       OR NEW.job_title IS DISTINCT FROM OLD.job_title
       OR NEW.department IS DISTINCT FROM OLD.department
       OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION '權限不足：僅老闆可變更職位、部門、自訂職稱、狀態、座位或直屬主管';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_workspace_member_update ON public.workspace_members;
CREATE TRIGGER trg_guard_workspace_member_update
  BEFORE UPDATE ON public.workspace_members
  FOR EACH ROW EXECUTE FUNCTION public.guard_workspace_member_update();

-- ----------------------------------------------------------------------------
-- 4. Security & RLS Helper Functions
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_active_member(p_workspace_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workspace_members
    WHERE workspace_id = p_workspace_id
      AND user_id = auth.uid()
      AND status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_workspace_owner(p_workspace_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workspace_members
    WHERE workspace_id = p_workspace_id
      AND user_id = auth.uid()
      AND role = 'owner'
      AND status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.get_my_member_id(p_workspace_id UUID)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id
  FROM public.workspace_members
  WHERE workspace_id = p_workspace_id
    AND user_id = auth.uid()
    AND status = 'active'
  LIMIT 1;
$$;

-- Virtual Desk Privacy Rule:
-- ONLY self, direct manager (manager_id = viewer or unassigned member under manager), or owner can view
CREATE OR REPLACE FUNCTION public.can_view_private_desk(p_target_member_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target public.workspace_members%ROWTYPE;
  v_viewer public.workspace_members%ROWTYPE;
BEGIN
  SELECT * INTO v_target
  FROM public.workspace_members
  WHERE id = p_target_member_id;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  SELECT * INTO v_viewer
  FROM public.workspace_members
  WHERE workspace_id = v_target.workspace_id
    AND user_id = auth.uid()
    AND status = 'active'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  -- 1. Self
  IF v_viewer.id = v_target.id THEN
    RETURN TRUE;
  END IF;

  -- 2. Owner
  IF v_viewer.role = 'owner' THEN
    RETURN TRUE;
  END IF;

  -- 3. Direct Manager (assigned manager_id, or manager viewing member with unassigned manager_id)
  IF v_viewer.role = 'manager' THEN
    IF v_target.manager_id = v_viewer.id THEN
      RETURN TRUE;
    END IF;
    IF v_target.role = 'member' AND v_target.manager_id IS NULL THEN
      RETURN TRUE;
    END IF;
  END IF;

  RETURN FALSE;
END;
$$;

CREATE OR REPLACE FUNCTION public.is_workspace_member_any_status(p_workspace_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workspace_members
    WHERE workspace_id = p_workspace_id
      AND user_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.is_channel_member(p_channel_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.channel_members cm
    JOIN public.workspace_members wm ON wm.id = cm.member_id
    WHERE cm.channel_id = p_channel_id
      AND wm.user_id = auth.uid()
      AND wm.status = 'active'
  );
$$;

-- ----------------------------------------------------------------------------
-- 5. Business Logic RPCs (Company Creation, Code Join, Admin, Chat)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.generate_random_token(p_len INT DEFAULT 6)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_chars TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_result TEXT := '';
  v_i INT;
BEGIN
  FOR v_i IN 1..p_len LOOP
    v_result := v_result || substr(v_chars, 1 + floor(random() * length(v_chars))::int, 1);
  END LOOP;
  RETURN v_result;
END;
$$;

-- 5.1 Create Workspace (Creator becomes Owner on SEAT-01 + default # 公司大廳 channel)
CREATE OR REPLACE FUNCTION public.create_workspace(
  p_name TEXT,
  p_join_password TEXT DEFAULT NULL,
  p_max_capacity INT DEFAULT 10
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_workspace public.workspaces%ROWTYPE;
  v_member public.workspace_members%ROWTYPE;
  v_channel_id UUID;
  v_invite_code TEXT;
  v_password TEXT;
  v_display_name TEXT;
  v_capacity INT;
  v_attempts INT := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION '尚未登入或登入狀態已過期，請重新登入後再試';
  END IF;

  IF p_name IS NULL OR char_length(trim(p_name)) < 1 THEN
    RAISE EXCEPTION '請輸入公司名稱';
  END IF;

  v_capacity := LEAST(100, GREATEST(1, COALESCE(p_max_capacity, 10)));

  -- Ensure profile exists even if auth user pre-dated trigger or Google OAuth metadata varied
  INSERT INTO public.profiles (id, email, full_name, avatar_url, avatar_color)
  SELECT
    u.id,
    u.email,
    COALESCE(
      NULLIF(trim(u.raw_user_meta_data ->> 'full_name'), ''),
      NULLIF(trim(u.raw_user_meta_data ->> 'name'), ''),
      NULLIF(split_part(COALESCE(u.email, ''), '@', 1), ''),
      '創辦人'
    ),
    COALESCE(
      NULLIF(trim(u.raw_user_meta_data ->> 'avatar_url'), ''),
      NULLIF(trim(u.raw_user_meta_data ->> 'picture'), '')
    ),
    (ARRAY[
      '#6366f1', '#ec4899', '#14b8a6', '#f59e0b',
      '#8b5cf6', '#06b6d4', '#10b981', '#f97316', '#3b82f6'
    ])[1 + (abs(hashtext(u.id::text)) % 9)]
  FROM auth.users u
  WHERE u.id = v_uid
  ON CONFLICT (id) DO UPDATE
    SET email = COALESCE(EXCLUDED.email, public.profiles.email),
        full_name = COALESCE(NULLIF(trim(public.profiles.full_name), ''), EXCLUDED.full_name),
        avatar_url = COALESCE(public.profiles.avatar_url, EXCLUDED.avatar_url),
        updated_at = NOW();

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION '找不到使用者個人資料（profiles），請重新登入後重試';
  END IF;

  v_display_name := COALESCE(NULLIF(trim(v_profile.full_name), ''), '創辦人');

  -- Generate unique invite code (VO-XXXXXX)
  LOOP
    v_attempts := v_attempts + 1;
    v_invite_code := 'VO-' || public.generate_random_token(6);
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.workspaces WHERE invite_code = v_invite_code);
    IF v_attempts > 20 THEN
      RAISE EXCEPTION '無法產生唯一公司代碼，請重試';
    END IF;
  END LOOP;

  v_password := COALESCE(NULLIF(trim(p_join_password), ''), public.generate_random_token(8));

  INSERT INTO public.workspaces (name, invite_code, created_by, max_seats, max_capacity)
  VALUES (trim(p_name), v_invite_code, v_uid, v_capacity, v_capacity)
  RETURNING * INTO v_workspace;

  INSERT INTO public.workspace_secrets (workspace_id, join_password)
  VALUES (v_workspace.id, v_password);

  INSERT INTO public.workspace_members (
    workspace_id, user_id, role, status, seat_id, department, display_name,
    status_note, is_clocked_in, approved_at
  )
  VALUES (
    v_workspace.id, v_uid, 'owner', 'active', 'SEAT-01', '經營管理層', v_display_name,
    '在線工作中', TRUE, NOW()
  )
  RETURNING * INTO v_member;

  -- Create default company-wide group channel
  INSERT INTO public.channels (workspace_id, name, type, is_default, created_by)
  VALUES (v_workspace.id, '公司大廳', 'group', TRUE, v_member.id)
  RETURNING id INTO v_channel_id;

  INSERT INTO public.channel_members (channel_id, member_id)
  VALUES (v_channel_id, v_member.id);

  -- Record initial clock-in
  INSERT INTO public.attendance_logs (workspace_id, member_id, user_id, action, note)
  VALUES (v_workspace.id, v_member.id, v_uid, 'clock_in', '建立公司並登入辦公室');

  RETURN jsonb_build_object(
    'workspace_id', v_workspace.id,
    'workspace_name', v_workspace.name,
    'invite_code', v_workspace.invite_code,
    'join_password', v_password,
    'max_capacity', v_workspace.max_capacity,
    'member_id', v_member.id
  );
END;
$$;

-- 5.2 Join Workspace with invite_code + join_password (creates pending record)
CREATE OR REPLACE FUNCTION public.join_workspace_with_code(
  p_invite_code TEXT,
  p_join_password TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_workspace public.workspaces%ROWTYPE;
  v_secret public.workspace_secrets%ROWTYPE;
  v_existing public.workspace_members%ROWTYPE;
  v_member public.workspace_members%ROWTYPE;
  v_display_name TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION '尚未登入或登入狀態已過期，請重新登入後再試';
  END IF;

  INSERT INTO public.profiles (id, email, full_name, avatar_url, avatar_color)
  SELECT
    u.id,
    u.email,
    COALESCE(
      NULLIF(trim(u.raw_user_meta_data ->> 'full_name'), ''),
      NULLIF(trim(u.raw_user_meta_data ->> 'name'), ''),
      NULLIF(split_part(COALESCE(u.email, ''), '@', 1), ''),
      '新成員'
    ),
    COALESCE(
      NULLIF(trim(u.raw_user_meta_data ->> 'avatar_url'), ''),
      NULLIF(trim(u.raw_user_meta_data ->> 'picture'), '')
    ),
    (ARRAY[
      '#6366f1', '#ec4899', '#14b8a6', '#f59e0b',
      '#8b5cf6', '#06b6d4', '#10b981', '#f97316', '#3b82f6'
    ])[1 + (abs(hashtext(u.id::text)) % 9)]
  FROM auth.users u
  WHERE u.id = v_uid
  ON CONFLICT (id) DO UPDATE
    SET email = COALESCE(EXCLUDED.email, public.profiles.email),
        full_name = COALESCE(NULLIF(trim(public.profiles.full_name), ''), EXCLUDED.full_name),
        avatar_url = COALESCE(public.profiles.avatar_url, EXCLUDED.avatar_url),
        updated_at = NOW();

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  v_display_name := COALESCE(NULLIF(trim(v_profile.full_name), ''), '新成員');

  SELECT * INTO v_workspace
  FROM public.workspaces
  WHERE upper(invite_code) = upper(trim(COALESCE(p_invite_code, '')));

  IF NOT FOUND THEN
    RAISE EXCEPTION '找不到此公司代碼，請確認後重試';
  END IF;

  SELECT * INTO v_secret
  FROM public.workspace_secrets
  WHERE workspace_id = v_workspace.id;

  IF NOT FOUND OR v_secret.join_password <> trim(COALESCE(p_join_password, '')) THEN
    RAISE EXCEPTION '公司加入密碼不正確';
  END IF;

  SELECT * INTO v_existing
  FROM public.workspace_members
  WHERE workspace_id = v_workspace.id AND user_id = v_uid;

  IF FOUND THEN
    IF v_existing.status = 'active' THEN
      RETURN jsonb_build_object(
        'status', 'active',
        'workspace_id', v_workspace.id,
        'workspace_name', v_workspace.name,
        'member_id', v_existing.id
      );
    ELSIF v_existing.status = 'pending' THEN
      RETURN jsonb_build_object(
        'status', 'pending',
        'workspace_id', v_workspace.id,
        'workspace_name', v_workspace.name,
        'member_id', v_existing.id
      );
    ELSE
      RAISE EXCEPTION '您的帳號已從該公司離職，無法重新申請加入，請聯繫公司管理者';
    END IF;
  END IF;

  INSERT INTO public.workspace_members (
    workspace_id, user_id, role, status, seat_id, display_name, is_clocked_in
  )
  VALUES (
    v_workspace.id, v_uid, 'member', 'pending', NULL, v_display_name, FALSE
  )
  RETURNING * INTO v_member;

  RETURN jsonb_build_object(
    'status', 'pending',
    'workspace_id', v_workspace.id,
    'workspace_name', v_workspace.name,
    'member_id', v_member.id
  );
END;
$$;

-- 5.3 Approve Pending Member (Owner Only -> Active in Lounge + Join Default Channels)
CREATE OR REPLACE FUNCTION public.approve_member(p_member_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target public.workspace_members%ROWTYPE;
BEGIN
  SELECT * INTO v_target FROM public.workspace_members WHERE id = p_member_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION '找不到該成員申請紀錄';
  END IF;

  IF NOT public.is_workspace_owner(v_target.workspace_id) THEN
    RAISE EXCEPTION '僅公司老闆可審核新成員';
  END IF;

  IF v_target.status <> 'pending' THEN
    RAISE EXCEPTION '該成員目前非待審核狀態';
  END IF;

  -- Approved with seat_id = NULL so they start in Shared Lounge Buffer
  UPDATE public.workspace_members
  SET status = 'active',
      seat_id = NULL,
      approved_at = NOW(),
      is_clocked_in = TRUE
  WHERE id = p_member_id;

  -- Auto-add to all default workspace channels (e.g., # 公司大廳)
  INSERT INTO public.channel_members (channel_id, member_id, last_read_at)
  SELECT c.id, p_member_id, NOW()
  FROM public.channels c
  WHERE c.workspace_id = v_target.workspace_id AND c.is_default = TRUE
  ON CONFLICT (channel_id, member_id) DO NOTHING;
END;
$$;

-- 5.4 Reject Pending Application (Owner Only, strictly pending only)
CREATE OR REPLACE FUNCTION public.reject_pending_member(p_member_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target public.workspace_members%ROWTYPE;
BEGIN
  SELECT * INTO v_target FROM public.workspace_members WHERE id = p_member_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION '找不到該申請紀錄';
  END IF;

  IF NOT public.is_workspace_owner(v_target.workspace_id) THEN
    RAISE EXCEPTION '僅公司老闆可拒絕申請';
  END IF;

  IF v_target.status <> 'pending' THEN
    RAISE EXCEPTION '僅可拒絕待審核的申請；正式員工請使用軟離職流程';
  END IF;

  DELETE FROM public.workspace_members WHERE id = p_member_id;
END;
$$;

-- 5.5 Soft Offboarding (Owner Only -> NEVER DELETE, sets status='removed', clears seat_id)
CREATE OR REPLACE FUNCTION public.soft_offboard_member(p_member_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target public.workspace_members%ROWTYPE;
  v_owner_count INT;
BEGIN
  SELECT * INTO v_target FROM public.workspace_members WHERE id = p_member_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION '找不到該員工';
  END IF;

  IF NOT public.is_workspace_owner(v_target.workspace_id) THEN
    RAISE EXCEPTION '僅公司老闆可執行軟離職作業';
  END IF;

  IF v_target.user_id = auth.uid() THEN
    RAISE EXCEPTION '不可將自己移除';
  END IF;

  IF v_target.role = 'owner' THEN
    SELECT count(*) INTO v_owner_count
    FROM public.workspace_members
    WHERE workspace_id = v_target.workspace_id
      AND role = 'owner'
      AND status = 'active';
    IF v_owner_count <= 1 THEN
      RAISE EXCEPTION '公司至少需保留一位老闆';
    END IF;
  END IF;

  -- Soft Offboarding: preserve row & historical messages, release seat_id
  UPDATE public.workspace_members
  SET status = 'removed',
      seat_id = NULL,
      manager_id = NULL,
      is_clocked_in = FALSE,
      is_dnd = FALSE,
      status_note = '已離職',
      removed_at = NOW()
  WHERE id = p_member_id;

  -- Clear manager_id on subordinates who reported to this member
  UPDATE public.workspace_members
  SET manager_id = NULL
  WHERE workspace_id = v_target.workspace_id
    AND manager_id = p_member_id;
END;
$$;

-- 5.6 Assign or Atomically Swap Seat (Owner Only, validated against dynamic max_capacity)
CREATE OR REPLACE FUNCTION public.assign_or_swap_seat(
  p_member_id UUID,
  p_target_seat_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.workspace_members%ROWTYPE;
  v_occupant public.workspace_members%ROWTYPE;
  v_capacity INT;
  v_seat_num INT;
  v_old_seat TEXT;
BEGIN
  SELECT * INTO v_member
  FROM public.workspace_members
  WHERE id = p_member_id AND status = 'active';

  IF NOT FOUND THEN
    RAISE EXCEPTION '找不到該在職員工';
  END IF;

  IF NOT public.is_workspace_owner(v_member.workspace_id) THEN
    RAISE EXCEPTION '僅公司老闆可指派或對調座位';
  END IF;

  SELECT max_capacity INTO v_capacity
  FROM public.workspaces
  WHERE id = v_member.workspace_id;

  v_capacity := COALESCE(v_capacity, 10);

  IF p_target_seat_id IS NOT NULL THEN
    IF p_target_seat_id !~ '^SEAT-[0-9]{2,3}$' THEN
      RAISE EXCEPTION '無效的座位編號格式';
    END IF;
    v_seat_num := substring(p_target_seat_id from '^SEAT-([0-9]+)$')::int;
    IF v_seat_num < 1 OR v_seat_num > v_capacity THEN
      RAISE EXCEPTION '座位編號超出目前辦公室人數規模（上限 % 席）', v_capacity;
    END IF;
  END IF;

  v_old_seat := v_member.seat_id;

  IF v_old_seat IS NOT DISTINCT FROM p_target_seat_id THEN
    RETURN jsonb_build_object('action', 'noop', 'seat_id', p_target_seat_id);
  END IF;

  -- Move to Shared Lounge
  IF p_target_seat_id IS NULL THEN
    UPDATE public.workspace_members
    SET seat_id = NULL
    WHERE id = v_member.id;
    RETURN jsonb_build_object('action', 'moved_to_lounge', 'member_id', v_member.id);
  END IF;

  -- Check if target seat is currently occupied
  SELECT * INTO v_occupant
  FROM public.workspace_members
  WHERE workspace_id = v_member.workspace_id
    AND seat_id = p_target_seat_id
    AND status = 'active'
    AND id <> v_member.id;

  IF FOUND THEN
    -- Atomic 3-step swap avoiding partial unique index collision
    UPDATE public.workspace_members SET seat_id = NULL WHERE id = v_occupant.id;
    UPDATE public.workspace_members SET seat_id = p_target_seat_id WHERE id = v_member.id;
    UPDATE public.workspace_members SET seat_id = v_old_seat WHERE id = v_occupant.id;

    RETURN jsonb_build_object(
      'action', 'swapped',
      'member_id', v_member.id,
      'member_new_seat', p_target_seat_id,
      'swapped_with_id', v_occupant.id,
      'swapped_with_new_seat', v_old_seat
    );
  ELSE
    UPDATE public.workspace_members
    SET seat_id = p_target_seat_id
    WHERE id = v_member.id;

    RETURN jsonb_build_object(
      'action', 'assigned',
      'member_id', v_member.id,
      'seat_id', p_target_seat_id
    );
  END IF;
END;
$$;

-- 5.6b Update Workspace Capacity with Automatic Downsizing Reassignment / Lounge Overflow
CREATE OR REPLACE FUNCTION public.update_workspace_capacity(
  p_workspace_id UUID,
  p_new_capacity INT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_cap INT;
  v_displaced RECORD;
  v_i INT;
  v_candidate_seat TEXT;
  v_free_seat TEXT;
  v_reassigned INT := 0;
  v_to_lounge INT := 0;
BEGIN
  IF NOT public.is_workspace_owner(p_workspace_id) THEN
    RAISE EXCEPTION '僅公司老闆可調整辦公室人數規模';
  END IF;

  IF p_new_capacity IS NULL OR p_new_capacity < 1 OR p_new_capacity > 100 THEN
    RAISE EXCEPTION '辦公室人數規模須介於 1 至 100 人之間';
  END IF;

  v_clean_cap := p_new_capacity;

  UPDATE public.workspaces
  SET max_capacity = v_clean_cap,
      max_seats = v_clean_cap
  WHERE id = p_workspace_id;

  FOR v_displaced IN
    SELECT id, seat_id,
           substring(seat_id from '^SEAT-([0-9]+)$')::int AS seat_num
    FROM public.workspace_members
    WHERE workspace_id = p_workspace_id
      AND status = 'active'
      AND seat_id IS NOT NULL
      AND substring(seat_id from '^SEAT-([0-9]+)$')::int > v_clean_cap
    ORDER BY seat_num ASC
  LOOP
    UPDATE public.workspace_members
    SET seat_id = NULL
    WHERE id = v_displaced.id;

    v_free_seat := NULL;
    FOR v_i IN 1..v_clean_cap LOOP
      v_candidate_seat := 'SEAT-' || lpad(v_i::text, 2, '0');
      IF NOT EXISTS (
        SELECT 1 FROM public.workspace_members
        WHERE workspace_id = p_workspace_id
          AND status = 'active'
          AND seat_id = v_candidate_seat
      ) THEN
        v_free_seat := v_candidate_seat;
        EXIT;
      END IF;
    END LOOP;

    IF v_free_seat IS NOT NULL THEN
      UPDATE public.workspace_members
      SET seat_id = v_free_seat
      WHERE id = v_displaced.id;
      v_reassigned := v_reassigned + 1;
    ELSE
      v_to_lounge := v_to_lounge + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'new_capacity', v_clean_cap,
    'reassigned_count', v_reassigned,
    'moved_to_lounge_count', v_to_lounge
  );
END;
$$;

-- 5.7 Update Role, Department, Custom Job Title & Direct Manager with Cycle Guard (Owner Only)
CREATE OR REPLACE FUNCTION public.update_member_org_profile(
  p_member_id UUID,
  p_role public.member_role,
  p_manager_id UUID DEFAULT NULL,
  p_job_title TEXT DEFAULT NULL,
  p_department TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target public.workspace_members%ROWTYPE;
  v_owner_count INT;
  v_has_cycle BOOLEAN := FALSE;
  v_clean_manager_id UUID;
BEGIN
  SELECT * INTO v_target
  FROM public.workspace_members
  WHERE id = p_member_id AND status = 'active';

  IF NOT FOUND THEN
    RAISE EXCEPTION '找不到該在職員工';
  END IF;

  IF NOT public.is_workspace_owner(v_target.workspace_id) THEN
    RAISE EXCEPTION '僅公司老闆可調整職位、部門、職稱與直屬主管';
  END IF;

  IF v_target.role = 'owner' AND p_role <> 'owner' THEN
    SELECT count(*) INTO v_owner_count
    FROM public.workspace_members
    WHERE workspace_id = v_target.workspace_id
      AND role = 'owner'
      AND status = 'active';
    IF v_owner_count <= 1 THEN
      RAISE EXCEPTION '無法降級最後一位老闆';
    END IF;
  END IF;

  v_clean_manager_id := CASE WHEN p_role = 'owner' THEN NULL ELSE p_manager_id END;

  IF v_clean_manager_id IS NOT NULL THEN
    IF v_clean_manager_id = p_member_id THEN
      RAISE EXCEPTION '不可將員工設為自己的直屬主管';
    END IF;

    WITH RECURSIVE chain AS (
      SELECT id, manager_id
      FROM public.workspace_members
      WHERE id = v_clean_manager_id
      UNION ALL
      SELECT wm.id, wm.manager_id
      FROM public.workspace_members wm
      INNER JOIN chain c ON wm.id = c.manager_id
    )
    SELECT EXISTS (SELECT 1 FROM chain WHERE id = p_member_id) INTO v_has_cycle;

    IF v_has_cycle THEN
      RAISE EXCEPTION '偵測到循環從屬關係：無法將下屬設為自己的直屬主管';
    END IF;
  END IF;

  UPDATE public.workspace_members
  SET role = p_role,
      manager_id = v_clean_manager_id,
      job_title = COALESCE(trim(p_job_title), job_title),
      department = COALESCE(NULLIF(trim(p_department), ''), department)
  WHERE id = p_member_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_member_role_and_manager(
  p_member_id UUID,
  p_role public.member_role,
  p_manager_id UUID DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.update_member_org_profile(p_member_id, p_role, p_manager_id, NULL, NULL);
END;
$$;

-- 5.8 One-Click Reset Join Password (Owner Only)
CREATE OR REPLACE FUNCTION public.reset_workspace_join_password(
  p_workspace_id UUID,
  p_new_password TEXT DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_password TEXT;
BEGIN
  IF NOT public.is_workspace_owner(p_workspace_id) THEN
    RAISE EXCEPTION '僅公司老闆可重設加入密碼';
  END IF;

  v_password := COALESCE(NULLIF(trim(p_new_password), ''), public.generate_random_token(8));

  UPDATE public.workspace_secrets
  SET join_password = v_password,
      updated_at = NOW()
  WHERE workspace_id = p_workspace_id;

  RETURN v_password;
END;
$$;

-- 5.9 Get or Create 1-to-1 Direct Message Channel
CREATE OR REPLACE FUNCTION public.get_or_create_direct_channel(
  p_workspace_id UUID,
  p_other_member_id UUID
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_my_member_id UUID;
  v_direct_key TEXT;
  v_channel_id UUID;
BEGIN
  v_my_member_id := public.get_my_member_id(p_workspace_id);
  IF v_my_member_id IS NULL THEN
    RAISE EXCEPTION '無此公司權限';
  END IF;

  IF v_my_member_id = p_other_member_id THEN
    RAISE EXCEPTION '無法與自己建立私訊頻道';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.workspace_members
    WHERE id = p_other_member_id AND workspace_id = p_workspace_id
  ) THEN
    RAISE EXCEPTION '對象不屬於此公司';
  END IF;

  v_direct_key := LEAST(v_my_member_id::text, p_other_member_id::text)
                  || ':' ||
                  GREATEST(v_my_member_id::text, p_other_member_id::text);

  SELECT id INTO v_channel_id
  FROM public.channels
  WHERE workspace_id = p_workspace_id AND direct_key = v_direct_key;

  IF v_channel_id IS NULL THEN
    INSERT INTO public.channels (workspace_id, type, direct_key, created_by)
    VALUES (p_workspace_id, 'direct', v_direct_key, v_my_member_id)
    ON CONFLICT (workspace_id, direct_key) WHERE direct_key IS NOT NULL
    DO NOTHING
    RETURNING id INTO v_channel_id;

    IF v_channel_id IS NULL THEN
      SELECT id INTO v_channel_id
      FROM public.channels
      WHERE workspace_id = p_workspace_id AND direct_key = v_direct_key;
    END IF;
  END IF;

  INSERT INTO public.channel_members (channel_id, member_id)
  VALUES (v_channel_id, v_my_member_id), (v_channel_id, p_other_member_id)
  ON CONFLICT (channel_id, member_id) DO NOTHING;

  RETURN v_channel_id;
END;
$$;

-- 5.10 Create Custom Group Channel
CREATE OR REPLACE FUNCTION public.create_group_channel(
  p_workspace_id UUID,
  p_name TEXT,
  p_member_ids UUID[]
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_my_member_id UUID;
  v_channel_id UUID;
  v_mid UUID;
BEGIN
  v_my_member_id := public.get_my_member_id(p_workspace_id);
  IF v_my_member_id IS NULL THEN
    RAISE EXCEPTION '無此公司權限';
  END IF;

  IF p_name IS NULL OR char_length(trim(p_name)) < 1 THEN
    RAISE EXCEPTION '請輸入頻道名稱';
  END IF;

  INSERT INTO public.channels (workspace_id, name, type, is_default, created_by)
  VALUES (p_workspace_id, trim(p_name), 'group', FALSE, v_my_member_id)
  RETURNING id INTO v_channel_id;

  INSERT INTO public.channel_members (channel_id, member_id)
  VALUES (v_channel_id, v_my_member_id)
  ON CONFLICT DO NOTHING;

  IF p_member_ids IS NOT NULL THEN
    FOREACH v_mid IN ARRAY p_member_ids LOOP
      IF EXISTS (
        SELECT 1 FROM public.workspace_members
        WHERE id = v_mid AND workspace_id = p_workspace_id AND status = 'active'
      ) THEN
        INSERT INTO public.channel_members (channel_id, member_id)
        VALUES (v_channel_id, v_mid)
        ON CONFLICT DO NOTHING;
      END IF;
    END LOOP;
  END IF;

  RETURN v_channel_id;
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. Row Level Security (RLS) Policies
-- ----------------------------------------------------------------------------

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.desk_todos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.desk_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.desk_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_rooms ENABLE ROW LEVEL SECURITY;

-- 6.1 profiles
DROP POLICY IF EXISTS "profiles_select_authenticated" ON public.profiles;
CREATE POLICY "profiles_select_authenticated"
  ON public.profiles FOR SELECT TO authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own"
  ON public.profiles FOR INSERT TO authenticated
  WITH CHECK (id = auth.uid());

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own"
  ON public.profiles FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- 6.2 workspaces
DROP POLICY IF EXISTS "workspaces_select_member_or_pending" ON public.workspaces;
CREATE POLICY "workspaces_select_member_or_pending"
  ON public.workspaces FOR SELECT TO authenticated
  USING (
    created_by = auth.uid()
    OR public.is_workspace_member_any_status(id)
  );

DROP POLICY IF EXISTS "workspaces_insert_authenticated" ON public.workspaces;
CREATE POLICY "workspaces_insert_authenticated"
  ON public.workspaces FOR INSERT TO authenticated
  WITH CHECK (created_by = auth.uid());

DROP POLICY IF EXISTS "workspaces_update_owner" ON public.workspaces;
CREATE POLICY "workspaces_update_owner"
  ON public.workspaces FOR UPDATE TO authenticated
  USING (public.is_workspace_owner(id))
  WITH CHECK (public.is_workspace_owner(id));

-- 6.3 workspace_secrets (active workspace members & owner for automatic background E2EE key derivation)
DROP POLICY IF EXISTS "workspace_secrets_select_owner" ON public.workspace_secrets;
DROP POLICY IF EXISTS "workspace_secrets_select_active_member" ON public.workspace_secrets;
CREATE POLICY "workspace_secrets_select_active_member"
  ON public.workspace_secrets FOR SELECT TO authenticated
  USING (
    public.is_workspace_owner(workspace_id)
    OR public.is_active_member(workspace_id)
  );

-- 6.4 workspace_members
DROP POLICY IF EXISTS "workspace_members_select" ON public.workspace_members;
CREATE POLICY "workspace_members_select"
  ON public.workspace_members FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_active_member(workspace_id)
  );

DROP POLICY IF EXISTS "workspace_members_update_self_or_owner" ON public.workspace_members;
CREATE POLICY "workspace_members_update_self_or_owner"
  ON public.workspace_members FOR UPDATE TO authenticated
  USING (
    (user_id = auth.uid() AND status = 'active')
    OR public.is_workspace_owner(workspace_id)
  )
  WITH CHECK (
    (user_id = auth.uid() AND status = 'active')
    OR public.is_workspace_owner(workspace_id)
  );

-- 6.5 desk_todos (Virtual Desk Privacy: self, direct manager, owner)
DROP POLICY IF EXISTS "desk_todos_select_private" ON public.desk_todos;
CREATE POLICY "desk_todos_select_private"
  ON public.desk_todos FOR SELECT TO authenticated
  USING (public.can_view_private_desk(member_id));

DROP POLICY IF EXISTS "desk_todos_insert_self" ON public.desk_todos;
CREATE POLICY "desk_todos_insert_self"
  ON public.desk_todos FOR INSERT TO authenticated
  WITH CHECK (member_id = public.get_my_member_id(workspace_id));

DROP POLICY IF EXISTS "desk_todos_update_self" ON public.desk_todos;
CREATE POLICY "desk_todos_update_self"
  ON public.desk_todos FOR UPDATE TO authenticated
  USING (member_id = public.get_my_member_id(workspace_id))
  WITH CHECK (member_id = public.get_my_member_id(workspace_id));

DROP POLICY IF EXISTS "desk_todos_delete_self" ON public.desk_todos;
CREATE POLICY "desk_todos_delete_self"
  ON public.desk_todos FOR DELETE TO authenticated
  USING (member_id = public.get_my_member_id(workspace_id));

-- 6.6 desk_events (Virtual Desk Privacy: self, direct manager, owner)
DROP POLICY IF EXISTS "desk_events_select_private" ON public.desk_events;
CREATE POLICY "desk_events_select_private"
  ON public.desk_events FOR SELECT TO authenticated
  USING (public.can_view_private_desk(member_id));

DROP POLICY IF EXISTS "desk_events_insert_self" ON public.desk_events;
CREATE POLICY "desk_events_insert_self"
  ON public.desk_events FOR INSERT TO authenticated
  WITH CHECK (member_id = public.get_my_member_id(workspace_id));

DROP POLICY IF EXISTS "desk_events_update_self" ON public.desk_events;
CREATE POLICY "desk_events_update_self"
  ON public.desk_events FOR UPDATE TO authenticated
  USING (member_id = public.get_my_member_id(workspace_id))
  WITH CHECK (member_id = public.get_my_member_id(workspace_id));

DROP POLICY IF EXISTS "desk_events_delete_self" ON public.desk_events;
CREATE POLICY "desk_events_delete_self"
  ON public.desk_events FOR DELETE TO authenticated
  USING (member_id = public.get_my_member_id(workspace_id));

-- 6.7 desk_submissions (Virtual Desk Privacy: self, direct manager, owner)
DROP POLICY IF EXISTS "desk_submissions_select_private" ON public.desk_submissions;
CREATE POLICY "desk_submissions_select_private"
  ON public.desk_submissions FOR SELECT TO authenticated
  USING (public.can_view_private_desk(member_id));

DROP POLICY IF EXISTS "desk_submissions_insert_self" ON public.desk_submissions;
CREATE POLICY "desk_submissions_insert_self"
  ON public.desk_submissions FOR INSERT TO authenticated
  WITH CHECK (member_id = public.get_my_member_id(workspace_id));

DROP POLICY IF EXISTS "desk_submissions_delete_self" ON public.desk_submissions;
CREATE POLICY "desk_submissions_delete_self"
  ON public.desk_submissions FOR DELETE TO authenticated
  USING (member_id = public.get_my_member_id(workspace_id));

-- 6.8 attendance_logs
DROP POLICY IF EXISTS "attendance_logs_select" ON public.attendance_logs;
CREATE POLICY "attendance_logs_select"
  ON public.attendance_logs FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_workspace_owner(workspace_id)
  );

DROP POLICY IF EXISTS "attendance_logs_insert_self" ON public.attendance_logs;
CREATE POLICY "attendance_logs_insert_self"
  ON public.attendance_logs FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND member_id = public.get_my_member_id(workspace_id)
  );

-- 6.9 channels
DROP POLICY IF EXISTS "channels_select_member" ON public.channels;
CREATE POLICY "channels_select_member"
  ON public.channels FOR SELECT TO authenticated
  USING (public.is_channel_member(id));

DROP POLICY IF EXISTS "channels_update_group_member" ON public.channels;
CREATE POLICY "channels_update_group_member"
  ON public.channels FOR UPDATE TO authenticated
  USING (
    type = 'group'
    AND is_default = FALSE
    AND public.is_active_member(workspace_id)
    AND public.is_channel_member(id)
  )
  WITH CHECK (
    type = 'group'
    AND is_default = FALSE
    AND public.is_active_member(workspace_id)
    AND public.is_channel_member(id)
  );

-- 6.10 channel_members
DROP POLICY IF EXISTS "channel_members_select" ON public.channel_members;
CREATE POLICY "channel_members_select"
  ON public.channel_members FOR SELECT TO authenticated
  USING (public.is_channel_member(channel_id));

DROP POLICY IF EXISTS "channel_members_insert_group_invite" ON public.channel_members;
CREATE POLICY "channel_members_insert_group_invite"
  ON public.channel_members FOR INSERT TO authenticated
  WITH CHECK (
    public.is_channel_member(channel_id)
    AND EXISTS (
      SELECT 1
      FROM public.channels c
      JOIN public.workspace_members target_wm
        ON target_wm.id = channel_members.member_id
       AND target_wm.workspace_id = c.workspace_id
       AND target_wm.status = 'active'
      WHERE c.id = channel_members.channel_id
        AND c.type = 'group'
        AND c.is_default = FALSE
        AND public.is_active_member(c.workspace_id)
    )
  );

DROP POLICY IF EXISTS "channel_members_update_own_read" ON public.channel_members;
CREATE POLICY "channel_members_update_own_read"
  ON public.channel_members FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.id = channel_members.member_id
        AND wm.user_id = auth.uid()
        AND wm.status = 'active'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.id = channel_members.member_id
        AND wm.user_id = auth.uid()
        AND wm.status = 'active'
    )
  );

-- 6.11 messages
DROP POLICY IF EXISTS "messages_select_channel_member" ON public.messages;
CREATE POLICY "messages_select_channel_member"
  ON public.messages FOR SELECT TO authenticated
  USING (public.is_channel_member(channel_id));

DROP POLICY IF EXISTS "messages_insert_channel_member" ON public.messages;
CREATE POLICY "messages_insert_channel_member"
  ON public.messages FOR INSERT TO authenticated
  WITH CHECK (
    public.is_channel_member(channel_id)
    AND sender_member_id = public.get_my_member_id(workspace_id)
  );

-- 6.12 meeting_rooms
DROP POLICY IF EXISTS "meeting_rooms_select_member" ON public.meeting_rooms;
CREATE POLICY "meeting_rooms_select_member"
  ON public.meeting_rooms FOR SELECT TO authenticated
  USING (public.is_active_member(workspace_id));

DROP POLICY IF EXISTS "meeting_rooms_insert_member" ON public.meeting_rooms;
CREATE POLICY "meeting_rooms_insert_member"
  ON public.meeting_rooms FOR INSERT TO authenticated
  WITH CHECK (public.is_active_member(workspace_id));

DROP POLICY IF EXISTS "meeting_rooms_update_member" ON public.meeting_rooms;
CREATE POLICY "meeting_rooms_update_member"
  ON public.meeting_rooms FOR UPDATE TO authenticated
  USING (public.is_active_member(workspace_id))
  WITH CHECK (public.is_active_member(workspace_id));

-- ----------------------------------------------------------------------------
-- 7. Supabase Realtime Publication
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'workspaces',
    'workspace_members',
    'channels',
    'channel_members',
    'messages',
    'meeting_rooms',
    'desk_todos',
    'desk_events',
    'desk_submissions',
    'attendance_logs'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = v_table
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
    END IF;
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 8. Supabase Storage Buckets & Access Policies
-- ----------------------------------------------------------------------------

-- chat-media: images, videos, files, voice recordings (public read for smooth media playback)
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('chat-media', 'chat-media', TRUE, 52428800)
ON CONFLICT (id) DO NOTHING;

-- desk-files: private virtual desk file submissions (signed URL download + RLS)
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('desk-files', 'desk-files', FALSE, 52428800)
ON CONFLICT (id) DO NOTHING;

-- workspace-assets: public company posters / logos / multimedia videos (owner write, public read)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('workspace-assets', 'workspace-assets', TRUE, 104857600, ARRAY['image/*', 'video/mp4', 'video/webm'])
ON CONFLICT (id) DO UPDATE
  SET file_size_limit = 104857600,
      allowed_mime_types = ARRAY['image/*', 'video/mp4', 'video/webm'];

-- Safe UUID parser for Storage RLS policies (never throws on non-UUID folder names)
CREATE OR REPLACE FUNCTION public.try_parse_uuid(p_text TEXT)
RETURNS UUID
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
  IF p_text IS NULL OR p_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN NULL;
  END IF;
  RETURN p_text::uuid;
END;
$$;

-- Storage RLS for chat-media: path format {workspace_id}/{channel_id}/{filename}
DROP POLICY IF EXISTS "chat_media_read" ON storage.objects;
CREATE POLICY "chat_media_read"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'chat-media');

DROP POLICY IF EXISTS "chat_media_insert" ON storage.objects;
CREATE POLICY "chat_media_insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'chat-media'
    AND public.try_parse_uuid((storage.foldername(name))[1]) IS NOT NULL
    AND public.is_active_member(public.try_parse_uuid((storage.foldername(name))[1]))
  );

-- Storage RLS for desk-files: path format {workspace_id}/{member_id}/{filename}
DROP POLICY IF EXISTS "desk_files_read_private" ON storage.objects;
CREATE POLICY "desk_files_read_private"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'desk-files'
    AND public.try_parse_uuid((storage.foldername(name))[2]) IS NOT NULL
    AND public.can_view_private_desk(public.try_parse_uuid((storage.foldername(name))[2]))
  );

DROP POLICY IF EXISTS "desk_files_insert_self" ON storage.objects;
CREATE POLICY "desk_files_insert_self"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'desk-files'
    AND public.try_parse_uuid((storage.foldername(name))[1]) IS NOT NULL
    AND public.try_parse_uuid((storage.foldername(name))[2]) IS NOT NULL
    AND public.try_parse_uuid((storage.foldername(name))[2]) = public.get_my_member_id(public.try_parse_uuid((storage.foldername(name))[1]))
  );

DROP POLICY IF EXISTS "desk_files_delete_self" ON storage.objects;
CREATE POLICY "desk_files_delete_self"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'desk-files'
    AND public.try_parse_uuid((storage.foldername(name))[1]) IS NOT NULL
    AND public.try_parse_uuid((storage.foldername(name))[2]) IS NOT NULL
    AND public.try_parse_uuid((storage.foldername(name))[2]) = public.get_my_member_id(public.try_parse_uuid((storage.foldername(name))[1]))
  );

-- Storage RLS for workspace-assets: path format {workspace_id}/{filename}
DROP POLICY IF EXISTS "workspace_assets_public_read" ON storage.objects;
CREATE POLICY "workspace_assets_public_read"
  ON storage.objects FOR SELECT TO public
  USING (bucket_id = 'workspace-assets');

DROP POLICY IF EXISTS "workspace_assets_owner_insert" ON storage.objects;
CREATE POLICY "workspace_assets_owner_insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'workspace-assets'
    AND public.try_parse_uuid((storage.foldername(name))[1]) IS NOT NULL
    AND public.is_workspace_owner(public.try_parse_uuid((storage.foldername(name))[1]))
  );

DROP POLICY IF EXISTS "workspace_assets_owner_update" ON storage.objects;
CREATE POLICY "workspace_assets_owner_update"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'workspace-assets'
    AND public.try_parse_uuid((storage.foldername(name))[1]) IS NOT NULL
    AND public.is_workspace_owner(public.try_parse_uuid((storage.foldername(name))[1]))
  )
  WITH CHECK (
    bucket_id = 'workspace-assets'
    AND public.try_parse_uuid((storage.foldername(name))[1]) IS NOT NULL
    AND public.is_workspace_owner(public.try_parse_uuid((storage.foldername(name))[1]))
  );

DROP POLICY IF EXISTS "workspace_assets_owner_delete" ON storage.objects;
CREATE POLICY "workspace_assets_owner_delete"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'workspace-assets'
    AND public.try_parse_uuid((storage.foldername(name))[1]) IS NOT NULL
    AND public.is_workspace_owner(public.try_parse_uuid((storage.foldername(name))[1]))
  );

-- ----------------------------------------------------------------------------
-- 9. Backfill Existing Auth Users & Explicit RPC Execute Grants
-- ----------------------------------------------------------------------------
INSERT INTO public.profiles (id, email, full_name, avatar_url, avatar_color)
SELECT
  u.id,
  u.email,
  COALESCE(
    NULLIF(trim(u.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(trim(u.raw_user_meta_data ->> 'name'), ''),
    NULLIF(split_part(COALESCE(u.email, ''), '@', 1), ''),
    '新成員'
  ),
  COALESCE(
    NULLIF(trim(u.raw_user_meta_data ->> 'avatar_url'), ''),
    NULLIF(trim(u.raw_user_meta_data ->> 'picture'), '')
  ),
  (ARRAY[
    '#6366f1', '#ec4899', '#14b8a6', '#f59e0b',
    '#8b5cf6', '#06b6d4', '#10b981', '#f97316', '#3b82f6'
  ])[1 + (abs(hashtext(u.id::text)) % 9)]
FROM auth.users u
ON CONFLICT (id) DO NOTHING;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.workspaces TO authenticated;
GRANT SELECT ON public.workspace_secrets TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.workspace_members TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.desk_todos TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.desk_events TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.desk_submissions TO authenticated;
GRANT SELECT, INSERT ON public.attendance_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.channels TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.channel_members TO authenticated;
GRANT SELECT, INSERT ON public.messages TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.meeting_rooms TO authenticated;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
