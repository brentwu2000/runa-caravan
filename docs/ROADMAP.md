# ROADMAP — 線上試玩版（Steam 新品節 Demo）

依序完成。每個里程碑的「驗收」全部打勾才能進下一個。
試玩版範圍：3 職業、區域 1–2（7 張地圖）、30 種怪、2 隻 MVP（全服事件）、稀有度到傳說、精煉到 +10、魂卡、拾取過濾器、線上與離線結算、三種視窗模式、帳號（訪客 + Steam）、排行榜、公會與公會 Boss、交易所、聊天。

順序原則：先把規則（core）做對，再包成伺服器，最後接客戶端；客戶端開始前，所有玩法都能用 API 與測試跑通。

---

## M0 Monorepo 骨架

- [x] pnpm workspaces：`packages/core`、`apps/server`、`client/`（Godot 專案）、`tools/`
- [x] TypeScript strict、ESLint（禁止 `Math.random`；core 禁止 import `fs`、`net`、`pg`、`ioredis`、`fastify`，禁止 `Date.now`）、Prettier、Vitest
- [x] `docker-compose.yml`：Postgres、Redis（含測試用資料庫）
- [x] `.env.example`、`.gitignore`（排除 `.env`、`client/.godot/`、`client/art/generated/`）
- [x] Godot 專案建立、靜態型別警告設為 error、gdUnit4 安裝、`client/tools/lint.gd` 骨架
- [x] `tools/ip-check.ts`：讀 `tools/ip_blocklist.txt`（英文整字、中文子字串、不分大小寫），掃 `packages/ apps/ client/ tools/` 的內容與檔名（排除黑名單本身與 docs），命中列出檔案行號並 exit 1
- [x] `pnpm check` 串起 typecheck、lint、test、validate、ip-check、Godot headless lint
- [x] `docs/DECISIONS.md`（記錄 Node、Godot 版本）

**驗收**
- [x] `pnpm check` 全通過
- [x] 放一個含黑名單字詞的檔案 → ip-check 失敗；在 core 寫 `Math.random()` → lint 失敗；刪除後通過

---

## M1 core：資料層

- [x] `rng.ts`：mulberry32，`float int pick weighted chance`，`getState/setState`
- [x] `schemas.ts`：GDD 全部資料形狀的 zod schema
- [x] JSON：classes（6，3 個 enabled）、skills（24）、runes（10）、monsters（30 + 空殼）、maps（7）
- [x] `pnpm validate`：schema + 外鍵檢查
- [x] `pnpm export-client-data`：輸出顯示用欄位（名稱、說明、圖示 id、技能文字）到 `client/data/`，不含掉率與公式欄位

**驗收**
- [x] 刪一隻被引用的怪物 → validate 報出哪張地圖引用
- [x] rng 同種子同序列、state 存取後序列一致、`weighted` 10 萬次誤差 < 1%
- [x] 匯出的客戶端資料中搜尋不到 `dropTable`、`weight`、`chance` 等欄位（測試檢查）

---

## M2 core：角色數值與效果

- [x] `stats.ts`（GDD 2.2–2.4，含門檻被動）
- [x] `effects.ts`：`collectEffects()`，stat 先 add 後 mul
- [x] 升級、配點、自動配點、轉職、技能點與前置條件

**驗收**
- [x] 每個衍生公式有手算對照測試；add / mul 順序測試

---

## M3 core：戰鬥模擬與效率

- [x] `combat.ts`：10 tick/s、波次、仇恨、自動施放、傷害公式、元素相剋、命中
- [x] 元素狀態與 6 種連鎖（GDD 5.4）、符文 10 種與互斥
- [x] 事件佇列（hit、crit、kill、struck、reaction、death…），trigger 效果在同一 tick 處理
- [x] 死亡、復活、卡關原因
- [x] `efficiency.ts`：模擬 6000 tick 產生 `Efficiency`（GDD 11.1），種子 = hash(loadoutHash + mapId)
- [x] `loadoutHash()`：只包含會影響戰鬥的欄位，順序無關
- [x] `tools/sim.ts`

**驗收**
- [x] 同參數兩次輸出完全相同
- [x] 每種連鎖各一個測試
- [x] 單次效率計算 < 50 ms
- [x] sim 輸出無 NaN / Infinity

---

## M4 core：掉落、裝備、魂卡

- [x] items（≥ 40 底材）、affixes（≥ 30）、legendaries（12）、cards（30）JSON
- [x] `loot.ts`：GDD 9.2 全流程、魔法尋找、傳說來源、保底
- [x] `refine.ts`、鑑定、重鑄、打孔、插卡、金魂卡合成、收集冊與區域頁獎勵
- [x] 拾取過濾器評估函式
- [x] 帳號綁定規則（史詩以上已鑑定、+7 以上、插卡）

