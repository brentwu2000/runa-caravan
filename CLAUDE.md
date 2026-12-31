# CLAUDE.md — 《符文旅團》(Rune Caravan)

工作列常駐的像素掛機 ARPG，**個人線上遊戲**：每位玩家各自掛機，帳號、背包、所有擲骰都在伺服器；
另有排行榜、公會與公會 Boss、交易所、聊天、全服 MVP 事件。
致敬 2000 年代 Q 版線上遊戲的手感，但所有名稱、外型、地圖、世界觀都是原創。

| 文件 | 內容 |
| --- | --- |
| `docs/GDD.md` | 遊戲規則、數值、資料表 |
| `docs/ARCHITECTURE.md` | 系統架構、API、WebSocket、資料庫、部署 |
| `docs/ROADMAP.md` | 里程碑與驗收清單 |
| `docs/DECISIONS.md` | 開發中自行做的決定紀錄 |

每次開工先讀 ROADMAP.md，找第一個未勾選的里程碑，做完並通過驗收再勾選。

---

## 0. 絕對規則（違反任何一條都要停下來回報）

1. **伺服器權威**：所有會影響遊戲結果的計算（擊殺、經驗、金幣、掉落、詞綴、精煉、鑑定、魂卡、MVP、公會 Boss、交易）只在伺服器執行。客戶端只送意圖、只播演出。客戶端程式裡不得出現掉率、公式或擲骰。
2. **IP 規避**：不得在程式碼、資料、場景、資產檔名、註解、commit 訊息中使用《仙境傳說 / Ragnarok Online》的原創名稱或外型描述。
   - 黑名單在 `tools/ip_blocklist.txt`，`pnpm check` 中的 ip-check 必須通過才能 commit。
   - 不要「改一兩個字」規避（例如 Porling、波莉）。新名稱依 GDD 第 1 節命名規則原創。
   - 北歐神話與台灣 / 東亞民俗屬公共領域，可用。
   - 圖片、音效可使用網路上的免費素材（2026-12-24 使用者同意），但只限 **CC0（公眾領域）** 授權，來源、作者、授權連結逐一記在 `client/assets/CREDITS.md`；下載檔只收圖片 / 音訊格式，放在獨立資料夾並檢查內容。素材外型可以有《仙境傳說》式的 Q 版風格與相似感（2026-12-24 使用者同意），但不得一模一樣：不可複製、描摹或逐像素重製其角色、怪物、道具的原設計；名稱黑名單規則不變。字型仍不下載（用系統字型）。沒有對應素材的項目沿用程式產生的佔位圖。
3. **core 是純函式庫**：`packages/core` 不得 import `fs`、`net`、資料庫、Redis、Fastify、`Date.now()`、計時器。時間與 RNG 一律由呼叫端傳入。
4. **可重現**：所有隨機都走 `packages/core/src/rng.ts`（mulberry32，可序列化 state）。伺服器與 core 禁止 `Math.random()`、`crypto.randomInt` 用於遊戲結果（ID 產生可用 `crypto.randomUUID`）。lint 會擋。
5. **資料驅動**：遊戲數值只放 `packages/core/data/*.json`，以 zod 驗證。不要把數值寫死在邏輯裡。客戶端的顯示資料由 `pnpm export-client-data` 產生，不手改。
6. **交易安全**：改玩家資源的操作必須在單一資料庫交易內完成並鎖住玩家列；物品只能經由 `services/inventory.ts` 建立、銷毀、轉移，且必寫 `item_audit`。所有寫入 API 支援 `Idempotency-Key`。
7. **秘密不進版控**：`.env`、Steam API key、JWT secret 只放環境變數；提供 `.env.example`。
8. **客戶端效能**：閒置 CPU < 2%、記憶體 < 200 MB；工作列模式 30 FPS，被遮住或全螢幕程式在前景時 5 FPS。

---

## 1. 技術棧

| 部分 | 選擇 |
| --- | --- |
| Monorepo | pnpm workspaces |
| 遊戲規則 | `packages/core`：TypeScript strict + zod |
| 伺服器 | `apps/server`：Node.js LTS + TypeScript、Fastify、@fastify/websocket、Prisma（PostgreSQL）、ioredis、pino |
| 測試 | Vitest（core 單元測試、server 整合測試連 docker 的 Postgres / Redis） |
| 客戶端 | `client/`：Godot 4（4.3 以上）+ GDScript 靜態型別；測試用 gdUnit4 |
| 本機環境 | Docker Compose（Postgres、Redis） |
| 壓測 | autocannon 或 k6（`tools/load-test`） |

