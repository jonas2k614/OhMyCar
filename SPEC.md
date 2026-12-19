# SPEC.md — 個人單車開銷與保養紀錄 PWA（CarLog）

## 1. 專案概述與技術原則
- **目標平台：** Android 手機瀏覽器（透過 PWA「加到主畫面」全螢幕離線使用），同時相容電腦與多裝置瀏覽器檢視。
- **使用情境：** 單一車輛管理，核心聚焦於「加油與真實油耗追蹤」、「回廠保養與維修紀錄」、「過路費/洗車/其他日常開銷」、「跨裝置自動雙向雲端同步（Google 帳號）」與「Excel（`.xlsx`）4 工作表匯出與標準範本匯入」。
- **架構原則：**
  - **零建置純前端（Zero-Build Vanilla JS）：** 不使用 React、Vue、Webpack 或 Node.js 編譯流程，確保程式碼精簡、離線載入極速。
  - **離線優先（Offline-First）：** 所有資料預設寫入本地 IndexedDB，無網路（如地下室停車場）亦可完整記帳與查表；連網後自動於背景與雲端雙向合併同步。
  - **UI 風格：** 預設深色模式（Dark Mode）、Mobile-First 單手拇指熱區設計、底部導航列、2×3 快捷記帳宮格、加油站 15 秒快記流程。
- **外部套件（透過 CDN 引入並由 Service Worker 快取）：**
  - 本地資料庫：`Dexie.js`（`https://unpkg.com/dexie@4/dist/dexie.min.js`）
  - 統計圖表：`Chart.js`（`https://cdn.jsdelivr.net/npm/chart.js@4/dist/chart.umd.min.js`）
  - Excel 匯出與匯入：`SheetJS`（`https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js`）

---

## 2. 專案檔案架構
專案嚴格維持以下極簡檔案結構，避免過度拆分：

```text
car-log-pwa/
├── SPEC.md             # 本規格書
├── index.html          # 單頁應用主架構（4 分頁視圖 + 2×3 FAB 宮格 + 3 組輸入 Modal）
├── style.css           # 深色主題變數、RWD 手機版排版、進度條、宮格與卡片樣式
├── db.js               # Dexie.js 資料庫定義（UUID + LWW）、CRUD、油耗與統計核心演算法
├── export_sync.js      # SheetJS 4 工作表 Excel 匯出/範本匯入、JSON 雙模式匯入/匯出、GAS 雙向同步
├── app.js              # UI 渲染、事件綁定、Chart.js 圖表繪製、表單連動與背景同步排程
├── manifest.json       # PWA 安裝設定（名稱、圖示、standalone 全螢幕）
├── sw.js               # Service Worker 分流式快取策略（本站 2s 逾時網路優先 + CDN/圖片快取優先）
└── gas/
    └── Code.gs         # 部署於個人 Google 帳號的 Apps Script Last-Write-Wins 雙向同步腳本
```

---

## 3. 資料表結構（IndexedDB / Dexie.js）
資料庫名稱：`CarLogDB`（Version 1）。

**多裝置同步共同規範：**
- 所有資料表主鍵統一採用 **`&uuid`**（UUID v4 字串，透過 `crypto.randomUUID()` 產生），避免多裝置離線新增時自增 ID 碰撞。
- 所有資料表皆包含 **`updatedAt`**（ISO 8601 時間戳字串，如 `2026-12-16T15:30:00.000Z`）與 **`isDeleted`**（Boolean，預設 `false`），刪除紀錄一律採「軟刪除（Soft Delete）」以便雙向同步將刪除狀態傳播至其他裝置（UI 查詢預設過濾 `isDeleted !== true`）。
- 所有紀錄表保留 `vehicleId` 欄位（預設寫入 `"default"`），介面不顯示多車切換，保留未來擴充彈性。

### 3.1 `settings`（系統與車輛設定表）
- **Schema：** `&uuid, updatedAt`
- **欄位定義：**
  - `uuid` (String, 主鍵；單車設定固定為 `"default"`)
  - `vehicleName` (String, 車輛名稱，例：`我的愛車`)
  - `plate` (String, 車牌號碼，選填)
  - `defaultFuelType` (String, 預設油品：`92` / `95` / `98` / `柴油`)
  - `tankCapacity` (Number | "", 油箱容量 L，選填；供報告頁計算預估滿箱續航里程)
  - `gasUrl` (String, Google Apps Script Web App 部署網址，僅本機保存或透過配對碼同步)
  - `gasToken` (String, 自訂簡易存取密鑰)
  - `lastSyncAt` (String, 上次雲端雙向同步時間 ISO 字串)
  - `updatedAt` (String, ISO 8601)
  - `isDeleted` (Boolean, 預設 `false`)