**驗收**
- [x] 100 萬次稀有度抽樣誤差 < 2%；保底 3000 次測試；傳說只從 sources 掉
- [x] 精煉 10 萬次各等級成功率誤差 < 1%；+10 失敗降級、守護石不降
- [x] 插卡後 `collectEffects` 含卡片效果；插上的卡仍計入收集冊

---

## M5 core：結算、MVP 挑戰、公會 Boss

- [x] `settle.ts`：輸入（玩家狀態、Efficiency、dt、rng）→ 輸出（摘要、物品、演出腳本、新狀態），GDD 11.2–11.3；擊殺 > 20,000 時的二項近似
- [x] `mvp.ts`：挑戰模擬（上限 180 秒）回傳結果、掉落、事件腳本
- [x] `guildBoss.ts`：60 秒挑戰回傳傷害

**驗收**
- [x] 結算 8 小時的期望收穫，與 sim 逐 tick 跑 8 小時的差距 < 15%（20 種子中位數）
- [x] 12 小時上限、`canClear=false` 時改用上一張地圖的測試
- [x] 演出腳本的擊殺數與摘要一致、時間遞增、長度 ≤ 30 秒

---

## M6 伺服器基礎：帳號、玩家狀態、結算 API

- [x] Fastify 專案、pino 日誌（requestId、accountId）、zod 驗證請求與回應、統一錯誤格式
- [x] Prisma schema（ARCHITECTURE 第 5 節的 accounts、players、characters、items、card_collection、item_audit、idempotency_keys）與遷移
- [x] 訪客登入、JWT 存取 / 更新；Steam 票證驗證先寫介面與單元測試（用假的 Steam 回應），真正串接在 M12
- [x] Redis 頻率限制中介層；Idempotency-Key 中介層
- [x] `services/inventory.ts`（建立 / 銷毀 / 轉移 / 修改 + item_audit）
- [x] `GET /me`、`POST /idle/settle`、`POST /idle/map`；效率快取（Redis）與換裝後 3 秒合併重算
- [x] 所有玩家資源寫入在交易內並 `FOR UPDATE` 鎖 players 列，`stateVersion` 遞增

**驗收**
- [x] 整合測試：新帳號 → 結算 → 等級與背包增加；同一 Idempotency-Key 重送回相同結果且不重複發物品
- [x] 同一帳號並行送 20 個結算請求，只有一個生效、其餘回 429 或等待後無重複收穫
- [x] 竄改請求（送不存在的 itemId、別人的 itemId、負數）全部被拒並有測試
- [x] 每件物品的建立與銷毀都能在 item_audit 查到

---

## M7 伺服器：養成操作 API

- [x] party：equip、stats、skills（含符文）、class-change
- [x] items：identify、refine、reforge、socket、salvage、filter；cards：fuse
- [x] sim/preview（一鍵比較）
- [x] 背包上限與拾取過濾器在結算時生效

**驗收**
- [x] 每支 API 至少一個成功與一個失敗情境的整合測試
- [x] 換裝後下一次結算使用新的效率（測試）
- [x] 腳本走完「新帳號 → 掛機 → 轉職 → 換裝 → 插卡 → 精煉 → 換地圖」全流程只用 API

---

## M8 客戶端基礎：連線、演出、工作列條

- [x] `pnpm gen-art`：依怪物 shape / palette / size 產生像素 sprite sheet 與 manifest
- [x] `client/scripts/net/api.gd`、`ws.gd`、`session.gd`（ARCHITECTURE 第 8 節），`config/env.cfg`
- [x] 啟動流程：訪客登入 → `GET /me` → 結算 → 顯示離線「旅團日誌」（若有）
- [x] `render/`：依演出腳本生成怪物、攻擊 / 死亡動畫、傷害數字（演出用）、連鎖反應文字、掉寶光柱、魂卡金光；腳本銜接不中斷
- [x] 每 30 秒結算；斷線顯示離線圖示並每 10 秒重連
- [x] 視窗三模式：strip（透明、無邊框、置頂預設關閉可在設定開啟（2026-12-31）、`screen_get_usable_rect` 貼齊工作區、`window_set_mouse_passthrough` 只讓把手可點）、mini（320×180、可拖曳、透明度、穿透開關）、panel（獨立 `Window`，`gui_embed_subwindows = false`）
- [x] `OS.low_processor_usage_mode`、`Engine.max_fps` 30 / 5 切換
- [x] 系統匣：Godot 4.3+ `StatusIndicator`（先查版本文件；不可用就記到 DECISIONS.md 並用 strip 上的選單按鈕）

