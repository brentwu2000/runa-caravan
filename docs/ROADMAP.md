# ROADMAP — 試玩版（Steam 新品節 Demo）

依序完成。每個里程碑的「驗收」全部打勾才能進下一個。
試玩版範圍：3 職業、區域 1–2（7 張地圖）、30 種怪、2 隻 MVP、稀有度到傳說、精煉到 +10、魂卡、拾取過濾器、離線收益、三種視窗模式。

---

## M0 專案骨架

- [x] 確認 Godot 版本（`godot --version`），記到 DECISIONS.md
- [x] 建立 `project.godot`；依 CLAUDE.md 第 2 節建立目錄
- [x] 專案設定：GDScript 警告 `untyped_declaration`、`unsafe_property_access`、`unsafe_method_access`、`unsafe_call_argument` 設為 error；2D 像素對齊；預設紋理過濾 Nearest
- [x] 安裝對應版本的 gdUnit4 到 `addons/`，寫一個範例測試能跑過
- [x] `tools/lint.gd`：掃 `scripts/` `tools/`（排除 `scripts/core/rng.gd` 與 lint 本身）
    - 全域隨機呼叫：`randf(` `randi(` `randi_range(` `randf_range(` `randomize(` `.pick_random(` `.shuffle(`
    - `scripts/core/` 內出現 `extends Node`、`get_tree`、`Input.`、`DisplayServer.`、`OS.`、`Engine.`、`await`
- [x] `tools/ip_check.gd`：讀 `tools/ip_blocklist.txt`（英文詞整字比對、中文詞子字串比對，不分大小寫），掃 `scripts/` `scenes/` `data/` `tools/` `art/manifest.json`（排除黑名單本身），也檢查檔名；命中即列出檔案與行號並 `quit(1)`
- [x] `tools/check.sh` 與 `tools/check.ps1`：依序跑測試、validate、lint、ip_check，任一失敗就以非零碼結束
- [x] `docs/DECISIONS.md` 建立表格

**驗收**
- [x] `tools/check` 全通過
- [x] 在 `scripts/` 放一個含黑名單字詞的暫存檔，ip_check 失敗；在 `scripts/core/` 放一行 `randf()`，lint 失敗；刪掉後都通過

---

## M1 核心資料層

- [x] `scripts/core/rng.gd`：包裝 `RandomNumberGenerator`，提供 `float()`（實作名 `next_float()`，見 DECISIONS） `int_range(a,b) pick(arr) weighted(items) chance(p)`，以及 `get_state()/set_state()` 供存檔
- [x] `scripts/data/schema.gd`：GDD 中所有資料形狀的驗證函式（Element、Race、Effect、Skill、ClassDef、Monster、MapDef、ItemBase、AffixDef、LegendaryDef、CardDef、RuneDef、DropTable）；整數欄位轉 int；錯誤訊息包含檔名與 JSON 路徑
- [x] `scripts/data/db.gd`：載入全部 JSON，提供 `get_monster(id)` 等唯讀查詢
- [x] 建立 JSON：`classes.json`（6 職業，3 個 enabled）、`skills.json`（GDD 4.3 共 24 個）、`runes.json`（10 個）、`monsters.json`（GDD 6.3 共 30 隻 + 6.4 空殼）、`maps.json`（GDD 7.3 共 7 張）
- [x] `tools/validate.gd`：驗證全部 JSON 並檢查外鍵（地圖引用的怪物、怪物的 cardId、技能的 classId 都存在）

**驗收**
- [x] validate 通過；故意刪一隻被引用的怪物時，會報出是哪張地圖引用了它
- [x] rng 測試：同種子產生相同序列；存取 state 後續序列一致；`weighted` 10 萬次抽樣分布誤差 < 1%

---

## M2 角色數值與效果系統

- [x] `stats.gd`：依 GDD 2.2 計算衍生數值，含門檻被動
- [x] `effects.gd`：`collect_effects(character)` 攤平裝備、魂卡、符文、被動、buff 的效果；stat 先 add 後 mul
- [x] 升級、配點、自動配點、轉職（Lv 10）
- [x] 技能點分配與前置條件檢查

**驗收**
- [x] 每個衍生公式至少一個手算對照的單元測試
- [x] 同時有 add 與 mul 的 stat，計算順序正確的測試

---

## M3 戰鬥模擬（無畫面）