### 3.2 `fuel_records`（加油紀錄表）
- **Schema：** `&uuid, vehicleId, date, odometer, updatedAt`
- **欄位定義：**
  - `uuid` (String, Primary Key)
  - `vehicleId` (String, 預設 `"default"`)
  - `date` (String, `YYYY-MM-DD`)
  - `odometer` (Number, 當下總里程 km，正數)
  - `totalCost` (Number, 加油總金額 TWD)
  - `liters` (Number, 加油公升數，取小數點後兩位)
  - `unitPrice` (Number, 每公升單價 TWD，取小數點後兩位)
  - `isFullTank` (Boolean, **是否加滿**，預設 `true`)
  - `fuelType` (String, `92` / `95` / `98` / `柴油`)
  - `station` (String, 加油站名稱，選填)
  - `note` (String, 備註，選填)
  - `updatedAt` (String, ISO 8601)
  - `isDeleted` (Boolean, 預設 `false`)

### 3.3 `maintenance_records`（回廠保養與維修紀錄表）
- **Schema：** `&uuid, vehicleId, date, odometer, type, updatedAt`
- **欄位定義：**
  - `uuid` (String, Primary Key)
  - `vehicleId` (String, 預設 `"default"`)
  - `date` (String, `YYYY-MM-DD`)
  - `odometer` (Number, 進廠里程 km)
  - `type` (String, `"periodic"` 週期保養 / `"repair"` 故障維修或零件更換)
  - `category` (String, 例：`定期保養`、`輪胎`、`電瓶`、`煞車系統`、`冷氣/電機`、`鈑烤/美容`、`其他`)
  - `items` (Array, 動態工項陣列 `[{ name: String, price: Number | null }]`，例：`[{ name: "機油", price: 1800 }, { name: "機油芯", price: 350 }]`；`price` 允許為 `null`)
  - `totalCost` (Number, 實付工單總金額 TWD；若工項有單價則自動加總，仍允許手動覆寫折扣後實付價)
  - `photos` (Array\<String\>, 關聯之工單/檢查表照片 `uuid` 陣列，最多 3 張；圖片本體不存於此表)
  - `shop` (String, 服務廠/車行名稱，選填)
  - `note` (String, 備註或健檢建議事項，選填)
  - `updatedAt` (String, ISO 8601)
  - `isDeleted` (Boolean, 預設 `false`)

### 3.4 `expense_records`（過路費、洗車與其他開銷表）
- **Schema：** `&uuid, vehicleId, date, category, updatedAt`
- **欄位定義：**
  - `uuid` (String, Primary Key)
  - `vehicleId` (String, 預設 `"default"`)
  - `date` (String, `YYYY-MM-DD`)
  - `category` (String, `過路費` / `洗車` / `其他`)
  - `totalCost` (Number, 金額 TWD)
  - `note` (String, 項目/備註，例：`eTag 國道儲值`、`自助高壓洗車`)
  - `odometer` (Number | null, 選填里程 km)
  - `updatedAt` (String, ISO 8601)
  - `isDeleted` (Boolean, 預設 `false`)

### 3.5 `reminders`（保養週期提醒表）
- **Schema：** `&uuid, vehicleId, title, updatedAt`
- **欄位定義：**
  - `uuid` (String, Primary Key)
  - `vehicleId` (String, 預設 `"default"`)
  - `title` (String, 例：`更換機油`、`輪胎對調`、`更換變速箱油`)
  - `intervalKm` (Number, 間隔里程，例：`5000` 或 `10000`，`0` 表示不限里程)
  - `intervalDays` (Number, 間隔天數，例：`180` 或 `365`，`0` 表示不限天數)
  - `lastDoneOdometer` (Number, 上次完成里程)
  - `lastDoneDate` (String, 上次完成日期 `YYYY-MM-DD`)
  - `isActive` (Boolean, 預設 `true`)
  - `updatedAt` (String, ISO 8601)
  - `isDeleted` (Boolean, 預設 `false`)