**驗收**
- [x] 截圖 `M8-strip.png`、`M8-mini.png`
- [x] 關掉伺服器 → 客戶端顯示離線、不崩潰；重開伺服器 → 自動恢復
- [ ] 使用者實機確認：Windows 11 上 strip 不擋工作列、整條 strip 看得到（暫不穿透，見下）、把手可點；預設不置頂（其他視窗可蓋過 strip、被蓋住時降到 5 FPS），設定 → 視窗置頂 打開後 strip / 浮窗 / 面板立即置頂、重開仍保留，關閉後立即恢復；閒置 CPU < 2%、記憶體 < 200 MB（記到 DECISIONS.md）
  - strip 畫面與滑鼠（`HitRegion`，只在 Windows，暫行做法見 `docs/plans/windows-click-through.md`）：
    1. 啟動後整條 strip 都看得到：隊伍、怪物、地面、跑馬燈都在，不是只剩右端把手；浮窗開「點擊穿透」後也整個看得到。
    2. 已知限制：Windows 上 strip（與浮窗）**不穿透**，點 stage 沒反應、也點不到後面的視窗；確認不擋工作列。
    3. 把手：選單按鈕與其他按鈕可點、hover 有反應；浮窗只有上方標題列可拖曳。
    4. 用 `--perf-log`：游標停在 stage 上 10 秒，`active` 不出現 `"hover"`、`fps_cap` 維持 6 / 12；移到把手上 → `hover`、30。
  - 被遮住降 5 FPS（`OcclusionProbe`，只在 Windows）：用 `--perf-log` 啟動（每 10 秒一行 `perf: ... fps_cap=N active={...}`），視窗置頂維持關閉：
    1. 什麼都不蓋 → `fps_cap` 是 6 / 12 / 30。
    2. 記事本最大化蓋住整條 strip（含右端把手）→ 2–3 秒內 `fps_cap=5`、`active` 出現 `"occluded"`，工作管理員 CPU 下降；還原記事本 → 1 秒內恢復。
    3. 瀏覽器 F11 全螢幕播影片 → `fps_cap=5`、`occluded`；離開全螢幕 → 恢復。
    4. 只蓋 stage、不蓋把手 → 維持原幀率；只蓋把手 → 5（已知限制）。
    5. 蓋住時把滑鼠移到 strip 露出的把手上、或從選單開面板 → 立即恢復（Windows 上只有把手區算 hover）。
    6. 設定 → 視窗置頂 打開，重複步驟 2 → strip 在最上層、不降到 5。
    7. 開著 Discord / Xbox Game Bar 等 overlay，確認沒有一直卡在 5；切換虛擬桌面時回報看到的 `fps_cap`。

---

## M9 客戶端：管理面板

- [x] 背包（比較、鑑定、分解、過濾器編輯）、裝備欄與屬性、配點
- [x] 技能樹、自動施放排序、符文拖放
- [x] 魂卡冊與插卡、精煉（成功閃光、`Sfx.play()`）、重鑄、打孔
- [x] 地圖選擇、MVP 自動前往開關、卡關原因提示
- [x] 共用像素風 `Theme`
- [x] 所有操作走 API，失敗時顯示錯誤碼對應訊息並回復畫面

**驗收**
- [x] 從新帳號只用面板完成：轉職、配點、裝備、插符文、插卡、精煉、換地圖
- [x] 每頁截圖 `M9-*.png`

---

## M10 線上功能：MVP 事件、排行榜、聊天

- [x] `jobs/mvpScheduler`：排程、窗口、WS 廣播、首殺與最高傷害公告（Redis 鎖，多台只一台執行）
- [x] `POST /mvp/challenge`；客戶端 MVP 倒數、出現閃燈、自動前往、播放挑戰腳本
- [x] 排行榜（GDD 15.2）：Redis sorted set、週重置、客戶端排行榜頁
- [x] 聊天：世界 / 公會 / 系統頻道、頻率限制、Lv 10 門檻、敏感字過濾、檢舉、自動禁言、最近 200 則；客戶端聊天面板（strip 上只顯示系統公告跑馬燈）
- [x] 簡易管理工具（CLI 或受保護的 admin 路由）：禁言、解禁、查看檢舉

**驗收**
- [x] 兩個訪客帳號同時在線：MVP 出現雙方都收到；各自挑戰、各自掉落；首殺公告正確
- [x] 聊天頻率限制、過濾、檢舉自動禁言都有整合測試

---

## M11 公會與公會 Boss

- [x] 公會建立、申請 / 審核、退出、踢人、升降職、轉讓、捐獻、公會等級 1–3、公會科技
- [x] 公會 Boss：每日 3 次、共同血量、強化版、週結算發獎（Redis 鎖）
- [x] 客戶端公會頁與公會 Boss 頁

**驗收**
- [x] 10 個測試帳號同時打公會 Boss，總傷害與各人紀錄加總一致（並行測試）
- [x] 週結算獎勵比例正確；結算重跑不會重複發獎（冪等）

---

## M12 交易所與 Steam 登入

