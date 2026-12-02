-- ============================================================================
-- VirtualOffice v5 增量資料庫遷移腳本（update_office_v5.sql）
-- 請直接複製整份語法至 Supabase Dashboard -> SQL Editor 執行（可重複安全執行）
-- 內容包含：
--   1. workspaces 新增 departments_config (jsonb)：依部門數量與各部門桌數排桌（老闆獨立辦公室另計）
--   2. workspaces 新增 banner_text (text) 與 banner_style (jsonb)：大廳北側上方可客製化公司名稱招牌
--   3. workspaces 新增 left_screen_url (text) 與 left_screen_type (text)：西側大牆 16:9 圖片／影片布幕
--   4. 更新 workspace-assets Storage Bucket 支援圖片 (image/*) 與影片 (video/mp4, video/webm) 上傳
--   5. 新增 RPC update_workspace_departments_config（套用部門規模＋自動補位／移入流動工位區）
--      並更新 assign_or_swap_seat 支援同步更新部門
--   6. 補齊完整 GRANT 授權、RLS 政策與 PostgREST Schema Cache 刷新
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. workspaces 新增部門規模、公司招牌、左側多媒體布幕欄位
-- ----------------------------------------------------------------------------
ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS departments_config JSONB NOT NULL
  DEFAULT '[{"id": "dept-1", "name": "綜合部", "desk_count": 6}]'::jsonb;

ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS banner_text TEXT NOT NULL DEFAULT '';

ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS banner_style JSONB NOT NULL
  DEFAULT '{"font": "sans", "color": "#ffffff", "bgStyle": "dark_gold"}'::jsonb;

ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS left_screen_url TEXT;

ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS left_screen_type TEXT;

-- 預設將舊公司的 banner_text 帶入公司名稱
UPDATE public.workspaces
SET banner_text = name
WHERE banner_text IS NULL OR trim(banner_text) = '';

-- 若舊公司尚未設定有效的 departments_config，依既有 max_capacity 自動補齊預設綜合部
UPDATE public.workspaces
SET departments_config = jsonb_build_array(
  jsonb_build_object(
    'id', 'dept-1',
    'name', '綜合部',
    'desk_count', LEAST(50, GREATEST(1, COALESCE(max_capacity, max_seats, 6)))
  )
)
WHERE departments_config IS NULL
   OR jsonb_typeof(departments_config) <> 'array'
   OR jsonb_array_length(departments_config) = 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'workspaces_left_screen_type_check'
      AND conrelid = 'public.workspaces'::regclass
  ) THEN
    ALTER TABLE public.workspaces
      ADD CONSTRAINT workspaces_left_screen_type_check
      CHECK (left_screen_type IS NULL OR left_screen_type IN ('image', 'video'));
  END IF;
END $$;

ALTER TABLE public.workspaces REPLICA IDENTITY FULL;

-- ----------------------------------------------------------------------------
-- 2. Storage Bucket (workspace-assets) 支援圖片與影片 (MP4 / WebM) 上傳
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'workspace-assets',
  'workspace-assets',
  TRUE,
  104857600,
  ARRAY['image/*', 'video/mp4', 'video/webm']
)
ON CONFLICT (id) DO UPDATE
  SET public = TRUE,
      file_size_limit = 104857600,
      allowed_mime_types = ARRAY['image/*', 'video/mp4', 'video/webm'];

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
-- 3. 新增 RPC：update_workspace_departments_config（依部門排桌＋自動補位／移入流動工位）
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

  -- 1. 驗證並正規化所有部門設定
  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_departments)
  LOOP
    v_dept_id := COALESCE(NULLIF(trim(v_elem ->> 'id'), ''), 'dept-' || (jsonb_array_length(v_clean_depts) + 1));
    v_dept_name := COALESCE(NULLIF(trim(v_elem ->> 'name'), ''), '部門 ' || (jsonb_array_length(v_clean_depts) + 1));
    v_desk_count := LEAST(50, GREATEST(1, COALESCE((v_elem ->> 'desk_count')::int, 4)));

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

  -- 4. 若員工所屬部門已被刪除，將其移入共享流動工位區 (seat_id = NULL) 並歸入第一個有效部門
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

  -- 5. 逐一部門檢查其專屬座位區間 [v_start_num .. v_end_num]：
  --    原在座但超出部門新區間的員工，自動補位至該部門剩餘空位；該部門若額滿則移入共享流動工位區
  v_cursor := 1;
  FOR v_elem IN SELECT * FROM jsonb_array_elements(v_clean_depts)
  LOOP
    v_dept_name := v_elem ->> 'name';
    v_desk_count := (v_elem ->> 'desk_count')::int;
    v_start_num := v_cursor;
    v_end_num := v_cursor + v_desk_count - 1;
    v_cursor := v_end_num + 1;

    -- 找出本部門原在座、但目前 seat_id 不在本部門有效區間 [v_start_num..v_end_num] 內的員工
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

      -- 尋找本部門區間內尚未被佔用的最小空位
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
        -- 該部門座位額滿，移至共享流動工位區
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
-- 4. 更新 assign_or_swap_seat（支援跨部門指派座位時同步更新所屬部門）
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.assign_or_swap_seat(UUID, TEXT);

CREATE OR REPLACE FUNCTION public.assign_or_swap_seat(
  p_member_id UUID,
  p_target_seat_id TEXT DEFAULT NULL,
  p_target_department TEXT DEFAULT NULL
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
  v_old_dept TEXT;
  v_clean_dept TEXT;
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

  IF v_member.role = 'owner' AND p_target_seat_id IS NOT NULL THEN
    RAISE EXCEPTION '老闆享有專屬獨立辦公室，不需佔用部門辦公桌座位';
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
      RAISE EXCEPTION '座位編號超出目前部門總桌數上限（% 席）', v_capacity;
    END IF;
  END IF;

  v_old_seat := v_member.seat_id;
  v_old_dept := v_member.department;
  v_clean_dept := NULLIF(trim(COALESCE(p_target_department, '')), '');

  IF v_old_seat IS NOT DISTINCT FROM p_target_seat_id THEN
    IF v_clean_dept IS NOT NULL AND v_clean_dept IS DISTINCT FROM v_old_dept THEN
      UPDATE public.workspace_members SET department = v_clean_dept WHERE id = v_member.id;
    END IF;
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
    UPDATE public.workspace_members
    SET seat_id = p_target_seat_id,
        department = COALESCE(v_clean_dept, v_occupant.department, department)
    WHERE id = v_member.id;
    UPDATE public.workspace_members
    SET seat_id = v_old_seat,
        department = CASE WHEN v_old_seat IS NOT NULL THEN v_old_dept ELSE department END
    WHERE id = v_occupant.id;

    RETURN jsonb_build_object(
      'action', 'swapped',
      'member_id', v_member.id,
      'member_new_seat', p_target_seat_id,
      'swapped_with_id', v_occupant.id,
      'swapped_with_new_seat', v_old_seat
    );
  ELSE
    UPDATE public.workspace_members
    SET seat_id = p_target_seat_id,
        department = COALESCE(v_clean_dept, department)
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

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
