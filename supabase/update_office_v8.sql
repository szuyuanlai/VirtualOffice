-- ============================================================================
-- VirtualOffice v8 增量資料庫遷移腳本（update_office_v8.sql）
-- 請直接複製整份語法至 Supabase Dashboard -> SQL Editor 執行（可重複安全執行）
-- 內容包含：
--   1. workspace_members 新增 idle_anim_name (text) 與 move_anim_name (text) 欄位
--      讓使用者可於更衣室手動指定 .glb 模型的「閒置姿勢」與「跑步／移動姿勢」
--   2. 確保 workspace-assets Storage Bucket 支援至少 50MB 單檔與 .glb MIME 類型
--   3. 補齊 GRANT 授權與 PostgREST Schema Cache 刷新
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. workspace_members 新增自訂動作名稱欄位（idle_anim_name / move_anim_name）
-- ----------------------------------------------------------------------------
ALTER TABLE public.workspace_members
  ADD COLUMN IF NOT EXISTS custom_model_url TEXT;

ALTER TABLE public.workspace_members
  ADD COLUMN IF NOT EXISTS idle_anim_name TEXT;

ALTER TABLE public.workspace_members
  ADD COLUMN IF NOT EXISTS move_anim_name TEXT;

-- 確保 Realtime UPDATE 完整傳遞新欄位
ALTER TABLE public.workspace_members REPLICA IDENTITY FULL;

-- ----------------------------------------------------------------------------
-- 2. 確保 workspace-assets Storage Bucket 支援 .glb 模型上傳（上限 >= 50MB）
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'workspace-assets',
  'workspace-assets',
  TRUE,
  52428800,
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
      file_size_limit = GREATEST(COALESCE(storage.buckets.file_size_limit, 0), 52428800),
      allowed_mime_types = ARRAY[
        'image/*',
        'video/mp4',
        'video/webm',
        'model/gltf-binary',
        'application/octet-stream'
      ];

-- ----------------------------------------------------------------------------
-- 3. 確認權限與刷新 PostgREST Schema Cache
-- ----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.workspace_members TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;

NOTIFY pgrst, 'reload schema';