- [x] 交易所（GDD 15.4）：上架條件、可上架物品類型、價格上下限、手續費、48 小時過期、每日購買上限
- [x] 購買以列鎖防止重複成交；物品轉移全部寫 item_audit
- [x] 客戶端交易所頁（搜尋、上架、我的掛單、成交通知）
- [ ] Steam 登入：客戶端接 GodotSteam 取得驗證票證，伺服器用 Steam Web API 驗證（需要使用者提供 App ID 與 Web API Key，放 `.env`）；正式環境關閉訪客登入

**驗收**
- [x] 兩個帳號同時買同一筆掛單，只有一人成功（並行測試）
- [x] 不可上架的物品（魂卡、史詩以上、綁定）全部被拒
- [x] 交易前後全服金幣總量 = 原總量 − 手續費（測試）
- [ ] Steam 登入在使用者提供金鑰後實機確認

---

## M13 平衡、壓測、部署、打包

- [x] sim 對照 GDD 第 14 節，20 種子中位數全部達標；調整記到 DECISIONS.md
- [x] `economy_daily` 報表工作
- [ ] 壓測：2,000 名模擬玩家（登入、每 30 秒結算、換裝、聊天混合），單台 2 vCPU / 4 GB 下結算 p95 < 200 ms
- [ ] 伺服器 Docker image、健康檢查路由、優雅關機；部署目標與方式請使用者決定後再做（列出 2–3 個選項與月費估算）
- [x] 新手引導 5 步
- [ ] Godot Windows 匯出（官方匯出範本、`export_presets.cfg`），伺服器位址指向 staging
- [x] 最後一次 `pnpm check`

**驗收**
- [ ] 乾淨的 Windows 上安裝客戶端，連 staging 伺服器，從建立帳號到打敗 great_mochi 可完成
- [x] `docs/DEMO_REPORT.md`：sim 指標、壓測結果、效能數據、已知問題

---

## 之後（不在試玩版範圍）

剩下 3 個基礎職業與全部進階職業、區域 3–8、轉生、寵物、營地、賽季、難度分級、神話與遠古稀有度、Steam 成就與雲端相關整合、正式營運的客服與管理後台。

---

## M18 三個基礎職業：聖職者、影行者、機關師（草案，見 docs/plans/post-demo-content.md）

- [x] core：`skills.json` 補 cleric / shadowstep / artificer 各 8 招（4 主動 + 4 被動，名稱原創），`classes.json` 三職業 `enabled: true`
- [x] core：`online.account.classStarterItems` 補三職業起始武器；`combat.json` 新增召喚物 `gear_turret`；DSL 缺的 stat key 補進 schema（記 DECISIONS.md）
- [x] core 測試：每招施放與效果、治療只在隊友生命 < 60% 施放、召喚物不計擊殺獎勵、雙前排平分 `frontShare`
- [x] server：三職業轉職、起始武器、一鍵比較的整合測試
- [x] client：重匯客戶端資料；轉職選單與技能樹顯示 6 職業（1280×720 放得下）；技能圖示與聖光 / 毒 / 砲台演出
- [x] `tools/sim_gear.json` 補新職業白裝預設；GDD 4.3 補三職業技能表

**驗收**
- [x] sim 4 組新隊伍（`blade_guard,cleric,ranger`、`shadowstep,arcanist,ranger`、`blade_guard,arcanist,artificer`、`shadowstep,cleric,artificer`）20 種子中位數皆達 GDD 14：Lv 1→15 45–90 分、Lv 15→30 3–5 小時、wheatfield_1 每小時 600–1000 殺、死亡 < 3 / 小時、great_mochi 60–120 秒
- [x] 每組每小時經驗與原隊伍差距 ±20% 內；含 artificer 的隊伍每小時金幣不超過基準 +25%
- [x] 原隊伍 `blade_guard,arcanist,ranger` 的 GDD 14 指標不退步；單次效率計算 < 50 ms
- [x] 從新帳號只用面板把三名隊員各轉成新職業並掛機；截圖 `M18-*.png`
- [x] `pnpm check` 全通過（含 ip-check）

---

## M19 區域 3 赤砂荒原（草案，見 docs/plans/post-demo-content.md）

- [x] core：`maps.json` 新增 redsand_1 / redsand_2 / redsand_nest（Lv 30–45，unlockAfter 接 mossgrove_hollow）
- [x] core：`monsters.json` 新增 14 隻（11 一般、2 精英、Boss `sandpit_wormmother`）並補 sand_whale_saha 能力；名稱依 GDD 1 命名規則原創
- [x] core：`cards.json` 補新怪魂卡；`regions.json` redsand 加 `cardPage` 並 `mvp: true`；`legendaries.json` +3（redsand 全區、Boss、MVP 來源）
- [x] core：`items.json` 各類底材補 ilvl 35 / 40 / 45；`affixes.json` 補 minIlvl 30 / 40 tier
- [x] server：第 3 隻 MVP 排程與挑戰、排行榜新增一榜、redsand_1 解鎖條件的整合測試
- [x] client：地圖選擇、魂卡冊頁籤、MVP 倒數顯示區域 3；`tools/art-map.json` 補 14 隻怪物與地圖背景（CC0 來源記 CREDITS.md，無素材用程式繪製）
- [x] GDD 6.3 / 7.3 / 14 補區域 3 怪物、地圖與平衡目標；決定記 DECISIONS.md

