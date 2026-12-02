-- ============================================================================
-- VirtualOffice v3 增量資料庫遷移腳本（update_office_v3.sql）
-- 請直接複製整份語法至 Supabase Dashboard -> SQL Editor 執行（可重複安全執行）
-- 內容包含：
--   1. workspaces 新增 max_capacity（辦公室人數規模，預設 10）
--   2. workspace_members 新增 department（部門名稱，預設 '綜合部'）並放寬 seat_id 編號上限（SEAT-01 ~ SEAT-100）
--   3. 建立 meeting_rooms 資料表（支援多會議室建立、即時人數與無人自動關閉）並加入 Realtime
--   4. 更新 create_workspace（支援選擇 max_capacity）、assign_or_swap_seat（動態驗證 max_capacity）、
--      update_member_org_profile（支援編輯 department）與新增 update_workspace_capacity（縮編自動補位／移入流動工位）
--   5. 補齊完整表級／函式 GRANT 授權、RLS 政策與 PostgREST Schema Cache 刷新
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. workspaces 新增 max_capacity 欄位
-- ----------------------------------------------------------------------------
ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS max_capacity INT NOT NULL DEFAULT 10;

UPDATE public.workspaces
SET max_capacity = COALESCE(max_seats, 10)
WHERE max_capacity IS NULL OR max_capacity < 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'workspaces_max_capacity_range'
      AND conrelid = 'public.workspaces'::regclass
  ) THEN
    ALTER TABLE public.workspaces
      ADD CONSTRAINT workspaces_max_capacity_range CHECK (max_capacity BETWEEN 1 AND 100);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. workspace_members 新增 department 欄位並支援動態座位編號（SEAT-01 ~ SEAT-100）
-- ----------------------------------------------------------------------------
ALTER TABLE public.workspace_members
  ADD COLUMN IF NOT EXISTS department TEXT NOT NULL DEFAULT '綜合部';

-- 移除舊版寫死 SEAT-01 ~ SEAT-10 的 seat_id CHECK 約束，改為支援動態人數上限格式
DO $$
DECLARE
  v_con TEXT;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.workspace_members'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%seat_id%'
  LOOP
    EXECUTE format('ALTER TABLE public.workspace_members DROP CONSTRAINT IF EXISTS %I', v_con);
  END LOOP;
END $$;

ALTER TABLE public.workspace_members
  ADD CONSTRAINT workspace_members_seat_id_format
  CHECK (seat_id IS NULL OR seat_id ~ '^SEAT-[0-9]{2,3}$');

-- 更新防護 Trigger：非老闆不可自行修改 department / job_title / role / seat_id / manager_id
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
       OR NEW.department IS DISTINCT FROM OLD.department
       OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION '權限不足：僅老闆可變更職位、部門、自訂職稱、狀態、座位或直屬主管';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. 建立 meeting_rooms 多房間資料表與 RLS / Realtime
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.meeting_rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  created_by UUID REFERENCES public.workspace_members(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_meeting_rooms_workspace_active
  ON public.meeting_rooms (workspace_id, is_active, created_at ASC);

ALTER TABLE public.meeting_rooms REPLICA IDENTITY FULL;
ALTER TABLE public.meeting_rooms ENABLE ROW LEVEL SECURITY;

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
-- 4. 更新 RPC：create_workspace（支援 p_max_capacity）
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.create_workspace(TEXT, TEXT);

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
    'max_capacity', v_workspace.max_capacity,
    'member_id', v_member.id
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. 更新 RPC：assign_or_swap_seat（動態驗證 1..max_capacity）
-- ----------------------------------------------------------------------------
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

  IF p_target_seat_id IS NULL THEN
    UPDATE public.workspace_members
    SET seat_id = NULL
    WHERE id = v_member.id;
    RETURN jsonb_build_object('action', 'moved_to_lounge', 'member_id', v_member.id);
  END IF;

  SELECT * INTO v_occupant
  FROM public.workspace_members
  WHERE workspace_id = v_member.workspace_id
    AND seat_id = p_target_seat_id
    AND status = 'active'
    AND id <> v_member.id;

  IF FOUND THEN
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

-- ----------------------------------------------------------------------------
-- 6. 新增 RPC：update_workspace_capacity（調整規模＋縮編自動補空位／超額移入流動工位）
-- ----------------------------------------------------------------------------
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

  -- 找出所有座位編號超出新上限的在職員工，依原座位編號遞增處理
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
    -- 先釋出原超編座位
    UPDATE public.workspace_members
    SET seat_id = NULL
    WHERE id = v_displaced.id;

    -- 依序尋找 SEAT-01 ~ SEAT-NN 中尚未被佔用的最小空位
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
      -- 所有正式座位均額滿，留於共享流動工位區 (seat_id = NULL)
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

-- ----------------------------------------------------------------------------
-- 7. 更新 RPC：update_member_org_profile（新增 p_department 參數）
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.update_member_org_profile(UUID, public.member_role, UUID, TEXT);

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
    RAISE EXCEPTION '僅公司老闆可調整職位、部門、職稱與從屬關係';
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

-- ----------------------------------------------------------------------------
-- 8. 完整表級、Sequence 與函式 GRANT 授權 + 刷新 PostgREST Schema Cache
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