### 3.6 `photos`（本地獨立工單/檢查表照片表）
為避免大體積圖片拖慢主紀錄查詢與同步 JSON，照片本體獨立存放於本地 IndexedDB `photos` 表：
- **Schema：** `&uuid, recordUuid, updatedAt`
- **欄位定義：**
  - `uuid` (String, Primary Key)
  - `recordUuid` (String, 關聯之 `maintenance_records.uuid`)
  - `mimeType` (String, 預設 `"image/jpeg"`)
  - `blob` (Blob, 經前端 Canvas 壓縮後之圖片檔案：長邊上限 `1280px`、JPEG 品質 `0.72`)
  - `sizeBytes` (Number, 壓縮後檔案大小)
  - `driveFileId` (String | null, 上傳至 Google 雲端硬碟 `CarLog_Backups/Photos/` 後的檔案 ID)
  - `syncStatus` (String, `"pending"` / `"synced"`)
  - `updatedAt` (String, ISO 8601)
  - `isDeleted` (Boolean, 預設 `false`)

---

## 4. 核心計算邏輯與防呆規則

### 4.1 真實區間油耗演算法（km/L）
**嚴禁直接用單次里程除以單次公升數。** 必須依以下步驟計算每筆有效（`!isDeleted`）加油紀錄的衍生欄位 `fuelEfficiency`：
1. 將所有未刪除的 `fuel_records` 依 `odometer` 升冪排序（同里程則依 `date` 與 `updatedAt` 升冪）。
2. 初始化 `lastFullOdometer = null`、`accumulatedLiters = 0`。
3. 逐筆遍歷紀錄 `r`：
   - 若 `lastFullOdometer === null`：
     - 本筆油耗標記為 `null`（顯示 `--`）。
     - 若 `r.isFullTank === true`，設定 `lastFullOdometer = r.odometer`，`accumulatedLiters = 0`。
   - 若 `lastFullOdometer !== null`：
     - `accumulatedLiters += r.liters`。
     - 若 `r.isFullTank === false`：本筆油耗標記為 `null`（顯示 `待加滿結算`），保留 `accumulatedLiters` 繼續累加。
     - 若 `r.isFullTank === true`：
       - `distance = r.odometer - lastFullOdometer`。
       - 若 `distance > 0` 且 `accumulatedLiters > 0`，則 `r.fuelEfficiency = Number((distance / accumulatedLiters).toFixed(2))`；否則為 `null`。
       - 重置 `lastFullOdometer = r.odometer`、`accumulatedLiters = 0`。

### 4.2 其他統計指標
- **最新總里程（`currentOdometer`）：** 取 `fuel_records`、`maintenance_records` 與有填寫里程之 `expense_records` 中最大的 `odometer` 值。
- **平均油耗：** 取所有有效 `fuelEfficiency` 的加權平均（`總結算里程 / 總結算公升數`），另顯示「近 5 桶平均油耗」。
- **每公里持有成本（NT\$/km）：** `(選定期間內油資總額 + 保養維修總額 + 其他開銷總額) / (期間最高里程 - 期間最低里程)`。

### 4.3 輸入防呆與快記連動
- **加油三欄自動換算單價：** 欄位順序為「**總金額 (\$)** → **公升數 (L)** → **單價 (\$/L)**」，單價預設留空。輸入「總金額」與「公升數」後，即時自動計算並填入 `單價 = (總金額 / 公升數).toFixed(2)`；若使用者手動修改「單價」，則保留手動值不覆蓋（清空單價時恢復自動換算）。
- **里程防呆提示：** 里程輸入框上方固定顯示 `上次最高里程：XX,XXX km`。若輸入日期不早於最新紀錄日期，且輸入里程小於目前最高里程，立即以紅字警示（允許勾選/確認補登歷史紀錄時放行）。
- **保養提醒自動重設：** 新增 `periodic` 類型的保養紀錄時，表單下方列出啟用中的 `reminders` 核取方塊，勾選後儲存時同步更新該項目的 `lastDoneOdometer`、`lastDoneDate` 與 `updatedAt`。
- **定期保養極速填寫（套餐、多工項、彈性計價與照片壓縮）：**
  - 提供 `小保養`、`中保養`、`大保養` 3 個快捷套餐鈕，一鍵展開預設工項列。
  - 動態工項列支援常見耗材下拉選單（含「自訂項目」）、選填單價與刪除鈕，並提供 `+ 新增工項`。
  - **彈性計價：** 工項單價留空時可直接填寫「實付總金額」；若有填寫任一工項單價，即時自動加總至「實付總金額」，仍允許手動微調總金額以反映折扣。
  - **工單照片壓縮：** 支援上傳最多 3 張工單/檢查表照片，前端透過 `<canvas>` 自動縮放至長邊上限 `1280px`、JPEG 品質 `0.72`，提供縮圖預覽與刪除。
  - **健檢快選標籤：** 備註欄上方提供 `+電瓶建議更換`、`+胎紋留意`、`+來令片留意` 快選標籤，點擊自動追加至備註。

