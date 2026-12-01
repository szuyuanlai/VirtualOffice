-- ============================================================================
-- VirtualOffice — 完整權限（GRANT）、RLS 政策與建立／加入公司 RPC 修復 SQL
-- 請直接複製整份語法至 Supabase Dashboard -> SQL Editor 貼上執行（可重複安全執行）
-- 解決：42501 permission denied for table profiles / workspaces / workspace_members 等權限問題
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. 補齊 Schema、所有資料表與 Sequence 的 PostgreSQL GRANT 權限
--    （PostgreSQL 會先檢查表級 GRANT，再評估 RLS 政策；缺少 GRANT 會觸發 42501）
-- ----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- authenticated 角色最小必要表級讀寫權限（所有存取仍受嚴格 RLS 政策保護）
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

-- Sequence 與 service_role 權限
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- 確保未來新建資料表預設亦授權給 service_role
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON TABLES TO service_role;

-- ----------------------------------------------------------------------------
-- 2. 回補既有 auth.users（例如 Google OAuth 登入但尚未寫入 public.profiles 的帳號）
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
ON CONFLICT (id) DO UPDATE
  SET email = COALESCE(EXCLUDED.email, public.profiles.email),
      full_name = COALESCE(NULLIF(trim(public.profiles.full_name), ''), EXCLUDED.full_name),
      avatar_url = COALESCE(public.profiles.avatar_url, EXCLUDED.avatar_url),
      updated_at = NOW();

-- ----------------------------------------------------------------------------
-- 3. 修復並補齊核心資料表 RLS 政策（避免巢狀遞迴與跨表阻擋）
-- ----------------------------------------------------------------------------

-- 3.1 profiles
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

-- 3.2 SECURITY DEFINER 成員檢查函式（允許 pending/active/removed 成員讀取所屬公司基本資訊）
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

-- 3.3 workspaces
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

-- 3.4 workspace_members（待審核與已離職員工皆可讀取自己的紀錄，在職員工可讀取同公司名單）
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

-- 3.5 channels / channel_members / messages
DROP POLICY IF EXISTS "channels_select_member" ON public.channels;
CREATE POLICY "channels_select_member"
  ON public.channels FOR SELECT TO authenticated
  USING (public.is_channel_member(id));

DROP POLICY IF EXISTS "channel_members_select" ON public.channel_members;
CREATE POLICY "channel_members_select"
  ON public.channel_members FOR SELECT TO authenticated
  USING (public.is_channel_member(channel_id));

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

-- ----------------------------------------------------------------------------
-- 4. 原子化 SECURITY DEFINER RPC：建立公司（自動 upsert profiles + 建立老闆與大廳）
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_workspace(
  p_name TEXT,
  p_join_password TEXT DEFAULT NULL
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
  v_attempts INT := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION '尚未登入或登入狀態已過期，請重新登入後再試';
  END IF;

  IF p_name IS NULL OR char_length(trim(p_name)) < 1 THEN
    RAISE EXCEPTION '請輸入公司名稱';
  END IF;

  -- 自動 upsert 補齊 public.profiles（防止 Google OAuth 尚未建立 profile 觸發外鍵錯誤）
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

  LOOP
    v_attempts := v_attempts + 1;
    v_invite_code := 'VO-' || public.generate_random_token(6);
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.workspaces WHERE invite_code = v_invite_code);
    IF v_attempts > 20 THEN
      RAISE EXCEPTION '無法產生唯一公司代碼，請重試';
    END IF;
  END LOOP;

  v_password := COALESCE(NULLIF(trim(p_join_password), ''), public.generate_random_token(8));

  INSERT INTO public.workspaces (name, invite_code, created_by)
  VALUES (trim(p_name), v_invite_code, v_uid)
  RETURNING * INTO v_workspace;

  INSERT INTO public.workspace_secrets (workspace_id, join_password)
  VALUES (v_workspace.id, v_password);

  INSERT INTO public.workspace_members (
    workspace_id, user_id, role, status, seat_id, display_name,
    status_note, is_clocked_in, approved_at
  )
  VALUES (
    v_workspace.id, v_uid, 'owner', 'active', 'SEAT-01', v_display_name,
    '在線工作中', TRUE, NOW()
  )
  RETURNING * INTO v_member;

  INSERT INTO public.channels (workspace_id, name, type, is_default, created_by)
  VALUES (v_workspace.id, '公司大廳', 'group', TRUE, v_member.id)
  RETURNING id INTO v_channel_id;

  INSERT INTO public.channel_members (channel_id, member_id)
  VALUES (v_channel_id, v_member.id);

  INSERT INTO public.attendance_logs (workspace_id, member_id, user_id, action, note)
  VALUES (v_workspace.id, v_member.id, v_uid, 'clock_in', '建立公司並登入辦公室');

  RETURN jsonb_build_object(
    'workspace_id', v_workspace.id,
    'workspace_name', v_workspace.name,
    'invite_code', v_workspace.invite_code,
    'join_password', v_password,
    'member_id', v_member.id
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. 原子化 SECURITY DEFINER RPC：加入公司（繞過非成員 RLS 驗證代碼與密碼，
--    同步更新 profiles 並新增 status = 'pending' 紀錄）
-- ----------------------------------------------------------------------------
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

  -- 自動 upsert 補齊並同步 Google OAuth 使用者資料至 public.profiles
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
  IF NOT FOUND THEN
    RAISE EXCEPTION '找不到使用者個人資料（profiles），請重新登入後重試';
  END IF;

  v_display_name := COALESCE(NULLIF(trim(v_profile.full_name), ''), '新成員');

  -- 驗證公司代碼（不區分大小寫；因 SECURITY DEFINER，非成員不會被 RLS 阻擋）
  SELECT * INTO v_workspace
  FROM public.workspaces
  WHERE upper(invite_code) = upper(trim(COALESCE(p_invite_code, '')));

  IF NOT FOUND THEN
    RAISE EXCEPTION '找不到此公司代碼，請確認後重試';
  END IF;

  -- 驗證公司加入密碼
  SELECT * INTO v_secret
  FROM public.workspace_secrets
  WHERE workspace_id = v_workspace.id;

  IF NOT FOUND OR v_secret.join_password <> trim(COALESCE(p_join_password, '')) THEN
    RAISE EXCEPTION '公司加入密碼不正確';
  END IF;

  -- 檢查是否已有成員紀錄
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

  -- 新增待審核成員紀錄（status = 'pending', seat_id = NULL）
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

-- ----------------------------------------------------------------------------
-- 6. 授予所有 public RPC / 輔助函式的執行權限並重新載入 PostgREST 快取
-- ----------------------------------------------------------------------------
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
