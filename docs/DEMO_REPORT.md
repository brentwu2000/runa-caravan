# 試玩版報告（DEMO_REPORT）

日期：2026-12-23　程式版本：HEAD `2652dd3`　對應 ROADMAP M13 驗收項目。
沒有量測過的數字標「未量測」。

---

## 1. 概要

**試玩版範圍**：開放 3 個基礎職業（劍衛 blade_guard、秘術師 arcanist、遊獵者 ranger；另外 3 個職業顯示「未開放」）、區域 1–2（麥田 wheatfield_1–3、地窖，苔蘚林 mossgrove_1–2、樹洞），新手引導 5 步，試玩終點是擊敗 MVP great_mochi（大麻糬）。
線上功能：MVP 事件、排行榜、聊天、公會與公會 Boss、交易所、NPC 商店、離線通知。

**狀態**

| 項目 | 狀態 |
| --- | --- |
| sim 對照 GDD 14 | 全部達標（兩組種子，見第 2 節） |
| 壓測 | 本機（Apple M3）達標；**2 vCPU / 4 GB 上未驗證** |
| 部署 | 使用者選了方案 A（單台 VPS），部署套件已寫好（`deploy/`）；**尚未部署**，映像檔沒有實際建置過（開發機沒有 Docker） |
| 試玩登入 | 正式環境用 `DEMO_GUEST_LOGIN=1`（有限額的試玩訪客）；Steam 登入延後 |
| Windows 客戶端 | 已能匯出 `client/build/windows/RuneCaravan.exe`（gitignored）；伺服器位址還是 staging 佔位；**沒有在 Windows 實機跑過** |
| 本機試玩 | 4 輪 + 最終回歸（第 6、7 節），找到的 blocker / major 問題都已修 |
| 最後一次 `pnpm check` | ROADMAP 尚未勾選 |

---

## 2. GDD 14 指標（目標 vs 實測）

指令：`pnpm sim -- --progress=1 --seed=<42|1000> --seeds=20`（2026-12-23 用 HEAD `2652dd3` 重跑，20 種子中位數）。
隊伍 blade_guard + arcanist + ranger，普通難度。量測方式見 `docs/balance/M13-sim.md`。

| 指標 | 目標 | 種子 42–61 | 種子 1000–1019 | 結果 |
| --- | --- | --- | --- | --- |
| Lv 1 → 15 | 45–90 分 | 60.0 分 | 60.5 分 | 達標 |
| Lv 15 → 30 | 3–5 小時 | 4.02 h | 4.06 h | 達標 |
| 每小時擊殺（wheatfield_1） | 600–1000 | 805 | 805 | 達標 |
| 第一件傳說 | 2–6 小時 | 4.00 h | 4.25 h | 達標 |
| 第一張魂卡 | 1–4 小時 | 2.46 h | 1.77 h | 達標 |
| great_mochi 擊殺（Lv15 藍裝） | 60–120 秒 | 80.6 s（20/20 擊殺） | 79.3 s（20/20） | 達標 |
| great_mochi 擊殺（Lv15 黃裝） | 60–120 秒 | 69.8 s（20/20） | 71.3 s（20/20） | 達標 |
| 同等級地圖死亡 / 小時（最差地圖） | < 3 | 2.0（wheatfield_3 剛進入） | 2.0（wheatfield_3 剛進入） | 達標 |

各地圖死亡 / 小時：在等級範圍內的掛機全部 0.0；剛進入地圖（1 小時、不升級）時 wheatfield_2 為 1.5 / 0.5、wheatfield_3 為 2.0 / 2.0，其他 0.0。
另外兩組種子（7、200）在 `M13-sim.md` 也全部達標。

**注意**：中位數達標，但種子之間差異大。獨立驗證發現 wheatfield_2 剛進入時有 9/20 個種子 ≥ 3 次 / 小時（最高 7），見 `M13-sim.md` 附錄。

公會 Boss 每次 60 秒挑戰的傷害（sim，掉落裝備、自動配點，中位數）：Lv20 約 40.6k / 41.3k，Lv25 約 62.2k / 61.3k（種子 42 / 1000）。