- [ ] `combat.gd`：`step()` 前進一個 tick（10 tick/s）；波次生成、仇恨分配（前排 70%）、自動施放、普攻、冷卻、MP
- [ ] 傷害公式（GDD 5.2）、元素相剋、命中
- [ ] 元素狀態與 6 種連鎖反應（GDD 5.4）
- [ ] 技能符文 10 種、`exclusiveWith` 檢查
- [ ] 事件：core 內用自己的事件佇列（陣列）記錄 `hit crit kill struck tick skill_cast reaction death`，trigger 類效果在同一 tick 處理；畫面層每幀讀取並清空佇列來播特效（不要在 core 用 signal 綁 Node）
- [ ] 死亡、復活、全滅退圖、卡關原因判定（GDD 5.5）
- [ ] `tools/sim.gd`：參數 `--party --map --hours --seed --level --gear=white|blue|yellow --seeds=N`，輸出 JSON 到 `user://sim/` 並在終端印摘要表

**驗收**
- [ ] 同種子同參數跑兩次，輸出完全相同
- [ ] 每種連鎖反應各一個測試，確認觸發條件與狀態消耗
- [ ] headless 模擬 1 小時遊戲時間在一般筆電上 < 10 秒
- [ ] `sim --map=wheatfield_1 --hours=1` 有合理輸出（擊殺數 > 0、無 NaN / INF）

---

## M4 掉落與裝備

- [ ] `data/items.json`：三職業武器底材與通用防具，ilvl 1–30 共至少 40 件底材
- [ ] `data/affixes.json`：至少 30 條（GDD 9.3）
- [ ] `data/legendaries.json`：GDD 9.4 的 12 件
- [ ] `loot.gd`：GDD 9.2 完整流程，含魔法尋找、tier、傳說來源篩選、保底
- [ ] 未鑑定狀態與鑑定
- [ ] `refine.gd`：精煉 +1 到 +10、守護石、帳號綁定旗標
- [ ] 重鑄、打孔
- [ ] 拾取過濾器（GDD 9.7）含預設規則
- [ ] 一鍵比較（複製目前戰鬥狀態，以固定種子跑 30 秒）

**驗收**
- [ ] 100 萬次稀有度抽樣分布與權重誤差 < 2%
- [ ] 保底測試：3000 次無傳說後，下一件史詩必定升為傳說
- [ ] 傳說只從其 `sources` 指定的地圖或怪物掉落
- [ ] 精煉 10 萬次，各等級成功率誤差 < 1%；+10 失敗會降級，有守護石不降

---

## M5 魂卡與收集冊

- [ ] `data/cards.json`：30 張，全部用 Effect DSL
- [ ] 魂卡掉落、插卡、欄位限制、金魂卡合成
- [ ] 收集冊登錄與區域頁完成獎勵

**驗收**
- [ ] 插卡後 `collect_effects` 包含卡片效果的測試
- [ ] 插上裝備的卡仍計入收集冊

---

## M6 存檔與離線收益

- [ ] `save.gd`：序列化成 Dictionary → JSON；`schemaVersion` 與 `save_migrations.gd`；寫 `.tmp` 後 `DirAccess.rename` 原子替換；保留 3 份備份；含 RNG state
- [ ] 存檔路徑由呼叫端（app 層）傳入，core 不直接碰 `user://`，方便測試用暫存資料夾
- [ ] `offline.gd`：GDD 11.1 的統計結算（二項 / 卜瓦松），12 小時上限
- [ ] 線上最近 10 分鐘擊殺速率追蹤

**驗收**
- [ ] 存檔 → 讀檔 → 繼續模擬，與不中斷的模擬結果一致（同種子）
- [ ] 離線 8 小時的期望收穫，與 sim 實跑 8 小時的差距 < 15%（20 種子中位數）
- [ ] 損壞的存檔會回退到最新的有效備份

---

## M7 佔位美術與戰鬥畫面

- [ ] `tools/gen_placeholder_art.gd`：用 `Image` 依 `shape`、`palette`、`size` 畫像素 sprite sheet（2 幀待機、2 幀攻擊、1 幀受擊），角色 32×32；輸出到 `art/generated/` 並寫 `art/manifest.json`
- [ ] `scripts/app/game.gd`（autoload）：在 `_physics_process` 以 10 Hz 驅動 core 的 `step()`（`physics_ticks_per_second` 不要改，用累加器）
- [ ] `scenes/strip/battle_strip.tscn`：背景色帶、小隊、怪物（AnimatedSprite2D）、傷害數字、元素狀態圖示、連鎖反應文字、掉寶光柱（依稀有度顏色，GPUParticles2D 或 CPUParticles2D）、地圖進度條、MVP 倒數
- [ ] 畫面在兩個 tick 間做位置插值；畫面節點只讀 core 狀態與事件佇列，不寫入