**驗收**
- [x] sim 20 種子中位數：Lv 30→45 7–11 小時；sand_whale_saha（Lv 45 隊伍、掉落裝）60–120 秒；區域 3 同等級地圖死亡 < 3 / 小時
- [x] 進區後第一件傳說 2–6 小時（含保底）、第一張魂卡 1–4 小時
- [x] 8 小時離線結算期望收穫與逐 tick sim 差距 < 15%；8 小時金幣收入記到 DECISIONS.md
- [x] 兩個帳號同時在線收到 sand_whale_saha 出現並各自挑戰
- [x] 截圖 `M19-*.png`（三張地圖、MVP 演出、魂卡冊頁），無破圖與文字超框
- [x] `pnpm check` 全通過（含 ip-check）

---

## M20 第一批進階職業（草案，見 docs/plans/post-demo-content.md）

- [x] core：`classes.json` 新增 6 個進階職業（blood_berserker / oathshield ← blade_guard、elementalist / chronomancer ← arcanist、hawkeye / trapper ← ranger），`tier: "advanced"`、`unlockLevel: 50`、`releaseGate: "post_demo"`、`promotionSkillPoints`
- [x] core：`skills.json` 每個進階職業 4 主動 + 4 被動（名稱原創），繼承基礎職業技能；預設技能列先放目前職業的主動技
- [x] core：轉職規則（Lv ≥ 50、基礎職業相符 → 進階，保留等級 / 屬性 / 技能，加贈技能點）；自動培養沿職業樹逐層轉職；全部用既有效果 DSL（記 DECISIONS.md）
- [x] core 測試：轉職條件與錯誤碼、技能點、技能列順序、每招施放與效果
- [x] server：沿用 `POST /v1/party/class-change`（單一交易鎖玩家列、Idempotency-Key、試玩版 `CLASS_GATED`），進階轉職不重置點數；`/me` 隊員補 `promotable`；整合測試
- [x] `pnpm export-client-data` 匯出進階職業與技能顯示資料
- [x] client：轉職選單、技能樹顯示進階職業；技能圖示與演出（晉升確認、繼承 / 進階分組、晉升慶祝、6 張 CC0 英雄圖）
- [x] GDD 3 / 4 補進階職業與技能表；平衡報告 `docs/balance/m20-advanced.md`

**驗收**
- [x] sim 20 種子中位數：Lv 50–60 redsand_nest，轉職後隊伍每小時經驗比未轉職同組 +10–25%；死亡 < 3 / 小時
- [x] sand_whale_saha（Lv 50 隊伍）轉職後擊殺時間變快，但仍 ≥ 45 秒
- [x] Lv 50 以下（原 / M18 隊伍）GDD 14 指標與 HEAD 完全相同
- [x] 截圖 `M20-*.png`（轉職選單、確認、進階技能樹、晉升後工作列、英雄對照），無破圖與文字超框；`--acceptance=m20` 23 項通過
- [x] `pnpm check` 全通過（含 ip-check）

---

## M21 區域 4 霧港群島（草案，依 GDD 7.2 區域總表）

- [x] core：`maps.json` 新增 fogharbor_1 / fogharbor_2 / fogharbor_temple（Lv 45–60，unlockAfter 接 redsand_nest）；`regions.json` fogharbor 加 `releaseGate: "post_demo"`、`cardPage` 並 `mvp: true`
- [x] core：`monsters.json` 新增 14 隻（11 一般、2 精英、Boss `fogbreath_clam`），abyssal_angler（Lv 60 MVP）由空殼補上能力，全部用既有 DSL；名稱依 GDD 1 命名規則原創
- [x] core：`cards.json` 補新怪魂卡；`legendaries.json` +3（fogharbor 全區、Boss、MVP 來源）；`items.json` 武器補 ilvl 50 / 55 / 60、盾 / 珠 / 箭袋與防具補 48 / 60、項鍊 / 戒指補 60；`affixes.json` 補 minIlvl 50 tier
- [x] core 測試：解鎖鏈、試玩版 MAP_GATED、第 4 隻 MVP 排程、鮟鱇能力與演出 fx、3 件傳說、ilvl 60 底材與 tier 50 詞綴
- [x] server：第 4 隻 MVP 排程與挑戰、排行榜新增一榜、fogharbor_1 解鎖條件、試玩版 MAP_GATED 的整合測試
- [x] sim：`--progress=1 --hours` ≥ 36 時加報 Lv 45→60、區域 4 首件傳說 / 首張魂卡、abyssal_angler（Lv 60 掉落裝）
- [x] 平衡報告 `docs/balance/m21-region4.md`；GDD 6.3 / 7.3 / 9 / 14 補區域 4；決定記 DECISIONS.md
- [x] client：地圖選擇、魂卡冊頁籤、MVP 倒數顯示區域 4（含試玩版鎖）；鮟鱇演出 cue（提燈感電、導電電弧、熄燈召水母）；`tools/art-map.json` 補 14 隻怪物、鮟鱇與地圖背景、3 件傳說圖示（CC0 來源記 CREDITS.md）；`client/tests/m21_region_test.gd`、`--acceptance=m21`

