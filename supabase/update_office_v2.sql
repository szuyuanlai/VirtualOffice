-- ============================================================================
-- VirtualOffice v2 增量資料庫遷移腳本（update_office_v2.sql）
-- 請直接複製整份語法至 Supabase Dashboard -> SQL Editor 執行（可重複安全執行）
-- 內容包含：
--   1. workspaces 新增 poster_url、whiteboard_text 欄位與 Realtime 推播
--   2. workspace_members 新增 outfit_color、job_title 欄位（並確保 manager_id 存在）
--   3. 更新成員自改保護 Trigger（允許員工自行修改 outfit_color，僅老闆可改 job_title/role/manager_id）
--   4. 建立防循環從屬關係檢核之 RPC（update_member_org_profile）
--   5. 建立公開讀取、僅老闆可上傳刪除之 Storage Bucket：workspace-assets
--   6. 補齊完整表級／函式 GRANT 授權、RLS 政策與 PostgREST Schema Cache 刷新
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. 資料表欄位增量遷移 (ALTER TABLE)
-- ----------------------------------------------------------------------------
ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS poster_url TEXT,
  ADD COLUMN IF NOT EXISTS whiteboard_text TEXT NOT NULL DEFAULT '';

ALTER TABLE public.workspace_members
  ADD COLUMN IF NOT EXISTS outfit_color TEXT NOT NULL DEFAULT '#3b82f6',
  ADD COLUMN IF NOT EXISTS job_title TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS manager_id UUID REFERENCES public.workspace_members(id) ON DELETE SET NULL;

-- 讓 workspaces 支援 Realtime 即時同步（海報與公告白板修改後 3D 牆面立即更新）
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
-- 2. 更新成員自改防護 Trigger（允許一般成員改 outfit_color，保護 job_title/manager_id/role）
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_workspace_member_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_owner BOOLEAN;
BEGIN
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
       OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION '權限不足：僅老闆可變更職位、自訂職稱、狀態、座位或直屬主管';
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
-- 3. 組織管理 RPC（支援調整職位、自訂職稱與直屬主管，含遞迴防循環檢核）
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_member_org_profile(
  p_member_id UUID,
  p_role public.member_role,
  p_manager_id UUID DEFAULT NULL,
  p_job_title TEXT DEFAULT NULL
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
    RAISE EXCEPTION '僅公司老闆可調整職位、職稱與從屬關係';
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

    IF NOT EXISTS (
      SELECT 1 FROM public.workspace_members
      WHERE id = v_clean_manager_id
        AND workspace_id = v_target.workspace_id
        AND status = 'active'
    ) THEN
      RAISE EXCEPTION '指定的直屬主管不存在或非本公司在職員工';
    END IF;

    -- 遞迴檢核：確認新的直屬主管不在目前成員的下屬子樹中，杜絕循環依賴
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
      job_title = COALESCE(trim(p_job_title), job_title)
  WHERE id = p_member_id;
END;
$$;

-- 同步強化既有 3 參數版 RPC，亦加上循環防呆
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
  PERFORM public.update_member_org_profile(p_member_id, p_role, p_manager_id, NULL);
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. 確保 workspaces 與 workspace_members 的 RLS 與 GRANT 完整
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

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated, service_role;

DROP POLICY IF EXISTS "workspaces_update_owner" ON public.workspaces;
CREATE POLICY "workspaces_update_owner"
  ON public.workspaces FOR UPDATE TO authenticated
  USING (public.is_workspace_owner(id))
  WITH CHECK (public.is_workspace_owner(id));

-- ----------------------------------------------------------------------------
-- 5. 建立公開讀取之公司素材 Storage Bucket：workspace-assets（海報／Logo）
-- ----------------------------------------------------------------------------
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

GRANT EXECUTE ON FUNCTION public.try_parse_uuid(TEXT) TO anon, authenticated, service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('workspace-assets', 'workspace-assets', TRUE, 20971520)
ON CONFLICT (id) DO UPDATE SET public = TRUE;

-- 路徑格式：{workspace_id}/{filename}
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
-- 6. 重新載入 PostgREST Schema Cache
-- ----------------------------------------------------------------------------
NOTIFY pgrst, 'reload schema';