安裝套件前用 `npm view <pkg> version` 確認目前版本；Godot 開工時執行 `godot --version` 記到 DECISIONS.md。API 不確定時查官方文件，不要猜。

---

## 2. 目錄結構

見 `docs/ARCHITECTURE.md` 第 1 節。重點：

- `packages/core/src/`：rng、stats、effects、combat、efficiency、settle、loot、refine、cards、mvp、guildBoss
- `apps/server/src/`：routes、ws、services、db、auth、jobs
- `client/`：Godot 專案；`scripts/net/` 網路層、`scripts/render/` 演出、`scripts/ui/` 面板、`scenes/strip|mini|panel/`
- `tools/`：sim、ip-check、lint 規則、export-client-data、gen-placeholder-art、load-test

---

## 3. 常用指令

```bash
docker compose up -d              # 起本機 Postgres + Redis
pnpm install
pnpm check                        # typecheck + lint + test + validate + ip-check + client 檢查，commit 前必跑
pnpm test                         # Vitest（core + server）
pnpm validate                     # 驗證 core/data 全部 JSON 與外鍵
pnpm ip-check                     # 掃 packages/ apps/ client/ tools/（排除黑名單本身與 docs）
pnpm sim -- --party=blade_guard,arcanist,ranger --map=wheatfield_1 --hours=1 --seed=42 --seeds=20
pnpm export-client-data           # 產生 client/data/*.json（顯示用）
pnpm gen-art                      # 產生 client/art/generated/ 佔位圖與 manifest
pnpm dev:server                   # 啟動伺服器（watch）
pnpm db:migrate                   # prisma migrate dev
pnpm load-test                    # 壓測
godot --path client               # 開客戶端（GODOT_BIN 可覆寫執行檔路徑）
godot --headless --path client -s tools/lint.gd   # 客戶端規則檢查（由 pnpm check 呼叫）
```

`sim` 直接呼叫 core（不經伺服器），輸出每小時擊殺、經驗、金幣、各稀有度掉落、魂卡、死亡次數，並同時跑一次 `settle` 確認統計結算與逐 tick 模擬一致。

---

## 4. 工作流程

1. 讀 `docs/ROADMAP.md`，挑第一個未完成的里程碑。
2. 規則類工作：先寫 core 的測試再實作。API 類工作：先寫整合測試（起真的 Postgres / Redis，不要 mock 資料庫）。
3. `pnpm check` 全部通過。
4. 有畫面的里程碑：截圖存 `docs/screenshots/M<n>*.png`，自己看過確認沒有破圖與文字超框；視窗行為（穿透、置頂、貼齊工作列）列出步驟請使用者實機確認。
5. 勾選 ROADMAP，commit 訊息 `M<n>: <做了什麼>`。
6. 規格沒寫清楚：選最簡單、之後好改的做法，記到 `docs/DECISIONS.md`（日期、決定、理由），不要停下來問。
7. 只有大方向（刪系統、改核心循環、換技術棧、牽涉金流或個資）才停下來問。
8. 資料庫結構變更一律產生遷移檔，不手改資料庫。

---

## 5. 客戶端規則（Godot）

- 所有變數、參數、回傳值都要標型別；`untyped_declaration` 等警告設為 error。
- 客戶端隨機（`randf()` 等）只能用在純演出（粒子、傷害數字抖動）；`tools/lint.gd` 擋 `client/scripts/net/` 與 `client/scripts/ui/` 內的隨機呼叫。
- 收到伺服器回應後才更新數值；樂觀更新只限 UI 動畫，失敗要回復。
- 美術用 `pnpm gen-art` 產生的佔位圖，經 `client/art/manifest.json` 以 id 取用；紋理過濾 Nearest、開 2D 像素對齊。
- 視窗：透明、無邊框；置頂預設關閉，可在設定（`user://window.cfg`）開啟；strip 用 `DisplayServer.window_set_mouse_passthrough()` 只讓把手區接收滑鼠；面板是獨立 `Window`。細節見 ROADMAP M8。
- 中文字型缺字時用 `SystemFont`，不要下載字型檔。

---

## 6. 命名慣例

- 資料 id：snake_case 英文（`mochi_strawberry`）；API 錯誤碼：大寫蛇形（`INVENTORY_FULL`）。
- TypeScript：檔名 camelCase，型別 PascalCase；GDScript：檔名 snake_case、`class_name` PascalCase。
- 顯示名稱繁體中文放 `name`，預留 `name_en`。程式內一律用 id 比對。