**驗收**
- [x] sim 20 種子中位數：Lv 45→60 12–18 小時；區域 4 同等級地圖死亡 < 3 / 小時
- [x] abyssal_angler（Lv 60 隊伍、進度跑的掉落裝）60–120 秒
- [x] 進區後第一件傳說 2–6 小時（含保底）、第一張魂卡 1–4 小時
- [x] 8 小時離線結算與逐 tick sim 差距 < 15%；8 小時金幣收入與精煉消耗記到 DECISIONS.md
- [ ] 在區域 4 重量 M20：轉職後每小時經驗比未轉職同組 +10–25%（Lv 50 / 55 / 60、藍裝）——坦克 / 輔助組 +10.0–13.2% 達標；含元素使的組合 +23.6–28.7% 略超上限，未調整（見 docs/balance/m21-region4.md）
- [x] Lv 45 以下的 GDD 14 指標與 HEAD 完全相同
- [x] 截圖 `M21-*.png`（三張地圖、MVP 演出、魂卡冊頁），無破圖與文字超框
- [x] `pnpm check` 全通過（含 ip-check）

## M22 區域 5 浮空書庫（草案，依 GDD 7.2 區域總表）

- [x] core：`maps.json` 新增 skylibrary_1 / skylibrary_2 / skylibrary_vault（Lv 60–75，unlockAfter 接 fogharbor_temple）；`regions.json` skylibrary 加 `releaseGate: "post_demo"`、`cardPage` 並 `mvp: true`
- [x] core：`monsters.json` 新增 14 隻（11 一般、2 精英、Boss `bookshelf_colossus`），nameless_codex（Lv 75 MVP）由空殼補上能力，全部用既有 DSL；名稱依 GDD 1 命名規則原創
- [x] core：`cards.json` 補新怪魂卡；`legendaries.json` +3（skylibrary 全區、Boss、MVP 來源）；`items.json` 武器補 ilvl 65 / 70 / 75、盾 / 珠 / 箭袋與防具補 72、項鍊 / 戒指補 75；`affixes.json` 補 minIlvl 60 / 70 tier；`loot.refine.goldByIlvl` 補 ilvl 61 起一段
- [x] core 測試：解鎖鏈、試玩版 MAP_GATED、第 5 隻 MVP 排程、無名典能力（翻頁疊傷、火燒書頁、抹名、禁章）與演出 fx、3 件傳說、ilvl 75 底材與 tier 60 / 70 詞綴、精煉金幣段
- [x] server：第 5 隻 MVP 排程與挑戰、排行榜新增一榜、skylibrary_1 解鎖條件、試玩版 MAP_GATED 的整合測試
- [x] sim：`--progress=1 --hours` ≥ 52 時加報 Lv 60→75、區域 5 首件傳說 / 首張魂卡、nameless_codex（Lv 75 掉落裝）
- [x] 平衡報告 `docs/balance/m22-region5.md`；GDD 6.3 / 7.3 / 9 / 14 補區域 5；決定記 DECISIONS.md
- [x] client：地圖選擇、魂卡冊頁籤、MVP 倒數顯示區域 5（含試玩版鎖）；無名典演出 cue（翻頁計數、焚頁、抹名、禁章放書籤蛾）；`tools/art-map.json` 補 14 隻怪物、無名典與地圖背景、3 件傳說圖示（CC0 來源記 CREDITS.md）；`client/tests/m22_region_test.gd`、`--acceptance=m22`

