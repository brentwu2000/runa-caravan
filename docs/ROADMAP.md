# ROADMAP — 試玩版（Steam 新品節 Demo）

依序完成。每個里程碑的「驗收」全部打勾才能進下一個。
試玩版範圍：3 職業、區域 1–2（7 張地圖）、30 種怪、2 隻 MVP、稀有度到傳說、精煉到 +10、魂卡、拾取過濾器、離線收益、三種視窗模式。

---

## M0 專案骨架

- [ ] Tauri 2 + Vite + TypeScript strict + React + PixiJS 專案建立，`npm run dev` 能開出空白視窗（待驗：本機尚未安裝 Rust）
- [x] Vitest、ESLint（含 `no-restricted-properties` 禁止 `Math.random`）、Prettier 設定
- [x] 依 CLAUDE.md 第 2 節建立目錄
- [x] `scripts/ip-check.ts`：讀 `scripts/ip-blocklist.txt`（英文詞整字比對、中文詞子字串比對），不分大小寫掃描 `src/`、`src-tauri/src/`、`assets/`、`scripts/`（排除黑名單本身與 CLAUDE.md / docs），命中即 exit 1 並列出檔案與行號
- [x] `package.json` 加入第 3 節所有指令（`sim` 先放 stub）
- [x] `docs/DECISIONS.md` 建立空白表格

**驗收**
- [x] `npm run test && npm run typecheck && npm run lint && npm run ip-check` 全通過
- [x] 在 src 放一個含黑名單字詞的暫存檔，`ip-check` 會失敗；刪掉後通過

---

## M1 核心資料層

- [ ] `src/core/rng.ts`：mulberry32，可序列化狀態，提供 `float() int(a,b) pick(arr) weighted(items) chance(p)`
- [ ] `src/data/schemas.ts`：GDD 中所有型別的 zod schema（Element、Race、Effect、Skill、ClassDef、Monster、MapDef、ItemBase、AffixDef、LegendaryDef、CardDef、RuneDef、DropTable）
- [ ] 建立 JSON：`classes.json`（6 職業，3 個 enabled）、`skills.json`（GDD 4.3 共 24 個）、`runes.json`（10 個）、`monsters.json`（GDD 6.3 共 30 隻 + 6.4 空殼）、`maps.json`（GDD 7.3 共 7 張）
- [ ] `npm run validate`：載入並驗證全部 JSON，檢查外鍵（地圖引用的怪物、怪物的 cardId、技能的 classId 都存在）

**驗收**
- [ ] `validate` 通過；故意刪一隻被引用的怪物時會報出哪張地圖引用了它
- [ ] rng 測試：同種子產生相同序列；`weighted` 10 萬次抽樣分布誤差 < 1%

---

## M2 角色數值與效果系統

- [ ] `stats.ts`：依 GDD 2.2 計算衍生數值，含門檻被動
- [ ] `effects.ts`：`collectEffects(character)` 攤平裝備、魂卡、符文、被動、buff 的效果；stat 先 add 後 mul
- [ ] 升級、配點、自動配點、轉職（Lv 10）
- [ ] 技能點分配與前置條件檢查

**驗收**
- [ ] 每個衍生公式至少一個手算對照的單元測試
- [ ] 同時有 add 與 mul 的 stat 計算順序正確的測試

---

## M3 戰鬥模擬（無畫面）

- [ ] `combat.ts`：10 tick/s 固定步長；波次生成、仇恨分配（前排 70%）、自動施放、普攻、冷卻、MP
- [ ] 傷害公式（GDD 5.2）、元素相剋、命中
- [ ] 元素狀態與 6 種連鎖反應（GDD 5.4）
- [ ] 技能符文 10 種、`exclusiveWith` 檢查
- [ ] 事件匯流排：`hit crit kill struck tick skillCast reaction death`，trigger 類效果掛在上面
- [ ] 死亡、復活、全滅退圖、卡關原因判定（GDD 5.5）
- [ ] `scripts/sim.ts` 實作：參數 `--party --map --hours --seed --level --gear=white|blue|yellow`，輸出 JSON + 摘要表

**驗收**
- [ ] 同種子同參數跑兩次，輸出完全相同
- [ ] 每種連鎖反應各一個測試，確認觸發條件與狀態消耗
- [ ] 1 小時模擬在一般筆電上 < 5 秒跑完
- [ ] `npm run sim -- --map=wheatfield_1 --hours=1` 有合理輸出（擊殺數 > 0、無 NaN）

---

## M4 掉落與裝備

- [ ] `items.json`：三職業武器底材與通用防具，ilvl 1–30 共至少 40 件底材
- [ ] `affixes.json`：至少 30 條（GDD 9.3）
- [ ] `legendaries.json`：GDD 9.4 的 12 件
- [ ] `loot.ts`：GDD 9.2 完整流程，含魔法尋找、tier、傳說來源篩選、保底
- [ ] 未鑑定狀態與鑑定
- [ ] 精煉 +1 到 +10、守護石、帳號綁定旗標
- [ ] 重鑄、打孔
- [ ] 拾取過濾器（GDD 9.7）含預設規則
- [ ] 一鍵比較（30 秒快速模擬）