---

## 3. 平衡調整摘要（M13）

只改資料，沒有改公式。GDD 2.4 / 6.2 已經更新成新的係數。

| 檔案 | 欄位 | 舊 → 新 | 原因 |
| --- | --- | --- | --- |
| progression.json | xpCurve base / exponent | 50 / 2.2 → 11 / 3.0 | Lv1→15 太慢、Lv15→30 快了 2 倍 |
| combat.json | monster.hp.coef | 40 → 25 | 新隊伍剛進地圖時清不完怪，每小時死 35–50 次 |
| combat.json | monster.atk base / perLevel | 6 / 2.2 → 3 / 1.2 | 同等級地圖每小時死 15–40 次 |
| combat.json | wave.restHpPctPerSec | 0.1 → 0.3 | 隊伍沒有補師，HP 一波一波往下掉 |
| combat.json | tierMult.mvp.hp | 25 → 40 | 抵銷 hp.coef 下修，讓 MVP 血量維持原樣 |
| monsters.json | windmill_keeper | 加上攻擊 ×0.6 | wheatfield_3 剛進入時的死亡幾乎都來自牠 |
| online.json | 公會 Boss 血量 | 5,000,000 × 公會等級 → 105,000 × 成員數 × 公會等級 | 試玩時小公會一週打不倒（中間曾是 185,000，見 `docs/balance/guild-boss.md`） |
| online.json | NPC 商店（新增） | 鑑定卷軸、魂晶、鑽石鑿、守護石、抽魂鉗，每日限購 | GDD 道具原本沒有來源，也順便多一個花金幣的地方 |

**副作用**

- 試玩範圍以外的經驗需求變大：Lv30 ×3.3、Lv99 ×8.7（1.23M → 10.67M）。之後做區域 3 以後要重調。
- MVP 攻擊力跟著下修（great_mochi 約 −46%）。Lv15 白裝也打得過 great_mochi（20/20，92.0 秒）。
- 後面的地圖變得比較好打：苔蘚林每小時擊殺 +20–23%、金幣 +17–27%；windmill_keeper 的攻擊力（24）比同圖的精英 scarecrow_captain（25.5）還低。
- 結算（settle）和逐 tick 模擬的差距都在 15% 以內（最大 −11.5%）。

---

## 4. 壓測

依據 `docs/ops/M13-load.md`（2026-12-22）。

| 項目 | 值 |
| --- | --- |
| 機器 | MacBook Pro，Apple M3（8 核）、16 GB；伺服器、PostgreSQL 17、Redis 8、壓測程式都在同一台 |
| 情境 | 2,000 名玩家，120 秒內登入；每 30 秒結算、10% 機率換裝、世界頻道聊天；總長 480 秒 |
| 結算 p50 / p95 / p99 | 7 / 18 / 40 ms（目標 p95 < 200 ms） |
| 換裝 p95、聊天 ack p95 | 15 ms、10 ms |
| HTTP 錯誤 | 0；只有 0.05% 是聊天限流 `RATE_LIMITED`（正常行為） |
| WebSocket | 2,000 條同時連線，0 次非預期斷線 |
| 伺服器 CPU / RSS | 穩定時平均約 25% 單核；記憶體最高 281–323 MB |
| 整台合計 | 約 0.55 顆 M3 效能核 |

**尚未在 2 vCPU / 4 GB 上驗證**（ROADMAP 這一項沒勾）。用 M3 換算，估計要用掉 1.1–1.6 vCPU，可能達標但餘裕不大。
這次的負載比真實情況輕：每個玩家的裝備都一樣，快取幾乎全中；沒有 MVP、公會 Boss、交易所的流量；壓測程式和伺服器在同一台，網路延遲接近 0。
VPS 開好後照 `docs/ops/DEPLOY_VPS.md` 第 6 節重跑一次。

---

## 5. 客戶端效能

規格（CLAUDE.md 第 8 條）：閒置 CPU < 2%、記憶體 < 200 MB；工作列模式 30 FPS，被遮住或全螢幕程式在前景時 5 FPS。

