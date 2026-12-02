-- ============================================================================
-- VirtualOffice 多公司切換支援驗證與修正腳本（update_multi_workspace.sql）
-- 請直接複製整份語法至 Supabase Dashboard -> SQL Editor 執行（可重複安全執行）
-- 內容包含：
--   1. 確保 workspace_members 唯一約束為 UNIQUE(workspace_id, user_id)，允許單一帳號加入／擁有多間辦公室
--   2. 更新 create_workspace RPC：支援單一帳號重複建立新公司（含初始部門設定與獨立老闆辦公室）
--   3. 確認 join_workspace_with_code RPC：僅阻擋重複加入「同一間」公司，不影響加入其他公司
--   4. 確保 RLS 政策允許查詢使用者所屬全部公司列表，並補齊 GRANT 授權
-- ============================================================================

-- 確保 workspaces 具備 departments_config 與 banner_text 欄位（使 v5 與多公司腳本可任意順序執行）
ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS departments_config JSONB NOT NULL
  DEFAULT '[{"id": "dept-1", "name": "綜合部", "desk_count": 6}]'::jsonb;

ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS banner_text TEXT NOT NULL DEFAULT '';

-- ----------------------------------------------------------------------------
-- 1. 檢查並確保 workspace_members 唯一鍵為 (workspace_id, user_id)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_con TEXT;
BEGIN
  -- 若存在任何錯誤限制單一 user_id 只能加入一間公司的單欄唯一約束，立即移除
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.workspace_members'::regclass
      AND c.contype = 'u'
      AND pg_get_constraintdef(c.oid) ~* '^UNIQUE \(user_id\)$'
  LOOP
    EXECUTE format('ALTER TABLE public.workspace_members DROP CONSTRAINT IF EXISTS %I', v_con);
  END LOOP;

  -- 確保複合唯一約束 UNIQUE(workspace_id, user_id) 存在
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    WHERE c.conrelid = 'public.workspace_members'::regclass
      AND c.contype = 'u'
      AND (
        pg_get_constraintdef(c.oid) ILIKE '%(workspace_id, user_id)%'
        OR pg_get_constraintdef(c.oid) ILIKE '%(user_id, workspace_id)%'
      )
  ) THEN
    ALTER TABLE public.workspace_members
      ADD CONSTRAINT workspace_members_workspace_id_user_id_key
      UNIQUE (workspace_id, user_id);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. 更新 create_workspace RPC：允許單一帳號建立多間虛擬辦公室，老闆獨立辦公室不佔用部門桌數
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.create_workspace(TEXT, TEXT);
DROP FUNCTION IF EXISTS public.create_workspace(TEXT, TEXT, INT);

