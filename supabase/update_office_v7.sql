-- ============================================================================
-- VirtualOffice v7 增量資料庫遷移腳本（update_office_v7.sql）
-- 請直接複製整份語法至 Supabase Dashboard -> SQL Editor 執行（可重複安全執行）
-- 內容包含：
--   1. 新增 public.wall_sticky_notes（東側牆面「公司匿名建議與靈感牆」便利貼資料表＋Realtime＋RLS）
--   2. workspace_members 新增 custom_model_url (text)：支援更衣室上傳自訂 3D 角色模型 (.glb)
--   3. 更新 workspace-assets Storage Bucket 支援 .glb 3D 模型上傳，並開放同公司在職員工上傳個人角色模型
--   4. 放寬 desk_todos / desk_events 標題字數 CHECK 限制，完整相容客戶端 E2EE 加密密文 (enc:v1:...)
--   5. 補齊完整 GRANT 授權與 PostgREST Schema Cache 刷新
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. 放寬 desk_todos.title 與 desk_events.title 長度限制以支援 E2EE 密文 (enc:v1:...)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_con RECORD;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.desk_todos'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%title%'
  LOOP
    EXECUTE format('ALTER TABLE public.desk_todos DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;

  ALTER TABLE public.desk_todos
    ADD CONSTRAINT desk_todos_title_e2ee_check
    CHECK (char_length(trim(title)) BETWEEN 1 AND 4000);

  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.desk_events'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%title%'
  LOOP
    EXECUTE format('ALTER TABLE public.desk_events DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;

  ALTER TABLE public.desk_events
    ADD CONSTRAINT desk_events_title_e2ee_check
    CHECK (char_length(trim(title)) BETWEEN 1 AND 4000);
END $$;

-- ----------------------------------------------------------------------------
-- 2. 新增東側牆面「匿名便利貼牆」資料表 public.wall_sticky_notes
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.wall_sticky_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT '公司建議'
    CHECK (category IN ('公司建議', '專案點子', '團隊許願')),
  content TEXT NOT NULL CHECK (char_length(trim(content)) BETWEEN 1 AND 500),
  color TEXT NOT NULL DEFAULT 'yellow'
    CHECK (color IN ('yellow', 'pink', 'blue', 'green')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wall_sticky_notes_workspace_created
  ON public.wall_sticky_notes (workspace_id, created_at DESC);

ALTER TABLE public.wall_sticky_notes REPLICA IDENTITY FULL;
ALTER TABLE public.wall_sticky_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "wall_sticky_notes_select_active_member" ON public.wall_sticky_notes;
CREATE POLICY "wall_sticky_notes_select_active_member"
  ON public.wall_sticky_notes FOR SELECT TO authenticated
  USING (public.is_active_member(workspace_id));

DROP POLICY IF EXISTS "wall_sticky_notes_insert_active_member" ON public.wall_sticky_notes;
CREATE POLICY "wall_sticky_notes_insert_active_member"
  ON public.wall_sticky_notes FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_member(workspace_id)
    AND user_id = auth.uid()
  );

DROP POLICY IF EXISTS "wall_sticky_notes_delete_author_or_owner" ON public.wall_sticky_notes;
CREATE POLICY "wall_sticky_notes_delete_author_or_owner"
  ON public.wall_sticky_notes FOR DELETE TO authenticated
  USING (
    public.is_active_member(workspace_id)
    AND (
      user_id = auth.uid()
      OR public.is_workspace_owner(workspace_id)
    )
  );

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.wall_sticky_notes;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END $$;

-- ----------------------------------------------------------------------------
-- 3. workspace_members 新增自訂 3D 角色模型網址欄位 custom_model_url
-- ----------------------------------------------------------------------------
ALTER TABLE public.workspace_members
  ADD COLUMN IF NOT EXISTS custom_model_url TEXT;

-- ----------------------------------------------------------------------------
-- 4. 更新 Storage Bucket (workspace-assets) 支援 .glb 3D 模型與成員個人角色上傳
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'workspace-assets',
  'workspace-assets',
  TRUE,
  104857600,
  ARRAY[
    'image/*',
    'video/mp4',
    'video/webm',
    'model/gltf-binary',
    'application/octet-stream'
  ]
)
ON CONFLICT (id) DO UPDATE
  SET public = TRUE,
      file_size_limit = 104857600,
      allowed_mime_types = ARRAY[
        'image/*',
        'video/mp4',
        'video/webm',
        'model/gltf-binary',
        'application/octet-stream'
      ];

-- 確保 try_parse_uuid 輔助函式存在
CREATE OR REPLACE FUNCTION public.try_parse_uuid(p_text TEXT)
RETURNS UUID
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
  RETURN p_text::uuid;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

-- 允許同公司在職員工於 `{workspaceId}/avatars/{auth.uid()}/...` 上傳、更新與刪除自己的 .glb 模型
DROP POLICY IF EXISTS "workspace_assets_member_avatar_insert" ON storage.objects;
CREATE POLICY "workspace_assets_member_avatar_insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'workspace-assets'
    AND public.try_parse_uuid((storage.foldername(name))[1]) IS NOT NULL
    AND (storage.foldername(name))[2] = 'avatars'
    AND (storage.foldername(name))[3] = auth.uid()::text
    AND public.is_active_member(public.try_parse_uuid((storage.foldername(name))[1]))
  );

DROP POLICY IF EXISTS "workspace_assets_member_avatar_update" ON storage.objects;
CREATE POLICY "workspace_assets_member_avatar_update"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'workspace-assets'
    AND public.try_parse_uuid((storage.foldername(name))[1]) IS NOT NULL
    AND (storage.foldername(name))[2] = 'avatars'
    AND (storage.foldername(name))[3] = auth.uid()::text
    AND public.is_active_member(public.try_parse_uuid((storage.foldername(name))[1]))
  )
  WITH CHECK (
    bucket_id = 'workspace-assets'
    AND public.try_parse_uuid((storage.foldername(name))[1]) IS NOT NULL
    AND (storage.foldername(name))[2] = 'avatars'
    AND (storage.foldername(name))[3] = auth.uid()::text
    AND public.is_active_member(public.try_parse_uuid((storage.foldername(name))[1]))
  );

DROP POLICY IF EXISTS "workspace_assets_member_avatar_delete" ON storage.objects;
CREATE POLICY "workspace_assets_member_avatar_delete"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'workspace-assets'
    AND public.try_parse_uuid((storage.foldername(name))[1]) IS NOT NULL
    AND (storage.foldername(name))[2] = 'avatars'
    AND (storage.foldername(name))[3] = auth.uid()::text
    AND public.is_active_member(public.try_parse_uuid((storage.foldername(name))[1]))
  );

-- ----------------------------------------------------------------------------
-- 5. 完整 GRANT 授權與刷新 PostgREST Schema Cache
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
GRANT SELECT, INSERT, DELETE ON public.wall_sticky_notes TO authenticated;

GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
