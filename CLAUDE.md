# CLAUDE.md — 《符文旅團》(Rune Caravan)

工作列常駐的像素掛機 ARPG。玩家帶 3 人小隊自動刷怪、撿寶、插魂卡、精煉。
致敬 2000 年代 Q 版線上遊戲的手感，但所有名稱、外型、地圖、世界觀都是原創。

引擎：**Godot 4 + GDScript**。完整設計數值見 `docs/GDD.md`，開發順序與驗收標準見 `docs/ROADMAP.md`。
每次開工先讀 ROADMAP.md，找第一個未勾選的里程碑，做完並通過驗收再勾選。

---

## 0. 絕對規則（違反任何一條都要停下來回報）

1. **IP 規避**：不得在程式碼、資料、場景、資產檔名、註解、commit 訊息中使用《仙境傳說 / Ragnarok Online》的原創名稱或外型描述。
   - 黑名單在 `tools/ip_blocklist.txt`，`tools/check` 中的 ip-check 必須通過才能 commit。
   - 不要「改一兩個字」規避（例如 Porling、波莉）。需要新怪物或地名時，依 GDD 第 1 節的命名規則自己原創。
   - 北歐神話（芬里爾、赫爾、斯庫爾、霜巨人、世界樹）與台灣 / 東亞民俗（虎姑婆、魔神仔、年獸、石獅）屬公共領域，可用。
   - 不從網路下載任何圖片、音效、字型。美術一律用程式產生的佔位圖（見第 5 節）。外掛（gdUnit4）只從官方 GitHub release 取得。
2. **核心邏輯與畫面分離**：`scripts/core/` 裡的類別一律 `extends RefCounted`，不得使用 `Node`、`SceneTree`、`get_tree()`、`Input`、`DisplayServer`、`OS`、`Engine`、autoload 單例、`await` 計時器。所有戰鬥與掉落都要能在 `godot --headless` 中無畫面執行與測試。lint 會擋。
3. **可重現**：所有隨機都走 `scripts/core/rng.gd`（包裝 `RandomNumberGenerator`，可存取 `seed` 與 `state`）。禁止在任何地方直接呼叫全域 `randf()`、`randi()`、`randi_range()`、`randf_range()`、`randomize()`、`pick_random()`、`shuffle()`。lint 會擋。
4. **資料驅動**：職業、技能、怪物、裝備、詞綴、魂卡、符文、地圖全部放 `data/*.json`，啟動時由 `scripts/data/schema.gd` 驗證。不要把數值寫死在邏輯裡，也不要用 `.tres` Resource 存遊戲數值（JSON 比較好 diff、好讓工具批次調整）。
5. **靜態型別**：所有變數、參數、回傳值都要標型別。專案設定把 `untyped_declaration`、`unsafe_*` 類警告設為 error。
6. **效能預算**：閒置時 CPU < 2%、記憶體 < 200 MB。工作列模式 `Engine.max_fps = 30`，視窗被遮住或全螢幕程式在前景時降到 5。
7. **不碰交易與付費**：MVP 階段不做金流、Steam 整合、網路連線。

---

## 1. 技術棧

| 項目 | 選擇 | 備註 |
| --- | --- | --- |
| 引擎 | Godot 4 最新穩定版（4.3 以上） | 開工時執行 `godot --version` 記到 DECISIONS.md，之後不隨意升版 |
| 語言 | GDScript（靜態型別） | 不用 C#，避免匯出與建置複雜度 |
| 測試 | gdUnit4 | 放在 `addons/gdUnit4`，版本要對應引擎版本 |
| 資料 | JSON（`data/`） | 自寫 schema 驗證 |
| 存檔 | JSON，`user://save/` | 帶 `schemaVersion`，寫遷移函式 |
| 格式化（選用） | gdtoolkit 的 `gdformat` / `gdlint` | 若機器上沒有 Python 就略過，不要卡住 |

API 名稱或行為不確定時，先查 Godot 官方文件（對應你記錄的版本），不要猜。特別是視窗、穿透、系統匣相關的 API，各版本有差異。

**JSON 注意**：`JSON.parse_string()` 會把所有數字讀成 `float`。schema 驗證時要把宣告為整數的欄位轉成 `int`，否則比較與當字典鍵時會出錯。

---

## 2. 目錄結構