CREATE OR REPLACE FUNCTION public.create_workspace(
  p_name TEXT,
  p_join_password TEXT DEFAULT NULL,
  p_max_capacity INT DEFAULT 6,
  p_departments_config JSONB DEFAULT NULL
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
  v_depts JSONB := '[]'::jsonb;
  v_elem JSONB;
  v_capacity INT := 0;
  v_attempts INT := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION '尚未登入或登入狀態已過期，請重新登入後再試';
  END IF;

  IF p_name IS NULL OR char_length(trim(p_name)) < 1 THEN
    RAISE EXCEPTION '請輸入公司名稱';
  END IF;

  -- 若有傳入自訂 departments_config，依部門加總計算總座位容量；否則預設單一部門「綜合部」
  IF p_departments_config IS NOT NULL
     AND jsonb_typeof(p_departments_config) = 'array'
     AND jsonb_array_length(p_departments_config) > 0 THEN
    FOR v_elem IN SELECT * FROM jsonb_array_elements(p_departments_config)
    LOOP
      v_capacity := v_capacity + LEAST(50, GREATEST(1, COALESCE((v_elem ->> 'desk_count')::int, 4)));
      v_depts := v_depts || jsonb_build_object(
        'id', COALESCE(NULLIF(trim(v_elem ->> 'id'), ''), 'dept-' || (jsonb_array_length(v_depts) + 1)),
        'name', COALESCE(NULLIF(trim(v_elem ->> 'name'), ''), '部門 ' || (jsonb_array_length(v_depts) + 1)),
        'desk_count', LEAST(50, GREATEST(1, COALESCE((v_elem ->> 'desk_count')::int, 4)))
      );
    END LOOP;
    v_capacity := LEAST(100, GREATEST(1, v_capacity));
  ELSE
    v_capacity := LEAST(100, GREATEST(1, COALESCE(p_max_capacity, 6)));
    v_depts := jsonb_build_array(
      jsonb_build_object('id', 'dept-1', 'name', '綜合部', 'desk_count', v_capacity)
    );
  END IF;

  -- 自動補齊 public.profiles（避免 Foreign Key 錯誤）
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

  INSERT INTO public.workspaces (
    name, invite_code, created_by, max_seats, max_capacity, departments_config, banner_text
  )
  VALUES (
    trim(p_name), v_invite_code, v_uid, v_capacity, v_capacity, v_depts, trim(p_name)
  )
  RETURNING * INTO v_workspace;

  INSERT INTO public.workspace_secrets (workspace_id, join_password)
  VALUES (v_workspace.id, v_password);

  -- 老闆擁有獨立辦公室，seat_id 為 NULL（不佔用任何部門辦公桌）
  INSERT INTO public.workspace_members (
    workspace_id, user_id, role, status, seat_id, department, display_name,
    status_note, is_clocked_in, approved_at
  )
  VALUES (
    v_workspace.id, v_uid, 'owner', 'active', NULL, '經營管理層', v_display_name,
    '在線工作中', TRUE, NOW()
  )
  RETURNING * INTO v_member;

  INSERT INTO public.channels (workspace_id, name, type, is_default, created_by)
  VALUES (v_workspace.id, '公司大廳', 'group', TRUE, v_member.id)
  RETURNING id INTO v_channel_id;

  INSERT INTO public.channel_members (channel_id, member_id)
  VALUES (v_channel_id, v_member.id);

  INSERT INTO public.attendance_logs (workspace_id, member_id, user_id, action, note)
  VALUES (v_workspace.id, v_member.id, v_uid, 'clock_in', '建立公司並初始化辦公室');

  RETURN jsonb_build_object(
    'workspace_id', v_workspace.id,
    'workspace_name', v_workspace.name,
    'invite_code', v_workspace.invite_code,
    'join_password', v_password,
    'max_capacity', v_workspace.max_capacity,
    'departments_config', v_workspace.departments_config,
    'member_id', v_member.id
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. 確認 join_workspace_with_code RPC：允許單一帳號加入多間不同公司（僅阻擋重複加入同一間）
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
  v_default_dept TEXT;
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

  -- 僅檢查是否已加入「同一間公司」，不影響使用者同時加入或擁有其他公司
  SELECT * INTO v_existing
  FROM public.workspace_members
  WHERE workspace_id = v_workspace.id AND user_id = v_uid;

  IF FOUND THEN
    IF v_existing.status = 'active' THEN
      RAISE EXCEPTION '您已經是「%」的正式成員，可直接於辦公室列表進入', v_workspace.name;
    ELSIF v_existing.status = 'pending' THEN
      RAISE EXCEPTION '您已送出「%」的加入申請，正等待老闆審核中', v_workspace.name;
    ELSE
      RAISE EXCEPTION '您的帳號已從「%」離職，無法重新申請加入，請聯繫公司管理者', v_workspace.name;
    END IF;
  END IF;

  -- 預設歸屬至該公司第一個部門名稱
  v_default_dept := COALESCE(
    NULLIF(trim(v_workspace.departments_config -> 0 ->> 'name'), ''),
    '綜合部'
  );

  INSERT INTO public.workspace_members (
    workspace_id, user_id, role, status, seat_id, department, display_name, is_clocked_in
  )
  VALUES (
    v_workspace.id, v_uid, 'member', 'pending', NULL, v_default_dept, v_display_name, FALSE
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
-- 4. 確保 RLS 政策支援單一帳號檢視自己所有關聯公司列表與授權刷新
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "workspaces_select_member_or_pending" ON public.workspaces;
CREATE POLICY "workspaces_select_member_or_pending"
  ON public.workspaces FOR SELECT TO authenticated
  USING (
    created_by = auth.uid()
    OR public.is_workspace_member_any_status(id)
  );

DROP POLICY IF EXISTS "workspace_members_select" ON public.workspace_members;
CREATE POLICY "workspace_members_select"
  ON public.workspace_members FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_active_member(workspace_id)
  );

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.workspaces TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.workspace_members TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