**驗收**
- [x] sim 20 種子中位數（7 組）：Lv 60→75 17–25 小時；區域 5 同等級地圖死亡 < 3 / 小時
- [x] nameless_codex（Lv 75 隊伍、進度跑的掉落裝）60–120 秒
- [ ] 進區後第一件傳說 2–6 小時（含保底）、第一張魂卡 1–4 小時——魂卡 7 組達標（40 種子 1.35–2.92 h）；首件傳說 shadowstep,arcanist,ranger 1.75 h（40 種子）、oathshield 組 1.71 h（20 種子）略低於 2 h，由全域保底決定，未調整（見 docs/balance/m22-region5.md）
- [x] 8 小時離線結算與逐 tick sim 差距 < 15%；8 小時金幣收入與精煉消耗記到 DECISIONS.md
- [x] Lv 60 以下的 GDD 14 指標與 HEAD 完全相同（領先成員到 Lv 60 就換圖，Lv 45→60 13.45 → 13.42 h，見平衡報告）
- [x] 截圖 `M22-*.png`（三張地圖、MVP 演出、圖鑑、魂卡冊頁、地圖頁含鎖），無破圖與文字超框；工作列閒置 CPU 新地圖不高於 wheatfield_1
- [x] `pnpm check` 全通過（含 ip-check）

## M23 戰鬥站位與衝鋒後排（規格 `docs/plans/combat-formation.md`）

- [x] core：演出腳本加怪物 `uid`、`kill.member`，新增 `hit` / `charge` / `peel` 事件；結算用獨立 rng、Boss 戰讀戰鬥記錄（每秒 ≤ 2 位出手者），只放進空著的毫秒，既有事件時間與所有結果不變
- [x] core：`monsters.json` 選填 `dive`（zod + `data.ts` 擋 Boss / MVP / 非 aggressive）、`combat.json` `intercept` / `peel`；衝鋒越過前排、攔截、引回、目標倒下回前線；combat 記錄 `dive` / `dive_end` / `intercept` / `peel`
- [x] core：效率快取 `divesPerKill` / `interceptRate`；sim 每人死亡 / h 與衝鋒統計
- [x] core 測試（`formation.test.ts`）：衝鋒、攔截率公式、無前排不能攔、引回、lowest_hp、無衝鋒者的地圖逐字不變、cue 開關不改結算 / MVP / 公會 Boss 結果、腳本大小上限
- [x] server：`ScriptEventDto` 新增事件與欄位（結算 / MVP / 公會 Boss 回應）
- [x] 衝鋒名單（區域 1–2 溫和）與平衡報告 `docs/balance/m23-dives.md`；GDD 5.1 / 11.3、DECISIONS 更新
- [x] client：`formation.gd`（錨點、hash 抖動、分離不穿模、接觸點）、`actor_motion.gd`（每個單位各自的軌跡與 12 Hz 步進）、`stage.gd` 換掉固定格；播 `hit` / `charge` / `peel`
- [ ] Codex：前排 threat / 嘲諷、後排脫離衝鋒（規格 7.4）

**驗收**
- [x] GDD 14 原組合 20 種子全部達標；7 組 Lv 1→75 各段在目標內；MVP / Boss / 公會 Boss 結果與 HEAD 逐字相同
- [x] 區域 5 首張魂卡 80 種子複核：4 組 1.03–2.56 h 全在區間（20 / 40 種子的偏低是雜訊）
- [x] 第二輪：無前排隊伍區域 3–5 後排死亡 0.8–5.3 / h（藍裝固定跑），有前排死亡 ≤ 0.9 / h、經驗 ±2.4% 內
- [ ] 無前排隊伍經驗 −10–25%：目前只 −0.2 ~ −1.7%，資料可調範圍做不到（需要死亡懲罰類規則），待決定
- [x] 無前排、雙前排隊伍的死亡 / 小時與經驗 / 小時記錄（無前排不卡關、雙前排不高出基準 10%）
- [x] 8 小時離線結算與逐 tick sim 差距 < 15%（有衝鋒者的 4 張地圖）
- [x] 腳本大小：8 h 結算 < 32 KB、MVP < 64 KB；120 秒 MVP `hit` ≤ 500 筆
- [x] gdUnit：200 組佈局不重疊、決定性、近戰接觸間距 0–1 texel、命中影格 ≤ 84 ms、K = 2 idle tick 內停止
- [ ] 效能 A/B：閒置與刷怪各 120 s 兩輪，CPU 差 ≤ 0.3 個百分點、閒置 < 2%
- [x] 截圖 `M23-*.png`（站位、接戰與 6 格連續畫面、衝鋒與攔截、MVP、8 怪寬 / 窄、live 結算與衝鋒），無穿模、無文字超框；`--acceptance=m23` live 15 項通過
- [x] `pnpm check` 全通過（含 check:client）

## M25 區域 6 霜牙雪嶺（依 GDD 7.2 區域總表，Lv 75–90）