---

## 5. UI/UX 畫面與互動規劃

### 5.1 頂部狀態列、底部導航列與 2×3 懸浮快捷宮格
- **頂部 Header：** 左側顯示車輛名稱與車牌/油品；右側預留**同步狀態顯示區**（如 `☁️ 已同步`、`🔄 同步中`、`☁️ 待同步`、`📴 離線`）。
- **底部 4 分頁：** `總覽`、`紀錄`、`圖表`、`備份設定`
- **右下角懸浮按鈕（FAB `+`）：** 點擊展開 **2×3 圓角宮格選單**（單手拇指熱區）：
  1. `⛽ 加油` → 開啟 `fuelModal`
  2. `🛣️ 過路費` → 開啟 `expenseModal`（自動帶入分類 `過路費`）
  3. `🔧 保養` → 開啟 `maintModal`（自動切換為 `periodic` 定期保養）
  4. `🛠️ 維修` → 開啟 `maintModal`（自動切換為 `repair` 故障維修）
  5. `🧼 洗車` → 開啟 `expenseModal`（自動帶入分類 `洗車`）
  6. `📦 其他` → 開啟 `expenseModal`（自動帶入分類 `其他`）

### 5.2 各分頁核心內容
1. **總覽（Dashboard）：**
   - 頂部卡片：目前總里程、近 5 桶平均油耗（km/L）、本年度累計開銷（油資 / 保養維修 / 其他開銷分列）。
   - 保養進度條區塊：雙軌顯示每個啟用中提醒的「剩餘公里數」與「剩餘天數」。剩餘 <= 500 km 或 <= 14 天顯示黃色警示；<= 0 顯示紅色逾期警示。
   - 最近 3 筆紀錄快速預覽。
2. **紀錄（Timeline）：**
   - 頂部篩選膠囊：`全部` / `僅加油` / `僅保養維修` / `過路/洗車/其他`，支援年份篩選。
   - 依日期與里程倒序排列卡片，加油卡片顯示金額、公升數、單價、里程與油耗（km/L）；保養卡片顯示項目、金額與里程；其他開銷卡片顯示分類、項目/備註、金額與（若有）里程。點擊卡片可編輯或軟刪除。
3. **圖表（Charts）：**
   - 圖表 1（折線圖）：**歷史油耗趨勢（km/L）**，僅繪製已結算的有效數據點，標示平均油耗水平基準線。
   - 圖表 2（堆疊長條圖）：**近 12 個月開銷統計**（油資 vs 保養維修 vs 過路/洗車/其他）。
4. **備份設定（Settings & Sync）：**
   - **多裝置雲端雙向同步區塊：** 顯示上次同步時間，提供「🔄 立即雙向同步」按鈕，以及「跨裝置配對碼」區（**📋 複製配對碼** / **📥 貼上配對碼**，方便另一台裝置一鍵同步 GAS URL 與 Token）。
   - **Excel 報表匯出與範本匯入區塊：** 提供「📊 匯出 Excel (.xlsx)」、「📄 下載標準範本」、「📥 匯入 Excel (.xlsx)」。
   - **本機 JSON 備份與還原區塊：** 提供「匯出 JSON」、「匯入 JSON」（支援選擇「合併匯入」或「完全覆蓋」雙模式）。
   - **車輛與連線設定：** 車名、車牌、預設油品、GAS Web App URL、GAS Token，以及「保養提醒規則管理」。

---

## 6. 匯出/匯入與 GAS 多裝置雙向同步架構

