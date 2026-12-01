-- ============================================================================
-- VirtualOffice — 建立公司 / 加入公司 RLS 與 RPC 修正 SQL
-- 請直接複製整份語法至 Supabase Dashboard -> SQL Editor 貼上執行（可重複安全執行）
-- ============================================================================

-- 1. 補齊既有 auth.users（例如 Google OAuth 登入但尚未寫入 public.profiles 的帳號）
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

-- 2. 確保 profiles RLS 允許已登入使用者 upsert 自己的個人資料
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

-- 3. 使用 SECURITY DEFINER 輔助函式避免 workspaces 與 workspace_members 巢狀 RLS 阻擋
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

-- 4. 原子化 SECURITY DEFINER RPC：建立虛擬辦公室 + 自動補齊 profile + 建立老闆成員與大廳頻道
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

  -- 產生唯一公司代碼 (VO-XXXXXX)
  LOOP
    v_attempts := v_attempts + 1;
    v_invite_code := 'VO-' || public.generate_random_token(6);
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.workspaces WHERE invite_code = v_invite_code);
    IF v_attempts > 20 THEN
      RAISE EXCEPTION '無法產生唯一公司代碼，請重試';
    END IF;
  END LOOP;

  v_password := COALESCE(NULLIF(trim(p_join_password), ''), public.generate_random_token(8));

  -- 寫入公司主檔
  INSERT INTO public.workspaces (name, invite_code, created_by)
  VALUES (trim(p_name), v_invite_code, v_uid)
  RETURNING * INTO v_workspace;

  -- 寫入僅老闆可讀取的加入密碼表
  INSERT INTO public.workspace_secrets (workspace_id, join_password)
  VALUES (v_workspace.id, v_password);

  -- 寫入老闆成員紀錄並入座 SEAT-01
  INSERT INTO public.workspace_members (
    workspace_id, user_id, role, status, seat_id, display_name,
    status_note, is_clocked_in, approved_at
  )
  VALUES (
    v_workspace.id, v_uid, 'owner', 'active', 'SEAT-01', v_display_name,
    '在線工作中', TRUE, NOW()
  )
  RETURNING * INTO v_member;

  -- 建立預設全公司群組頻道 # 公司大廳
  INSERT INTO public.channels (workspace_id, name, type, is_default, created_by)
  VALUES (v_workspace.id, '公司大廳', 'group', TRUE, v_member.id)
  RETURNING id INTO v_channel_id;

  INSERT INTO public.channel_members (channel_id, member_id)
  VALUES (v_channel_id, v_member.id);

  -- 寫入首次上班打卡紀錄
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

-- 5. 強化 SECURITY DEFINER RPC：加入公司（同步自動補齊 public.profiles）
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

-- 6. 明確授予 authenticated 角色執行所有 RPC 函式的權限
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_workspace_owner(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_workspace_member_any_status(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_member_id(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_view_private_desk(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_channel_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_workspace(TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_workspace_with_code(TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.approve_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reject_pending_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.soft_offboard_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.assign_or_swap_seat(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_member_role_and_manager(UUID, public.member_role, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reset_workspace_join_password(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_or_create_direct_channel(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_group_channel(UUID, TEXT, UUID[]) TO authenticated;

-- 7. 重新載入 Supabase PostgREST Schema Cache，讓 RPC 與政策立即生效
NOTIFY pgrst, 'reload schema';
