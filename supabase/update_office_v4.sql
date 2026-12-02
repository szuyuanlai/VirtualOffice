-- ============================================================================
-- VirtualOffice v4 增量資料庫遷移腳本（update_office_v4.sql）
-- 請直接複製整份語法至 Supabase Dashboard -> SQL Editor 執行（可重複安全執行）
-- 內容包含：
--   1. workspaces 新增空間裝潢客製化欄位：
--      - floor_style（地板材質：light_tile / warm_wood / marble）
--      - wall_color（牆面色調：pure_white / warm_cream / matte_gray / morandi_blue）
--      - desk_theme（辦公桌風格：minimal_white / natural_oak / dark_walnut）
--      - welcome_banner（大廳迎賓標語）
--   2. meeting_rooms 新增 capacity（會議人數上限，預設 7，範圍 2~20）
--   3. 補齊完整 RLS 政策、表級／函式 GRANT 授權與 PostgREST Schema Cache 刷新
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. workspaces 新增空間裝潢客製化欄位
-- ----------------------------------------------------------------------------
ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS floor_style TEXT NOT NULL DEFAULT 'light_tile';

ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS wall_color TEXT NOT NULL DEFAULT 'pure_white';

ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS desk_theme TEXT NOT NULL DEFAULT 'natural_oak';

ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS welcome_banner TEXT NOT NULL DEFAULT '';

-- 補齊安全 CHECK 約束（可重複執行不報錯）
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'workspaces_floor_style_check'
      AND conrelid = 'public.workspaces'::regclass
  ) THEN
    ALTER TABLE public.workspaces
      ADD CONSTRAINT workspaces_floor_style_check
      CHECK (floor_style IN ('light_tile', 'warm_wood', 'marble'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'workspaces_wall_color_check'
      AND conrelid = 'public.workspaces'::regclass
  ) THEN
    ALTER TABLE public.workspaces
      ADD CONSTRAINT workspaces_wall_color_check
      CHECK (wall_color IN ('pure_white', 'warm_cream', 'matte_gray', 'morandi_blue'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'workspaces_desk_theme_check'
      AND conrelid = 'public.workspaces'::regclass
  ) THEN
    ALTER TABLE public.workspaces
      ADD CONSTRAINT workspaces_desk_theme_check
      CHECK (desk_theme IN ('minimal_white', 'natural_oak', 'dark_walnut'));
  END IF;
END $$;

-- 確保 workspaces 開啟完整 REPLICA IDENTITY 與 Realtime 同步（全員即時看見裝潢變更）
ALTER TABLE public.workspaces REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'workspaces'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.workspaces;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. meeting_rooms 新增 capacity 欄位（預設 7 人，支援 3+3+1 與各種動態佈局）
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.meeting_rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  capacity INT NOT NULL DEFAULT 7,
  created_by UUID REFERENCES public.workspace_members(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ
);

ALTER TABLE public.meeting_rooms
  ADD COLUMN IF NOT EXISTS capacity INT NOT NULL DEFAULT 7;

UPDATE public.meeting_rooms
SET capacity = 7
WHERE capacity IS NULL OR capacity < 2 OR capacity > 20;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'meeting_rooms_capacity_range'
      AND conrelid = 'public.meeting_rooms'::regclass
  ) THEN
    ALTER TABLE public.meeting_rooms
      ADD CONSTRAINT meeting_rooms_capacity_range CHECK (capacity BETWEEN 2 AND 20);
  END IF;
END $$;

ALTER TABLE public.meeting_rooms REPLICA IDENTITY FULL;
ALTER TABLE public.meeting_rooms ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 3. 確認 workspaces 與 meeting_rooms 的 RLS 政策（僅老闆可更新裝潢，在職成員可管理會議室）
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "workspaces_update_owner" ON public.workspaces;
CREATE POLICY "workspaces_update_owner"
  ON public.workspaces FOR UPDATE TO authenticated
  USING (public.is_workspace_owner(id))
  WITH CHECK (public.is_workspace_owner(id));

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

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'meeting_rooms'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.meeting_rooms;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. 完整表級、Sequence 與函式 GRANT 授權 + 刷新 PostgREST Schema Cache
-- ----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.workspaces TO authenticated;
GRANT SELECT ON public.workspace_secrets TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.workspace_members TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.desk_todos TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.desk_events TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.desk_submissions TO authenticated;
GRANT SELECT, INSERT ON public.attendance_logs TO authenticated;
GRANT SELECT, INSERT ON public.channels TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.channel_members TO authenticated;
GRANT SELECT, INSERT ON public.messages TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.meeting_rooms TO authenticated;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