| 量測（macOS，Apple M3） | 數值 | 出處 |
| --- | --- | --- |
| 第 1 輪 strip 閒置 | 記憶體 328 MB（峰值 388）；CPU 4.3% 單核 | playtest `-local` #8 |
| 換系統 CJK 字型後 | 約少 112 MB | DECISIONS 2026-12-23 |
| 第 2 輪 strip 閒置 | 記憶體 209 MB（峰值 252）；CPU 6.9% 單核 | playtest `-local-rerun` |
| 第 2 輪面板開著 | 記憶體 404 MB；CPU 11.9% 單核 | 同上 |
| 修正後面板開著 | CPU 15.8% → 2.8% 單核（面板開著時 strip 停止動畫） | DECISIONS 2026-12-23 |
| 修正後 strip 記憶體 | 約 210–226 MB；空白的 Godot 置頂視窗本身就有約 144 MB | DECISIONS 2026-12-23 |
| 最終回歸：只開 strip | CPU 1.7% 單核；footprint 248 MB（峰值 420） | playtest `-final` |
| 最終回歸：面板開著 | CPU 1.2% 單核；footprint 267 MB | 同上 |

結論：閒置 CPU 已符合 < 2%。macOS 上記憶體達不到 < 200 MB（footprint 248–267 MB；空白的 Godot 無邊框置頂視窗在 macOS 就約 144 MB）。決定以 Windows 的數字為準，**Windows 尚未量測**。
30 / 5 FPS 切換、被遮住時降頻都只能在 Windows 驗證，**未量測**。

---

## 6. 試玩紀錄摘要

4 輪都在 macOS 上跑：用 dev server、全新的訪客帳號，用驅動腳本呼叫按鈕背後的同一組方法（不是真的滑鼠操作）。

| 輪次 | 範圍 | 找到的問題 | 之後的處理 |
| --- | --- | --- | --- |
| `2026-12-23-local` | 新手旅程到 great_mochi、8 小時離線 | 21 個（1 blocker、7 major） | `efc2e9a` 修正 |
| `2026-12-23-local-rerun` | 複測上一輪 | 原本 21 個：14 個已修、5 個還在或部分修好、2 個沒測到；新問題 7 個（1 major：記憶體 / CPU） | `7b25eee` 修正：伺服器計算的物品與衍生數值、背包滿通知、MVP 勝負延後揭曉、通知排隊等 |
| `2026-12-23-social` | 公會、公會 Boss、交易所、聊天、MVP 失敗 / 自動前往、撤退 | 13 個（1 major：上架看不到價格範圍） | `e154bf4` 修正：報價範圍、離線通知、首殺判定、refresh 限頻、公會 Boss 血量、聊天日期 / 禁言 / 門檻 |
| `2026-12-23-remaining` | 公會權限、強化 Boss、交易所上限、魂卡、洗點、自動禁言 | 9 個（沒有 major） | `590901e`、`2652dd3`：洗點確認、通知優先佇列、魂卡效果文字、週獎勵通知、公會加成顯示、Boss 血量 105,000；#3 交易所每日上限（30/30 時購買鈕變灰並註明重置時間）、#7 文字修飾也已修 |

**新手旅程時間（等效掛機時間）**

| 里程碑 | 第 1 輪 | 第 2 輪（修正後） | GDD 目標 |
| --- | --- | --- | --- |
| 第一件保留下來的裝備 | ~30 分 | ~0.1 h（Lv5） | — |
| 引導 5 步完成 | ~35 分 | ~0.1 h | — |
| Lv10 轉職 | ~65 分 | ~0.35 h | — |
| Lv15 | ~2.05 h | **~1.1 h** | 45–90 分 |
| great_mochi 第一次挑戰 | 失敗（點數沒配） | **擊倒 94.2 秒** | 60–120 秒 |
| 8 小時離線 | Lv16→29，金幣 +28.9 萬 | Lv16→29，金幣 +30 萬 | — |

4 輪都沒有出現伺服器 5xx，也沒有 Godot SCRIPT ERROR。

---

## 7. 最終回歸試玩