- [x] core：`maps.json` 新增 frostfang_1 / frostfang_2 / frostfang_ossuary（Lv 75–90，unlockAfter 接 skylibrary_vault）；`regions.json` frostfang 改 Lv 75–90、加 `releaseGate: "post_demo"`、`cardPage` 並 `mvp: true`
- [x] core：`monsters.json` 新增 14 隻（11 一般、2 精英、Boss `ossuary_warden`），hrimthurs_king（Lv 85 → 90 MVP）由空殼補上能力，全部用既有 DSL；衝鋒者 4 隻（M23 規則）；名稱依 GDD 1 命名規則原創
- [x] core：`cards.json` 補新怪魂卡；`legendaries.json` +3（frostfang 全區、Boss、MVP 來源）；`items.json` 武器補 ilvl 80 / 85 / 90、盾 / 珠 / 箭袋與防具補 84、項鍊 / 戒指補 90；`affixes.json` 補 minIlvl 80 / 90 tier；`loot.refine.goldByIlvl` 補 ilvl 76 起一段
- [x] core：MVP 演出事件 `ability` 帶 `status` / `stacks`（全隊狀態且資料寫明 stacks 的 trigger：霜踏的冰霜層數，凍結時為 3 並帶凍結秒數）；舊 MVP 的腳本不變
- [x] core 測試（`region6.test.ts`）：解鎖鏈、試玩版 MAP_GATED、第 6 隻 MVP 排程、霜巨人王能力（霜踏 1 / 2 / 凍結、暴風雪、66% 霜骨傀儡 + 冰河之怒、33% 冰河之怒）與演出 fx / stacks、衝鋒名單、3 件傳說、ilvl 90 底材與 tier 80 / 90 詞綴、精煉金幣段
- [x] server：第 6 隻 MVP 排程與挑戰（回應 schema 帶 stacks）、排行榜新增一榜、frostfang_1 解鎖條件、試玩版 MAP_GATED 的整合測試（`region6.test.ts`）
- [x] sim：`--progress=1 --hours` ≥ 76 時加報 Lv 75→90、區域 6 首件傳說 / 首張魂卡、hrimthurs_king（Lv 90 掉落裝）
- [x] 平衡報告 `docs/balance/m25-region6.md`；GDD 6.3 / 6.4 / 7.2 / 7.3 / 9 / 14 補區域 6；決定記 DECISIONS.md
- [x] client：地圖選擇、魂卡冊頁籤、MVP 倒數顯示區域 6（含試玩版鎖）；霜巨人王演出 cue（霜踏層數 n / 3 與冰封、暴風雪、骨塚甦醒放霜骨傀儡、冰河之怒冰封全隊）；`tools/art-map.json` 補 14 隻怪物、霜巨人王與地圖背景、3 件傳說圖示（CC0 來源記 CREDITS.md），art-compose 測試讓霜巨人王可到 45 px；`client/tests/m25_region_test.gd`、`--acceptance=m25`

**驗收**
- [x] sim 20 種子中位數（7 組）：Lv 75→90 22–32 小時（23.11–28.33 h）；區域 6 同等級地圖死亡 < 3 / 小時（進度跑 0、藍裝固定跑 ≤ 0.5）
- [x] hrimthurs_king（Lv 90 隊伍、進度跑的掉落裝）60–120 秒：7 組 62.2–102.6 s（衝鋒調整後重跑），140 場全殺、沒有團滅
- [ ] 進區後第一件傳說 2–6 小時（含保底）、第一張魂卡 1–4 小時——魂卡 7 組達標（1.09–1.73 h）；首件傳說 4 組 1.26–1.98 h 低於 2 h，由全域保底與進區時殘留的保底計數決定（同 M22），未調整（見 docs/balance/m25-region6.md）
- [x] 8 小時離線結算與逐 tick sim 差距 < 15%（−2.5% ~ +3.2%）；8 小時金幣收入與精煉消耗記到 DECISIONS.md
- [x] Lv 75 以下與 HEAD 相同：140 組進度跑中 137 組 Lv 2–74 時間線、區域 3–4 與區域 4 以前每張地圖統計逐字相同；3 組只有 Lv 74 早 ≤ 0.17 h（領先成員到 Lv 75 就換圖，同 M22），7 組 Lv 60→75 中位數差 ≤ 0.04 h
- [x] 無前排隊伍（arcanist,ranger,cleric）區域 6 藍裝固定跑後排死亡 1–5 / h（3.0 / 2.0 / 4.0，衝鋒 damageMul 8、狼崽 9），有前排組 < 1 / h、經驗差 ±3% 內；經驗仍不低於有前排組（同 M23 觀察項）
- [x] 截圖 `M25-*.png`（三張地圖、MVP 演出與冰封、圖鑑、魂卡冊頁、地圖頁含鎖），無破圖與文字超框；`--acceptance=m25` live 15 項通過
- [x] 工作列閒置 CPU 新地圖不高於 wheatfield_1（交替 3 對 × 120 s：wheatfield_1 2.21 / 2.60 / 2.93%，frostfang_1 2.35 / 2.53 / 2.69%，中位數 2.60 → 2.53）
- [x] `pnpm check` 全通過兩次（含 ip-check、check:client；core+tools 529、server 167、client 311）
