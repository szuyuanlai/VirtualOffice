-- ============================================================================
-- VirtualOffice v9 增量資料庫遷移腳本（update_office_v9.sql）
-- 請直接複製整份語法至 Supabase Dashboard -> SQL Editor 執行（可重複安全執行）
-- 內容包含：
--   1. workspace_members 新增 model_y_offset (DOUBLE PRECISION, DEFAULT 0) 欄位
--      讓使用者可於更衣室針對自訂 .glb 角色模型進行 -0.50 ~ +0.50 的垂直高度微調
--   2. 確保 Realtime REPLICA IDENTITY FULL、資料表授權與 Schema Cache 刷新
-- ============================================================================

ALTER TABLE public.workspace_members
  ADD COLUMN IF NOT EXISTS custom_model_url TEXT;

ALTER TABLE public.workspace_members
  ADD COLUMN IF NOT EXISTS idle_anim_name TEXT;

ALTER TABLE public.workspace_members
  ADD COLUMN IF NOT EXISTS move_anim_name TEXT;

ALTER TABLE public.workspace_members
  ADD COLUMN IF NOT EXISTS model_y_offset DOUBLE PRECISION NOT NULL DEFAULT 0;

-- 確保 Realtime UPDATE 完整傳遞新欄位
ALTER TABLE public.workspace_members REPLICA IDENTITY FULL;

-- 確認權限與刷新 PostgREST Schema Cache
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.workspace_members TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;

NOTIFY pgrst, 'reload schema';