詳細：`docs/playtest/2026-12-23-final.md`。版本 HEAD `2652dd3`，macOS（Apple M3），3 個客戶端副本，時間快轉只用 dev clock（`POST /v1/admin/dev/clock`）。

**摘要**：回歸 1 個（R1 major）、新問題 7 個（1 minor 記憶體、5 polish、1 資訊）。沒有 5xx，Godot 沒有 SCRIPT ERROR。R1 與 5 個 polish 都已修正（新手引導驗收腳本兩種順序皆實跑通過）；記憶體仍超規格。

**新手旅程（等效掛機時間）**

| 里程碑 | 最終回歸 | 第 2 輪 | GDD 目標 |
| --- | --- | --- | --- |
| 第一件保留下來的裝備 | 0.10 h（Lv5） | ~0.1 h | — |
| Lv10 轉職 | 0.60 h（點數依新職業自動重配） | ~0.35 h | — |
| Lv15 + 地窖 | 1.35 h | ~1.1 h | 45–90 分 |
| great_mochi 第一次挑戰 | **擊倒 74.4 秒** | 擊倒 94.2 秒 | 60–120 秒 |
| 8 小時離線 | Lv16→29，金幣 +34.4 萬 | Lv16→29，+30 萬 | — |

這次的時間被 R1 拖慢：0.1 h 保留的裝備只有木盾、布箭袋，見習生不能裝，引導第 3 步要到約 0.85 h 轉職後才完成。**已修正**：背包裡沒有能裝的物品時，第 3 步延後；不能裝的物品顯示「轉職後可用」。

**效能（閒置 120 秒）**

| 狀態 | CPU（單核） | footprint |
| --- | --- | --- |
| 只開 strip | 1.7%（上次 6.9%） | 248 MB（峰值 420） |
| 開著面板 | 1.2%（上次 11.9%） | 267 MB（上次 404 MB） |

**確認已修好**：交易所報價範圍、離線成交通知、禁言顯示解除時間並鎖住送出鈕、聊天跨天日期、公會 Boss 週結算通知、新一週週榜從空的開始、魂卡效果文字、MVP 演出結束前不先換目標、日誌的背包已滿與魂卡合併、轉職後重配點數、CPU 用量。

**這次修正的 polish**：改名被拒時顯示「保留格式」的原因（N2）、公會 Boss 週獎勵同一符文合併顯示（N3）、標題列與 strip 金幣加千分位（N4）、審核通過後公會狀態更新（N5）、轉職成功訊息不再截斷（N6）。

---

## 8. 已知問題與限制

| 項目 | 現況 |
| --- | --- |
| 經濟：金幣太多 | 8 小時離線約 +30 萬金幣。已經加了 NPC 商店（全部買完一天約 49 萬）和付費洗點，讓金幣有地方花；實際效果還沒在試玩中觀察，要看 `economy_daily` 報表 |
| 轉職後點數錯配 | 已處理：轉職時退回全部屬性點與技能點，開著自動配點就立刻重配（DECISIONS 2026-12-23） |
| macOS 客戶端記憶體 | 最終回歸 footprint 248–267 MB，超過 200 MB 規格；空白的 Godot 無邊框置頂視窗在 macOS 就約 144 MB，macOS 上達不到。以 Windows 為準，**Windows 待使用者量測** |
| 禁言原因（決定） | 玩家只看到「由管理員禁言」，管理員填的原因文字不給玩家看（避免外洩管理備註） |
| 未開放的職業 | 聖職者、影行者、機關師顯示「未開放」；區域 3–8、轉生、寵物等不在試玩範圍 |
| Steam 登入 | 延後到上架前（M12 未勾）；試玩用 `DEMO_GUEST_LOGIN`（每 IP 限頻、帳號總數上限、可以清除） |
| Windows 視窗行為 | 滑鼠穿透只限把手、貼齊工作列、全螢幕程式在前景時降到 5 FPS、系統匣：**都沒有實機測過** |
| Windows 匯出 | 會從最後的 commit 重新匯出到 `client/build/windows/RuneCaravan.exe`；伺服器位址在 VPS 開好前是 `staging.invalid` 佔位；沒有圖示、沒有簽章（Windows SmartScreen 可能會跳警告，未實測）；驗收腳本還在 pack 裡（玩家機器上沒有作用） |
| 部署 | 沒做；Docker 映像檔沒實際建置過，第一次部署就是冒煙測試 |
| wheatfield_2 剛進入的死亡數 | 中位數達標，但部分種子每小時 ≥ 3 次（第 2 節） |
| 公會 Boss 血量 | 用試玩時每次約 15k 傷害反推；真實玩家的數字不一樣時要重新推算 |
| 試玩終點紀錄 | 「已擊敗 MVP」只存在客戶端本機（`user://progress.cfg`），只用來顯示，換電腦就不見 |
| 壓測 | 只在 M3 上跑過；2 vCPU / 4 GB 未驗證 |

