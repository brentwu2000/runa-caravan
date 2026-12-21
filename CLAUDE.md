# CLAUDE.md — 《符文旅團》(Rune Caravan)

工作列常駐的像素掛機 ARPG。玩家帶 3 人小隊自動刷怪、撿寶、插魂卡、精煉。
致敬 2000 年代 Q 版線上遊戲的手感，但所有名稱、外型、地圖、世界觀都是原創。

完整設計數值見 `docs/GDD.md`，開發順序與驗收標準見 `docs/ROADMAP.md`。
每次開工先讀 ROADMAP.md，找第一個未勾選的里程碑，做完並通過驗收再勾選。

---

## 0. 絕對規則（違反任何一條都要停下來回報）

1. **IP 規避**：不得在程式碼、資料、資產檔名、註解、commit 訊息中使用《仙境傳說 / Ragnarok Online》的原創名稱或外型描述。
   - 黑名單在 `scripts/ip-blocklist.txt`，`npm run ip-check` 必須通過才能 commit。
   - 不要「改一兩個字」規避（例如 Porling、波莉）。需要新怪物或地名時，依 GDD 的命名規則自己原創。
   - 北歐神話（芬里爾、赫爾、斯庫爾、霜巨人、世界樹）與台灣 / 東亞民俗（虎姑婆、魔神仔、年獸、石獅）屬公共領域，可用。
   - 不從網路下載任何圖片、音效、字型。美術一律用程式產生的佔位圖（見第 5 節）。
2. **核心邏輯純函式化**：`src/core/` 不得 import DOM、Pixi、React、Tauri。所有戰鬥與掉落都要能在 Node 中無畫面執行與測試。
3. **可重現**：所有隨機都走 `src/core/rng.ts` 的種子 RNG（mulberry32），禁止直接用 `Math.random()`。`npm run lint` 會擋。
4. **資料驅動**：職業、技能、怪物、裝備、詞綴、魂卡、地圖全部放 `src/data/*.json`，啟動時用 zod schema 驗證。不要把數值寫死在邏輯裡。
5. **效能預算**：閒置時 CPU < 2%、記憶體 < 200 MB。工作列模式最多 30 FPS，視窗被遮住或全螢幕程式在前景時降到 5 FPS。
6. **不碰交易與付費**：MVP 階段不做任何金流、Steam 市場、外部 API。

---

## 1. 技術棧

| 層 | 選擇 | 備註 |
| --- | --- | --- |
| 桌面殼 | Tauri 2 | 透明、無邊框、置頂、可點擊穿透視窗 |
| 語言 | TypeScript（strict） | |
| 打包 | Vite | |
| 戰鬥畫面 | PixiJS v8 | 工作列條與迷你浮窗 |
| 管理面板 | React 18 + Zustand | 背包、技能樹、魂卡冊、精煉 |
| 驗證 | zod | 所有 data JSON 與存檔 |
| 測試 | Vitest | core 覆蓋率目標 80% |
| 存檔 | JSON 檔，存在 Tauri app data 目錄 | 帶 `schemaVersion`，寫遷移函式 |

安裝套件前先用 `npm view <pkg> version` 確認目前版本，不要憑記憶寫版本號。
若某個 Tauri API 名稱或行為不確定，先查官方文件（v2），不要猜。

---

## 2. 目錄結構

```
rune-caravan/
├─ CLAUDE.md
├─ docs/
│  ├─ GDD.md            # 設計規格（數值、公式、資料表）
│  └─ ROADMAP.md        # 里程碑與驗收清單
├─ scripts/
│  ├─ ip-blocklist.txt
│  ├─ ip-check.ts       # 掃 src/ assets/ docs/ 以外的檔案
│  └─ sim.ts            # 無畫面平衡模擬
├─ src/
│  ├─ core/             # 純邏輯：rng, stats, combat, loot, cards, refine, save, offline
│  ├─ data/             # *.json + schemas.ts
│  ├─ render/           # Pixi：strip 與 mini 兩種場景
│  ├─ ui/               # React 管理面板
│  ├─ app/              # 狀態接線、遊戲迴圈、視窗模式切換
│  └─ placeholder-art/  # 程序化像素圖產生器
├─ src-tauri/
└─ tests/               # 對應 core 的測試
```

---

## 3. 常用指令

```bash
npm run dev          # Tauri 開發模式
npm run test         # Vitest
npm run lint         # ESLint（含禁止 Math.random 規則）
npm run typecheck
npm run ip-check     # IP 黑名單掃描
npm run validate     # 用 zod 驗證所有 data JSON
npm run sim -- --party=blade_guard,arcanist,ranger --map=wheatfield_1 --hours=1 --seed=42
```

`sim` 輸出：每小時擊殺數、經驗、金幣、各稀有度掉落數、魂卡數、死亡次數。調數值時以 sim 結果對照 GDD 第 9 節的目標區間。

---

## 4. 工作流程

1. 讀 `docs/ROADMAP.md`，挑第一個未完成的里程碑。
2. 先寫或更新 `src/core` 的測試，再實作。
3. 跑 `npm run test && npm run typecheck && npm run lint && npm run validate && npm run ip-check`，全部通過。
4. 有畫面的里程碑：開 `npm run dev` 實際看一次，截圖存到 `docs/screenshots/M<n>.png`。
5. 勾選 ROADMAP 對應項目，commit 訊息格式 `M<n>: <做了什麼>`。
6. GDD 沒寫清楚的設計決定：選最簡單、之後好改的做法，並在 `docs/DECISIONS.md` 記一行（日期、決定、理由）。不要停下來問。
7. 會影響玩家體驗的大方向（刪系統、改核心循環、改技術棧）才停下來問。

---

## 5. 美術與音效

- 一律使用 `src/placeholder-art/` 程序化產生的像素圖：依怪物資料的 `shape`、`palette`、`size` 畫出 24–48 px 的簡單造型（圓角方塊、水滴、四足、人形等），角色 32×32。
- 所有圖片經由 `assets/manifest.json` 以 id 取用，日後換成正式美術只要換檔案、不改程式。
- 怪物外型描述（GDD 第 6 節）是給日後美術的方向，佔位圖不需要畫出細節。
- 音效 MVP 先留介面（`playSfx(id)`），不放音檔。

---

## 6. 命名慣例

- 資料 id：snake_case 英文（`mochi_strawberry`、`blade_guard`）。
- 顯示名稱：繁體中文，放在資料的 `name` 欄位；預留 `name_en`。
- 程式內一律用 id，不用中文字串比對。
