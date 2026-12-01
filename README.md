# VirtualOffice — 遠端虛擬辦公室網頁應用程式

使用 **Next.js (App Router)**、**TypeScript**、**Tailwind CSS**、**React Three Fiber (Three.js)** 與 **Supabase（Auth、PostgreSQL、Realtime、Storage）** 打造的遠端虛擬辦公室平台。

## 功能一覽

### 第一階段：核心架構、權限與管理系統
1. **Google OAuth 登入與代碼審核機制**
   - 支援 Google OAuth 登入（亦附帶開發測試用信箱登入切換）。
   - 無所屬公司自動導向 `/onboarding`（建立公司或輸入 `invite_code` + `join_password` 申請加入）。
   - 申請加入後建立 `status = 'pending'` 紀錄並顯示「等待管理者審核中」（`/pending`），支援 Realtime 自動偵測核准進入辦公室。
   - 核准為 `status = 'active'` 後，往後每日登入直接進入 `/office`。
2. **老闆管理後台（`/admin`）**
   - 審核待核准申請、調整職位（`owner` / `manager` / `member`）與直屬主管（`manager_id`）。
   - **10 個專屬座位錨點（`SEAT-01` ~ `SEAT-10`）+ 共享流動工位區（Lounge）**：視覺化指派空位、移回流動工位、一鍵原子對調座位。
   - 一鍵重設公司加入密碼（儲存於老闆專屬 RLS 資料表 `workspace_secrets`）。
   - **軟離職（Soft Offboarding）**：不刪除資料列，改為 `status = 'removed'` 並清空 `seat_id`，透過 Realtime 強制中斷該員工連線，歷史聊天紀錄完整保留並顯示為「姓名（已離職）」。
3. **虛擬辦公桌與隱私權限設計**
   - **個人／直屬主管／老闆視角**：查看今日待辦清單、個人行事曆與私密檔案提交區（Storage RLS + Signed URL 保護）。
   - **一般同事視角**：工作螢幕顯示動態模糊抽象保護畫面，僅公開桌上「黃色便條紙」與「目前狀態備註」。

### 第二階段：3D 空間、常駐 HUD、多媒體聊天室與 WebRTC
1. **3D 虛擬空間與一鍵省電模式**
   - 使用 React Three Fiber 建立俯視角 3D 辦公室（10 席專屬座位、流動工位區、玻璃隔間會議室與即時 3D 投影幕）。
   - 支援點擊地板移動、方向鍵 / WASD 移動，角色頭頂即時顯示姓名、狀態燈號與備註。
   - **一鍵省電／純介面模式**：完全卸載 3D Canvas 以降低 CPU/GPU 負載，切換為輕量 2D 介面並保留全部操作功能。
2. **常駐 HUD 工具列**
   - 上下班打卡（寫入 `attendance_logs`，下班自動將角色登出空間並中斷語音）。
   - 快速傳送（我的座位 / 流動工位 / 會議室）。
   - 狀態備註、勿擾模式（DND）與番茄鐘專注計時（開啟勿擾時自動攔截語音通話請求，仍正常接收文字與多媒體訊息）。
3. **虛擬手機與多媒體聊天室**
   - 1對1私訊與群組頻道（預設建立 `# 公司大廳`）。
   - 支援文字、圖片、影片、一般檔案上傳（Supabase Storage）及 `MediaRecorder API` 語音訊息錄製播放。
   - 依據 `channel_members.last_read_at` 計算未讀紅點；收到新訊息（含勿擾模式）於右下角彈出透明 Toast，4 秒後自動淡出。
4. **WebRTC 語音與會議室虛擬投影幕**
   - 全場預設靜音；點擊同事頭像發起 1對1 私密語音通話，對方同意後建立私密 P2P 音訊連線。
   - 進入「會議室」區域自動解鎖多人語音頻道與 `getDisplayMedia` 虛擬投影幕（同步投影於 3D 螢幕與全螢幕檢視器）。

---

## 快速啟動步驟

### 1. 建立 Supabase 資料庫與儲存區
1. 建立一個 [Supabase](https://supabase.com/) 專案。
2. 開啟 **SQL Editor**，貼上並執行 [`supabase/schema.sql`](./supabase/schema.sql) 的完整語法。
   - 此 SQL 會自動建立所有資料表、Enum、RLS 權限策略、RPC 函式、Realtime Publication 以及 `chat-media` 與 `desk-files` Storage Buckets。

### 2. 設定 Google OAuth
1. 至 Supabase Dashboard → **Authentication** → **Providers** → 啟用 **Google**，填入 Google Cloud OAuth Client ID 與 Secret。
2. 至 **Authentication** → **URL Configuration**：
   - Site URL 設為 `http://localhost:3000`
   - Redirect URLs 加入 `http://localhost:3000/auth/callback`

### 3. 設定環境變數並啟動
```bash
cp .env.local.example .env.local
# 編輯 .env.local 填入 NEXT_PUBLIC_SUPABASE_URL 與 NEXT_PUBLIC_SUPABASE_ANON_KEY

npm install
npm run dev
```

開啟瀏覽器前往 `http://localhost:3000` 即可開始體驗！