**驗收**
- [ ] 截圖 `docs/screenshots/M7.png`
- [ ] 在 wheatfield_1 跑 10 分鐘，30 FPS 上限下平均 > 28 FPS（用 `Performance.get_monitor(Performance.TIME_FPS)` 記錄）

---

## M8 視窗模式與系統整合

- [ ] 專案設定：`display/window/per_pixel_transparency/allowed = true`、視窗透明、無邊框、置頂；根 viewport 背景透明
- [ ] `scripts/app/window_manager.gd`（autoload）切換三種模式
- [ ] strip：用 `DisplayServer.screen_get_usable_rect()` 貼齊工作區底部；用 `DisplayServer.window_set_mouse_passthrough(polygon)` 讓只有右端把手區域接收滑鼠，其他區域穿透
- [ ] mini：320×180，可拖曳（自行處理拖曳）、透明度 30–100%（調整根節點 modulate 或背景 alpha）、穿透開關
- [ ] panel：獨立 `Window`（主 viewport 設 `gui_embed_subwindows = false`），一般有邊框視窗；關閉時回到前一模式
- [ ] 系統匣：Godot 4.3+ 的 `StatusIndicator` 節點（先查你版本的文件確認可用；不可用就記到 DECISIONS.md 並以 strip 上的選單按鈕替代）
- [ ] 三種事件的工作列閃燈（`DisplayServer.window_request_attention()` 或 strip 自身閃爍）
- [ ] `OS.low_processor_usage_mode` 與 `Engine.max_fps` 30 / 5 切換；偵測視窗被遮蔽或非焦點時降頻，模擬照跑
- [ ] Windows 為主要目標，macOS strip 改貼在 Dock 上方

**驗收**
- [ ] Windows 11 上 strip 不擋住工作列；穿透區可正常點到下面的桌面圖示；把手可點
- [ ] 閒置 strip 模式 CPU < 2%、記憶體 < 200 MB（工作管理員量 5 分鐘，記到 DECISIONS.md）
- [ ] 截圖 `docs/screenshots/M8-strip.png`、`M8-mini.png`
- [ ] 以上需使用者實機確認，Claude Code 列出確認步驟請使用者回報

---

## M9 管理面板

- [ ] 背包（含比較、鑑定、分解、過濾器編輯）：用 `GridContainer` + 自訂 slot 控制項，tooltip 顯示詞綴
- [ ] 裝備欄（10 格）與角色屬性頁、配點
- [ ] 技能樹與自動施放欄位排序、符文插拔（拖放用 Control 的 `_get_drag_data` / `_drop_data`）
- [ ] 魂卡冊與插卡介面
- [ ] 精煉介面（成功時的閃光與 `Sfx.play("refine_success")` 呼叫）
- [ ] 地圖選擇、MVP 自動前往開關、卡關原因提示
- [ ] 離線結算「旅團日誌」
- [ ] 一套共用 `Theme` 資源（像素風、旅行手帳感），所有面板套用

**驗收**
- [ ] 從新存檔開始，只用面板操作可以完成：轉職、配點、裝備、插符文、插卡、精煉一次、換地圖
- [ ] 每個面板頁截圖存到 `docs/screenshots/M9-*.png`

---

## M10 平衡與試玩版打包

- [ ] 用 sim 對照 GDD 第 14 節所有指標，20 種子中位數全部落在區間內
- [ ] 調整紀錄寫進 DECISIONS.md
- [ ] 新手引導：首次開啟的 5 步提示（工作列條是什麼、開面板、轉職、裝備、魂卡）
- [ ] 下載對應版本的官方匯出範本，建立 Windows 匯出預設（`export_presets.cfg`），用 `godot --headless --export-release "Windows Desktop" build/rune-caravan.exe` 匯出
- [ ] 最後一次 `tools/check`

**驗收**
- [ ] 匯出的 exe 在乾淨的 Windows 上能直接執行，從開始到打敗 great_mochi 的流程可完成
- [ ] 產出 `docs/DEMO_REPORT.md`：sim 指標表、已知問題、效能數據、匯出檔大小

---

## 之後（不在試玩版範圍，先別做）

剩下 3 個基礎職業與全部進階職業、區域 3–8、轉生、寵物、營地、公會、交易所、賽季、伺服器驗證、難度分級、神話與遠古稀有度、GodotSteam 整合（成就、雲端存檔）。