### 6.1 JSON 匯出與雙模式匯入（`export_sync.js`）
- **JSON 匯出：** 產生完整資料快照 `CarLog_Backup_YYYYMMDD_HHmm.json`，包含 `schemaVersion`、`exportedAt` 及 5 張結構化資料表陣列（`settings`、`fuel_records`、`maintenance_records`、`expense_records`、`reminders`；不含圖片二進位檔以維持輕量）。
- **JSON 匯入（雙模式）：**
  1. **合併匯入（Merge，預設）：** 依各筆資料的 `uuid` 比對 `updatedAt`，採 Last-Write-Wins 合併寫入本地 IndexedDB，不影響本地獨有的新紀錄。
  2. **完全覆蓋（Overwrite）：** 跳出二次確認視窗，確認後清空本地資料並完整載入 JSON 檔案內容。

### 6.2 SheetJS Excel 4 工作表匯出與標準範本匯入（`export_sync.js`）
- **4 工作表 `.xlsx` 匯出（檔名：`CarLog_YYYYMMDD.xlsx`）：**
  1. **工作表 1：`加油明細`** — `日期, 里程(km), 油品, 總金額, 公升數, 單價, 是否加滿, 區間油耗(km/L), 加油站, 備註`
  2. **工作表 2：`保養維修`** — `日期, 里程(km), 類型, 分類, 施工項目, 總金額, 服務廠, 備註`
  3. **工作表 3：`其他開銷`** — `日期, 分類, 金額, 項目與備註, 里程(km)`
  4. **工作表 4：`年度統計`** — `年份, 行駛里程(km), 加油總金額, 總公升數, 年度平均油耗(km/L), 保養維修總金額, 其他開銷總金額, 年度總開銷, 每公里成本(NT$/km)`
- **Android 分享至雲端硬碟流程：**
  - 將 Workbook 轉為 `File` 物件（MIME: `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`）。
  - 優先檢測 `navigator.canShare && navigator.canShare({ files: [file] })`，成立時呼叫 `navigator.share({ files: [file], title: '車輛開銷報表' })`，喚起 Android 系統分享面板；電腦端不支援時自動降級為 `XLSX.writeFile()` 直接下載。
- **下載標準範本（`CarLog_Import_Template.xlsx`）：** 產生包含 `加油明細`、`保養維修`、`其他開銷` 3 個工作表與標準表頭 + 1 列範例資料的 `.xlsx` 範本檔。
- **匯入 Excel（`.xlsx`）：** 使用 SheetJS 讀取工作表欄位、驗證日期與數值格式、自動生成 `uuid` 與 `updatedAt`（`isDeleted: false`），顯示各工作表解析筆數確認後批次寫入本地資料庫。

### 6.3 AI 工單辨識擴充規格（選配 / Milestone 5）
提供從工單或保養檢查表照片一鍵自動填單之擴充能力，嚴格維持零金鑰暴露與人工核對防呆：
- **GAS 轉發架構（`action: "parse_receipt"`）：**
  - 前端沿用 `Content-Type: text/plain;charset=utf-8` 避開 CORS 預檢規範，將經 Canvas 壓縮後的工單圖片 Base64（長邊上限 `1280px`、JPEG 品質 `0.72`）與 `token` 送交 `gas/Code.gs`。
  - 後端 Apps Script 驗證 `token` 後，自 `PropertiesService.getScriptProperties()` 讀取 `GEMINI_API_KEY`，呼叫 Gemini API **`gemini-3.5-flash-lite`**（開啟 JSON 結構化輸出 `responseMimeType: "application/json"`）。API Key 僅存於 GAS 腳本屬性，**絕不暴露於前端程式碼、LocalStorage/IndexedDB 或雲端同步檔**。
- **回傳 JSON 結構定義：**
  ```json
  {
    "date": "2026-12-17",
    "odometer": 45620,
    "shop": "原廠服務廠",
    "type": "periodic",
    "items": [
      { "name": "機油", "price": 1800 },
      { "name": "機油芯", "price": 350 }
    ],
    "totalCost": 2050,
    "note": "電瓶建議更換、前輪胎紋留意"
  }
  ```
  - `date`：自動將工單常見的民國年（如 `115/12/17`）轉換為西元 `YYYY-MM-DD`。
  - `odometer`：進廠總里程（Number，無法辨識時回傳 `null`）。
  - `shop`：服務廠/車行名稱。
  - `type`：`"periodic"`（定期保養）或 `"repair"`（故障維修）。
  - `items`：動態工項陣列 `[{ name, price }]`。
  - `totalCost`：優先抓取工單「實付總額 / 含稅總計」，避免套餐或滿額折扣造成的加總誤差。
  - `note`：摘要工單上手寫或勾選之健檢異常項目（如電瓶壽命、胎紋深度、來令片厚度）。