```
rune-caravan/
├─ project.godot
├─ CLAUDE.md
├─ docs/
│  ├─ GDD.md  ROADMAP.md  DECISIONS.md
│  └─ screenshots/
├─ data/                    # *.json 遊戲數值
├─ scripts/
│  ├─ core/                 # 純邏輯（RefCounted）：rng, stats, effects, combat, loot, cards, refine, save, offline
│  ├─ data/                 # schema.gd（驗證）、db.gd（載入後的唯讀資料庫）
│  ├─ app/                  # autoload：Game（遊戲迴圈、tick 驅動 core）、WindowManager
│  ├─ render/               # 戰鬥畫面節點腳本（讀 core 狀態、插值顯示）
│  └─ ui/                   # 管理面板腳本
├─ scenes/
│  ├─ strip/                # 工作列條
│  ├─ mini/                 # 迷你浮窗
│  └─ panel/                # 管理面板（各分頁一個子場景）
├─ art/
│  ├─ generated/            # 由工具產生的佔位 PNG（可刪可重建）
│  └─ manifest.json         # id → 圖檔路徑
├─ tests/                   # gdUnit4 測試，對應 scripts/core
├─ tools/
│  ├─ check.ps1 / check.sh  # 一鍵全檢查
│  ├─ validate.gd           # 資料驗證（SceneTree 腳本）
│  ├─ lint.gd               # 自訂規則掃描（規則 2、3）
│  ├─ ip_check.gd           # 黑名單掃描
│  ├─ ip_blocklist.txt
│  ├─ sim.gd                # 無畫面平衡模擬
│  └─ gen_placeholder_art.gd
└─ addons/gdUnit4/
```

`tools/*.gd` 是 `extends SceneTree` 的命令列腳本，用 `godot --headless --path . -s tools/xxx.gd -- <參數>` 執行，結束時 `quit(exit_code)`。

---

## 3. 常用指令

Godot 執行檔以環境變數 `GODOT_BIN` 指定，沒設就用 PATH 上的 `godot`。

```bash
# 全部檢查（test + validate + lint + ip-check），commit 前必跑
./tools/check.sh                 # macOS / Linux
pwsh ./tools/check.ps1           # Windows

# 個別執行
godot --headless --path . -s tools/validate.gd
godot --headless --path . -s tools/lint.gd
godot --headless --path . -s tools/ip_check.gd
godot --headless --path . -s tools/sim.gd -- --party=blade_guard,arcanist,ranger --map=wheatfield_1 --hours=1 --seed=42
godot --headless --path . -s tools/gen_placeholder_art.gd

# 測試：依安裝的 gdUnit4 版本文件，使用其命令列執行器跑 tests/，並把指令寫進 check 腳本
# 開遊戲
godot --path .
```

`sim` 輸出 JSON 與摘要表：每小時擊殺數、經驗、金幣、各稀有度掉落數、魂卡數、死亡次數。調數值時以 sim 結果對照 GDD 第 14 節。

---

## 4. 工作流程

1. 讀 `docs/ROADMAP.md`，挑第一個未完成的里程碑。
2. 先寫或更新 `tests/` 的測試，再實作 `scripts/core/`。
3. 跑 `tools/check`，全部通過。
4. 有畫面的里程碑：用 `godot --path . --write-movie docs/screenshots/M<n>.png --quit-after <frames>` 或遊戲內截圖鍵（`get_viewport().get_texture().get_image().save_png()`）存畫面。自己看過截圖確認沒有破圖、文字超框，再請使用者實機確認視窗行為。
5. 勾選 ROADMAP 對應項目，commit 訊息格式 `M<n>: <做了什麼>`。
6. GDD 沒寫清楚的設計決定：選最簡單、之後好改的做法，在 `docs/DECISIONS.md` 記一行（日期、決定、理由）。不要停下來問。
7. 會影響玩家體驗的大方向（刪系統、改核心循環、換引擎或語言）才停下來問。
8. `.tscn` 能用程式碼建立的節點就用程式碼建立；必須手改 `.tscn` 時保持最小變更，改完用 `godot --headless --path . --quit` 確認能載入無錯誤。

---

## 5. 美術與音效

- 一律使用 `tools/gen_placeholder_art.gd` 程序化產生的像素圖：依怪物資料的 `shape`、`palette`、`size` 畫出 24–48 px 的簡單造型（圓角方塊、水滴、四足、人形等），角色 32×32；輸出 PNG 到 `art/generated/` 並更新 `art/manifest.json`。
- 匯入設定：紋理過濾 Nearest、關閉 mipmap；專案開啟 2D 像素對齊（snap transforms / vertices to pixel）。
- 所有圖片經由 manifest 以 id 取用，日後換正式美術（可用 Aseprite 匯出 sprite sheet）只要換檔案、不改程式。
- 怪物外型描述（GDD 第 6 節）是給日後美術的方向，佔位圖不需要畫出細節。
- 音效 MVP 先留介面（`Sfx.play(id)`，空實作），不放音檔。

---

## 6. 命名慣例

- 資料 id：snake_case 英文（`mochi_strawberry`、`blade_guard`）。
- 檔名：snake_case；類別用 `class_name PascalCase`。
- 顯示名稱：繁體中文，放在資料的 `name` 欄位；預留 `name_en`。UI 字型使用 Godot 預設字型；若中文缺字，改用系統字型 `SystemFont`，不要下載字型檔。
- 程式內一律用 id，不用中文字串比對。
