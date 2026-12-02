-- ============================================================================
-- VirtualOffice v6 增量資料庫遷移腳本（update_office_v6.sql）
-- 請直接複製整份語法至 Supabase Dashboard -> SQL Editor 執行（可重複安全執行）
-- 內容包含：
--   1. workspaces 新增 room_themes (jsonb)：辦公室大廳／老闆辦公室／會議室三區獨立客製化調色盤
--   2. departments_config 強制正規化為「偶數員工桌數 (2,4,6,8...) ＋ 1 張部門主管桌」
--   3. 更新 update_workspace_departments_config 與 create_workspace RPC 支援偶數員工桌規則
--   4. 補齊完整 GRANT 授權、RLS 政策與 PostgREST Schema Cache 刷新
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. workspaces 新增 room_themes (jsonb) 三區獨立配色欄位
-- ----------------------------------------------------------------------------
ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS room_themes JSONB NOT NULL
  DEFAULT '{
    "lobby":   { "floor": "#f1f5f9", "wall": "#ffffff", "desk": "#ffffff" },
    "boss":    { "floor": "#e2e8f0", "wall": "#f8fafc", "desk": "#5c4033" },
    "meeting": { "floor": "#eef2f6", "wall": "#ffffff", "desk": "#f8fafc" }
  }'::jsonb;

-- 補齊既有資料的 room_themes（確保三個區塊皆包含完整 floor / wall / desk）
UPDATE public.workspaces
SET room_themes = jsonb_build_object(
  'lobby', jsonb_build_object(
    'floor', COALESCE(NULLIF(trim(room_themes -> 'lobby' ->> 'floor'), ''), '#f1f5f9'),
    'wall',  COALESCE(NULLIF(trim(room_themes -> 'lobby' ->> 'wall'),  ''), '#ffffff'),
    'desk',  COALESCE(NULLIF(trim(room_themes -> 'lobby' ->> 'desk'),  ''), '#ffffff')
  ),
  'boss', jsonb_build_object(
    'floor', COALESCE(NULLIF(trim(room_themes -> 'boss' ->> 'floor'), ''), '#e2e8f0'),
    'wall',  COALESCE(NULLIF(trim(room_themes -> 'boss' ->> 'wall'),  ''), '#f8fafc'),
    'desk',  COALESCE(NULLIF(trim(room_themes -> 'boss' ->> 'desk'),  ''), '#5c4033')
  ),
  'meeting', jsonb_build_object(
    'floor', COALESCE(NULLIF(trim(room_themes -> 'meeting' ->> 'floor'), ''), '#eef2f6'),
    'wall',  COALESCE(NULLIF(trim(room_themes -> 'meeting' ->> 'wall'),  ''), '#ffffff'),
    'desk',  COALESCE(NULLIF(trim(room_themes -> 'meeting' ->> 'desk'),  ''), '#f8fafc')
  )
)
WHERE room_themes IS NULL
   OR NOT (room_themes ? 'lobby')
   OR NOT (room_themes ? 'boss')
   OR NOT (room_themes ? 'meeting');

ALTER TABLE public.workspaces REPLICA IDENTITY FULL;

-- ----------------------------------------------------------------------------
-- 2. 確保 departments_config 與 banner_text 存在，且部門符合「偶數員工桌 ＋ 1 張主管桌」
--    （預設綜合部為 6 員工桌 + 1 主管桌 = 7 席）
-- ----------------------------------------------------------------------------
ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS banner_text TEXT NOT NULL DEFAULT '';

ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS departments_config JSONB NOT NULL
  DEFAULT '[{"id": "dept-1", "name": "綜合部", "desk_count": 7}]'::jsonb;

ALTER TABLE public.workspaces
  ALTER COLUMN departments_config
  SET DEFAULT '[{"id": "dept-1", "name": "綜合部", "desk_count": 7}]'::jsonb;