---

## 9. 待使用者處理

**VPS 部署（方案 A，`docs/ops/DEPLOY_VPS.md` 第 0 節）**

1. 開一台 VPS：2 vCPU / 4 GB / 40 GB 以上 SSD，Ubuntu 24.04，機房在東京、新加坡或台灣（約 USD 25–40 / 月）。
2. 網域或子網域，DNS A 紀錄指到 VPS（有 IPv6 的話加 AAAA）。
3. 建立 VPS 時放進自己的 SSH 公鑰。
4. 給 Let's Encrypt 用的 email（`ACME_EMAIL`）。
5. VPS 要能讀 git repo（deploy key 或 HTTPS token），或者用 scp 傳壓縮檔。
6. 決定異地備份放哪裡（S3 相容的物件儲存，或另一台機器用 rsync 拉），以及要不要開服務商的快照。
7. 自己產生秘密（`JWT_SECRET`、`ADMIN_TOKEN`、`POSTGRES_PASSWORD`），只放在 VPS 上的 `deploy/.env.production`，不要貼到聊天裡。

**Windows 實機確認（用 staging 的 exe）**

- [ ] 在乾淨的 Windows 上開 exe，試玩訪客登入成功
- [ ] 從建立帳號一路玩到打敗 great_mochi（M13 驗收）
- [ ] strip 只有把手可以點，其他地方滑鼠穿透；有貼齊工作列；保持置頂
- [ ] 全螢幕程式在前景、或 strip 被遮住時降到 5 FPS；平常 30 FPS
- [ ] 閒置 CPU < 2%、記憶體 < 200 MB（工作管理員記 strip 只開和面板開著兩種狀態）
- [ ] 中文字型正常（微軟正黑體），沒有缺字、文字沒有超框
- [ ] 系統匣圖示、面板視窗、SmartScreen 警告怎麼處理

**Steam**

- 上架前再提供 Steam App ID 和 Web API Key（只放 `.env`），同時要安裝 GodotSteam（第三方原生外掛）。拿到之後要做 M12 最後一項，並且在正式環境關掉試玩訪客登入。

---

## 10. 附錄：相關文件

| 文件 | 內容 |
| --- | --- |
| `docs/ROADMAP.md` | M13 清單與驗收 |
| `docs/GDD.md` §14 | 平衡目標 |
| `docs/balance/M13-sim.md` | sim 量測方式、四組種子、資料變更、settle 和 tick 的差距 |
| `docs/balance/guild-boss.md` | 公會 Boss 血量的推算 |
| `docs/ops/M13-load.md` | 本機壓測 |
| `docs/ops/DEPLOY_OPTIONS.md` | 3 個部署方案與月費 |
| `docs/ops/DEPLOY_VPS.md` | 單台 VPS 部署、備份、還原、在 VPS 上壓測 |
| `docs/ops/CLIENT_EXPORT.md` | Windows 匯出、伺服器位址設定 |
| `docs/playtest/2026-12-23-local.md`、`-local-rerun.md`、`-social.md`、`-remaining.md` | 4 輪試玩報告 |
| `docs/playtest/2026-12-23-final.md` | 最終回歸試玩 |
| `docs/DECISIONS.md` | 2026-12-22 / 23 的決定 |
| `tools/out/progress_s42_*.json`、`progress_s1000_*.json` | 這份報告用的 sim 原始輸出（gitignored） |
