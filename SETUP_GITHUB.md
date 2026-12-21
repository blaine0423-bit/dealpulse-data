# DealPulse 雲端 AI 自動整理設定手冊（3 分鐘完成，0 元永久免費）

## 步驟 1：建立公開 GitHub 倉庫
1. 登入 GitHub → 右上角 `+` → **New repository**。
2. Repository name 填 **`dealpulse-data`**，設為 **Public（公開）**，按 **Create repository**。
3. 把 `E:\優惠券_碼搜尋_chrome\cloud-pipeline\` 裡面的所有檔案（包含隱藏資料夾 `.github/`、`scripts/`、`docs/`）上傳／Push 到這個 repo 的 `main` 分支。

## 步驟 2：填入免費 Gemini API Key（安全不外流）
1. 進到你的 `dealpulse-data` 倉庫頁面 → 點上方 **Settings**。
2. 左側選 **Secrets and variables → Actions** → 點 **New repository secret**。
3. **Name** 填：`GEMINI_API_KEY`
4. **Secret** 貼上你的 Google AI Studio 免費 Gemini API Key → 按 **Add secret**。

## 步驟 3：立刻執行第一次 AI 自動整理！
1. 點上方 **Actions** 分頁 → 左側點 **Update Taiwan Deals (AI Curated)**。
2. 點右側 **Run workflow** → **Run workflow**（約 20 秒跑完變綠勾！）。
3. 之後系統就會**每 6 小時自動在雲端執行**，完全免開電腦、0 元費用！

## 步驟 4：把資料網址貼進 DealPulse 外掛
你的雲端 JSON 網址格式為（把 `你的GitHub帳號` 換成你自己的）：
```text
https://raw.githubusercontent.com/你的GitHub帳號/dealpulse-data/main/docs/deals.json
```
1. 打開 DealPulse 外掛 → 點右上角 **⚙ 設定** → 把網址貼進 **「AI 雲端資料源網址」** → 按 **「套用並刷新」**。
2. 確認滿意要上架給大家用之前，只要把這行網址填進 `E:\優惠券_碼搜尋_chrome\js\config.js` 裡的 `DEFAULT_FEED_URL`，所有下載你外掛的用戶裝了就能 **0.05 秒直接享受 AI 每日精選大優惠**！