-- 將既有公司的各部門 desk_count 正規化為 (偶數員工桌 >= 2) + 1 主管桌（永遠對稱不落單）
DO $$
DECLARE
  v_ws RECORD;
  v_elem JSONB;
  v_new_depts JSONB;
  v_raw_count INT;
  v_emp_count INT;
  v_norm_count INT;
  v_total INT;
BEGIN
  FOR v_ws IN SELECT id, departments_config, max_capacity, max_seats FROM public.workspaces LOOP
    v_new_depts := '[]'::jsonb;
    v_total := 0;

    IF v_ws.departments_config IS NOT NULL
       AND jsonb_typeof(v_ws.departments_config) = 'array'
       AND jsonb_array_length(v_ws.departments_config) > 0 THEN
      FOR v_elem IN SELECT * FROM jsonb_array_elements(v_ws.departments_config) LOOP
        v_raw_count := COALESCE((v_elem ->> 'desk_count')::int, 7);
        -- 員工桌數強制為偶數（最少 2 張，最多 28 張），再加 1 張部門主管桌
        v_emp_count := LEAST(28, GREATEST(2, CEIL(GREATEST(2, v_raw_count - 1) / 2.0)::int * 2));
        v_norm_count := v_emp_count + 1;
        IF v_total + v_norm_count > 100 THEN
          v_emp_count := GREATEST(2, ((100 - v_total - 1) / 2) * 2);
          v_norm_count := v_emp_count + 1;
        END IF;
        v_total := v_total + v_norm_count;
        v_new_depts := v_new_depts || jsonb_build_object(
          'id', COALESCE(NULLIF(trim(v_elem ->> 'id'), ''), 'dept-' || (jsonb_array_length(v_new_depts) + 1)),
          'name', COALESCE(NULLIF(trim(v_elem ->> 'name'), ''), '綜合部'),
          'desk_count', v_norm_count
        );
      END LOOP;
    ELSE
      v_raw_count := COALESCE(v_ws.max_capacity, v_ws.max_seats, 7);
      v_emp_count := LEAST(28, GREATEST(2, CEIL(GREATEST(2, v_raw_count - 1) / 2.0)::int * 2));
      v_norm_count := v_emp_count + 1;
      v_total := v_norm_count;
      v_new_depts := jsonb_build_array(
        jsonb_build_object('id', 'dept-1', 'name', '綜合部', 'desk_count', v_norm_count)
      );
    END IF;

    UPDATE public.workspaces
    SET departments_config = v_new_depts,
        max_capacity = v_total,
        max_seats = v_total
    WHERE id = v_ws.id;
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 3. 更新 update_workspace_departments_config RPC：強制偶數員工桌 ＋ 1 主管桌
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_workspace_departments_config(
  p_workspace_id UUID,
  p_departments JSONB,
  p_renamed_map JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_elem JSONB;
  v_clean_depts JSONB := '[]'::jsonb;
  v_dept_id TEXT;
  v_dept_name TEXT;
  v_raw_count INT;
  v_emp_count INT;
  v_desk_count INT;
  v_total_cap INT := 0;
  v_cursor INT := 1;
  v_start_num INT;
  v_end_num INT;
  v_old_name TEXT;
  v_new_name TEXT;
  v_valid_names TEXT[] := ARRAY[]::TEXT[];
  v_displaced RECORD;
  v_i INT;
  v_candidate_seat TEXT;
  v_free_seat TEXT;
  v_reassigned INT := 0;
  v_to_lounge INT := 0;
BEGIN
  IF NOT public.is_workspace_owner(p_workspace_id) THEN
    RAISE EXCEPTION '僅公司老闆可修改部門與辦公桌規模設定';
  END IF;

  IF p_departments IS NULL OR jsonb_typeof(p_departments) <> 'array' OR jsonb_array_length(p_departments) < 1 THEN
    RAISE EXCEPTION '至少需設定 1 個部門';
  END IF;

  -- 1. 驗證並正規化所有部門（員工桌數強制為偶數 >= 2，再加上 1 張部門主管桌）
  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_departments)
  LOOP
    v_dept_id := COALESCE(NULLIF(trim(v_elem ->> 'id'), ''), 'dept-' || (jsonb_array_length(v_clean_depts) + 1));
    v_dept_name := COALESCE(NULLIF(trim(v_elem ->> 'name'), ''), '部門 ' || (jsonb_array_length(v_clean_depts) + 1));
    v_raw_count := COALESCE((v_elem ->> 'desk_count')::int, 5);
    v_emp_count := LEAST(28, GREATEST(2, CEIL(GREATEST(2, v_raw_count - 1) / 2.0)::int * 2));
    v_desk_count := v_emp_count + 1;

    v_total_cap := v_total_cap + v_desk_count;
    IF v_total_cap > 100 THEN
      RAISE EXCEPTION '所有部門辦公桌總數不可超過 100 席（目前總計超過上限）';
    END IF;

    v_clean_depts := v_clean_depts || jsonb_build_object(
      'id', v_dept_id,
      'name', v_dept_name,
      'desk_count', v_desk_count
    );
    v_valid_names := array_append(v_valid_names, v_dept_name);
  END LOOP;

  -- 2. 同步已更名的部門名稱至在職員工
  IF p_renamed_map IS NOT NULL AND jsonb_typeof(p_renamed_map) = 'object' THEN
    FOR v_old_name, v_new_name IN SELECT key, value FROM jsonb_each_text(p_renamed_map)
    LOOP
      IF NULLIF(trim(v_old_name), '') IS NOT NULL AND NULLIF(trim(v_new_name), '') IS NOT NULL AND v_old_name <> v_new_name THEN
        UPDATE public.workspace_members
        SET department = trim(v_new_name)
        WHERE workspace_id = p_workspace_id
          AND status = 'active'
          AND role <> 'owner'
          AND department = v_old_name;
      END IF;
    END LOOP;
  END IF;

  -- 3. 儲存新版 departments_config 與自動加總的 max_capacity
  UPDATE public.workspaces
  SET departments_config = v_clean_depts,
      max_capacity = v_total_cap,
      max_seats = v_total_cap
  WHERE id = p_workspace_id;

  -- 老闆擁有獨立辦公室，不佔用部門辦公桌座位編號
  UPDATE public.workspace_members
  SET seat_id = NULL
  WHERE workspace_id = p_workspace_id
    AND status = 'active'
    AND role = 'owner'
    AND seat_id IS NOT NULL;

  -- 4. 若員工所屬部門已被刪除，移入共享流動工位區 (seat_id = NULL) 並歸入第一個有效部門
  FOR v_displaced IN
    SELECT id, seat_id
    FROM public.workspace_members
    WHERE workspace_id = p_workspace_id
      AND status = 'active'
      AND role <> 'owner'
      AND NOT (department = ANY(v_valid_names))
  LOOP
    IF v_displaced.seat_id IS NOT NULL THEN
      v_to_lounge := v_to_lounge + 1;
    END IF;
    UPDATE public.workspace_members
    SET seat_id = NULL,
        department = v_valid_names[1]
    WHERE id = v_displaced.id;
  END LOOP;

  -- 5. 逐一部門檢查其專屬座位區間 [v_start_num .. v_end_num]
  v_cursor := 1;
  FOR v_elem IN SELECT * FROM jsonb_array_elements(v_clean_depts)
  LOOP
    v_dept_name := v_elem ->> 'name';
    v_desk_count := (v_elem ->> 'desk_count')::int;
    v_start_num := v_cursor;
    v_end_num := v_cursor + v_desk_count - 1;
    v_cursor := v_end_num + 1;

    FOR v_displaced IN
      SELECT id, seat_id, role,
             COALESCE(substring(seat_id from '^SEAT-([0-9]+)$')::int, 9999) AS seat_num
      FROM public.workspace_members
      WHERE workspace_id = p_workspace_id
        AND status = 'active'
        AND role <> 'owner'
        AND department = v_dept_name
        AND seat_id IS NOT NULL
        AND (
          substring(seat_id from '^SEAT-([0-9]+)$')::int < v_start_num
          OR substring(seat_id from '^SEAT-([0-9]+)$')::int > v_end_num
        )
      ORDER BY (CASE WHEN role = 'manager' THEN 0 ELSE 1 END) ASC, seat_num ASC
    LOOP
      UPDATE public.workspace_members
      SET seat_id = NULL
      WHERE id = v_displaced.id;

      v_free_seat := NULL;
      FOR v_i IN v_start_num..v_end_num LOOP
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
  END LOOP;

  RETURN jsonb_build_object(
    'total_capacity', v_total_cap,
    'departments_config', v_clean_depts,
    'reassigned_count', v_reassigned,
    'moved_to_lounge_count', v_to_lounge
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. 更新 create_workspace RPC：預設 6 員工桌 + 1 主管桌 (7 席) 並套用對稱桌數規則
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.create_workspace(TEXT, TEXT);
DROP FUNCTION IF EXISTS public.create_workspace(TEXT, TEXT, INT);

CREATE OR REPLACE FUNCTION public.create_workspace(
  p_name TEXT,
  p_join_password TEXT DEFAULT NULL,
  p_max_capacity INT DEFAULT 7,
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
  v_raw_count INT;
  v_emp_count INT;
  v_norm_count INT;
  v_capacity INT := 0;
  v_attempts INT := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION '尚未登入或登入狀態已過期，請重新登入後再試';
  END IF;

  IF p_name IS NULL OR char_length(trim(p_name)) < 1 THEN
    RAISE EXCEPTION '請輸入公司名稱';
  END IF;

  IF p_departments_config IS NOT NULL
     AND jsonb_typeof(p_departments_config) = 'array'
     AND jsonb_array_length(p_departments_config) > 0 THEN
    FOR v_elem IN SELECT * FROM jsonb_array_elements(p_departments_config)
    LOOP
      v_raw_count := COALESCE((v_elem ->> 'desk_count')::int, 7);
      v_emp_count := LEAST(28, GREATEST(2, CEIL(GREATEST(2, v_raw_count - 1) / 2.0)::int * 2));
      v_norm_count := v_emp_count + 1;
      v_capacity := v_capacity + v_norm_count;
      v_depts := v_depts || jsonb_build_object(
        'id', COALESCE(NULLIF(trim(v_elem ->> 'id'), ''), 'dept-' || (jsonb_array_length(v_depts) + 1)),
        'name', COALESCE(NULLIF(trim(v_elem ->> 'name'), ''), '部門 ' || (jsonb_array_length(v_depts) + 1)),
        'desk_count', v_norm_count
      );
    END LOOP;
    v_capacity := LEAST(100, GREATEST(3, v_capacity));
  ELSE
    v_emp_count := LEAST(28, GREATEST(2, CEIL(GREATEST(2, COALESCE(p_max_capacity, 7) - 1) / 2.0)::int * 2));
    v_capacity := v_emp_count + 1;
    v_depts := jsonb_build_array(
      jsonb_build_object('id', 'dept-1', 'name', '綜合部', 'desk_count', v_capacity)
    );
  END IF;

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
-- 5. RLS 政策確認與完整 GRANT 授權
-- ----------------------------------------------------------------------------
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

ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "workspaces_select_member_or_creator" ON public.workspaces;
DROP POLICY IF EXISTS "workspaces_select_member_or_pending" ON public.workspaces;
CREATE POLICY "workspaces_select_member_or_pending"
  ON public.workspaces FOR SELECT TO authenticated
  USING (
    created_by = auth.uid()
    OR public.is_workspace_member_any_status(id)
  );

DROP POLICY IF EXISTS "workspaces_update_owner" ON public.workspaces;
CREATE POLICY "workspaces_update_owner"
  ON public.workspaces FOR UPDATE TO authenticated
  USING (public.is_workspace_owner(id))
  WITH CHECK (public.is_workspace_owner(id));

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

GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.update_workspace_departments_config(UUID, JSONB, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_workspace(TEXT, TEXT, INT, JSONB) TO authenticated;

NOTIFY pgrst, 'reload schema';