**驗收**
- [ ] 100 萬次稀有度抽樣的分布與權重誤差 < 2%
- [ ] 保底測試：模擬 3000 次無傳說後，下一件史詩必定升為傳說
- [ ] 傳說只從其 `sources` 指定的地圖或怪物掉落
- [ ] 精煉 10 萬次各等級成功率誤差 < 1%；+10 失敗會降級、有守護石不降

---

## M5 魂卡與收集冊

- [ ] `cards.json`：30 張，全部用 Effect DSL
- [ ] 魂卡掉落、插卡、欄位限制、金魂卡合成
- [ ] 收集冊登錄與區域頁完成獎勵

**驗收**
- [ ] 插卡後 `collectEffects` 包含卡片效果的測試
- [ ] 插上裝備的卡仍計入收集冊

---

## M6 存檔與離線收益

- [ ] `save.ts`：zod 驗證、`schemaVersion`、遷移框架、原子寫入、3 份備份、RNG 狀態
- [ ] `offline.ts`：GDD 11.1 的統計結算（二項 / 卜瓦松），12 小時上限
- [ ] 線上最近 10 分鐘擊殺速率追蹤

**驗收**
- [ ] 存檔 → 讀檔 → 繼續模擬，與不中斷的模擬結果一致（同種子）
- [ ] 離線 8 小時的期望收穫與實際 sim 8 小時的差距 < 15%（取 20 種子中位數）
- [ ] 損壞的存檔會回退到最新的有效備份

---

## M7 佔位美術與工作列畫面

- [ ] `src/placeholder-art/`：依 `shape`、`palette`、`size` 產生像素 sprite（含 2 幀待機、2 幀攻擊、1 幀受擊），角色 32×32
- [ ] `assets/manifest.json` 以 id 對應 sprite
- [ ] Pixi strip 場景：背景色帶、小隊、怪物、傷害數字、元素狀態圖示、連鎖反應文字、掉寶光柱（依稀有度顏色）、地圖進度條、MVP 倒數
- [ ] 模擬與渲染分離，渲染做插值

**驗收**
- [ ] 截圖 `docs/screenshots/M7.png`
- [ ] 在 wheatfield_1 跑 10 分鐘，畫面無明顯掉幀（30 FPS 模式下平均 > 28）

---

## M8 視窗模式與系統整合

- [ ] strip：透明、無邊框、置頂、點擊穿透、貼在工作區底部；右端把手可互動
- [ ] mini：320×180，可拖曳、透明度調整、點擊穿透開關
- [ ] panel：一般視窗
- [ ] 系統匣選單（切換模式、暫停、開面板、離開）
- [ ] 三種事件的工作列閃燈
- [ ] 全螢幕偵測 → 5 FPS 並隱藏 strip
- [ ] FPS 上限 30 / 5 切換

**驗收**
- [ ] Windows 11 上 strip 不擋住工作列，點擊穿透時可以正常點到下面的桌面圖示
- [ ] 閒置 strip 模式 CPU < 2%、記憶體 < 200 MB（用工作管理員量 5 分鐘，記到 DECISIONS.md）
- [ ] 截圖 `docs/screenshots/M8-strip.png`、`M8-mini.png`

---

## M9 管理面板

- [ ] 背包（含比較、鑑定、分解、過濾器編輯）
- [ ] 裝備欄（10 格）與角色屬性頁、配點
- [ ] 技能樹與自動施放欄位排序、符文插拔
- [ ] 魂卡冊與插卡介面
- [ ] 精煉介面（成功時的閃光與「叮」的音效介面呼叫）
- [ ] 地圖選擇、MVP 自動前往開關、卡關原因提示
- [ ] 離線結算「旅團日誌」

**驗收**
- [ ] 從新存檔開始，只用面板操作可以完成：轉職、配點、裝備、插符文、插卡、精煉一次、換地圖
- [ ] 每個面板頁截圖存到 `docs/screenshots/M9-*.png`

---

## M10 平衡與試玩版打包

- [ ] 用 sim 對照 GDD 第 14 節所有指標，20 種子中位數全部落在區間內
- [ ] 調整紀錄寫進 DECISIONS.md
- [ ] 新手引導：首次開啟的 5 步提示（工作列條是什麼、開面板、轉職、裝備、魂卡）
- [ ] Windows 安裝檔建置
- [ ] `npm run ip-check` 最後一次全掃

**驗收**
- [ ] 從安裝到打敗 great_mochi 的完整流程可在一般電腦上跑完
- [ ] 產出 `docs/DEMO_REPORT.md`：sim 指標表、已知問題、效能數據

---

## 之後（不在試玩版範圍，先別做）

剩下 3 個基礎職業與全部進階職業、區域 3–8、轉生、寵物、營地、公會、交易所、賽季、伺服器驗證、難度分級、神話與遠古稀有度。
