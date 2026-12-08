-- ============================================================================
-- VirtualOffice v8 聊天室與全自動端對端加密升級遷移腳本（update_chat_v8.sql）
-- 請直接複製整份語法至 Supabase Dashboard -> SQL Editor 執行（可重複安全執行）
-- 內容包含：
--   1. channels 新增 avatar_url (TEXT) 欄位與 REPLICA IDENTITY FULL
--   2. 補齊 channels (UPDATE) 與 channel_members (SELECT / INSERT / UPDATE) RLS 與 GRANT
--      讓同公司成員可修改自建群組名稱／頭像，並邀請尚未加入的同事加入群組
--   3. 開放同公司 status = 'active' 成員讀取 workspaces (invite_code) 與
--      workspace_secrets (join_password)，支援前端全自動無感衍生 AES-GCM 金鑰
--   4. 確保 chat-media Storage Bucket 支援群組頭像圖片上傳與公開讀取
--   5. 確保 channels 與 channel_members 加入 supabase_realtime 並刷新 Schema Cache
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. channels 資料表新增 avatar_url 欄位並開啟完整 Realtime 欄位同步
-- ----------------------------------------------------------------------------
ALTER TABLE public.channels
  ADD COLUMN IF NOT EXISTS avatar_url TEXT;

ALTER TABLE public.channels REPLICA IDENTITY FULL;
ALTER TABLE public.channel_members REPLICA IDENTITY FULL;

-- ----------------------------------------------------------------------------
-- 2. 補齊 channels（SELECT / UPDATE）與 channel_members（SELECT / INSERT / UPDATE）RLS
-- ----------------------------------------------------------------------------
ALTER TABLE public.channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "channels_select_member" ON public.channels;
CREATE POLICY "channels_select_member"
  ON public.channels FOR SELECT TO authenticated
  USING (public.is_channel_member(id));

-- 允許同公司群組成員更新「自建群組（非私訊且非預設 # 公司大廳）」的名稱與頭像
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

DROP POLICY IF EXISTS "channel_members_select" ON public.channel_members;
CREATE POLICY "channel_members_select"
  ON public.channel_members FOR SELECT TO authenticated
  USING (public.is_channel_member(channel_id));

-- 允許群組內現有在職成員邀請同公司其他在職成員加入「自建群組」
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

-- ----------------------------------------------------------------------------
-- 3. 允許同公司所有 status = 'active' 成員讀取 invite_code 與 join_password
--    （供前端進入辦公室時全自動背景衍生 AES-GCM 256-bit 金鑰使用）
-- ----------------------------------------------------------------------------
ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_secrets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "workspaces_select_member_or_pending" ON public.workspaces;
CREATE POLICY "workspaces_select_member_or_pending"
  ON public.workspaces FOR SELECT TO authenticated
  USING (
    created_by = auth.uid()
    OR public.is_active_member(id)
    OR public.is_workspace_member_any_status(id)
  );

DROP POLICY IF EXISTS "workspace_secrets_select_owner" ON public.workspace_secrets;
DROP POLICY IF EXISTS "workspace_secrets_select_active_member" ON public.workspace_secrets;
CREATE POLICY "workspace_secrets_select_active_member"
  ON public.workspace_secrets FOR SELECT TO authenticated
  USING (
    public.is_workspace_owner(workspace_id)
    OR public.is_active_member(workspace_id)
  );

-- ----------------------------------------------------------------------------
-- 4. 確保 chat-media Storage Bucket 允許在職成員上傳與檢視群組頭像圖片
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('chat-media', 'chat-media', TRUE, 52428800)
ON CONFLICT (id) DO UPDATE
  SET public = TRUE,
      file_size_limit = GREATEST(COALESCE(storage.buckets.file_size_limit, 0), 52428800);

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

-- ----------------------------------------------------------------------------
-- 5. 確保 Realtime Publication、GRANT 授權與 PostgREST Schema Cache 刷新
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY['channels', 'channel_members', 'messages'];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_table IN ARRAY v_tables LOOP
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = v_table
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
      END IF;
    END LOOP;
  END IF;
END;
$$;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT ON public.workspaces TO authenticated;
GRANT SELECT ON public.workspace_secrets TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.channels TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.channel_members TO authenticated;
GRANT SELECT, INSERT ON public.messages TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;

NOTIFY pgrst, 'reload schema';