- **防呆與優雅降級原則：**
  1. **僅自動填表，嚴禁自動存檔：** 辨識結果僅填入 `maintModal` 欄位供使用者目視核對與微調，須由使用者手動點擊「儲存保養紀錄」才寫入資料庫。
  2. **優雅降級：** 當裝置處於離線狀態、尚未設定 GAS URL/Token，或後端未設定 `GEMINI_API_KEY` 時，辨識按鈕呈停用/提示狀態，完整保留手動輸入與離線拍照存檔功能。

### 6.4 Google Apps Script 多裝置雙向同步架構（`gas/Code.gs`）
為避免 Google OAuth 申請與審查流程，採用使用者個人 Google 帳號部署的 GAS Web App 作為專屬私人同步端點。

#### 前端呼叫與自動背景同步規範
- **CORS 避坑規範：** 呼叫 GAS `doPost` 時，**必須**使用 `Content-Type: text/plain;charset=utf-8` 並將 JSON 字串放於 `body` 中（切勿使用 `application/json`，避免瀏覽器發送 `OPTIONS` Preflight 導致跨域失敗）。
- **自動背景同步時機：**
  1. **開啟 App 時：** 若已設定 `gasUrl`、`gasToken` 且 `navigator.onLine === true`，自動於背景觸發一次 `action: "sync"`，同步結果更新 Header 同步狀態。
  2. **資料異動後：** 任何新增、編輯、軟刪除操作寫入本地 IndexedDB 後，透過防抖（Debounce，約 3 秒）於背景自動觸發 `action: "sync"`；離線時標記為「待同步」，恢復連線（`online` 事件）後自動補傳。
- **跨裝置配對碼：** 將 `{ gasUrl, gasToken }` 以 UTF-8 Base64 編碼為單行字串，於新裝置「貼上配對碼」即可自動填入連線資訊並立即執行首次雙向同步。
- **Payload 格式：**
  ```json
  {
    "token": "使用者自訂密鑰",
    "action": "sync",
    "clientTime": "2026-12-16T15:30:00.000Z",
    "data": {
      "settings": [],
      "fuel_records": [],
      "maintenance_records": [],
      "expense_records": [],
      "reminders": []
    }
  }
  ```

#### `gas/Code.gs` 後端規格（Last-Write-Wins 雙向合併）
- 部署設定：執行身分選「**我（Me）**」，存取權選「**任何人（Anyone）**」（由腳本內比對 `SECRET_TOKEN` 進行存取保護）。
- 雲端硬碟行為：
  1. 驗證 `payload.token === SECRET_TOKEN`，不符則回傳 `{ status: "error", message: "Unauthorized" }`。
  2. 使用 `LockService.getScriptLock()` 防止多裝置同時寫入造成競態覆蓋。
  3. 自動於雲端硬碟根目錄尋找或建立資料夾 `CarLog_Backups`，讀取主同步檔 `CarLog_Sync_Master.json`（若不存在則初始化為空資料結構）。
  4. **`action === "sync"`（Last-Write-Wins 合併）：**
     - 逐表（`settings`、`fuel_records`、`maintenance_records`、`expense_records`、`reminders`）依 `uuid` 合併雲端與前端傳入的紀錄：
       - 若 `uuid` 僅存在於單邊 → 直接保留。
       - 若兩邊皆有相同 `uuid` → 比較 `updatedAt` 時間戳，保留較新的一筆（含 `isDeleted: true` 軟刪除狀態）。
     - 將合併結果覆寫回 `CarLog_Sync_Master.json`（**嚴禁將圖片 Base64 寫入 `CarLog_Sync_Master.json`**，`maintenance_records.photos` 僅儲存照片 `uuid` 清單）。
     - 若距上次歷史快照超過一定間隔（或每日首筆同步），另存帶時間戳之歷史快照 `CarLog_Snapshot_YYYYMMDD_HHmm.json`，並自動保留最新 10 份以節省空間。
     - 回傳 `{ status: "ok", syncedAt: "...", data: mergedData }`，前端收到後將 `mergedData` 寫回本地 IndexedDB 並重新渲染畫面。
  5. **照片分檔同步（`CarLog_Backups/Photos/`）：**
     - 自動於 `CarLog_Backups` 下建立子資料夾 `Photos`。
     - **`action === "upload_photo"`：** 接收 `{ photoUuid, base64Data, mimeType }`，解碼並獨立存檔為 `CarLog_Backups/Photos/<photoUuid>.jpg`，回傳 `{ status: "ok", driveFileId }`，前端將本地 `photos` 表標記為 `syncStatus: "synced"`。
     - **`action === "download_photo"`：** 依 `photoUuid` 讀取 `CarLog_Backups/Photos/<photoUuid>.jpg` 並回傳供其他裝置快取至本地 `photos` 表（按需載入或背景補齊）。

