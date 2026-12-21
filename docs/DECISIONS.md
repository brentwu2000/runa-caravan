# DECISIONS

GDD 沒寫清楚時所做的設計 / 技術決定。一行一條。

| 日期 | 決定 | 理由 |
| --- | --- | --- |
| 2026-12-21 | 引擎鎖定 Godot 4.7.2.stable.official（`godot --version`） | CLAUDE.md §1：開工時記錄版本，之後不隨意升版 |
| 2026-12-21 | 測試框架用 gdUnit4 v6.2.3（官方 GitHub release 原始碼 zipball） | 該版本修正了 Godot 4.7 相容問題，是 2026-11 最新版 |
| 2026-12-21 | 技術方向由 Tauri/TS 改為 Godot；舊骨架保留在 git tag `archive/tauri-m0` | 使用者決定；保留歷史以便參考 ip-check 等做法 |
| 2026-12-21 | lint 的「全域隨機」只抓前面不是 `.` 或識別字的 `randf(` 等呼叫；`.pick_random(` / `.shuffle(` 一律擋；`#` 註解內容不檢查 | 允許 `rng.randf()` 這種透過 Rng 物件的呼叫，避免註解誤報 |
| 2026-12-21 | ip_check 會先把 snake_case / camelCase 識別字拆開再比對，也比對檔名 | 資料 id 用 snake_case，純整字比對會漏掉 `xxx_red` 這類 id |
| 2026-12-21 | 工具共用邏輯放 `tools/ip_matcher.gd`、`tools/lint_rules.gd`、`tools/file_walk.gd`（class_name），由 gdUnit4 測試 | `-s` 腳本本身難以單元測試，抽出 RefCounted 類別才能測 |
| 2026-12-21 | `check.sh` 第一步先跑 `godot --headless --import` | 讓 class_name 全域類別在 `-s` 工具腳本中可用 |
| 2026-12-21 | `check` 新增 `tools/parse_check.gd`：逐一 `load()` 腳本並以 `can_instantiate()` 判定 | Godot 的 `--import` / `--check-only` 遇到解析或型別錯誤時仍回傳 0，否則未被測試載入的腳本錯誤會漏網 |
| 2026-12-21 | Rng 方法名用 `next_float()`（ROADMAP 寫 `float()`），另加 `float_range`、`weighted_index` | `float` 是 GDScript 內建型別名，不能當方法名 |
| 2026-12-21 | `weighted` 分布誤差以「百分點」計（\|觀測比例 − 期望比例\| < 0.01） | 相對誤差在 p=0.1、10 萬次下約 1σ，會讓測試結果取決於種子 |
| 2026-12-21 | 百分比數值一律存成小數（+2% → 0.02）；`stat` 效果計算為 `(base + Σadd) × (1 + Σmul)` | GDD 只寫「先加後乘」，乘法項以加總後的百分比套用最簡單 |
| 2026-12-21 | Effect 的 `value`、trigger 的 `chance`、action 的 `multiplier`/`value` 可填數字或 Scaling `{base, perLevel}`，值 = base + perLevel × (等級 − 1) | 被動技能「+2%/級」與 war_cry「20%（+2%/級）」需要隨等級成長 |
| 2026-12-21 | 主動技能自身 effects 中的 `trigger on: skillCast` 表示「施放此技能時」；`on: hit` 表示「此技能命中時」 | GDD 的 Effect DSL 沒有「施放時效果」，用既有 trigger 表達免得新增 kind |
| 2026-12-21 | 擴充 DSL：狀態加 `stun`、`mark`；Action 加 `shield`（arcane_shield）與 summon `count`；applyStatus 加 `durationSec`/`value`/`target`/`radius`；trigger 加 `everyN`、`threshold`（`on: hpBelow`）、`death`、`when {attackElement, targetStatus}`；damageVs filter 加 `status` 且各條件可填陣列 | 用來表達 GDD 技能、魂卡與怪物能力中既有的描述（暈眩、弱點標記、護盾、分裂、每擊殺 10 隻、地屬性攻擊、對束縛目標） |
| 2026-12-21 | 技能加 `chainTargets`（雷鏈 ×3）、`statusStacks`（毒箭 2 層）、`healThreshold`（治療施放條件，預設 0.6） | GDD 表格有此資訊但 4.1 型別沒有欄位 |
| 2026-12-21 | 技能 MP 消耗（GDD 未給）暫定 6–20 起、每級 +0.5–2 | 先給合理值，M3 用 sim 調整 |
| 2026-12-21 | 新增 `regions.json`（GDD 7.2）與 `drop_tables.json`（每個 tier 一張：tier_normal/elite/boss/mvp，含裝備、符文、材料、魂卡機率） | 地圖的 regionId 與怪物的 dropTableId 需要外鍵目標；GDD 沒定義 DropTable 形狀 |
| 2026-12-21 | `cards.json` 先建 40 張（30 隻 + 10 個 MVP 空殼）；GDD 列出的 10 張有效果，其餘 `effects: []`、`slot: any`，M5 補齊 | 怪物 cardId 外鍵需要卡片存在；卡片效果設計屬於 M5 |
| 2026-12-21 | 怪物能力：great_mochi 50% 血召喚 8 隻 `mini_mochi`、ancient_mossking 每 15 秒全隊束縛 2 秒、fern_sprite 每 5 秒替友軍回 5%、獨眼野豬隊長每 20 秒叫 2 隻野豬兵、毒傘菇命中 20% 上毒、孢子球死亡時毒爆、樹皮甲蟲防禦 +50%、蘑菇長老每 8 秒範圍上 2 層毒；summonId 暫不做外鍵檢查 | 把 GDD 外型描述中的行為轉成資料；召喚物定義屬於 M3 |
| 2026-12-21 | 金箔麻糬用 `variantOf {monsterIds, chance: 0.005}` 取代一般麻糬，不放進地圖 spawns；擊殺噴金幣以 economy goldFind +9（×10）表達 | 對應 GDD「0.5% 取代一般麻糬出現」 |
| 2026-12-21 | 地圖 spawns 權重、精英怪放進 spawns（精英波從 tier=elite 的項目抽）、elementBias 由 spawns 推導 | GDD 7.3 只給 boss/mvp，沒給生成表 |
| 2026-12-21 | 6.4 的 MVP 空殼加 `shell: true`，等級依所屬區域暫定 | 完整版才實作，先讓外鍵與命名到位 |
| 2026-12-21 | GameDb 載入後把所有記錄遞迴設為唯讀（`make_read_only`） | 「唯讀資料庫」；邏輯誤改資料時直接報錯 |
| 2026-12-21 | 精英波從地圖 spawns 中 tier=elite 的怪抽；地圖沒有精英怪時，從一般怪抽一隻並套用 elite 的 tierMult | wheatfield_1/2、mossgrove_1 沒有該等級的精英怪，GDD 6.3 只給每區 2 隻 |
| 2026-12-21 | 怪物以自身資料等級出現，地圖 spawns 只放等級與地圖區間相差 ≤ 4 的怪 | 避免低等怪混進高等圖（稽核發現 5 處偏離後調整） |
| 2026-12-21 | `hpRegenPct` = 每秒回復最大生命的比例；`mpRegen` = 每秒回復點數（GDD 2.2）；`physicalLifesteal` 只對物理傷害、`lifesteal` 對全部傷害 | mossling 卡「每秒 0.5% 最大生命」與 battle_thirst「物理傷害吸血」需要明確語意 |
| 2026-12-21 | glow_moth 卡用兩條 damageVs（undead、dark），同時符合時疊加為 +40% | DSL 的 filter 是 AND；目前只有完整版 MVP 空殼同時符合，M5 若需要再加 OR 條件 |
| 2026-12-21 | spore_puff 英文顯示名改為 "Puffball"（id 依 GDD 不變） | 避免英文名與參考作品的同名怪物撞名 |
| 2026-12-21 | data/*.json 是唯一來源，直接手改（M1 初版由一次性腳本產生，腳本不保留） | 符合 CLAUDE.md 規則 4「JSON 好 diff、好批次調整」 |
| 2026-12-21 | 存檔時 RNG `seed`/`state` 以字串存（M6 實作） | 64 位元整數經 JSON 會變 float，超過 2^53 失去精度 |
| 2026-12-21 | 新增起始職業 `recruit`（見習生，tier `starter`，各修正 1.0）；6 個基礎職業 `parentId: recruit`，轉職條件 = 目標 `parentId` 是目前職業、等級 ≥ `unlockLevel`、`enabled` | GDD「Lv 10 轉基礎職業」沒定義轉職前的狀態；用資料表達職業樹，進階 / 覺醒職業沿用同一規則 |
| 2026-12-21 | 等級、配點、經驗曲線、技能點、精煉加成、GDD 2.2 衍生公式係數全部放 `data/progression.json`（單一物件設定檔，`Schema.CONFIG_FILES`） | CLAUDE.md 規則 4：數值不寫死在邏輯裡；公式寫成「base + Σ係數×屬性 + lv係數×等級，再乘職業修正、套上限」，sim 調整時只改 JSON |
| 2026-12-21 | 屬性 = floor((5 + 配點 + Σadd) × (1 + Σmul))；衍生數值 = (公式 + Σadd) × (1 + Σmul) 後再套上限（aps 5、暴擊 0.75） | 屬性是整數；上限放最後才不會被乘法項突破 |
| 2026-12-21 | 門檻被動放 `data/attribute_passives.json`；先算屬性（含裝備）再判定門檻，門檻被動不得修改屬性（schema 擋） | 避免「屬性 → 被動 → 屬性」循環 |
| 2026-12-21 | 門檻被動表達方式：str 用新 stat `basicDoubleChance`；agi 用 `apsOverflowFlee`（每 1.0 溢出攻速給的閃避點數 = 10）；vit 用 stat 效果的新條件 `when.hpBelow`；int 用 `cooldownReduction`；dex 用新 stat `defIgnore`；luk 用 trigger on crit → extraLootRoll | 「1% 閃避」對應 GDD 5.2 命中公式中 1 點 flee = 1% 命中率；能用既有 DSL 的就不加新 kind |
| 2026-12-21 | 精煉：武器 atk/matk ×(1 + 精煉×0.04)；防具只有 def ×(1 + 精煉×0.03)，mdef 不受精煉影響 | 照 GDD 9.5 字面 |
| 2026-12-21 | 裝備在 M4 前暫以 `{atk, matk, def, mdef, refine, effects, cards}` 字典表示；詞綴假設已擲成 effects | M2 只需要能算數值；M4 定義物品時再收斂 |
| 2026-12-21 | `collect_effects` 只收被動技能的效果；主動技能自己的 effects（施放 / 命中時）由 M3 戰鬥在施放時處理；符文以 skillId → 符文記錄 列表放在 EffectSet.skill_runes | 主動技能效果不是常駐效果 |
| 2026-12-21 | 自動配點：每點給「目標比例 × 已配總點 − 已配點」最大的屬性，平手依 str/agi/vit/int/dex/luk 順序 | 決定性、不用 RNG，任何時刻都接近目標比例 |
| 2026-12-21 | 技能點 = max(0, 等級 − 1) 點（Lv 2 起每級 1）；轉職前的點數保留到轉職後使用；技能可學範圍 = 目前職業與其祖先職業 | GDD 2.4 |
| 2026-12-21 | 洗點（`reset_attributes` / `reset_skills`）只做歸還點數，每日免費與 `1000 × lv` 金幣收費由呼叫端（M6 營地）處理 | 經濟系統還沒做 |
| 2026-12-21 | MVP 技能資料沒有前置條件（GDD 4.3 未列），`requires` 檢查以測試用資料夾驗證 | 不自行發明技能樹 |
| 2026-12-21 | 戰鬥（M3）取角色效果要用 `Stats.compute()["effects"]`（含門檻被動），不能只用 `Effects.collect_effects()`；agi 溢出閃避加在 flee 的乘法項之後 | 門檻被動要先算屬性才知道；溢出閃避是固定換算，不受 flee% 加成 |