---

## 7. Google Antigravity 分階段開發里程碑
開發時嚴格依照以下 4 個階段逐一交付與驗證，每次僅實作一個階段：

- **Milestone 1（UI 骨架與 PWA 基礎）：** 建立 `index.html`、`style.css`、`manifest.json`、`sw.js` 與靜態切換邏輯。以模擬資料確認深色介面、2×3 快捷記帳宮格、加油單價自動換算、定期保養極速填寫（套餐/多工項/彈性計價/照片 Canvas 壓縮/健檢標籤）、3 組輸入 Modal、Header 同步狀態與設定頁 UI 排版。
- **Milestone 2（資料庫與核心演算法）：** 實作 `db.js`（Dexie.js `&uuid` + `updatedAt` + `isDeleted` 軟刪除 CRUD、本地 `photos` 表、真實油耗結算演算法、里程防呆、`expense_records` 整合、`reminders` 雙軌進度條），全面替換模擬資料。
- **Milestone 3（視覺化圖表、Excel 4 工作表匯出/範本匯入與 JSON 雙模式）：** 串接 `Chart.js` 完成油耗折線圖與月開銷堆疊長條圖；實作 `export_sync.js` 的 SheetJS 4 工作表 `.xlsx` 匯出、標準範本下載與解析匯入、Android Web Share API 分享，以及 JSON 合併/覆蓋雙模式匯入匯出。
- **Milestone 4（GAS 多裝置 LWW 雙向同步與照片分檔上傳）：** 撰寫 `gas/Code.gs`（含 `LockService`、LWW 合併與 `CarLog_Backups/Photos/` 照片分檔讀寫）並於前端串接「立即雙向同步」、開啟 App 與異動後自動背景同步、Header 同步狀態燈號與「跨裝置配對碼」複製/貼上流程。
- **Milestone 5（選配 AI 工單辨識）：** 於 `gas/Code.gs` 新增 `action: "parse_receipt"` 串接 Gemini API（`gemini-3.5-flash-lite` + `PropertiesService` 儲存 `GEMINI_API_KEY` + JSON 結構化輸出），並啟用 `maintModal` 的「✨ AI 辨識工單」按鈕，實現拍照壓縮 → 自動填入表單核對（不自動存檔）與離線優雅降級。
- **Milestone 6（報告頁區間分析＋加油習慣 Bento KPI、時間軸月份摘要卡＋全域關鍵字搜尋）：**
  - **報告頁升級（`#view-charts`）：** 頂部新增自訂日期區間選擇器（`近 3 個月` / `今年度` / `近一年` / `全部時間` + 起迄日期），同步驅動 5 張加油習慣 Bento KPI 卡片（油資成本、加油量、加權平均油價與高低點、燃油效率與高低點、加油習慣洞察寬卡含滿箱率進度條）與 2 張 Chart.js 圖表；車輛設定新增選填 `tankCapacity`（油箱容量 L）。
  - **時間軸升級（`#view-timeline`）：** 新增 150ms Debounce 全域關鍵字搜尋列（與類型/年份採 AND 複合篩選，可比對加油站、工項名稱、服務廠、分類與備註），依 `YYYY-MM` 自動分組並於每組頂部顯示月份摘要卡（當月總花費與分項、當月行駛里程、當月平均油耗、當月每公里成本）及左側縱向時間軸線條。
