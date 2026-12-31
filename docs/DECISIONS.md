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
| 2026-12-22 | 戰鬥常數全放 `data/combat.json`（第二個設定檔）：場地、波次、仇恨、傷害、相剋表、狀態、連鎖反應、死亡 / 卡關、MVP 重生、怪物公式係數與 tierMult、自動施放 | CLAUDE.md 規則 4；GDD 6.2 的係數也搬進資料，sim 調整只改 JSON |
| 2026-12-22 | 一維戰場：怪物走到「隊伍前線（最大 partyX）+ 自身射程」停下，不會穿過前線；近戰隊員從前線量射程、遠程隊員從自己位置量；怪物攻擊對象依仇恨（前排 70%）抽選 | 初版以個人位置量距離，後排近戰（Lv 1–9 見習生）打不到怪；工作列畫面上本來就是怪物擠在前線 |
| 2026-12-22 | GDD 沒給的怪物數值：命中 = 80 + 2×等級、攻速 1.0、移動速度 2.5 格/秒、近戰射程 1.5、遠程怪 6、遠程隊員 10；普攻元素 = 怪物元素，但附加狀態機率 0 | 先給合理值，平衡里程碑再用 sim 調整 |
| 2026-12-22 | 場上沒有怪物時（波次間隔）隊伍每秒回 10% HP / MP | GDD 沒有脫戰回復；不回復時傷害逐波累積，sim 顯示每小時死 24 次 |
| 2026-12-22 | 每次行動（普攻或技能）都佔一次攻擊間隔（1 / aps）；技能依技能欄順序檢查冷卻、MP、目標，都不行才普攻；冷卻縮減上限 60% | GDD 4.2 只寫判斷順序；共用行動間隔最簡單 |
| 2026-12-22 | 精英波：依地圖 `eliteRate` 機率出現，含 1 隻精英 +（波大小 − 1）隻一般怪；每波大小 = clamp(density ± 1, 3, 6) | GDD 5.1「每 10 波 1 波精英」與 7.1 `eliteRate` 重複，以資料欄位為準 |
| 2026-12-22 | 地圖 `progressToBoss` 隻一般 / 精英擊殺後出 Boss（沒有 bossId 的地圖只歸零進度）；有 mvpId 的地圖依 60–180 分鐘計時出 MVP；Boss / MVP 戰超過 120 秒算卡關 `low_damage` | GDD 5.5、6.5、7.1 |
| 2026-12-22 | 全滅原因優先序：`burst_death`（有隊員在滿血後 2 秒內死亡）> `resist_gap`（最近 30 秒受到的傷害 60% 以上來自同一個非 none 元素）> `low_damage`（其他情況） | GDD 5.5 未定義優先序與統計區間 |
| 2026-12-22 | 全滅時退回 `unlockAfter` 地圖（沒有就留在原地圖）、全員滿血復活；sim 關閉退圖以持續量測指定地圖 | GDD 5.5；sim 的目的是測單一地圖 |
| 2026-12-22 | 連鎖反應的額外傷害 = 本次（已減防的）傷害 × 倍率，直接扣血，不再判定命中 / 防禦 / 暴擊，也不會再觸發反應；反應先判定（shatter 才能強制暴擊），結算後才附加新元素的狀態 | 避免遞迴；GDD 的反應數值都是「本次傷害 ×」 |
| 2026-12-22 | 狀態：burn / poison 的威力 = 施加者當下 atk 或 matk，DoT 不吃防禦但吃元素相剋；freeze 疊到 3 層凍結 1 秒並歸零層數（狀態保留可當 shatter 材料）；bind 與 stun 都讓目標無法行動與移動（bind 預設 1 秒，資料給 durationSec 時用資料） | GDD 5.4「定身」；隊伍本來就不移動，若只禁移動，ancient_mossking 的束縛對隊伍沒有效果 |
| 2026-12-22 | 符文：split 固定 3 發，先分給最近的不同目標，怪不夠時多的發數打主目標；delay 在 2 秒後對同一目標補一擊；trigger 的技能不再自動施放，被擊中時 20% 施放（仍需冷卻與 MP）；echo 立刻免費再施放一次（不會連鎖 echo）；leech 依本技能傷害回血 | GDD 4.4 未說明細節 |
| 2026-12-22 | 擊殺獎勵：每位隊員（含陣亡中）各得全額經驗 ×(1 + 自身 xpGain)；金幣 = 3×等級×tier×[0.8, 1.2] × (1 + 全隊 goldFind 總和 + 怪物自身 goldFind)；召喚物不給獎勵（`summonRewards: false`） | GDD 未定義經驗分配；避免召喚物刷經驗 |
| 2026-12-22 | 新增怪物 `mini_mochi`（great_mochi 召喚物）與其空白魂卡，`summonId` 改為外鍵檢查 | 召喚需要資料；M1 暫不檢查的項目補上 |
| 2026-12-22 | 魔法暴擊率 = critChance + magicCrit；物理吸血 = lifesteal + physicalLifesteal | magicCrit / physicalLifesteal 是 M1 為技能新增的 stat |
| 2026-12-22 | sim 裝備用 `tools/sim_gear.json` 的 white / blue / yellow 預設，隨等級縮放、每分鐘檢查升級後重配；掉落與魂卡數在 M4 之前輸出 0 並註明 | 正式物品在 M4；sim 預設不是遊戲數值，放 tools/ |
| 2026-12-22 | 事件佇列是 `Combat.events` 陣列，`drain_events()` 取出並清空；trigger 在事件發生當下同步處理（同一 tick），遞迴深度上限 2 | ROADMAP M3 |
| 2026-12-22 | 秒殺判定（burst_death）記在各隊員身上、復活時清除；召喚物的擊殺不計入擊殺數與 Boss 進度（另計 summonKills）；DoT 也吃 shock / mark 的受傷加成；hpBelow 觸發在血量回到門檻以上後重新可觸發；未取出的事件超過 4096 筆時丟掉最舊的 | M3 獨立驗證發現的問題 |
| 2026-12-22 | 掉落、物品、精煉、過濾器常數放 `data/loot.json`（第三個設定檔）；精煉的 atk/def 加成係數仍在 progression.json | 規則 4；Stats 已經從 progression 讀精煉係數 |
| 2026-12-22 | 底材 49 件：三職業武器各 7 階（ilvl 1/5/10/15/20/25/30）、副手 3 種 × 3 階、5 種防具 × 3 階、項鍊 / 戒指各 2 階；底材數值固定，不隨 ilvl 再縮放 | ROADMAP「ilvl 1–30 至少 40 件」 |
| 2026-12-22 | 隨機底材：在 minIlvl ≤ ilvl 中優先挑 minIlvl ≥ ilvl − 10 的底材（`baseIlvlWindow`），都沒有才放寬 | GDD「minIlvl ≤ ilvl 隨機」會讓高等怪大量掉 Lv 1 底材 |
| 2026-12-22 | 詞綴 41 條、每條 3 階（minIlvl 1 / 10 / 20），取 ilvl 可用的最高階；max ≥ 2 的詞綴擲整數，其餘取到 0.001；百分比一律存小數 | GDD 9.3 |
| 2026-12-22 | 稀有度抽樣驗收：樣本期望數 ≥ 1 萬的稀有度（普通 / 魔法 / 稀有）相對誤差 < 2%；史詩與傳說期望只有約 1,500 / 175 次，改用 4σ 界線 | 100 萬次下傳說的統計誤差本身就約 7.6%，2% 不可能穩定達成 |
| 2026-12-22 | 保底：每次擊殺 +1，任何傳說掉落歸零；計數 ≥ 3000 時下一件史詩升為傳說（該地點沒有傳說來源時不升級、計數保留）；mythic / ancient 在 MVP 權重為 0（`enabled: false`） | GDD 9.2；不能違反「傳說只從 sources 掉落」 |
| 2026-12-22 | MVP 保底「至少 1 件史詩以上」：6 件都低於史詩時把最後一件重擲為史詩；精英替身（一般怪升精英）用 tier_elite 掉落表 | GDD 9.2 |
| 2026-12-22 | 掉落流程也擲魂卡（`cardChance × (1 + cardFind)`）、符文、精煉礦；魂卡收集冊與插卡在 M5 | sim 需要「第一張魂卡」時間 |
| 2026-12-22 | 史詩以上掉落時未鑑定（詞綴在掉落當下就擲好，只是隱藏），鑑定費 50 × ilvl；未鑑定不能重鑄 | 擲骰集中在掉落時，保持可重現 |
| 2026-12-22 | 精煉：成功率表索引為目標等級；+1–4 必成；+5–+9 失敗維持；目標 +10 起失敗降 1 級，守護石防止降級；鍛冶屋每級 +1%、上限 +5%；成功到 +7 以上設帳號綁定；MVP 上限 +10 | GDD 9.5 |
| 2026-12-22 | 重鑄：第一次重鑄的那條詞綴被鎖定，之後只能重擲那條；新詞綴不會與其他詞綴同 group。打孔：史詩以上，最多 3 孔。費用（魂晶 / 鑽石鑿）只回傳由呼叫端扣 | GDD 9.6；貨幣系統在營地（M6） |
| 2026-12-22 | 拾取過濾器每次撿取都套用（第一條符合者生效，沒有符合就保留）；預設「有孔保留」→「稀有以下分解」；背包滿時分解背包中最低稀有度（新物品更低就分解新物品）；分解給 salvageOre[稀有度] 礦、賣出給 sellGoldPerIlvl[稀有度] × ilvl 金幣 | GDD 9.7 沒寫分解 / 售價 |
| 2026-12-22 | 一鍵比較：複製整隊（Character.clone），同種子各跑 30 秒（換裝前 / 後），回報全隊 DPS 與承傷的變化百分比 | GDD 9.6 |
| 2026-12-22 | 傳說特效的 DSL 擴充：stat `critVsLowHp`（最後一眼）、`echoChance`（回音鈴）、`reactionEcho`（雙火花）；economy `variantFind`（金粉袋，變種出現率 ×(1+Σ)）；damageVs filter 加 `damageType`（萬年年輪）；buff 加 `id` / `maxStacks` 與新 action `removeBuff`（風車之心）；threat 影響怪物選目標權重（稻草人的帽子） | 能用 DSL 表達才能資料驅動 |
| 2026-12-22 | 風車之心解讀為「每秒 +1 層、每層攻速 +1.5%、最多 10 層（+15%）、被擊中清空」 | GDD 一句話同時寫 +15% 與疊層，取「滿層 +15%」 |
| 2026-12-22 | 隊伍方召喚物（麻糬王冠）放在 `Combat.allies`：會攻擊、不被怪物鎖定、不算死亡、全滅時清除 | 不影響仇恨與卡關判定 |
| 2026-12-22 | 死亡 / 擊殺 trigger 在清除死者狀態前觸發 | 霜花需要判斷「冰凍的敵人死亡」 |
| 2026-12-22 | 裝備每個欄位的 atk/matk/def/mdef 都計入（副手珠子 matk、箭袋 atk、盾 def），精煉：武器乘 atk/matk、其他欄位乘 def | M2 的暫定做法只看武器攻擊與防具防禦 |
| 2026-12-22 | 幸運 100 的「額外掉寶」= 以一般權重擲 1 件裝備（不套 tier 倍率、不加保底、不擲符文 / 魂卡 / 礦，召喚物不觸發）；傳說的 ilvl 至少是其底材的 minIlvl；霜花改用新事件 `enemyDeath`（任何敵人死亡時對隊員觸發）；抓根手套加 `when.attackKind: skill` 只限技能；種族詞綴補 demon / construct / spirit；地圖切換時清除隊伍召喚物；掉落佇列超過 maxDropsQueued（512）時丟最舊的 | M4 獨立驗證發現的問題 |
| 2026-12-22 | 物品 uid 與保底計數目前存在每場 Combat 的 Loot 物件，M6 存檔時要改成存檔層級的計數 | 避免讀檔後 uid 重複、保底歸零 |
| 2026-12-22 | 魂卡：29 張一般 / 精英 / 王的卡補上效果（加上 GDD 表的 10 張，共 31 張有效果）；後期區域 10 隻 MVP 是 shell 佔位怪，卡片效果留到那些區域實作時再補 | ROADMAP「30 張，全部用 Effect DSL」 |
| 2026-12-22 | 卡片欄位對應放 `loot.json` 的 `cards.slotMap`：armor→body、accessory→amulet / ring / belt、any→全部欄位 | GDD 只寫「武器卡、防具卡、飾品卡」 |
| 2026-12-22 | 插卡需要已鑑定的裝備與空孔；插上的卡存成 `{id, gold}`；抽魂鉗 `extract` 把卡退回背包、裝備由呼叫端銷毀 | GDD 10 |
| 2026-12-22 | 金魂卡：3 張同名合成 1 張，效果中所有 `value` / `multiplier`（含 Scaling 的 base / perLevel）×1.5，trigger 的 `chance` ×1.5 但上限 1，`everyN`、持續時間不變 | GDD「效果 ×1.5」 |
| 2026-12-22 | 收集冊：`CardBook.registered` 首次取得即登錄、永不移除（插上、合成、抽取都不影響）；區域頁內容 = 該區所有地圖的出怪、王、MVP、變種、召喚物的卡（`regions.json` 的 `cardPage`，wheatfield 16 張、mossgrove 15 張）；完成頁的加成放 `Character.bonus_effects`，由擁有者（遊戲層 / sim）設定 | 收集冊是帳號層級，不放在角色存檔 |
| 2026-12-22 | 區域頁加成：wheatfield 全隊經驗 +5%（GDD 範例）、mossgrove 最大生命 +5% | GDD 只給了一個範例 |
| 2026-12-22 | 卡片掉落演出（金光、翻面、MVP 卡自動截圖）屬於畫面層，留到 M7 / M8 | 核心只發出 drops 事件 |
| 2026-12-22 | 金魂卡只放大正值，負面代價（如鏽石磨卡攻速 −3%）維持原值；Combat 有 card_book 時，新登錄的卡完成區域頁就立即把加成套到隊伍 | M5 驗證回饋 |
| 2026-12-22 | 已知限制（之後處理）：中毒跳傷不套用 `dmg_poison` / `res_poison`（只影響毒屬性直擊）；螢光蛾卡對同時是 undead 又是 dark 的目標會疊成 +40%；抽魂鉗道具待營地商店（M6 以後）加入 | 記錄以免遺忘 |

---

## 2026-12-22 線上化轉向（新 ROADMAP M0–M13）

以上 M0–M5 的 Godot / GDScript 紀錄保留作為參考：遊戲規則與數值的解讀（稀有度、保底、精煉、魂卡、戰鬥公式等）在移植到 TypeScript 時沿用，除非新 GDD / ARCHITECTURE 另有規定。GDScript 實作封存在 tag `archive/godot-m5`，移植時以 `git show archive/godot-m5:<path>` 讀取並對照。

| 日期 | 決定 | 理由 |
| --- | --- | --- |
| 2026-12-22 | 改為個人線上遊戲：規則在 `packages/core`（TypeScript），伺服器 `apps/server`（Fastify / Prisma / Postgres / Redis），Godot 只做 `client/` 演出；新文件取代 docs/GDD.md、docs/ROADMAP.md、CLAUDE.md，新增 docs/ARCHITECTURE.md | 使用者決定；公會 Boss、PVP、交易所需要伺服器權威 |
| 2026-12-22 | 版本：Node v26.7.0、pnpm 10.18.2、Godot 4.7.2.stable、TypeScript 6.0.3（7.x 不被 typescript-eslint 8.77 支援，peer 要求 < 6.1）、ESLint 10、Vitest 5、Prettier 3、tsx 4 | CLAUDE.md 第 1 節要求記錄版本 |
| 2026-12-22 | `data/*.json` 原樣搬到 `packages/core/data/`；M1 寫 zod schema 時再對齊新 GDD 的欄位 | 數值與 GDD 相同，不重打 |
| 2026-12-22 | 客戶端 lint：`client/scripts/net/` 與 `client/scripts/ui/` 禁止任何隨機（全域 randf 等、`pick_random`、`shuffle`、`RandomNumberGenerator`）；`scripts/render/` 可用於純演出 | CLAUDE.md 客戶端規則 |
| 2026-12-22 | ESLint：全專案禁 `Math.random` 與 `*.randomInt`；core 另禁 `Date.now`、`new Date()`、`performance.now`、計時器，以及 fs / net / http / child_process 等 I/O 模組與 pg / ioredis / redis / fastify / prisma | CLAUDE.md 規則 3、4 |
| 2026-12-22 | `pnpm check` = typecheck → lint → test → validate → ip-check → check:client（Godot import、client lint、gdUnit4）；M0 的 validate 只檢查 JSON 能解析，M1 換成 zod + 外鍵 | ROADMAP M0 |
| 2026-12-22 | 這台機器沒有安裝 Docker：`docker-compose.yml` 已寫好（Postgres 17、Redis 7、另建 `rune_test` 資料庫），但尚未實際啟動；M6 伺服器整合測試前需要安裝 Docker Desktop 或 OrbStack | 環境限制 |
| 2026-12-22 | `rng.ts`：標準 mulberry32（seed 1 → 2693262067, 11749833, 2265367787），state 是單一 uint32、可 JSON 序列化；`chance(p)` 在 p ≤ 0 或 ≥ 1 時不消耗亂數；`weightedIndex` 負權重視為 0、全部非正回 −1；API：`float floatRange int pick weightedIndex weighted chance getState setState nextUint32` | ROADMAP M1 |
| 2026-12-22 | 「weighted 10 萬次誤差 < 1%」解讀為各項機率的絕對誤差 < 1 個百分點；相對 1% 對 5% 權重在 10 萬次下的統計誤差（約 1.4%）本身就超過 | 統計上可達成的標準 |
| 2026-12-22 | zod schema 由舊 `schema.gd` 移植：物件一律 `.strict()`（拒絕未知欄位）、整數欄位 `int()`、Effect DSL 依 `kind` 判別；錯誤格式 `<file>: [<index>] <id>.<path>: <訊息>`，外鍵錯誤 `<file>: <id>.<path> -> unknown <kind> '<x>' (<kind> '<id>')`；`GameData` 依種類為唯讀 Map 並 deep freeze | ROADMAP M1 |
| 2026-12-22 | core 的 `parseGameData` 只吃已解析的 JSON（純函式，不讀檔）；讀檔在 `tools/validate.ts`、伺服器啟動時做；core 測試用 JSON import 載資料 | CLAUDE.md 規則 3 |
| 2026-12-22 | 客戶端資料以「白名單欄位」匯出到 `client/data/`（名稱、說明、元素、外型、等級等顯示資料），掉率、權重、效果數值、公式、出怪表、物品基礎數值都不匯出；設定檔只匯出稀有度 id 順序；`client/data/` 不進版控，`check:client` 每次重新產生 | ROADMAP M1、CLAUDE.md 規則 1、5 |
| 2026-12-22 | M1 驗證後補強：trigger `chance` 限 0–1；`modifySkill` 需要 skillId 或 tag 且 patch 不可空；所有效果內的 `summonId` / `modifySkill.skillId` 都做外鍵檢查；怪物只能指向自己的卡；地圖不可出 shell 怪、出怪權重不可全 0；技能不可以自己為前置；預設過濾器的 classId 要存在；`monsters.artNote`（美術方向說明）不匯出到客戶端 | 驗證回饋 |
| 2026-12-22 | 沿用舊資料欄位：魂卡用單數 `slot`（GDD 10 寫 `slots`，但每張卡只有一種欄位）；trigger 的 aoe 傷害要求 `radius`（GDD 8 標為選填，但沒有半徑無法模擬）；`loot.materialId` 暫不檢查，材料物品表在 M4 建立時再加外鍵 | 保持與舊實作一致、之後好改 |
| 2026-12-22 | M2（TS）：`Character` 是純 JSON 物件＋純函式（伺服器存 Postgres）；錯誤回傳 `null` 或錯誤碼；`ItemInstance` 沒有自帶 atk/matk/def/mdef 時改用底材（`baseId`）數值；魂卡一律存 `{id, gold?}`；金卡的 Scaling（base / perLevel）也只放大正值；檔名照 CLAUDE.md §6 用 camelCase（`effectSet.ts`） | M2 移植 |
| 2026-12-22 | 屬性取整加 1e-9 防浮點誤差（100 × 1.15 = 115）；屬性與衍生數值最低為 0；`addXp` 忽略 NaN / 無限大並把小數無條件捨去；缺欄位的 `allocated` 視為 0；`when.hpBelow` 為嚴格小於 | M2 驗證回饋 |
| 2026-12-22 | M3（TS）：戰鬥引擎由 `archive/godot-m5` 移植；MVP 不再由戰鬥計時生成（GDD 6.5 全服事件），改由呼叫端 `spawnBoss(id, timeoutSec?)`；掉落留 `hooks.onKill` / `onExtraLootRoll` 給 M4；trigger 巢狀 action 最多 2 層（舊版實際沒限制）；trigger 冷卻 key 用效果 JSON；怪物 buff 會同步更新 effects | M3 移植 |
| 2026-12-22 | Efficiency：`canClear` = 無全滅、無 low_damage 卡關、擊殺 > 0，且地圖的王打得死；`stuckReason` 取最後一次；`xpPerMin` 為每位隊員、`goldPerMin` 為全隊；精英替身的擊殺記在原怪 id；`computedAt` 由呼叫端傳入 | GDD 11.1 |
| 2026-12-22 | 6000 tick 內沒走到王時，另跑一場「只有王」的戰鬥（種子 hash(loadoutHash + mapId + "#boss")）：打得死就把「progressToBoss 隻小怪 + 1 隻王」當成循環折算進每分鐘數值，打不死則 canClear = false | 驗證發現苔林深處（150 隻才出王）的王從不進結算 |
| 2026-12-22 | loadoutHash：FNV-1a 64-bit（16 位 hex），只含職業、等級、配點、技能（等級 > 0）、符文、裝備 baseId / atk / matk / def / mdef / refine / effects / cards、bonusEffects；不含 xp、uid、sockets、角色 buff（戰鬥不讀且會倒數）；物件 key 順序、效果與卡片順序不影響；隊員順序與符文順序會影響（位置、元素轉換）；效率種子 = FNV-1a 32(loadoutHash + mapId) | ARCHITECTURE 效率快取 |
| 2026-12-22 | 效率計算實測 6000 tick 中位數 4–7.5 ms（目標 < 50 ms）；core 測試允許 `performance.now` 計時（只限 test 目錄，亂數與 I/O 禁令不變） | ROADMAP M3 |
| 2026-12-22 | 已知待辦：效率快取 key 之後要加上遊戲資料版本（資料改版時舊快取失效），M6 伺服器實作快取時處理 | 驗證回饋 |
| 2026-12-22 | M4（TS）：掉落、物品、精煉、魂卡、過濾器、一鍵比較都是純函式，回傳新物品不改輸入；core 不產生物品 id（uuid 由伺服器 inventory service 寫入時指定）；保底計數與收集冊是明確的輸入 / 輸出；錯誤碼大寫蛇形 | CLAUDE.md 規則 1、6 |
| 2026-12-22 | 帳號綁定：鑑定後的史詩以上（`loot.json` `bindOnIdentifyFrom: "epic"`）、精煉成功到 +7 以上、插卡，三者任一即綁定 | ROADMAP M4 |
| 2026-12-22 | 收集冊資料形狀 `{cardId: {count, gold}}`，紀錄存在即已登錄、永不刪除；M6 的 card_collection 表需要 gold 欄位 | 對應 ARCHITECTURE 資料表 |
| 2026-12-22 | 精煉、重鑄、打孔、插卡的花費只回傳、由呼叫端扣；一鍵比較的兩次模擬關閉經驗與自動配點，且裝備欄位必須相符；過濾器的 `classId` 條件含轉職鏈（進階職業可用基礎職業的裝備） | 驗證回饋 |
| 2026-12-22 | MVP 的「至少 1 件史詩」強制品也算「下一件史詩」，保底滿時升為傳說 | GDD 9.2 第 6 步；驗證發現漏掉 |
| 2026-12-22 | sim 6 小時的史詩比 Godot 版少（約 2 件 vs 8 件）：舊版戰鬥內每 60–180 分鐘自動生成 MVP（6 小時 4 隻），每隻保證史詩；新版 MVP 是全服事件、不在掛機戰鬥中出現。去掉 MVP 後新版期望值（含保底升級）約 1.9 件史詩、1.0 件傳說，與實測相符 | 獨立驗證以 Monte Carlo 確認 |
| 2026-12-22 | M5：新增 `data/online.json`（settle / mvp / guildBoss 數值）；公會 Boss 暫用 hollow_warden 數值、地圖 mossgrove_hollow，HP = 5,000,000 × 公會等級（夾在 maxGuildLevel 3），強化版 ×2；每 tick 補滿血、累計傷害 | GDD 15.3 |
| 2026-12-22 | 結算：dt = now − lastSettledAt，夾在 [0, 12 h]，超過捨棄；每種怪 × 階級擊殺 ~ Poisson（平均 < 10 反函數法、≥ 10 PTRS，皆精確）；經驗與金幣依擊殺數套戰鬥同一公式（含每人 xpGain、收集冊加成），不用效率的 xpPerMin / goldPerMin；升級預設不自動配點（`autoBuild` 選項） | GDD 11.2 |
| 2026-12-22 | 擊殺 > 20,000：普通 / 魔法裝用二項分布（n·p < 30 精確、否則常態近似）；稀有以上逐件產生並放在隨機擊殺序號上依序處理，保底保持精確；大量普通 / 魔法裝只看稀有度就能判定過濾結果時直接計數，規則涉及欄位、職業、詞綴時才實際產生物品 | GDD 11.2；驗證以 150 種子比對逐隻擲骰一致 |
| 2026-12-22 | `canClear=false`：沿 `unlockAfter` 往回找第一張可清的地圖，玩家 mapId 也移過去（同 GDD 5.5 退圖）；整條都不能清時該段時間沒有收穫、mapId 不變、`lastSettledAt` 仍推進 | GDD 11.1「改用上一張地圖」 |
| 2026-12-22 | 效率的每種怪擊殺比例改由地圖資料計算（波數抖動、精英格或精英替身、變種替換與 variantFind），10 分鐘模擬只量「一般怪每分鐘總擊殺」與王；新增 `killsPerMinByTier`、`extraLootRollsPerMin` | 取樣會讓 0.5% 的金麻糬變種造成金幣 +40–75% 誤差；改後 8 h 比對五張地圖皆在 ±4.5% 內 |
| 2026-12-22 | 演出腳本：視窗內擊殺數 ~ Binomial(K, W/dt)、上限 120，取結算序列最後幾隻，所以每種怪不超過摘要；dt ≤ 30 秒時全列；大量結算時腳本只顯示稀有以上掉落；`itemId` 暫填 legendaryId 或 baseId（物品還沒有 uuid），擴充 action / member / level / hpPct 欄位與 death、bossHp 事件 | GDD 11.3 |
| 2026-12-22 | MVP 挑戰：上限 180 秒，團滅即失敗且無掉落；「最高傷害」只算打在 MVP 本體的傷害（`damage`）；全服首殺 / 最高傷害的額外掉落由伺服器在 M10 決定 | GDD 6.5 |
| 2026-12-22 | 已知平衡問題（M13 處理）：great_mochi 對 Lv15 藍 / 黃裝隊伍常在約 50 秒團滅，GDD 目標是 60–120 秒擊殺；`totals.damageDealt` 不計來源為 null 的傷害（MVP 的 totalDamage 可能小於 damage） | 驗證回饋 |
| 2026-12-22 | 本機資料庫改用 Homebrew：postgresql@17（17.12）與 redis 以 `brew services` 執行，角色 `rune` / 資料庫 `rune`、`rune_test`；`docker-compose.yml` 保留給部署與其他機器 | 這台機器沒有 Docker，使用者選擇 Homebrew |
| 2026-12-22 | M6 版本：fastify 5.12.10、Prisma 7.10.1（adapter-pg）、pg 8.23.1、ioredis 6.2.0、jose 6.3.1；中介層放 `apps/server/src/middleware/`；vitest 分 unit / server 兩個專案，`pnpm test:server` 每次重建 rune_test schema、清空測試 Redis，並串進 `pnpm check` | M6 |
| 2026-12-22 | 新帳號設定放 `online.json` 的 `account`：3 名見習生、起始地圖、每人一把普通 sword_1（空手打不過 wheatfield_1）；玩家 RNG 種子 = fnv1a32(accountId)；autoBuild 預設開啟 | M6 |
| 2026-12-22 | 地圖解鎖：前一張已開放且隊伍最高等級 ≥ 該圖 levelRange 下限；換地圖必須在上次結算後 60 秒內（否則 409 SETTLE_REQUIRED），避免整段時間追溯套用新地圖；dt > 120 秒視為離線結算 | 防止追溯換圖 |
| 2026-12-22 | 交易安全：只有 `db/tx.ts` 產生鎖住 players 列（FOR UPDATE）的 `LockedTx`，`services/inventory.ts` 只接受它並在執行時確認持鎖；物品銷毀直接刪列、item_audit 存 snapshot 且不設外鍵；未鑑定物品不回傳詞綴與效果 | CLAUDE.md 規則 6 |
| 2026-12-22 | Idempotency-Key：先寫 pending 再處理，回應在同一交易寫入；重送回放並帶 `idempotent-replayed` 標頭；同 key 並行等待前一個完成；同 key 不同內容回 422；429 / 5xx 不保存；無內容與 `{}` 視為同一請求；`/auth/*` 不需要；refresh token 重用時撤銷該帳號全部 refresh token | ARCHITECTURE |
| 2026-12-22 | 有效簽章但 sub 不是 uuid 或帳號不存在 → 401（不再 500）；`TRUST_PROXY_HOPS`（預設 0）設定反向代理層數，部署在代理後面時要設，否則以 IP 計的頻率限制會全體共用；效率快取 key `eff:<hash>:<map>:<dataVersion>`、TTL 24 h，換裝後第一次觸發起 3 秒合併重算 | M6 驗證回饋 |
| 2026-12-22 | 留給 M7：見習生不在 sword_1 的 classIds（換裝 API 的 usableBy 要處理）、演出腳本 itemId 對應實際 uuid、過期 idempotency key 清除排程、efficiency_cache 資料表 | M6 範圍外 |
| 2026-12-22 | M7：所有改變戰力配置的操作（換裝、配點、技能 / 符文、轉職、換地圖、對已裝備物品的精煉 / 重鑄 / 插卡）都必須在上次結算後 60 秒內（`assertRecentlySettled`），否則 409 SETTLE_REQUIRED；過濾器只影響保留什麼，不受此限 | 防止新配置追溯套用到之前的掛機時間 |
| 2026-12-22 | 洗點（GDD 2.4）：每帳號每天一次免費（屬性或技能），以 Asia/Taipei 換日，之後 1000 × 等級金幣；數值在 `progression.respec` | GDD 2.4 |
| 2026-12-22 | 見習生（無 usableBy 的起始職業）可裝備其職業 `weaponTypes` / `offhandTypes` 允許的武器；符文為擁有制不消耗，同一符文全隊最多裝擁有數量；精煉、重鑄、插卡需已鑑定；鐵匠等級在營地出現前為 0 | M7 |
| 2026-12-22 | 材料暫存於 `players.materials`，id 沿用資料檔的成本鍵（`soulCrystal`、`diamondChisel`、`identifyScroll`、`guardStone`，違反 snake_case 命名，之後統一改名）；目前遊戲內沒有取得管道，商店或掉落來源待補 | 待後續里程碑 |
| 2026-12-22 | 守護石只在目標等級 ≥ `downgradeFrom`（會降級）時要求持有並在失敗時消耗；更低等級帶 guard 旗標視同不用 | M7 驗證回饋 |
| 2026-12-22 | 過濾規則上限 32 條；一鍵比較只比較背包內已鑑定物品，seed = fnv1a32(loadoutHash + 物品 uuid)，唯讀、每 3 秒一次；演出腳本的保留掉落附 `itemUid`；過期 Idempotency key 每日清除（Redis 鎖確保只有一台執行） | M7 |
| 2026-12-22 | 全流程測試（flow.test.ts）的史詩劍與魂卡由測試 fixture 經 `inventory.ts`（鎖定交易、寫 item_audit）發放，其餘資源（等級、金幣、礦）全部來自 API 結算；原因是魂卡與史詩掉率低、帳號 id 隨機無法保證掉落。驗收「只用 API」視為：流程中所有操作都經 API | 驗收偏離紀錄 |
| 2026-12-22 | M8 美術：`pnpm gen-art`（tools/gen-placeholder-art.ts）以 core Rng + fnv1a32(id) 純程式產生 PNG，輸出位元組固定；PNG 放 `client/art/generated/`（gitignore），`client/art/manifest.json` 進版控；check:client 先跑 gen-art | CLAUDE.md 規則 2 |
| 2026-12-22 | 客戶端改用 gl_compatibility 渲染器（透明視窗、記憶體較低）；依 `screen_get_scale` 設 content_scale_factor，Retina 上 strip 仍為 96 pt；系統匣用 Godot 4.7 `StatusIndicator`，strip 選單按鈕提供同樣功能 | M8 |
| 2026-12-22 | 連線：每次寫入新 UUID Idempotency-Key，網路失敗與 TOKEN_EXPIRED 重送沿用同一把；轉動後的 refresh token 立即寫回 `user://session.cfg`（否則下次啟動會觸發「token 重用」撤銷）；429 依 Retry-After 等待；伺服器尚無 WS，`ws.gd` 為最小版本、`ws_enabled=false` | M8 驗證回饋 |
| 2026-12-22 | 演出佇列：新腳本接在上一段結束之後；積壓 > 45 秒丟棄舊的；「暫停」只停演出並降到 5 FPS，結算照常；反應名稱暫寫在 `stage.gd`（之後由 export-client-data 匯出）；傷害數字為演出用假值 | M8 |
| 2026-12-22 | 效能（macOS M3 實測）：播放演出中 CPU 2–10%、RSS 165–188 MB；Godot 4.7 無 API 偵測 Windows「其他程式全螢幕」，需原生 hook，暫未做；Windows 11 實機數據待使用者確認後補記 | 待使用者實測 |
| 2026-12-22 | M9 面板：所有操作成功後才寫入本地快取，失敗時依快取整頁重畫（暫配點、過濾器草稿、拖曳中的符文都回到伺服器狀態）；錯誤碼對應中文訊息表由 `client-error-codes.test.ts` 檢查涵蓋所有伺服器錯誤碼；SETTLE_REQUIRED 先結算再用新 key 重送一次 | ROADMAP M9 |
| 2026-12-22 | 未分配屬性 / 技能點與卡關原因（`canClear`、`stuckReason`）由伺服器提供；音效 `Sfx` 以程式合成方波，不使用音檔 | CLAUDE.md 規則 1、2 |
| 2026-12-22 | 自動施放順序存在 `characters.auto_cast`，`[]` 表示預設（資料順序）；只接受已學會的本職業主動技能、不可重複、不超過 `combat.autoCast.maxSkills`；非空時才算入 loadoutHash（既有 hash 不變），受 60 秒結算門檻限制；洗技能點會清除；設定後新學的技能不會自動加入 | M9 驗證回饋 |
| 2026-12-22 | `players.mvp_auto_go` 預設 false（GDD「打開時」），以 `POST /v1/idle/mvp-auto` 設定，屬偏好、不需先結算；實際自動報名在 M10 | M9 驗證回饋 |
| 2026-12-22 | 一鍵比較只算被比較隊員自己的 DPS 與承傷（召喚物算主人），對象是訓練假人（地圖王，無王用最高等怪，每 tick 回滿血、站前排近戰距離）；前值為 0 時變化回 null，客戶端顯示「無法比較」。已知限制：假人不死，擊殺觸發效果（含兩個召喚來源）比較結果為 +0% | 原本量全隊總傷害會被出怪速度卡住而永遠 +0.0% |
| 2026-12-22 | M9 驗收用的史詩劍、魂卡、符文與掛機時間來自只限開發的 `apps/server/dev/grant.ts`（`pnpm --filter @rune/server dev:grant`，正式環境拒絕執行，經 inventory.ts、鎖定交易、audit `dev_grant`），比照 M7 fixture | 驗收紀錄 |
| 2026-12-22 | `check:client` 掃描 Godot `--import` 輸出，有 SCRIPT ERROR / Parse Error 等就失敗 | Godot 遇到 GDScript parse error 仍回 exit 0，原本的檢查漏抓 |
| 2026-12-22 | M10 套件：@fastify/websocket 11.3.8、ws 8.23.4；WS `/v1/ws?access_token=`（或 Bearer 標頭），訊息 `{type,data}`，伺服器每 30 秒 ping；跨伺服器廣播走 Redis pub/sub；請求日誌會把 token / secret / key 類 query 值改成 `[redacted]` | ARCHITECTURE |
| 2026-12-22 | MVP 排程：每 10 秒一輪、Redis 鎖只一台執行；間隔 60–180 分鐘由 core Rng（種子 fnv1a32("mvp:<map>:<from>")）決定；每張地圖只有一個開放事件（部分唯一索引）；自動前往在出現時由排程器執行，`mvp_attempts`（事件＋玩家）在玩家列鎖內檢查，手動不會重複；挑戰需已解鎖該地圖；只給金幣與掉落、不給經驗；掉落經過過濾器與滿包規則 | GDD 6 |
| 2026-12-22 | 首殺用 `UPDATE … WHERE first_kill_account_id IS NULL`；鎖順序固定為「玩家列 → 事件列（FOR KEY SHARE）」，窗口關閉以 FOR UPDATE 鎖事件列，等進行中挑戰提交後才算最高傷害；最高傷害依傷害、秒數、時間排序（擊殺者傷害都等於 MVP 血量，實際上比最快擊殺）；額外掉落只發一次；公告發在系統頻道 | M10 驗證回饋 |
| 2026-12-22 | 排行榜：Redis sorted set，週榜以 Asia/Taipei ISO 週為 key、換週即重置、舊週 5 週後過期；同值依達成時間排序 | GDD 15.2 |
| 2026-12-22 | 聊天：敏感字表放 `online.json` 的 `chat.blocklist`（GDD 寫 `chat_blocklist.txt`，改用資料檔以便 zod 驗證；目前只有佔位詞，上線前要換正式清單）；NFKC + 小寫只用於比對，遮蔽對回原文字元，輸出不比輸入長；移除控制與格式字元（保留 emoji 內的 ZWJ / 變體選擇符），清完為空回 CHAT_TEXT_INVALID；長度檢查在過濾之後 | M10 驗證回饋 |
| 2026-12-22 | 檢舉需達 `chat.reportMinLevel`（10）才計入（CHAT_REPORT_LEVEL_TOO_LOW），不同檢舉人達門檻自動禁言；管理員解除禁言會推 `chat.muted {until:null}`；公會頻道回 GUILD_REQUIRED 直到 M11；管理路由需 `ADMIN_TOKEN`（未設定則不存在，SHA-256 + timingSafeEqual 比對） | M10 |
| 2026-12-22 | 客戶端：WS 重連等待 1/2/5/10 秒、每次用當下 access token，只有 WS 斷不算離線；MVP 倒數用伺服器時間 + 本機單調時鐘；挑戰或 state.invalidate 後重抓 `/me`；自動前往腳本只在收到 mvp.result 後播一次；聊天與公告一律純文字 Label；`--session=` 讓同機跑兩個客戶端 | M10 |
| 2026-12-22 | 資料庫連線強制 `TimeZone=UTC`：@prisma/adapter-pg 7.10.1 假設連線時區為 UTC，連線時區為 Asia/Taipei 時寫入的 timestamptz 早 8 小時；修正前寫進 dev 資料庫的時間沒有改寫（只影響本機開發資料，必要時重建 dev DB） | M10 驗證發現的既有問題 |
| 2026-12-22 | M11 公會：公會幣存 `players.materials.guildCoin`；捐獻也接受金幣（GDD 只寫公會幣，避免新公會無法升級）；升級與科技由幹部以上花資金；踢人、升降職、轉讓限會長，轉讓後原會長變成員；最後一人退出＝軟解散（`disbanded_at`），名稱釋出、當週照常結算；名稱以 NFKC + 小寫的 `name_key` 判斷唯一（2–10 字、套用聊天黑名單）；funds / contribution 為 BIGINT | GDD 15.3 |
| 2026-12-22 | 鎖順序：players 列（多人時依帳號 id 遞增）→ guilds 列 → guild_boss_weeks 列；成員資格只在當事人 players 列與 guild 列都鎖住時變動 | CLAUDE.md 規則 6 |
| 2026-12-22 | 公會加成不追溯：核准、踢人、退出、解散前在同一交易先結算該玩家（10 秒內剛結算則略過），並推 `state.invalidate {reason:'guild.membership'}` 讓客戶端重抓 `/me`；科技等級依 `guild_tech_upgrades` 的達成時間，以結算期起點計算（也比對加入時間），新等級從下一個結算期生效（最多晚一個結算期，換取不必一次鎖 30 名成員） | 驗證：入會再結算原可多 +6.1% 經驗、+13% 金幣 |
| 2026-12-22 | 公會 Boss：每人每日 3 次（以帳號計，換公會不重置），Asia/Taipei 午夜重置；同公會挑戰排在週列鎖上依序執行，血量池與紀錄總和必定一致；擊倒後強化版 ×2（之後不再往上疊）；週血量池在該週第一次挑戰時依當時公會等級建立 | GDD 15.3 |
| 2026-12-22 | 週結算：每 60 秒 Redis 鎖檢查已結束的週，先關週、依擊倒次數選獎勵池、依傷害以最大餘數法分配（總量等於池）；每人一個鎖定交易，先插 reward 主鍵再入帳，重跑或兩台同時跑都不重複；獎勵發給本週有出手的人（不論是否仍在公會）；符文箱在結算時均勻抽一顆符文 | GDD 15.3；驗證含中途當機重跑 |
| 2026-12-22 | apply / withdraw 共用每帳號 10 次 / 10 分鐘限流；申請類推播只送幹部以上與申請人；公會頻道不受 Lv 10 限制但受禁言與限流；科技顯示文字由 export-client-data 依效果產生，客戶端拿不到效果數值；依職位顯示按鈕只是方便，權限由伺服器判斷 | M11 |
| 2026-12-22 | 留待之後：排行榜頁尚未加入公會 Boss 週榜（目前在 Boss 頁）；捐獻、升級、科技沒有確認框；funds 超過 2^53 時 DTO 轉換會失敗（實際不可能累積） | M11 驗證回饋 |
| 2026-12-22 | M12 交易所只收魔法 / 稀有裝備（本作魔法 / 稀有掉落即已鑑定，GDD 15.4「未鑑定的魔法 / 稀有」實際不存在）；綁定、插卡、裝備中、史詩以上、魂卡、公會幣拒絕；可交易素材與符文各有單位底價（`online.market`，id 由 data.ts 驗證存在） | GDD 15.4 |
| 2026-12-22 | 上架門檻 Lv 20 + 遊玩 10 小時（遊玩時數 = 結算時間累加，遷移以 last_settled_at − created_at 回填、未設上限）；同時 10 筆掛單、48 小時到期；每日購買 30 筆以台灣日計，在買家列鎖內計數 | GDD 15.4 |
| 2026-12-22 | 託管：上架時物品移到 location `market`（audit market_list / market_buy / market_cancel / market_expire），其他 API 對託管物品回 ITEM_IN_MARKET；鎖順序 players（id 遞增）→ market_listings；手續費 5% 無條件進位、至少留 1 金給賣家，費用直接銷毀 | CLAUDE.md 規則 6 |
| 2026-12-22 | 價格：下限 = 系統回收價；上限 = clamp(10 × 可信中位數, 底價 × 50, 底價 × 200)。可信中位數依不分方向的帳號對分組（每對一票），需 ≥3 不同買家、≥3 不同賣家、≥5 不同帳號對；GDD 寫的無成交上限 ×1000 改為 ×50，並加絕對上限 ×200，單筆掛單能轉移的金幣因此有上限 | 驗證：對敲原可把上限從 4,000 拉到 301 萬 |
| 2026-12-22 | 同一對帳號 7 天內交易 ≥3 次寫入 `market_flags`（與購買同一交易），管理員 `GET /v1/admin/market/flags` 查看，不自動處罰 | GDD 15.6 |
| 2026-12-22 | 到期：每 300 秒一輪、Redis 鎖、每輪最多 200 筆且新到期優先；賣家背包滿則保留託管並佔名額，每 900 秒重試，或用下架領回 | 驗證回饋 |
| 2026-12-22 | GET /market/quote 跑與上架相同的拒絕檢查與錯誤碼，帶 price 時回伺服器計算的 fee / net；客戶端上架表單 300 ms 後重新報價，只顯示伺服器的 fee / net；成交與到期通知用工作列 8 秒 toast + 面板狀態列與頁內清單；mine / search 附 serverTime 供倒數對時 | CLAUDE.md 規則 1 |
| 2026-12-22 | Steam 登入（M12 最後一項）待使用者提供 Steam App ID、Web API Key，並同意安裝 GodotSteam（第三方 GDExtension 原生二進位）後再做 | 需使用者決定 |
| 2026-12-22 | M13 平衡（sim --progress，4 組 20 種子中位數全達標，另以 500–519 獨立重現）：xpCurve 50×lv^2.2 → 11×lv^3.0；monster.hp.coef 40 → 25；monster.atk 6+2.2×lv → 3+1.2×lv；tierMult.mvp.hp 25 → 40（MVP 血量不變）；wave.restHpPctPerSec 0.1 → 0.3；windmill_keeper atk −40%。GDD 2.4 / 6.2 的係數以資料為準（GDD 文字待使用者決定是否更新） | 基準：Lv15→30 只要 2.1 h、新進地圖每小時死 21–171 次、great_mochi 藍裝滅團；只調係數、不改公式。結算 M5「great_mochi 約 50 秒滅團」的已知問題已解決 |
| 2026-12-22 | 「同等級地圖死亡 < 3/h」逐圖判定：in-range（等級在 levelRange 內、待 ≥ 10 分鐘的種子）與 entry（達 levelRange[0] 時的隊伍快照凍結跑 1 h）兩者中位數都要 < 3；sim --progress 玩家模型見 docs/balance/M13-sim.md；結算 vs 逐 tick 以 --freeze=1 固定等級比較 | 整段合併會被長時間待的地圖稀釋 |
| 2026-12-22 | 平衡副作用：Lv30 以上所需經驗 ×3–9（Lv99 10.7M），後續區域要重調；MVP 攻擊約 −46%、公會 Boss 60 秒傷害約 +10%；苔林每小時金幣 +17–27%（GDD 無金幣目標，以 economy_daily 觀察）；wheatfield_2 入圖死亡中位數 1.5 但變異大 | 試玩版範圍外 / 待觀察 |
| 2026-12-22 | 經濟：每次改 players.gold 都在同一交易寫 `economy_gold_ledger`（台灣日 × 帳號 × 來源；交易所買賣算玩家間轉移，不計產出 / 回收；dev grant 也記帳）；`economy_daily` 每 5 分鐘檢查、00:05 後算前一天、回補 7 天、流水帳留 90 天，維運常數放伺服器程式；管理員只能重算已結束的日子 | GDD 經濟；驗證：所有帳號流水帳總和 = 金幣變化 |
| 2026-12-22 | 維運：`/healthz`、`/readyz` 不在 /v1、不驗證不限流不寫日誌；SIGTERM 時 readyz 503 → 停排程 → 關監聽、WS 1001、等進行中請求 → 等排程釋放鎖 → 關 DB / Redis，上限 15 秒，排空期間回 `Connection: close`；`SHUTDOWN_DRAIN_DELAY_MS` 預設 0（範例 compose 設 3000）；`ALLOW_GUEST_LOGIN=1`（只接受剛好 "1"）僅供壓測 | M13 |
| 2026-12-22 | Docker 映像以 tsx 執行原始碼並保留 workspace 結構與 server devDependencies（tsx、prisma CLI）；本機沒有 Docker，映像尚未建置；遷移以同映像另跑 `prisma migrate deploy` | 待部署機器建置 |
| 2026-12-22 | 壓測（自寫 tools/load-test，k6 未安裝）：Apple M3 / 16 GB 上 2,000 人結算 p50/p95/p99 = 7/18–22/40–59 ms、HTTP 0 錯；500 人獨立重測 p95 24 ms。2 vCPU / 4 GB 的目標尚未在目標機器量測，ROADMAP 該項暫不勾選 | 待部署後重跑 |
| 2026-12-22 | 新手引導 5 步（GDD 未定義，用預設）：歡迎 → 開面板 → 換上掉落裝備 → 配點 → 換地圖或轉職；第 3–5 步只認玩家自己送出且被伺服器接受的寫入（結算退圖、自動配點不算）；每步可略過、整體可跳過、每帳號一次（存 `user://onboarding.cfg`，之後可改伺服器旗標），選單可重看 | M13 |
| 2026-12-23 | 使用者決定：部署採方案 A（單台 VPS + docker compose），主機與 SSH 由使用者提供後再做；Steam 登入延到上架前（試玩版用訪客登入）；可下載 Godot 官方匯出範本做 Windows 匯出；GDD 2.4 / 6.2 / tierMult 係數更新為 M13 資料 | 使用者回覆 |
| 2026-12-23 | Windows 匯出：只裝官方 4.7.2 Windows x86_64 範本（SHA-512 對過官方 sums），不設圖示不簽章；匯出版伺服器位址由 env.cfg `[env] exported` 決定（目前 staging 佔位），可用 exe 旁 `server.cfg` 或 `-- --env=` 覆寫，不必重新匯出；acceptance 腳本仍在 pack 內（無 admin token、dev grant 在玩家機器無效），之後再排除 | staging 主機未定；ROADMAP 該項待 staging 網址確定再勾 |
| 2026-12-23 | 部署套件放 `deploy/`：Caddy 自動 TLS、PG / Redis 在 internal network 不對外；Redis AOF + noeviction（maxmemory 256mb、容器 512M 留 fork 空間）並納入每日備份；排水 7 s > Caddy 健康檢查間隔；壓測用獨立 overlay（RUNE_LOADTEST=1）開 guest，正式 compose 不帶 ALLOW_GUEST_LOGIN | 方案 A 單機最簡單；只有 Caddy 對外 |
| 2026-12-23 | 試玩版登入：使用者選擇新增 `DEMO_GUEST_LOGIN=1`（預設關），每 IP 限頻、訪客帳號總數上限、標記為試玩帳號可清除 | 正式環境原本不開 guest、Steam 延後，否則無法登入 |
| 2026-12-23 | 試玩登入細節：每 IP 名額以原子保留、未建立帳號即退還（DEMO_FULL 不耗額度）；IPv6 以 /64 計；總數上限在 advisory lock 內計數；客戶端 DEMO_FULL 為獨立狀態、遵守 Retry-After（≥ 10 s）並沿用同一 guestId；清除（admin、預設 dry-run）保留公會成員與交易所參與者、物品經 inventory.ts 銷毀寫 item_audit、移出所有排行榜；被刪帳號在檢舉 / 帳本等稽核表的 id 保留 | 驗證後修正 |
| 2026-12-23 | 轉職發職業起始武器：`online.account.classStarterItems`（arcanist staff_1、ranger bow_1），欄位空就裝上否則進背包，audit `class_starter`，每位隊員每職業一次（轉職只能往下一階） | 試玩 #2：兩名隊員空手 |
| 2026-12-23 | 預設拾取過濾改為「只分解無孔的普通」，已存的過濾設定不遷移（目前無真實玩家） | 試玩 #3：背包一直空、引導第 3 步卡住 |
| 2026-12-23 | 結算摘要新增 `memberLevels` 與 `retreat`，舊欄位保留；客戶端顯示每人升級與撤退原因 | 試玩 #9、#11 |
| 2026-12-23 | 「已擊敗的 MVP」只存本機 `user://progress.cfg`（依帳號），只用於顯示試玩完成與下一個目標；試玩終點 = 資料順序第一張有 MVP 的地圖（great_mochi）；工作列把手 132 → 160 | 之後可改伺服器旗標 |
| 2026-12-23 | 客戶端字型優先用較小的系統 CJK 字型（macOS 冬青黑體、Windows 微軟正黑體），補符號後備字型，引擎預設主題字型也設為同一個 | Godot 整檔載入字型；macOS 省約 112 MB |
| 2026-12-23 | 顯示用數值由伺服器 core 計算：`ItemDto.stats`（基礎含精煉，不含詞綴 / 魂卡）、`CharacterDto.derived`（不含戰鬥增益）、結算 `bagFullSalvaged`；交易所上架品依快照用現行資料重算；客戶端只排版 | 試玩 #15、#16；伺服器權威 |
| 2026-12-23 | 管理面板開著時 strip 靜止（MVP / 公會 Boss 播放除外，開播即解除），解除時丟棄期間到期的演出事件；隊員待機動畫共用時鐘；MVP 播放到結果橫幅結束前，工作列通知排隊、勝負與下一個目標延後揭曉 | 面板 CPU 15.8% → 2.8%（macOS 單核）；避免提前洩漏勝負 |
| 2026-12-23 | macOS 上 strip 記憶體約 210–226 MB，空白 Godot 置頂無邊框視窗即約 144 MB（驅動），macOS 達不到 < 200 MB；Windows 數值待使用者實機量測；面板邏輯尺寸 1280×720，所有分頁需放得下 | 規格第 8 條以 Windows 為準 |
| 2026-12-23 | 交易所報價永遠回 200 並帶 {minPrice, maxPrice, medianUnit, fee, net, priceError}；上架被拒的 409 附 `error.details {minPrice, maxPrice}`；客戶端先取範圍再預填合法價格 | 社群試玩 #1：上架只能猜價格 |
| 2026-12-23 | 通用 `notices` 表 + `/me.notices`（未讀、最舊在前、最多 20）+ `POST /v1/notices/ack`，與事件同交易寫入：交易所賣出 / 到期、被踢出公會、MVP 首殺 / 傷害第一獎勵；客戶端每則只顯示一次並與 WS 事件去重 | 社群試玩 #3、#5 |
| 2026-12-23 | MVP 首殺：活動時段結束時，以遊戲內擊殺時間（伺服器記錄的挑戰開始 + 戰鬥秒數）最早者得，平手比戰鬥較短、再比帳號 id；自動前往與手動挑戰同等；公告、首殺獎勵（基礎掉寶）在結束時發，`first_kill_rewarded` 保證只發一次；伺服器重啟時結束公告可能遺失，但獎勵與通知會補發 | GDD 6.5「時段內最先擊殺」；原實作讓自動前往永遠拿首殺 |
| 2026-12-23 | `/auth/refresh` 改為每帳號 30 次 / 小時，加每 IP 600 次 / 小時上限 | 共用 IP 玩家被擋 |
| 2026-12-23 | 公會 Boss 血量改為 185,000 × 公會等級 × max(目前成員數, 本週出手的不同帳號數)，週內只增不減（取代 GDD 15.3 原本的 5,000,000 × 等級）；舊週資料不縮小 | 小公會原本一週打不倒；輪替成員不能壓低血量 |
| 2026-12-23 | dev:grant 新增 `--close-mvp=<eventId>`（只把時段結束時間設為現在，照正常流程結算；production 拒絕執行），供 M10 雙帳號驗收使用 | 首殺改為結束時判定 |
| 2026-12-23 | NPC 商店「旅團雜貨商」：目錄在 `online.shop.items`（鑑定卷軸 1,500×10/日、魂晶 15,000×5、鑽石鑿 60,000×2、守護石 80,000×2、抽魂鉗 120,000×1），每帳號每台灣日限購，在玩家列鎖內以 `shop_purchases` 計數，帳本來源 `shop`；價格約 Lv20–30 掛機 1–2 小時金幣，全買一天約 49 萬 | GDD 9.5 / 9.6 / 10 的道具原本無來源；同時補金幣消耗 |
| 2026-12-23 | 抽魂鉗取卡：只限背包內物品（已裝備、交易所託管拒絕），物品銷毀（audit `extract_cards`），魂卡原數歸還，金卡仍為金卡；抽魂鉗只在商店販售 | GDD 10 |
| 2026-12-23 | 轉職時該隊員屬性點與技能點全數退回（自動配點開啟則立即重配），不占每日免費洗點；轉職只能往下一階，故每階最多一次 | GDD 未規定；避免轉職後點數錯配 |
| 2026-12-23 | `/me` 回傳洗點狀態 `respec {freeLeft, nextCost}`；付費洗點需客戶端確認 | 誤按會扣數萬金幣 |
| 2026-12-23 | 顯示名稱：2–12 字，NFKC 後只收漢字、平假名、片假名（含ー）、韓文完整音節、ASCII 英數、空白與 `_ - . ·`（擋組合記號、看不見的字元、形近字冒充）；唯一鍵 = NFKC + 小寫 + 去空白與標點；黑名單（聊天 + IP 黑名單）與保留名（旅人xxxx 格式）用同一鍵比對；首次改名免費立即生效，之後每 30 天一次；各處讀取時查目前名字 | GDD 15.1；驗證找到繞過後改白名單 |
| 2026-12-23 | 背包顯示傳說保底 x / 3000；魂卡冊顯示各區域頁進度與加成（`card_pages.json` 匯出）；精煉成功越過 +10 時發系統頻道公告（門檻 `chat.refineAnnounceLevel`） | GDD 9.2、10、15.5 |
| 2026-12-23 | 10 張高階 MVP 魂卡（`any` 欄）效果：沙鯨．薩哈 最大生命 +12%、地抗 +15%；深海鮟鱇 寶物發現 +12%、對潮濕敵人 +20%；禁書．無名典 冷卻縮減 +8%、魔攻 +8%；斯庫爾 攻速 +10%、暴擊 25% 燃燒；赫列姆 防禦 +12%、受擊 10% 冰凍攻擊者 1.5 秒（冷卻 6 秒）；灰燼主教 吸血 +3%、暗抗 +15%；虎姑婆 對小型 +25%、暴擊率 +4%；年獸 金幣 +20%、經驗 +6%；赫爾 最大生命 +6%、生命低於 35% 回復 25%（冷卻 30 秒）；尼德之影 傷害 +8%、對首領與 MVP +15% | GDD 10 只列前 10 張；每張兩項、約一般卡 1.5 倍，低於傳說特效，可插任意欄位所以不給單項極值；金卡 ×1.5 只放大數值與機率，回復比例與門檻不變 |
| 2026-12-23 | 禁言原因：`chat.muted {until, reason: auto 或 admin}`（解除時 `{until:null, reason:null}`）、`CHAT_MUTED` 錯誤 `details {until, reason}`、`/me.account.chatMute {until, reason}` 或 null；原因取最近一筆 mute 紀錄的來源，查無紀錄視為 admin；永久 = 9999-12-31 | 客戶端要說明為何被禁言、何時解除；不加欄位、不改資料表 |
| 2026-12-23 | `hpBelow` 觸發遵守 `cooldownSec`：冷卻中跌破門檻不算觸發，冷卻結束後下一次受擊仍低於門檻才觸發 | 原本回升即重置，赫爾魂卡會無限回血 |
| 2026-12-23 | 客戶端魂卡資料多一個 `goldText`：匯出時用 core `scaleEffect` 與 `loot.cards.goldMultiplier` 算好金卡文字；觸發效果附「（冷卻 N 秒）」 | 客戶端不放公式 |
| 2026-12-23 | 顯示名稱另擋變體假名與古假名（U+1AFF0–U+1B16F）、U+16FE0–U+16FFF、方塊相容字（U+3300–U+33FF），以及任何 NFKC 後變成多個字的字元；NFKC 後的長度也要符合上限 | 一個字展開成多字會讓 12 字名稱實際顯示過長 |
| 2026-12-23 | 公會 Boss `hpPerMemberLevel` 185,000 → 105,000：以試玩實測每次約 15k 傷害設計，2 級公會成員各用每週 14 / 21 次可擊倒一次（見 docs/balance/guild-boss.md） | 社群 / 補測試玩：一週打不倒 |
| 2026-12-23 | 公會 Boss 週獎勵寫 `guild_boss_weekly` 通知（含公會內傷害排名）；結算摘要帶 `guildBonus`（百分比，已計入） | 補測試玩 #5、#6 |
| 2026-12-23 | 開發用時鐘：`DEV_CLOCK_OFFSET_MS` + `POST /v1/admin/dev/clock`（只能往前、可順帶跑排程一次），production 拒絕啟動；用它驗證跨日 / 跨週（商店與交易所每日上限、公會 Boss 週結算、公會週榜新週從空開始） | 無法測真正的跨週 |
| 2026-12-23 | 幹部可審核申請並用公會資金升級公會與科技（維持實作、補 GDD 15.3） | GDD 原本只寫審核 |
| 2026-12-23 | 工作列提示改優先佇列（戰果 → 通知 → 一般），上限 20、同類一般提示只留最新；魂卡掉落翻卡 + 工作列金光、鑑定翻面、MVP 卡自動截圖（每場一次）；魂卡效果文字由匯出工具產生（`text` / `goldText`，含冷卻秒數），客戶端只顯示 | 補測試玩 #1、#4；GDD 10、12 演出 |
| 2026-12-23 | 新手引導第 3 步：背包有裝備但現有隊員都不能裝時先延後（3 → 4 → 5 → 回 3），不能裝的物品標「轉職後可用」；判斷用客戶端依匯出資料鏡像 canEquip，只供提示（與伺服器規則 427 組比對全一致），能否裝備仍以伺服器為準 | 最終回歸 R1：引導卡在第 3 步到轉職 |
| 2026-12-23 | 管理員禁言時填寫的原因不給玩家看，玩家只看到「由管理員禁言」 | 避免外洩管理員內部備註 |
| 2026-12-24 | 使用者同意下載免費美術與音效素材：只收 CC0 授權（免署名、可商用、可修改），來源與授權記在 client/assets/CREDITS.md；字型仍用系統字型；無對應素材的沿用程式佔位圖；CLAUDE.md 規則 2 同步修改 | 使用者要求加強美術與音效 |
| 2026-12-24 | 美術改用 CC0 素材（Ninja Adventure、Kenney Tiny Town / Farm / Dungeon），由 `tools/art-map.json` 經 `pnpm gen-art` 切格、轉排、重新上色後合成；沒有對應素材的 key 保留程式佔位圖；不用授權只在轉貼頁確認的 OpenGameArt 496 圖示包 | CLAUDE.md 規則 2（使用者 2026-12-24 同意） |
| 2026-12-24 | 職業影格改為 16×16；大型怪物用 16 px 素材放大 2 倍或用高度 ≤ 39 px 的 Boss 圖，確保放得進 96 px 的工作列 | 素材原生尺寸 |
| 2026-12-24 | 麻糬一族做成米白大福加食物點綴，蘑菇菇傘重新上色（非紅底白點），由 art-compose 測試把關 | IP 規避 |
| 2026-12-24 | 音效用 Ninja Adventure 與 Kenney 的 CC0 音檔，檔案改名為音效 id；hit、coin 等頻繁音效限流；缺檔時退回程式合成音；音效由 StageCueQueue 子類別觸發（以後可改成 Stage 發 signal） | 工作列不能太吵；不改 render/ |
| 2026-12-24 | 閒置音樂預設關、戰鬥音樂預設開；主 80% / 音效 60% / 音樂 35%，設定存 user://audio.cfg；背景（5 FPS）時暫停音樂、靜音環境音效 | 常駐工作列的遊戲 |
| 2026-12-24 | GDD 12 規定 MVP 出現不出聲，所以 mvp_spawn 改在挑戰演出開始時播 | 符合 GDD |
| 2026-12-24 | 出處記在 client/assets/art/CREDITS.md 與 client/assets/audio/CREDITS.md，client/assets/CREDITS.md 為總索引 | 對應 CLAUDE.md 規則 2 的路徑 |
| 2026-12-24 | strip 畫面更新分三檔：CALM 6 / BURST 12（戰鬥補間）/ ACTIVE 30（滑鼠在上、任何可見視窗含 PopupMenu 與 tooltip、MVP 演出、閃光、跑馬燈），被遮住時 5；待機動畫、引導脈動、MVP 倒數共用 3 Hz 時鐘；WindowTracker 追蹤整棵樹的視窗 | macOS 每次重繪約 3 ms，這樣閒置 CPU 才能壓到 2% 以下（實測 1.4–1.9%，改前 3.6–6.6%）；CALM 時第一個滑鼠事件最多延遲約 170 ms |
| 2026-12-24 | 寬怪物依精靈寬度佔用多個欄位 | 避免 Boss 壓到旁邊的怪物 |
| 2026-12-24 | 音效設定在放開滑桿、停 0.6 秒或關窗時才寫檔 | 避免拖動時每格寫檔 |
| 2026-12-24 | 美術外型可與《仙境傳說》相似（Q 版風格、怪物類型），但不得一模一樣（不複製、描摹、逐像素重製原設計）；名稱黑名單與 ip-check 不變；CLAUDE.md 規則 2 同步修改 | 使用者：「像仙境傳說沒關係，不要一模一樣就好」 |
| 2026-12-24 | 隊伍改用 0x72 DungeonTileset II（CC0）16×28 側面英雄，武器另外疊圖（待機持握、攻擊兩格：舉起 / 前刺）；稻草人一族改用同包南瓜頭人；職業不再用 Ninja Adventure 角色（已刪除未用檔案與出處）| 16 px 俯視小人在 96 px 工作列看起來廉價；0x72 細節多、面向右邊、與 Ninja Adventure 怪物同為深色描邊風格（對照圖 docs/screenshots/M15-art-compare-wheatfield_1.png） |
| 2026-12-24 | art-compose 統一後製：角色 / 怪物內緣上暖光、下冷紫陰影（色相偏移）；四列格子怪物改為 7 格（待機 4、蓄力 + 前衝、受擊閃白）；精英 / Boss / MVP 依 tier 加 1 px 外框（鋼藍 / 橙 / 金）；manifest 加 bodyW（不含武器的身寬，用於影子與欄位） | 純演出；不改遊戲邏輯 |
| 2026-12-24 | stage：每個角色腳下加靜態影子子節點；擊殺改為壓扁淡出；一次性動畫（attack / hurt / down）至少 8 FPS，待機仍走 3 Hz 共用時鐘；隊伍間距 16→22 格（攻擊格的武器不會碰到前一位隊友）；法杖、弓、錘截掉中段，不高於英雄 | 影子不會自己觸發重繪；實測閒置 CPU 與改前同區間（1.7–2.5% vs 1.8–2.5%，同方法） |
| 2026-12-24 | 使用者放寬外型限制後，art-compose 測試移除粉紅比例與紅傘白點檢查，只保留出處 / 使用 / 授權檢查；麻糬與蘑菇的現有配色先保留 | CLAUDE.md 規則 2 更新；顏色之後可再調 |
| 2026-12-28 | 介面主題用 Ninja Adventure Theme Wood（CC0）在程式中重新上色，整數 2 倍放大、9-slice；輸入框、進度條、捲軸、物品格等其餘元件由程式畫 | 與角色像素圖同一套素材，風格一致 |
| 2026-12-28 | 一般按鈕用棕褐色、滑過才變橘色；下拉選單做成輸入框樣式 | 整片橘色太刺眼，資料多的頁面要好讀 |
| 2026-12-28 | 每個 Window 都要用 `UiTheme.apply` 設定主題與 Nearest 濾鏡 | 子視窗是獨立 viewport，吃不到專案的濾鏡設定，像素框會糊 |
| 2026-12-28 | 怪物素材改用 Dungeon Crawl Stone Soup 32×32 tiles（OpenGameArt，CC0），經 art-compose 的 ramp 調色盤重映射成各地圖配色；41 隻怪物全部有 CC0 或程式繪製的圖 | 16×16 怪物站在 16×28 隊伍旁顯得陽春 |
| 2026-12-28 | 麻糬一族改為程式繪製（平底圓頂、四階明暗、配料）；稀有度光柱、魂卡光芒、卡背、卡面、MVP 卡框也由程式繪製（色階量化、1 px 描邊） | 找不到合適的 CC0 素材 |
| 2026-12-28 | MVP 受畫格高度 ≤ 45 px 限制，不做 2 倍放大，改以金框區分 | 96 px 工作列的空間 |
| 2026-12-28 | 怪物格寬 26 → 34、第一格位置 34 → 38；畫面最多 8 隻的上限不變 | 32 px 怪物不重疊 |
| 2026-12-28 | 所有角色圖套同一道後製 `tools/art-finish.ts`（提亮加飽和、左上光、暗圖冷色邊光、1 px 深墨描邊、共用約 280 色色盤）；DCSS 怪物去掉自帶影子並依階級縮小（一般 18/21/24、精英 +3、Boss 29 px），英雄約 21 px，MVP 32 px 最大；麻糬改三段硬色塊加描邊 | 審查指出風格不一、英雄太小、暗色 MVP 難辨 |
| 2026-12-28 | WindowTracker 對每個彈出視窗（選單、清單、tooltip）套 UiTheme.apply；slot_box / toast_box 貼圖快取 | 原生彈窗是獨立 viewport，吃不到主題與 Nearest |
| 2026-12-28 | 新手引導卡改為被動視窗（WindowTracker `fps_passive`），只有滑鼠在上面或取得焦點時才拉到 ACTIVE | 全新訪客首次啟動整段卡在 30 FPS（CPU 4–5%） |
| 2026-12-28 | hel_queen 改用 DCSS `ereshkigal.png`（全尺寸） | small 版在工作列上看不清 |
| 2026-12-28 | 縮圖時寬度 ≤ 4 px 的細線方塊覆蓋率門檻降為 0.2；去影子只刪寬而扁的黑色群塊 | 藤蔓等細線消失、細腳可能被誤刪 |
| 2026-12-28 | 旅團日誌也改為被動視窗（`WindowTracker.make_passive`）；被動視窗的焦點只有在玩家於視窗內按過鍵或滑鼠後才算 ACTIVE，失焦即重置 | 啟動時 OS 會自動把焦點交給新視窗，日誌與引導卡因此整段卡在 30 FPS（CPU 6–7%） |
| 2026-12-28 | 日誌開著不自動關閉 | 實測（回訪帳號、閒置 120 s、兩輪）日誌開著比開機後關掉多 CPU 約 0.4 個百分點（獨立驗證在另一帳號量到約 1.3，macOS 背景負載下數字浮動，以 Windows 實測為準）；繪製次數相同，多出的是第二個視窗每次跟著主畫面重繪與呈現；離線摘要是玩家該看的內容，不值得為此自動收起 |
| 2026-12-29 | M18 新職業以資料旗標控管：`classes.json` 三職業 `enabled: true` 並加 `releaseGate: "post_demo"`；`online.json` 新增 `content: { demo, demoLockedGates: ["post_demo"] }`，本機開發 `demo: false`（全開），試玩版建置改成 `demo: true`；core `classGated()` 讓 `canPromote` 回 `class_gated`，伺服器回 409 `CLASS_GATED`；客戶端資料匯出 `releaseGate` 與 ui `content.lockedGates` | 試玩版維持原 3 職業範圍，正式版只改一個旗標；決定由協調者事先做出 |
| 2026-12-29 | M18 三職業技能採 post-demo-content 草案名稱與機制，數值以 sim 調整（最終值見 docs/balance/m18-classes.md 與 GDD 4.3） | GDD 4.3 原本只有 3 職業 |
| 2026-12-29 | 武器類型沿用 classes.json：cleric staff + orb、shadowstep sword、artificer bow + quiver；不新增 dagger / hammer 底材；起始武器 staff_1 / sword_1 / bow_1；`tools/sim_gear.json` 的預設與職業無關（只給武器攻擊與防具），新職業不需另加預設 | 草案預設 #3；不動 items.json |
| 2026-12-29 | 雙前排仇恨沿用既有規則：`frontShare 0.7` 由所有前排平分、後排平分其餘 30%（combat.monsterTarget 早已依人數平分），只補測試 | 草案預設 #4；不改程式 |
| 2026-12-29 | 隊伍可重複職業，不加限制 | 草案預設 #5，最簡單 |
| 2026-12-29 | DSL 新增 3 個 stat key：`healPower`（施放者的治療量加成，乘在 heal action 上，目標的 healTaken / 詛咒仍照算）、`poisonDamage`（施毒者每層毒傷，套用時乘進毒的 power）、`summonDamage`（召喚物攻擊加成）；公式結構不變 | 虔誠、毒理、機關精通需要；草案觸及點 #2 |
| 2026-12-29 | 召喚物 `gear_turret` 定義放在 `combat.json` 的 `summons`（不放 monsters.json，避免進圖鑑 / 魂卡 / 掉落外鍵）：攻擊 = 召喚者 atk × powerFromOwner(1.0) × 技能等級倍率(1.0 +0.06/級) × (1 + summonDamage)，生命 = 召喚者生命 × 0.5，命中 / 暴擊沿用召喚者；summon action 新增可選 `power`（只對 combat.summons 生效）；summonId 外鍵可指向 monsters 或 combat.summons | 草案預設 #8：以召喚者 atk 倍率計 |
| 2026-12-29 | 「砲台不計擊殺獎勵」解讀為：砲台本身被打倒 / 到期不算死亡、不給任何獎勵、不算 summonKills；砲台打倒的怪物照常給隊伍獎勵（算在召喚者的傷害）。`summonRewards: false` 原本就只管「被召喚出來的怪物」 | 若砲台擊殺不給獎勵，機關師會直接拖慢經驗，違背 ±20% 驗收 |
| 2026-12-29 | 新增戰鬥事件 `summon`（src、uid、id），供之後客戶端砲台演出使用 | 純演出資料 |
| 2026-12-29 | 平衡調整（相對草案）：holy_bolt 1.8(+0.14)、sanctum_ring 1.4(+0.10) 7s、mending_prayer 18%(+1.5%) 5s、shade_strike 2.0(+0.15)、twin_fang 1.0(+0.08)×2、bolt_volley 0.7(+0.05)×3、oil_bomb 1.4(+0.10) 7s；shadowstep hpMod 0.9→1.15、artificer baseAps 0.9→1.0；砲台 powerFromOwner 1.0、aps 1.2 | 草案數值下 shadowstep,cleric,artificer 打不過 great_mochi（20/20 團滅）、Lv15→30 5.05 h；調整後 4 組新隊伍全部達 GDD 14，經驗差距 ≤ 15% |
| 2026-12-29 | 測試輔助 `boostParty` 預設職業由 `['blade_guard','arcanist','cleric']` 改為 `['blade_guard','arcanist','recruit']` | 原本 cleric 未開放、實際留在 recruit；保持既有測試行為不變 |
| 2026-12-29 | 面板只有在取得焦點或滑鼠在上面時才算 ACTIVE | 面板開著但沒在用時 CPU 1.5% → 0.1–0.4%；面板本身沒有每幀工作，成本是 30 次/秒的迴圈 |
| 2026-12-29 | 面板記憶體下限約等於視窗表面（2× 時約 140 MB），不再追 267 MB 目標 | 同方法量 7af1bfe 反而更高（開 401 / 關 272 MB）；直接畫到螢幕省 120 MB 但 CPU 10–98% |
| 2026-12-29 | 日誌「收下」鈕開啟 1 秒後、且滑鼠停留 350 ms 才生效 | 回歸試玩觀察到日誌被意外點掉 |
| 2026-12-29 | 結算腳本新增 `cast` / `summon` 演出事件：不擲骰、不影響數值，每 max(冷卻, scriptCueMinGapSec=6) 秒最多一次 | 新職業的治療、召喚要能在工作列看到 |
| 2026-12-29 | 技能 `fx`、職業 `description` 只供顯示；初始武器清單只匯出 baseId | 客戶端不得有規則資料 |
| 2026-12-29 | 治療加成、毒傷加成、召喚物傷害放進 derived 顯示，值為 0 時隱藏 | 舊職業不顯示無意義的 0 |
| 2026-12-29 | 齒輪砲台由程式繪製，站在前排前方 | 沒有合適的 CC0 素材 |
| 2026-12-29 | 轉職拿到初始武器後重抓 GET /me | 之前要等下次重整才出現在背包 |
| 2026-12-29 | 技能提示、砲台出現與消失改在共用 3 Hz 閒置時鐘上切換，不用 tween；結算沒有擊殺時不產生演出事件 | tween 讓畫面停在 BURST，新隊伍閒置 CPU 多約 1.8 個百分點；修正後與原隊伍相同 |
| 2026-12-29 | M19 區域 3 以區域旗標控管：`regions.json` redsand 加 `releaseGate: "post_demo"`，沿用 M18 的 `online.content`；core 新增 `maps.ts`（`mapGated`、`unlockedMaps`、`canEnterMap`、`scheduledMvpMaps`），試玩版 redsand 地圖不會解鎖、換圖回 409 `MAP_GATED`、MVP 排程與排行榜略過 redsand_nest、挑戰回 409 `MAP_GATED`；伺服器 `unlockedMapsFor` 與 sim 改呼叫 core | 協調者指定比照 M18；旗標放區域而不是每張地圖，之後的區域只加一個欄位 |
| 2026-12-29 | 區域 3 地圖、怪物名稱與等級照 post-demo-content 草案；怪物能力、魂卡效果、3 件傳說（蜃影披紗 / 蠕母之顎 / 鯨歌長弓）自訂，全部用既有 DSL；cardPage 獎勵 magicFind +3%；名稱原創、ip-check 通過 | 草案只列名稱與等級；最簡單的做法是用現有效果種類 |
| 2026-12-29 | shield 動作的 `durationSec` 開始生效（時間到護盾歸零；沒填照舊永久）；hpBelow 觸發改成每條效果各自一把鍵（原本同來源同門檻共用，第二條不會觸發） | 沙鯨 50% 同時「潛沙護盾」與「衝擊」需要兩條 hpBelow；既有資料沒有帶 durationSec 的 shield、也沒有同門檻兩條 hpBelow，M18 sim 數字不變 |
| 2026-12-29 | 沙鯨「潛沙 3 秒無敵」以 3 秒護盾（20% 最大生命，實戰打不穿）表達，衝擊與潛沙同一刻發生（DSL 沒有延遲動作）；另加 `maxHp ×1.6`、每 15 秒沙浪、每 20 秒全隊暈眩 1 秒 | 草案能力下 Lv45 掉落裝隊伍 50 s 就打死（< 60 s）；調整後 6 組中位數 75–103 s |
| 2026-12-29 | 底材：武器每 5 級延伸到 35/40/45，盾 / 珠 / 箭袋與 5 種防具每 12 級延伸到 36，項鍊 / 戒指每 15 級延伸到 30/45；數值照既有階距線性外推（武器 +13 主屬性、防具約 +7.2/級距） | 草案觸及點 1；ROADMAP 寫「各類補 35/40/45」，計畫寫「防具每 12 級照舊」，取計畫的規律 |
| 2026-12-29 | 詞綴補 minIlvl 30 / 40 兩階：下限 = 前一階上限；上限 = 前一階上限 × r，r 從 tier20/tier10 上限比開始，每階 r = 1 + 0.6 × (r − 1)；整數詞綴四捨五入到整數，其他到小數 3 位 | 「依現有 tier 間比例外推」並讓成長遞減，減少舊裝備瞬間淘汰 |
| 2026-12-29 | 區域 3 一般怪改用新掉落表 `redsand_normal`（魂卡 0.0003，其餘同 tier_normal）；精英替身照舊 tier_elite | 用 0.0005 時進區後首卡中位數 0.84–2.35 h（2/5 組 < 1 h，平均約 2.8 h 屬抽樣雜訊）；降低後 6 組 2.3–3.1 h |
| 2026-12-29 | 8 小時離線金幣（M19 驗收）：redsand_nest Lv42 藍裝 settle 約 105 萬（131,218/h）；進度跑掉落裝約 216–263 萬；mossgrove_hollow Lv27 藍裝約 62 萬。超過商店一日消耗（約 49 萬）2 倍，依計畫提高精煉金幣，但只動區域 3：新增 `loot.refine.goldByIlvl` 分段倍率（minIlvl ≤ ilvl 的最高一段），目前 `[{ minIlvl: 31, mult: 1.5 }]`，goldBase 維持 200（ilvl 45 一件 +0→+7 期望約 28.5 萬，一套約 257 萬）；core `refineGoldMult` | 協調者要求試玩區域（1–2）的平衡不變；精煉是唯一隨 ilvl 放大的消耗，商店是固定日上限 |
| 2026-12-29 | Lv30→45 sim 中位數 8.3–9.1 h（計畫推算約 9 h），在 7–11 h 內，不調經驗；區域 3 同級地圖死亡 0 次/h | 已達標，不為了貼近 9 h 改數值 |
| 2026-12-29 | sim：`--progress=1 --hours` ≥ 16 時加報 Lv30→45、區域 3 首件傳說 / 首張魂卡（進區後起算）、各地圖金幣/h；sand_whale_saha 用每個種子到 Lv45 時的隊伍（掉落裝）各打一次 | 「Lv 45 隊伍、掉落裝」最接近玩家實際狀態；短跑（預設 8 h）不受影響 |
| 2026-12-29 | 對照 HEAD 5344fee：5 組進度 sim（seed 1000、原組合另加 seed 42，8 h）的 GDD 14 原有 20 列數字完全相同；great_mochi / ancient_mossking（Lv15 / Lv30，藍 / 黃，5 組 × 20 種子）每場秒數、傷害、死亡、掉落數完全相同；wheatfield_3 / wheatfield_cellar / mossgrove_2 / mossgrove_hollow 固定地圖（含 Boss）輸出完全相同 | 確認 shield durationSec、hpBelow 鍵、精煉分段不影響既有內容 |
| 2026-12-29 | 客戶端 MAP_GATED 訊息與 14 隻新怪美術留給 M19 客戶端 / 美術步驟：`client-error-codes` 測試暫列 PENDING_CLIENT_M19，`art-compose` 測試暫時跳過這 14 隻 | 本步驟只做 core / server / data |
| 2026-12-29 | M19 美術：區域 3 的 14 隻怪物用 DCSS 32×32 tiles（CC0）重新上色成沙漠色盤（椰棗寄居蟹 fire_crab、滾草仙人掌 bush_3、沙漏甲蟲 giant_mite、香料罐精 misc_bottle、耳廓狐盜 jackal、曬日蜥 iguana、帆布魟 giant_bat、鏽錨行者 guardian_golem、藤壺甲板手 bog_body、銅壺伏怪 magic_lamp、蜃氣蛾 moth_of_wrath、駝鈴盜首 yaktaur_captain、沉船舵手 wight_king、流沙蠕母 rock_worm）；地面用已收錄的 Kenney Tiny Dungeon 沙地 tile 逐格重新上色成赤砂，配 Tiny Farm 石塊 / 枯枝、Tiny Dungeon 船板 / 欄杆 / 寶箱 | 沿用 M16–M17 的素材與後製，風格一致；沒有新的素材包 |
| 2026-12-29 | 沙鯨．薩哈改為先 Scale2x 放大再縮到 48×43 框內（`grow`），加外框約 45×43 px（工作列上限 45 px），是最大的 MVP（其他 MVP 32 px）；art-compose 新增 `grow`、`unshadow`（去掉 DCSS 物品的投影）、版面 tile 的逐格 `ops` | GDD 寫沙鯨體型比其他 MVP 大；45 px 是 96 px 工作列的上限 |
| 2026-12-29 | 傳說裝備可以有自己的圖示 `icon/legendary_<id>`，客戶端先找它，沒有才用類型 / 欄位圖示；目前只有 M19 的三件（蜃影披紗 cloak_4、蠕母之顎 scimitar_2、鯨歌長弓 longbow_2） | 舊傳說維持原樣，之後要補只加 art-map 一筆 |
| 2026-12-29 | 怪物觸發效果新增顯示用 `fx`（burrow / sand_wave / quake），觸發時 combat 送 `ability` 事件、MVP / 公會 Boss 腳本出 `ability`（monsterId、fx、durationMs）；不擲骰、不改狀態，拿掉 fx 戰鬥結果相同（core 測試） | 客戶端要知道沙鯨何時潛沙、掀沙浪、震地，但不能在客戶端寫 50% 門檻或冷卻 |
| 2026-12-29 | 工作列沙鯨演出：潛沙時隱藏本體、原地顯示沙丘背鰭與護盾圈，持續伺服器給的 durationMs（換算成整數個閒置 tick）後再出現；沙浪在隊員腳邊出沙浪標記、震地在頭上出暈眩星星；文字標在怪物左側；全部在共用 3 Hz 閒置時鐘上切換，不用 tween | 比照 M18 砲台：不讓畫面停在 BURST |
| 2026-12-29 | 地圖頁：區域帶 releaseGate 且在 ui.json content.lockedGates 時顯示「試玩版未開放」（橘色），前往鈕停用、提示 MAP_GATED 文字；欄寬調整（名稱 120、區域 80、等級 76、王 ≥110、MVP 170） | 試玩版顯示比照 M18 轉職鎖；區域 3 的列同時有王與 MVP，原本王的名字被擠成「王：」 |
| 2026-12-29 | `dev:grant` 新增 `--level=<n>`（DEV-ONLY，把隊員升到 Lv n、經驗歸零、點數留給面板自動配點）；`--acceptance=m19` 用它從新訪客直達 Lv 30，`--perf-map` 模式做 CPU 對照帳號 | 靠結算練到 30 級要好幾小時離線時間與換圖，驗收只需要能進區域 3 |
| 2026-12-29 | 魂卡肖像可在 art-map 指定 `cardAt`（框內中心點，寫進 manifest）；沙鯨的頭在左側，預設的「上方置中」只會框到背鰭 | 只有身形不對稱的少數怪需要，其他怪維持預設裁切 |
| 2026-12-29 | 赤砂三張地圖的地面道具全部放在 x ≥ 84 texel（隊伍站位約佔前 76 texel），地面先畫、角色後畫，所以道具永遠在角色後方，也不會擠在隊伍格裡 | 避免岩石看起來在隊伍前/後亂跳 |
| 2026-12-29 | Stage 的閒置時脈主體抽成 `_run_idle_tick()`，測試用 `step_idle_tick()`（搭配 `paused`）手動推進，提示時長以 tick 驗證 | 3 Hz 時脈與真實等待會互相競爭，測試不穩 |
| 2026-12-29 | M20 第一批進階職業照 GDD 3.1 / 計畫：blood_berserker、oathshield ← blade_guard；elementalist、chronomancer ← arcanist；hawkeye、trapper ← ranger；`tier: advanced`、`unlockLevel: 50`、`releaseGate: post_demo`（試玩版 `CLASS_GATED`，沿用 M18）；武器 / 副手類型、站位、傷害類型與基礎職業相同，hpMod / mpMod / baseAps 略高（見 GDD 4.3） | GDD 只有名稱；相同武器類型讓轉職不必卸裝 |
| 2026-12-29 | 轉職規則沿用 core `canPromote`（parentId 相符、Lv ≥ unlockLevel、未被內容旗標鎖），只往下一層；伺服器沿用 `POST /v1/party/class-change`（單一交易鎖玩家列、Idempotency-Key），不另開端點 | 規則與 M18 相同，最簡單 |
| 2026-12-29 | 進階轉職保留等級、經驗、屬性、技能、符文與裝備，不重置點數（`pointsReset: false`）；只有離開見習生（tier starter）才送一次免費洗點。開自動培養時把未分配點數照新職業分配 | 計畫寫「繼承基礎技能」；見習生的重置原本就是為了見習期亂點的屬性 |
| 2026-12-29 | 技能點：`classes.json` 新增可選 `promotionSkillPoints`，職業鏈上每個職業的值加進技能點總數；進階職業 10 點，基礎職業沒有（M18 以前的點數不變）。自動學習照舊「最低等級優先」，所以轉職當下新 8 招各約 1 級 | 不轉職就沒有新點數可學新技能；10 點剛好讓 8 招都學到 |
| 2026-12-29 | 每個進階職業 4 主動 + 4 被動、maxLevel 10，全部用既有 DSL（不新增效果種類）；同一招兩個 buff 用不同 `id`（同來源 buff 會互相覆蓋）；`modifySkill` 仍未在戰鬥中生效，本批不使用 | 既有效果已足夠；少一個未驗證的機制 |
| 2026-12-29 | 預設技能列（玩家沒自訂時）改成「目前職業的主動技在前，再補祖先職業」，資料順序不變；基礎職業因見習生沒有技能，列表不變 | 不改的話 4 格全被基礎技能佔住，進階主動技永遠不會施放 |
| 2026-12-29 | 自動培養沿職業樹逐層轉職：core `nextClassToward(data, from, plan)`；戰鬥升級、sim `buildMember` 都用它（plan 為進階職業時 Lv 10 先轉基礎、Lv 50 再轉進階） | sim 與自動培養要能直接指定進階職業 |
| 2026-12-29 | `/me` 每位隊員新增 `promotable`（core `promotableClasses`：現在就能轉的職業）；客戶端只顯示、不自己判斷等級或旗標 | 客戶端不得有規則 |
| 2026-12-29 | 進階轉職不發起始裝備（`classStarterItems` 沒有進階職業） | Lv 50 的裝備早已超過起始武器；少一條建立物品的路徑 |
| 2026-12-29 | M20 平衡目標採計畫的「轉職後每小時經驗 +10–25%」，主量測地圖 redsand_nest（Lv 50 / 55 / 60、藍裝、未轉職同組對照）；沙鯨 Lv 50 轉職後變快且 ≥ 45 秒。結果 +11.1–23.9%、沙鯨 78.7–104.6 s（未轉職 110.8 s），死亡 0；redsand_2 的坦克 / 輔助組 +8.5–9.6% 列參考（越級地圖擊殺數被走位時間封頂） | 協調者允許採計畫值；區域 4 未做，redsand_nest 是最接近 Lv 50 的地圖 |
| 2026-12-29 | 物理進階職業主動技 MP 降到 5–14，並在 4 個被動加 MP 回復 +0.2/級；陷阱師 / 時律師 / 盾誓者範圍技上調 | 初稿物理職業 Lv 50 MP 長期見底，轉職後經驗只 +0–2%（見 docs/balance/m20-advanced.md） |
| 2026-12-29 | sim 新增 `--mvp=<id>`：固定隊伍、固定等級與裝備，各種子挑戰一次 Boss / MVP（用既有 `mvpTrials`） | 量轉職前後的沙鯨擊殺時間；原本只有 progress 模式會打沙鯨 |
| 2026-12-29 | 6 個進階職業的 strip 精靈圖留給 M20 美術步驟：`art-compose` 測試暫時跳過這 6 個職業 | 本步驟只做 core / server / data |
| 2026-12-29 | 6 個進階職業的 strip 精靈沿用基礎職業同一個 0x72 角色（knight_m / wizzard_m / elf_m），以 `ramp` / `recolor` 換色、程式繪製披風（art-compose 新增 `cape` op）、`stamp` 畫盾誓者的小盾，換上更高階武器（weapon ops 可單獨換色）；新增 hero `gear`（背上的箭）。從同一個 0x72 v1.7 zip 補 4 個武器檔（waraxe、lavish_sword、bow_2、arrow），CREDITS.md 已記；art-compose 測試移除 6 職業的 skip | 同一輪廓才看得出是基礎職業的升級；只多 4 個 CC0 檔案 |
| 2026-12-29 | 轉職選單：基礎職業隊員看到的是「晉升進階職業」（職業路線、進階 / +N 技能點標籤、保留的繼承技能數），按鈕「晉升為 X」後另開確認視窗說明保留與獲得、不能改回；基礎轉職（見習生 → 基礎）維持 M18 不確認 | 晉升不可逆，需要確認；見習生轉職原本就不確認 |
| 2026-12-29 | 客戶端以 `/me` 的 `promotable` 判斷能否晉升 / 轉職（卡片封鎖、隊員鈕「（可晉升）/（可轉職）」、下一個目標），沒有該欄位的舊資料才退回比對等級；試玩版鎖仍顯示「試玩版尚未開放」 | 客戶端不得有規則（DECISIONS 2026-12-29 promotable） |
| 2026-12-29 | 技能樹依職業鏈分組：「X 的技能（繼承）」在前、「Y 的技能（進階）」在後；基礎職業隊員底部提示 Lv 50 可晉升。下一個目標新增「可晉升」與「還差 n 級（≤ 5 級時）」兩行，新手引導第 5 步在隊員 Lv ≥ 50 且有 promotable 時提示晉升 | 讓玩家知道 Lv 50 有晉升 |
| 2026-12-29 | 進階技能的 `fx` 只用到既有的 heal / bind / poison，沿用 M18 演出，不新增 cue；晉升慶祝：Stage.set_party 偵測「基礎 → 其進階職業」，下一個閒置 tick 在每位晉升隊員周圍出 4 個金色光點（新圖示 `icon/fx_promote`，程式繪製）並在隊伍前方空檔出一行「晉升！X、Y」，持續 4 tick；不用 tween | 比照 M18 不讓畫面停在 BURST；三個標籤疊在 22 texel 間距的隊員頭上會重疊，且被 HUD 目標列遮住 |
| 2026-12-29 | `--acceptance=m20`：新訪客 `dev:grant --level=50` → 三人轉基礎職業 → 經面板對話框與確認晉升為 blood_berserker / chronomancer / trapper（真伺服器）→ 檢查等級、技能、裝備保留與 +10 技能點 → 技能頁 → 晉升後結算 → strip 與英雄對照圖；`--perf-party=base|promoted` 做 CPU 對照 | 驗收清單 |
| 2026-12-29 | M20 閒置 CPU 對照（同一 build、Lv 50 同隊伍、面板關閉、無新手引導與日誌，`--perf-party`，ps cputime 量 55 s，交替兩輪）：未晉升 2.40% / 2.69%，晉升後 2.45% / 2.70%，差距在量測雜訊內 | 進階職業只換精靈圖與技能，演出仍走共用閒置時鐘 |
| 2026-12-30 | M21 區域 4 照 GDD 7.2 區域總表：fogharbor 霧港群島（城鎮燈塔港，Lv 45–60），三張地圖 fogharbor_1 珊瑚淺灘 45–50、fogharbor_2 海盜船骸 50–55、fogharbor_temple 沉沒神殿 55–60（Boss fogbreath_clam 吐霧巨蜃、MVP abyssal_angler 深海鮟鱇，GDD 6.4 已列名），unlockAfter 接 redsand_nest；density 6、eliteRate 0.12 / 0.14 / 0.16、progressToBoss 150 / 180 / 200（延續 M19 遞增） | GDD 已有區域名、城鎮、三個地貌與 MVP 名，照用最簡單 |
| 2026-12-30 | 區域 4 的 14 隻怪物（11 一般、2 精英、1 Boss）、魂卡、cardPage 獎勵（防禦 +5%）與 3 件傳說（港霧斗篷 / 蜃珠法杖 / 誘光提燈劍）自訂，名稱依 GDD 1 命名規則（食物 / 器物 / 民俗：栗殼海膽、珊瑚茶杯精、紙燈籠水母、潮石獅、吐霧巨蜃等），全部用既有 DSL；試玩版沿用 `releaseGate: "post_demo"`（MAP_GATED、不排程、不能挑戰） | GDD 只有區域與 MVP 名；比照 M19 |
| 2026-12-30 | 鮟鱇的特色機制用既有元素反應表達：每 12 秒「提燈誘光」全隊感電 4 秒，期間牠的水屬性普攻觸發既有導電（GDD 5.4 conduct：50% 傷害分給半徑 3 內的隊友）；每 18 秒深海潮湧（水 ×1.2 全隊）；50% 熄燈召 3 隻紙燈籠水母 30 秒並詛咒全隊 8 秒；生命 ×2.2。觸發的 damage 動作不會引發反應（depth 1），所以導電只來自普攻 | 不新增效果種類；初版生命 ×1.6 時掉落裝隊伍 50 s，×2.2 後 7 組 65.7–110.3 s |
| 2026-12-30 | 怪物 fx 新增 `lure` / `abyss_tide` / `lights_out`（core `MONSTER_FX`，伺服器 idle.schema 共用同一份），只供客戶端演出；拿掉 fx 戰鬥結果相同（core 測試） | 比照 M19 沙鯨 fx；客戶端演出留給 M21 客戶端步驟 |
| 2026-12-30 | 底材：武器每 5 級延伸到 50 / 55 / 60（+13 主屬性 / 階，法杖 atk +4），盾 / 珠 / 箭袋與 5 種防具延伸到 48 / 60（延用 24→36 的階距），項鍊 / 戒指延伸到 60（maxMp +8、hit +4）；詞綴補 minIlvl 50 一階（同 M19 外推規則：下限 = 前一階上限，r 再遞減一次） | 延續 M19 規律；「bases/affixes up to ilvl 60（tier 50）」 |
| 2026-12-30 | 區域 4 一般怪用新掉落表 `fogharbor_normal`（數值同 redsand_normal） | 之後要單獨調區域 4 魂卡率時不動區域 3 |
| 2026-12-30 | M21 平衡目標 Lv 45→60 定 12–18 h：經驗曲線下 45→60 需要的擊殺數約是 30→45 的 1.8 倍（約 15 h）；sim `--progress=1 --hours` ≥ 36 加報 Lv 45→60、區域 4 首件傳說 / 首張魂卡、abyssal_angler（每個種子 Lv 60 的掉落裝隊伍）。結果 7 組 12.32–14.48 h、首件傳說 2.79–3.28 h、首卡 1.36–3.76 h、鮟鱇 65.7–110.3 s、區域 4 死亡 0 | GDD 14 只到 Lv 45；短跑與 16–35 h 跑的報表不變 |
| 2026-12-30 | 8 小時離線金幣（M21）：藍裝 settle fogharbor_1 Lv47 114 萬、fogharbor_2 Lv52 127 萬、神殿 Lv57 141 萬；進度跑掉落裝約 270–460 萬，超過商店一日消耗 2 倍，比照 M19 只提高新區域精煉金幣：`loot.refine.goldByIlvl` 加 `{ minIlvl: 46, mult: 2 }`（ilvl 55 一件 +0→+7 期望約 45 萬、一套約 404 萬，回到「一套 +7 ≈ 一次 8 h 掉落裝收入」）；區域 1–3（ilvl ≤ 45）不變 | 精煉是唯一隨 ilvl 放大的消耗；商店是固定日上限 |
| 2026-12-30 | M20 在區域 4 重量（藍裝、固定等級，未轉職同組對照）：坦克 / 輔助組 +10.0–13.2%（達標），含元素使的組合 +23.6–28.7%（Lv 50 珊瑚淺灘與神殿略超 25%）。不調整進階職業資料：差距主要來自範圍清怪的擊殺數，把隕火倍率降 17% 只少 0.3–0.7 個百分點，大砍會動到 M20 已驗收的 redsand_nest / 沙鯨結果 | 任務要求只在明確需要時調整；記為觀察項 |
| 2026-12-30 | 區域 4 的 14 隻怪物美術、鮟鱇 fx 演出、地圖背景與客戶端資料重匯留給 M21 客戶端 / 美術步驟：`art-compose` 測試暫時跳過這 14 隻（`M21_ART_PENDING`）；export-client-data 的魂卡文字表補 `healPower`（治療效果） | 本步驟只做 core / server / data |
| 2026-12-30 | 元素使組合在區域 4 轉職收益 +25–29%，略超 M20 目標上限 25%，不調整 | 來自範圍技清怪，降隕火倍率 17% 只少 0.3–0.7 pp；硬壓會動到已驗收的 M20，留待觀察 |
| 2026-12-30 | M21 美術：區域 4 的 14 隻怪物用 DCSS 32×32 tiles（CC0）重新上色成海霧色盤（栗殼海膽 lava_fish、珊瑚茶杯精 potion/pink（去投影）、海帶麵鰻 electric_eel、紙燈籠水母 jellyfish、響板蛤 snapping_turtle_shell、浮球河豚 giant_goldfish、霧笛蟾蜍 giant_toad、鹹魚幽魂 drowned_soul、火藥桶小鬼 imp、墨硯烏賊 kraken_head_new、潮石獅 statue_cat、繩結水手長 merfolk_fighter、珊瑚廟祝 merfolk_aquamancer、吐霧巨蜃 alligator_snapping_turtle_shell）；從已解壓的同一個 DCSS 包補 16 個檔，CREDITS.md 已記（當天 OpenGameArt 頁面對自動抓取回 403，以先前存下的頁面「License(s): CC0」與包內 LICENSE.txt 為證） | 沿用 M16–M19 的素材與後製，風格一致 |
| 2026-12-30 | 深海鮟鱇改用 big_fish（正面大嘴圓魚）深海藍色盤，`stamp` 畫提燈觸鬚、燈泡與兩排尖牙，Scale2x 後 fit 52×43，加外框 45 px 高，與沙鯨同為工作列上限；`cardAt` 框在提燈與牙；原本的 kraken_head_new 給墨硯烏賊。art-compose 測試改為「沙鯨與鮟鱇都高於其他所有怪、鮟鱇剛好 45 px」 | 45 px 是 96 px 工作列的上限，不能比沙鯨更高；正面圓魚的大嘴最像鮟鱇 |
| 2026-12-30 | 霧港三張地面：Kenney Tiny Dungeon 沙地 tile 逐格重新上色（珊瑚淺灘貝殼白沙、海盜船骸濕黑沙、沉沒神殿海綠淤泥）；道具：Tiny Farm 枯灌木染珊瑚粉、石塊染石板藍、圓麵包當貝殼，Tiny Dungeon 欄杆 / 木桶 / 寶箱 / 石碑、Tiny Farm 木箱 / 木桶、Tiny Town 石柱；全部在 x ≥ 84 texel，角色前不擋 | 比照 M19（道具在隊伍站位之後、地面先畫） |
| 2026-12-30 | 3 件區域 4 傳說圖示：港霧斗篷 cloak_2、蜃珠法杖 staff_7、誘光提燈劍 long_sword_2（只把紅寶石染成燈火金） | 比照 M19 `icon/legendary_<id>` |
| 2026-12-30 | 鮟鱇工作列演出（共用 3 Hz 閒置時鐘、不用 tween）：`lure` 在牠臉前亮提燈（icon/fx_lure）、每位隊員頭上出電花持續伺服器給的 durationMs（換算 tick）；這段期間收到 `reaction: conduct` 時隊員之間出電弧（icon/fx_arc），否則在前兩隻怪之間；`abyss_tide` 在隊員腳邊出海浪（icon/fx_tide），名稱標低一行以免與提燈同 tick 重疊；`lights_out` 全條變暗 6 tick（ColorRect），並在空的怪物格「原地」放 3 隻紙燈籠水母（不走入場 tween），之後照一般怪物由擊殺事件或 STALE_MS 移除；黑暗中再次熄燈不重複。4 個 fx 圖示程式繪製 | 能力事件沒有召喚數量，3 隻是顯示常數；比照 M18/M19 不讓畫面停在 BURST |
| 2026-12-30 | 魂卡冊頁的區域被 content.lockedGates 鎖住時，行尾加「試玩版未開放」（橘色、提示 MAP_GATED 文字）；MVP 事件若在被鎖地圖上，無法挑戰原因顯示 MAP_GATED 文字；`PanelModel.region_gated` 供兩處共用 | 比照 M19 地圖頁的試玩版標示 |
| 2026-12-30 | `--acceptance=m21`：新訪客 `dev:grant --level=45` → 轉職 → ilvl 45/48 普通裝 → 地圖頁（含試玩版鎖截圖）→ 魂卡冊（鎖 / 未鎖）→ MVP 頁列出深海鮟鱇 → 前往 fogharbor_1 結算、工作列播放；`--perf-map` 做 CPU 對照 | 驗收清單 |
| 2026-12-30 | M21 閒置 CPU 對照（同一 build、Lv 45 同隊伍與裝備、面板關閉，`--acceptance=m21 --perf-map`，ps cputime 量 55 s，交替兩輪）：fogharbor_1 2.33% / 2.16%，wheatfield_1 2.62% / 2.87%，霧港沒有比較貴 | 新怪與地面只換圖，演出走共用閒置時鐘 |
| 2026-12-30 | 召喚類能力演出事件帶 `summonId` / `count`（core emitFx 從 summon 動作取，`durationMs` 即存活時間；伺服器 ScriptEventDto 加 `count`），客戶端熄燈照它放水母、存活時間照伺服器（不再是 12 s STALE_MS），沒有 id 或沒有美術就不放；與 HEAD 比對：全部 MVP × Lv 30/45/60 × 3 種子的挑戰結果（去掉這兩欄）與 sim 輸出完全相同。傳導文字改黃色、Boss 血條 z_index 1 蓋在 45 px MVP 之上 | 協調者回饋：客戶端不重複伺服器數值 |
| 2026-12-30 | M22 區域 5 照 GDD 7.2 區域總表：skylibrary 浮空書庫（城鎮羽筆城，Lv 60–75），三張地圖 skylibrary_1 漂浮書架迴廊 60–65、skylibrary_2 墨水池 65–70、skylibrary_vault 禁書層 70–75（Boss bookshelf_colossus 書架巨像、MVP nameless_codex 禁書．無名典，GDD 6.4 已列名），unlockAfter 接 fogharbor_temple；density / eliteRate / progressToBoss 照 M21（6、0.12 / 0.14 / 0.16、150 / 180 / 200）；試玩版沿用 `releaseGate: "post_demo"`（MAP_GATED、不排程、不能挑戰） | GDD 已有區域名、城鎮、三個地貌與 MVP 名，照用最簡單 |
| 2026-12-30 | 區域 5 的 14 隻怪物（11 一般、2 精英、1 Boss）、魂卡、cardPage 獎勵（魔防 +5%）與 3 件傳說（批註戒 ring_60 / 書籤長弓 bow_70 / 無字之書 staff_75）自訂，名稱依 GDD 1 命名規則（器物 / 食物：書籤蛾、摺紙鶴、月餅紙鎮、茶漬軟泥、算盤帳房、書架巨像等），全部用既有 DSL；羽筆刺蝟卡原本是被擊中反刺，export-client-data 的魂卡文字表沒有這種觸發，改成暴擊傷害 +15% | GDD 只有區域與 MVP 名；比照 M21 |
| 2026-12-30 | 無名典機制「越拖越痛、火能燒書」只用既有 DSL：每 10 秒自身 buff `codex_pages`（傷害 +10%，maxStacks 6）；struck + `when.attackElement: fire` 25%（冷卻 6 秒）`removeBuff` 清掉全部書頁；每 16 秒全隊 mark 6 秒（+15% 受傷）；50% 召 3 隻書籤蛾 30 秒；生命 ×2.8（×2.2 時 57–77 s 太快）。fx 新增 `page_turn` / `burn_pages` / `erase_name` / `forbidden_chapter`（core `MONSTER_FX`），拿掉 fx 戰鬥結果相同（core 測試） | 7 組裡 6 組有火屬性技能，給隊伍組成一個看得見的差別，但沒有火也打得完（blade_guard,cleric,ranger 96.6 s） |
| 2026-12-30 | 底材：武器每 5 級延伸到 65 / 70 / 75（+13 主屬性 / 階，法杖 atk +4），盾 / 珠 / 箭袋與 5 種防具延伸到 72（延用 48→60 的階距），項鍊 / 戒指延伸到 75（maxMp +8、hit +4）；詞綴補 minIlvl 60、70 兩階（同 M19 外推規則：下限 = 前一階上限，r 再遞減；整數詞綴四捨五入後若沒變大就 +1） | 延續 M21 規律；每 10 級一階，區域 5 跨 60–75 所以兩階 |
| 2026-12-30 | M22 平衡目標 Lv 60→75 定 17–25 h：經驗曲線下 60→75 需要的擊殺數是 45→60 的 1.54 倍，M21 實測 13.5 h → 約 21 h，±4 h；sim `--progress=1 --hours` ≥ 52 加報 Lv 60→75、區域 5 首件傳說 / 首張魂卡、nameless_codex（每個種子 Lv 75 的掉落裝隊伍）。結果 7 組 17.06–20.96 h、無名典 65.8–106.0 s（140 場全殺）、區域 5 死亡 0 | GDD 14 只到 Lv 60 |
| 2026-12-30 | `skylibrary_normal` 一般怪魂卡 0.04%（區域 3 / 4 是 0.03%）：0.03% 時區域 5 首張魂卡 7 組 20 種子 0.89–4.08 h、40 種子 1.66–4.42 h，上界出界的組合多；首件傳說由全域保底決定，個別組合 1.71–1.75 h 略低於 2 h，不動保底（會改到區域 1–4），記為觀察項 | 只調區域 5 自己的資料 |
| 2026-12-30 | 8 小時離線金幣（M22）：藍裝 settle skylibrary_1 Lv62 153 萬、skylibrary_2 Lv67 179 萬、禁書層 Lv72 193 萬（與逐 tick 差 −0.6% ~ +3.3%）；進度跑掉落裝約 430–630 萬，比區域 4 高約 1.35 倍。延用 ×2 時一套 +7 只有收入的 0.85–1.0 倍，比照 M21 只提高新區域精煉金幣：`loot.refine.goldByIlvl` 加 `{ minIlvl: 61, mult: 2.5 }`（ilvl 70 一件 +0→+7 期望約 69 萬、一套約 622 萬，約收入的 1.05–1.25 倍，同 M21 比例）；ilvl ≤ 60 不變 | 精煉是唯一隨 ilvl 放大的消耗；商店是固定日上限 |
| 2026-12-30 | M22 美術（另一個代理人做、我驗收）：14 隻怪物用同一個已解壓 DCSS 包（CC0）的 17 個 tile 重新上色（書籤蛾 moth_of_suppression、摺紙鶴 phoenix、墨滴蝌蚪 azure_jelly、羽筆刺蝟 spiny_frog、月餅紙鎮 honeycomb、宣紙幽靈 scroll/blank_paper（不用白布幽靈 tile 以免像他作）、燭芯小鬼 fire_elemental、印章石偶 clay_golem、茶漬軟泥 brown_ooze、毛筆狐 hound、卷軸蠶 worm、算盤帳房 deep_dwarf_artificer、香爐抄經人 necromancer、書架巨像 stone_golem + speckle 書背）；無名典 book_of_the_dead Scale2x + fit [48,40]（42 px 高，比全區怪物高，但不到沙鯨 / 鮟鱇的 45 px：art-compose 測試只讓那兩隻到上限）；傳說圖示 ring_twisted / longbow_3 / book white；三張地面 Kenney Tiny Dungeon 重新上色、道具 x ≥ 86 texel；CREDITS.md 已記 | 沿用 M16–M21 的素材與後製 |
| 2026-12-30 | 無名典工作列演出（共用 3 Hz 閒置時鐘、不用 tween）：`page_turn` 在書旁翻一頁（icon/fx_page），名稱顯示「翻頁 N / 6」，N 是本場收到的翻頁事件數（顯示用，上限照 monsters.json maxStacks 6，伺服器才決定實際層數）；`burn_pages` 有頁數時在書上出火（icon/fx_burn）並歸零，沒頁數時（伺服器的觸發打在空書上）不畫；`erase_name` 每位隊員頭上出抹名記號，持續伺服器給的 durationMs；`forbidden_chapter` 書頁飛出（icon/fx_chapter）並照事件的 summonId / count / durationMs 原地放書籤蛾（與熄燈共用 `_summon_in_place`，但不變暗）；抹名 / 禁章的名稱標低一行；新的 MVP 開場頁數歸零。4 個 fx 圖示程式繪製 | 比照 M21 鮟鱇 |
| 2026-12-30 | `--acceptance=m22`：新訪客 `dev:grant --level=60` → 轉職 → ilvl 60 普通裝 → 地圖頁（捲到底，含試玩版鎖截圖）→ 魂卡冊（鎖 / 未鎖）→ MVP 頁列出無名典 → 前往 skylibrary_1 結算、工作列播放；`--perf-map` 做 CPU 對照。第一次跑時面板的自動結算搶在 backdate 之後，結算回 SETTLE_TOO_SOON，重跑通過（M21 同流程） | 驗收清單 |
| 2026-12-30 | M22 閒置 CPU 對照（同一 build、Lv 60 同隊伍與裝備、面板關閉，`--acceptance=m22 --perf-map`，ps cputime 量 55 s，交替兩輪）：skylibrary_1 2.49% / 3.04%，wheatfield_1 2.47% / 2.98%，書庫沒有比較貴（差 0.02–0.06 個百分點，雜訊內） | 新怪與地面只換圖，演出走共用閒置時鐘 |
| 2026-12-30 | M23 衝鋒後排（規則）：`monsters.json` 選填 `dive {chance, cooldownSec, target: lowest_hp / ranged / caster / back_random, speedMul}`。怪物站上前線時每 cooldownSec 擲一次 chance（只有帶 dive 的怪會擲，其餘地圖的 rng 序列與 HEAD 相同）；成功就越過前排走到目標後排的 x + 近戰距離，抵達後只打那位隊員。`ranged` = 物理後排、`caster` = 法術後排，沒有符合的就任一後排。前排近戰（從 frontX 量距離）打不到站在後排的衝鋒者，後排遠程可以 | 規格 7.1；用既有的一維位置，不另做座標系統 |
| 2026-12-30 | 前排對策只用通用規則、不加技能：衝鋒者越過每位活著的前排時那位前排擲 `combat.intercept`（clamp(0.35 + 0.5 × threat, 0, 0.85)），攔下就改打這位前排並走回前線；站在後排時每 `peel.intervalSec` 3 秒每位前排擲 `0.15 × (1 + threat)` 引回；目標倒下時結束衝鋒並依仇恨重選。從前線出發也算越過（起點等於前排 x 時一樣擲） | 規格建議值；雙前排兩次擲骰 → 完成路程的衝鋒約 68% 被攔 |
| 2026-12-30 | 衝鋒名單：區域 1 只有稻草人隊長（唯一 aggressive 精英，沒有四足野獸精英，0.15 / 12 s / back_random）；區域 2 bog_frog、glow_moth 0.2；區域 3 fennec_bandit 0.35 lowest_hp、sunbask_lizard 0.3 ranged；區域 4 kelp_noodle_eel 0.35、salted_fish_ghost 0.35、ropeknot_bosun 0.4；區域 5 origami_crane 0.4、quill_hedgehog 0.35、rice_paper_ghost 0.4、abacus_clerk 0.45。`data.ts` 擋 Boss / MVP 與非 aggressive；MVP / Boss 召喚的小怪都沒有 dive，所以 MVP、Boss、公會 Boss 戰結果與 HEAD 相同 | 規格 7.2 上限內；不讓 MVP 戰時間跑掉 |
| 2026-12-30 | 平衡（M23）：初值一輪即通過，沒有調 intercept / dive / frontShare。原組合 GDD 14 全達標；7 組 Lv 區間差 ±0.35 h；後排傷害占比 +1–2.4 個百分點、後排死亡 0.1–0.4 / h；無前排組死亡仍 0（同級怪打不死後排），前排的價值目前只在演出可見，記為觀察項並交給 Codex（threat / 嘲諷） | 見 docs/balance/m23-dives.md |
| 2026-12-30 | 演出腳本（M23）：怪物事件帶 `uid`（結算 = 視窗內序號、Boss 戰 = 戰鬥 uid），`kill` 帶最後一擊的 `member`；新增只供演出的 `hit`（member / uid / incoming / attack / result）、`charge`（uid / member / endMs / intercepted）、`peel`（member / uid）。結算的 cue 用 `new Rng(fnv1a32('script-cues:' + 輸入 rngState))`，主 rng 一次都不多抽；cue 只放進原本空著的毫秒（`insertAtFreeTimes`），既有事件時間不變。效率快取加 `divesPerKill`、`interceptRate` 給結算的 charge 用 | 規格第 6 節；core 測試守住結果與既有事件不變 |
| 2026-12-30 | 演出量上限：結算 `online.settle.scriptHits`（每殺 ≤ 3 筆含 50% 一筆反擊，整份 ≤ 240 筆，出手節奏前排 450 ms / 後排 600 ms）；MVP / 公會 Boss `online.mvp.scriptHitsPerSec` = 2（每秒最多 2 位出手者各一筆，最久沒出現的優先）。規格寫每秒 4 筆，但 180 秒的 MVP 會有 ~620 筆（> 500）、腳本 61 KB；2 筆時 ~340 筆、52 KB（cue 帶 monsterId）。預算：結算 < 32 KB、MVP < 64 KB（測試擋） | 8 h 結算腳本 1.0–2.2 KB → 2.1–4.3 KB；MVP 6–16 KB → 21–52 KB |
| 2026-12-30 | sim 新增 `deathsByMember`（固定地圖每人死亡 / h）、進度跑 `M23 deaths/h by member` 行（每人死亡、衝鋒 / h、被攔比例、引回 / h、團滅）；Combatant 記 `deaths`，CombatTotals 記 `dives / intercepts / peels / divesByMonster` | 規格 7.3 要量的項目 |
| 2026-12-30 | M23 第二輪（前排要在數字上有用）：`dive` 新增選填 `damageMul`（抵達後打目標的普攻倍率）與 `triggerRange`（離前線多近就擲衝鋒，免得全遠程隊伍在路上就把它打死）；區域 1–2 ×3.5 / 4、區域 3 ×6 / 7、區域 4–5 ×5 / 7，區域 3–5 chance +0.05；`combat.intercept` 改 0.9 / 0.5 / 0.95。藍裝固定跑：有前排死亡 ≤ 0.9 / h、經驗 −0.3 ~ −2.4%；無前排區域 3–5 死亡 0.8–5.3 / h、區域 1–2 為 0，但經驗只少 ≤ 1.7%（死亡只停 10 秒），掉落裝進度跑仍 0 死亡。原組合 GDD 14 全過 | 協調者要求；資料可調範圍內最接近目標，經驗懲罰需要另加規則 |
| 2026-12-30 | 區域 5 首張魂卡 80 種子複核（HEAD → M23）：2.29 → 1.77、2.08 → 2.56、1.12 → 1.03、1.40 → 1.07 h，全在 1–4 h，判為雜訊，掉率不調 | 20 / 40 種子偏低的組合在 80 種子回到區間 |
| 2026-12-30 | M23 客戶端站位：`Formation`（純計算）+ `ActorMotion`（每單位各自的時間參數化路徑：二次曲線、自己的速度 ±10%、0–80 ms 起步差、曲度，全部來自 id 的 FNV-1a hash，不用亂數）。盒子 = bodyW + 2；靜止線 0 / 1 之間 x 不可重疊（比規格「相鄰線才算」更嚴：96 px 高的 strip 上 3 texel 的深度差看起來就是穿模），線 2 只給「經過」（衝鋒繞過前排、繞過鄰居、召喚物散開），畫在最後面、不擋人。分離用加權 PAV（精確、整數、保序），隊伍單獨解，怪物群在隊伍前緣右側另解（怪物永遠推不動隊伍） | 規格第 1 節的 iters=4 推擠不保證收斂；要 200 組佈局零重疊 |
| 2026-12-30 | 職業錨點改為 後排 +30 / +6、前排 +78（第二位前排再往前 20），與規格 +44 / +14–26 不同：前後排中間留一隻衝鋒怪（≤ 27 texel）的空位，衝鋒者才有地方站在後排目標旁邊而不疊在前排身上；攔截時前排往回一步、把衝鋒者擋在兩排之間（不是擋在怪群裡：那裡沒空位）。寬 Boss / MVP 站在怪物區 68% 處（規格「中央偏右」；40% 會撞到置中的 MVP 標題），第二隻寬怪照順序排 | 實測截圖 |
| 2026-12-30 | 接戰時間：`hit` / `kill` / `charge` / `peel` 由 `ScriptQueue.peek_ahead` 提前 1.4 s 規劃（事件仍照時間 pop），近戰走到間距 4 → 170 ms 突進 3 texel 讓第 2 格攻擊影格（8 fps，125 ms）與間距 1 同時落在 tMs → 後退 2（有空位才退）→ 停留 2 s，6 s 內有下一擊就留著 → 各自走回；遠程 / 施法在 tMs − 飛行時間放箭（240 texel/s，100–450 ms）；受擊播 hurt、空間夠才後退 1。uid 以「腳本起點:uid」為鍵（結算每份腳本重新編號）；uid 不在場時只對沒有 uid 的同種怪退回比對 | 規格 3 |
| 2026-12-30 | 不穿模的移動：走回 home（含進場、補位）時若會撞進別人就讓一步（整段計畫延後 83 ms），讓超過 1 s 改走線 2 繞過；擊殺後屍體淡出 450 ms 期間仍擋路；進場從 home 右方固定 30 texel 出發（同一距離 = 起點不互疊）；召喚的小怪從召主身上走線 2 散開；砲台找隊伍中最近的空位，隊員不讓位 | live 驗收 153 次取樣 0 重疊 |
| 2026-12-30 | 運動預算：固定 83 ms（BURST）步進，位置一律整數 texel、值沒變不寫；`Stage.is_moving()`（170 ms 內真的會動、會播影格或有箭）才讓 main 的 FpsGovernor 進 BURST，停留中的單位不算；全部回到 home 後步進停止、零逐格工作。移動不用 tween；浮字 / 火花改取樣、淡出改 soft tween，都不撐 BURST | CLAUDE.md 8 |
| 2026-12-30 | MVP 演出：Boss 血條跟著 Boss 的 home（出場時重新定位）；能力名稱改成血條下方固定兩行（不再上飄）、同一行新名稱蓋掉舊的，不再與血條、或站在 Boss 前的近戰重疊；有 `hit` 的 MVP 腳本不再由 bossHp 補揮擊 | M22 截圖的翻頁 / 抹名問題 |
| 2026-12-30 | `PanelAcceptance.settle_retry`：結算遇 SETTLE_TOO_SOON 時等 Retry-After（沒有就 5 s）、重做 backdate 再結算，m22 / m23 驗收改用它 | M21 / M22 首跑的競態 |
| 2026-12-30 | `--acceptance=m23`：M22 隊伍前往 skylibrary_1（衝鋒最多的地圖），結算到腳本含 `charge` 為止，檢查 hit / uid / kill.member，關面板播放：每 100 ms 檢查零重疊、整數 texel、有人上前接戰、衝鋒者越過前排、結束後靜止；`tools/m23_preview.gd` 產生離線截圖 | 驗收清單 |
| 2026-12-30 | M23 strip CPU 對照（同一伺服器、Lv 60 同隊伍與裝備、skylibrary_1、面板關閉，每 30 s 自動結算播放戰鬥，`--acceptance=m22 --perf-map`，不開 perf-log，ps cputime 量 120 s，HEAD / 新版交替 3 對）：初版差約 +0.6 個百分點；最佳化後第 1 輪 HEAD 2.34 / 3.01 / 2.71%、新版 2.80 / 2.98 / 2.71%（中位數 2.71 → 2.80，+0.09），最終版第 2 輪 HEAD 2.47 / 2.26 / 2.57%、新版 2.25 / 2.53 / 3.09%（中位數 2.47 → 2.53，+0.06；逐對 −0.22 ～ +0.52）。中位數差在 ≤ 0.3 內；但戰鬥播放時兩版都在 2.3–3.0%，絕對值 < 2% 在 macOS 上連 HEAD 都達不到（每次重繪約 3 ms）。ROADMAP 效能那格先不勾，由使用者決定是否接受 | 量測：重繪次數按原因分（perf-log 暫時插樁，已移除）：BURST 一半來自浮字 tween、其次是箭矢、走回 home |
| 2026-12-30 | M23 每擊演出不刪，改成降低重繪：(1) 傷害數字 / MISS / 反應名 / 火花不用 tween，改成在本來就會畫的格（12 Hz 步進、3 Hz idle tick）取樣、整數 texel 上升（`Stage._decor`），不撐 BURST；(2) 生成淡入、死亡壓扁、掉落光柱、魂卡用 soft tween（`Stage.has_hard_tween`）：照當下的幀率跑，不單獨撐 BURST；(3) 排在某時間的裝飾（`_fx_at`）不再提前進 BURST；(4) 近戰 6 s 內還有下一擊就留在原地（`ENGAGE_MS`），不走回再走出，原地被別人的目標位占用時就讓開；揮擊後停留 3.2 → 2.0 s；後退一步前先確認空位；(5) 單位清單快取、look-ahead 只在新腳本或下一個未規劃事件進窗時才掃、pop 前先看最早時間 | BURST 佔比從 40–74% 降到 13–32%（HEAD 13–43%）；箭矢飛行與走位保留 12 Hz |
| 2026-12-30 | M23 第 3 輪：碰撞框改 2-D（`Formation.depth_overlaps`：同一休息 lane 才比 x，lane 0 / 1 互不衝突，lane 2 是超車道），兩名近戰可同時各接一隻怪、怪可從側翼包（`_flank`，一次一隻、包到的位置成為新 home）；靜止結算播放先把佇列中下 2 隻 spawn 提早上場（`_prespawn`，最多 3 隻在場、只在擊殺後或場上空時補，各自在自己的 kill tMs 死，結果不變），休息中的怪無逐幀工作；已站好的怪保留 home x（`STAY_WEIGHT`），新來的補最前空位；`_room_for` 計入鑽地的怪；MOVE 中被擋改走後方超車道（`reroute_behind`）、抵達時重疊就退回（`undo_arrival`），每步最後一道防線撤銷新產生的重疊；爆擊數字抖動改 hash；入場距離 30 → 18、投射物速度 240 → 320 減少重繪 | 驗收：只看到 1 隻怪、單列接戰 |
| 2026-12-30 | M23 第 3 輪 CPU（同上方法，交替 3 對 × 120 s）：最終版 HEAD 2.04 / 2.08 / 2.33%、新版 1.89 / 2.64 / 3.14%（中位數 2.08 → 2.64，+0.56；逐對 −0.15 / +0.56 / +0.81），超出 +0.3 預算；多上場的怪與包抄走位讓 BURST 時間變多。ROADMAP 效能項維持未勾，待使用者取捨（減少同場怪數或降低走位演出） | 效能預算 |
| 2026-12-31 | M23 互相突進不穿模：近戰規劃時突進終點要在整段突進 / 後退期間避開所有人已規劃的位置（`_clear_over`，含對方自己的突進），突進也納入每步最後的重疊修正（停在原位）；新增 `_revert_new_overlaps`：本步移動後才新產生重疊的單位（兩個互相踩進去的也一起）退回原位；只換 lane 也算移動。gdUnit 加互相突進與 60 組擁擠混戰 fuzz | 驗收第 2 次 guard 與怪物 2 texel 重疊 |
| 2026-12-31 | M23 CPU 第 4 次對照（caffeinate、交替 3 組、120 s、skylibrary_1、面板關閉，開 perf-log 量非 CALM 時間；ACTIVE 皆 0）：HEAD 1.93 / 2.23 / 2.29%（BURST 24 / 35 / 37%），新版 2.53 / 2.85 / 2.27%（BURST 34 / 44 / 27%），預先上場上限 2 隻（`Stage.PRESPAWN_EXTRA = 2`，未設為預設）2.61 / 2.58 / 2.64%（BURST 37 / 36 / 43%）。中位數 2.23 → 2.53（+0.30）/ 2.61（+0.38）；上限 2 沒有更省，雜訊比差距大 | 給使用者取捨 |
| 2026-12-31 | 視窗預設不置頂（使用者要求）：`project.godot` 移除 `always_on_top`，strip / mini、面板、日誌、設定、新手引導卡都讀 `WindowSettings.on_top`（`user://window.cfg`，預設 false）；「音效設定」改名「設定」，新增「視窗」區的「視窗置頂」勾選，選單也有同名勾選項，切換時立即套用到根視窗與其下所有非 popup、非 transient 的 `Window`（對話框是 transient，本來就跟著父視窗）。貼齊工作列（`screen_get_usable_rect`）、滑鼠穿透、5 FPS 判斷（`Window.can_draw()`）都不依賴置頂 | 工作列遊戲不該蓋住其他程式；Windows 上的實際行為待使用者實機確認 |
| 2026-12-31 | `--acceptance=m23` 穩定化（腳本競態，非遊戲 bug）：「結束後靜止」失敗是 session 每 30 s 自動結算各帶一段 30 s 腳本、常無間隙接續，95 s 內佇列一直不空（診斷印出 pending 36）；改為等進行中的結算完成、把 session 下次自動結算延後 120 s，再量最後一個 cue 後 6 s 內靜止。「衝鋒者越過前排」改逐幀追蹤（衝刺約 350 ms，慢幀時 100 ms 取樣會漏），被攔截的衝鋒可能被擋在前排前方，只要求未攔截的越過前排；「同場 3 隻」「2 組接戰」任一還沒看到時都延長到下一份自動結算腳本。m18–m21 在 backdate 後的結算改用 `settle_retry`。靜止失敗時印出 pending、`Stage.rest_blockers()` | 驗證者 3 次跑出 3 種失敗；本機 6 次加 CPU 負載重現 2 種 |
| 2026-12-31 | 客戶端 token refresh 改單一飛行（`ApiClient.refresh`，真 bug）：access token 過期時（例如睡眠後醒來），session 的自動結算與面板動作同時拿到 TOKEN_EXPIRED、各自拿同一把 refresh token 去換，伺服器把第二次當作重用（竊取）撤銷整個 session → UNAUTHORIZED，轉職失敗、盾牌 CLASS_CANNOT_USE。現在第二個請求等第一次 refresh 的結果；送出後 token 已被別的請求換新時直接用新 token 重送。實機重現：轉職途中 SIGSTOP 35 s、伺服器 dev clock 前進 20 min，舊版 2 次 refresh、轉職失敗，新版 1 次 refresh、驗收通過（2 次）；gdUnit 加並發測試 | 驗證者回報的 UNAUTHORIZED 與轉職失敗 |
| 2026-12-31 | M23 core 演出修正（結果不變）：bossFight 戰鬥結束時仍在衝鋒中的怪補一個 charge（endMs = 戰鬥結束）；`insertAtFreeTimes` 的 endMs 夾在 [tMs, maxMs]，settle 的 charge endMs 夾在視窗內；settle 的 charge 計入每殺 `maxPerKill` 的 cue 預算（擊殺那一擊永遠保留），整份腳本 cue ≤ `scriptHits.max`。前後對照 321 組（5 張地圖 × 15 seed × 4 種時長的 settle、5 隻 MVP × 3 seed、公會 Boss 6 組）：結算結果與非演出事件的雜湊完全相同，cue 總數 3702 → 3670 | M23 core 驗證的 3 個小問題 |
| 2026-12-31 | Windows 遮蔽偵測（`docs/plans/windows-occlusion.md` 做法 A）：新增 `OcclusionProbe`（`client/scripts/app/occlusion_probe.gd`），只在 `OS.get_name() == "Windows"` 啟用；每秒在把手區（strip 右端 `HANDLE_WIDTH`；mini 穿透時是上方 `MINI_BAR`，否則整個視窗）取中心與內縮 4 px 的左上、右下 3 點，換算螢幕座標（`window.position + 邏輯 × ui_scale`）呼叫 `DisplayServer.get_window_at_screen_position`；3 點都是 `INVALID_WINDOW_ID`（別的程式）連續 2 次 → 視為不能繪製（5 FPS、背景音效），任一點是自己的視窗就立即恢復。滑鼠在 strip 上或有開著的遊戲視窗時不判遮蔽；切換置頂、切換模式、滑鼠進入時重置。全螢幕程式在前景同樣會蓋住把手而被偵測。`--perf-log` 的 active 原因多 `occluded`。macOS 不變（沿用 `can_draw()` 的原生遮蔽狀態）。取樣函式可注入，gdUnit 測去抖動、恢復、自己視窗、覆寫、置頂 | CLAUDE.md 規則 8；Windows 上 `can_draw()` 只看最小化。實際行為待使用者 Windows 實機確認（ROADMAP Windows 項） |
| 2026-12-31 | Windows strip 只剩把手的問題（確認是真的，原始碼查證，未實機）：Godot 4.7.2 `window_set_mouse_passthrough` 在 Windows 用 `SetWindowRgn`，區域外不繪製（類別文件也寫明），原本只含把手的多邊形會讓 stage 整個看不見；`WINDOW_FLAG_MOUSE_PASSTHROUGH` 在 Windows 只是 `HTTRANSPARENT`，只轉給同一執行緒的視窗，點不到其他程式；游標下挖洞的試作也會讓洞內不繪製，放棄。暫行做法（`HitRegion`，只在 Windows）：區域 = 整個視窗（全部繪製），strip 與浮窗在 Windows **不穿透**（浮窗「點擊穿透」無效果）；hover（ACTIVE 30 FPS）只算把手區，由 `main.gd._input` 滑鼠移動判斷，游標停在 stage 上不維持 30 FPS；`OcclusionProbe` 不受影響，探測點改為該取樣時才計算（`is_due`）。正式做法是小型 GDExtension（把手獨立視窗 + stage 設 `WS_EX_LAYERED|WS_EX_TRANSPARENT`），需求與風險見 `docs/plans/windows-click-through.md`，尚未實作。macOS / Linux 不變。 |
| 2026-12-31 | 使用者決定不做 Windows 點擊穿透的 GDExtension；Windows 上 strip/mini 維持完整繪製、不可點擊穿透 | 使用者回覆 no；不引入 C++ 工具鏈 |
| 2026-12-31 | M25 區域 6 照 GDD 7.2：frostfang 霜牙雪嶺（城鎮冰泉驛站），三張地圖 frostfang_1 冰川裂谷 75–80、frostfang_2 雪怪洞窟 80–85、frostfang_ossuary 巨人遺骨 85–90（Boss ossuary_warden 骨塚守衛、MVP hrimthurs_king 赫列姆．霜巨人王，GDD 6.4 已列名），unlockAfter 接 skylibrary_vault；試玩版沿用 `releaseGate: "post_demo"`。等級從 GDD 原表 75–85 改成 75–90（協調者指定、與區域 1–5 一樣 15 級一區），霜巨人王 Lv 85 → 90；區域 7–8（ashabbey 85–95、mistisle 95–100）的等級區間等實作時再重排，資料先不動 | 最簡單、之後好改 |
| 2026-12-31 | M25 frostfang_1 / 2 eliteRate 0.15 / 0.15（不照 M22 的 0.12 / 0.14）：擊殺數被出怪節奏卡在約 20 / 分，0.12 時 frostfang_1 每分鐘經驗低於有 Boss 的禁書層，sim 跳過它；改後 75 → 80 → 85 依序換圖。剉冰精命中冰凍 0.2 → 0.15、霜湯圓死亡冰凍 2 → 1 層 | sim 路線與 GDD 的地圖順序一致 |
| 2026-12-31 | 霜巨人王機制（既有 DSL）：每 8 秒霜踏全隊冰凍 1 層（30 秒不消，第 3 層凍結 1 秒）、每 18 秒暴風雪、66% 霜骨傀儡 ×2 + 冰河之怒（全隊暈眩 5 秒）、33% 冰河之怒。初版 33% 是傷害 +30%、生命 ×3.0，7 組 65.9–132.1 s；只調生命 / 火抗 / 防禦時最快與最慢組比值固定約 2（區間寬度剛好 2 倍），改成兩次固定 5 秒冰封後生命 ×2.4，7 組 62.3–115.5 s（140 場全殺） | 見 docs/balance/m25-region6.md |
| 2026-12-31 | 演出事件 `ability` 新增選填 `status` / `stacks`（core `ScriptEvent`、server `ScriptEventDto`）：只有 target all、資料寫明 `stacks` 的 applyStatus trigger 才帶，值是活著的隊員目前最多的層數；凍結當下帶 freezeAtStacks（3）與 durationMs = freezeSec。讀狀態、不抽 rng，舊 MVP（鮟鱇誘光、無名典抹名沒寫 stacks）腳本逐字不變。客戶端 `Stage.FROST_TOLL = 3` 只用來顯示 n / 3 | 協調者要求演出事件帶 id / 數量 / 時間；客戶端不重算規則 |
| 2026-12-31 | M25 平衡目標 Lv 75→90 定 22–32 h：75→90 需要的擊殺數是 60→75 的 1.41 倍，M22 / M23 實測 19 h → 約 27 h ±5 h；sim `--progress=1 --hours` ≥ 76 加報 Lv 75→90、區域 6 首件傳說 / 首張魂卡、hrimthurs_king（每個種子 Lv 90 的掉落裝隊伍）；sim JSON 多 `mvp` 每場挑戰。結果 7 組 23.11–28.33 h、區域 6 死亡 0；首張魂卡 1.09–1.73 h；首件傳說 5 組 1.26–1.98 h 低於 2 h（全域保底，同 M22，未調） | GDD 14 只到 Lv 75 |
| 2026-12-31 | 8 小時離線金幣（M25）：藍裝 settle frostfang_1 Lv77 196 萬、frostfang_2 Lv82 220 萬、巨人遺骨 Lv87 225 萬（與逐 tick 差 −2.5% ~ +0.2%）；進度跑掉落裝約 580–840 萬，比區域 5 高約 1.2 倍。`loot.refine.goldByIlvl` 加 `{ minIlvl: 76, mult: 3 }`（ilvl 85 一件 +0→+7 期望約 98 萬、一套約 886 萬，約收入的 1.05–1.38 倍）；ilvl ≤ 75 不變 | 精煉是唯一隨 ilvl 放大的消耗 |
| 2026-12-31 | M25 衝鋒：冰柱蝙蝠 caster 0.45、裂谷狼崽 caster 0.45、霜牙山貓 lowest_hp 0.5、精英雪怪蠻兵 lowest_hp 0.5，冷卻 8 秒、triggerRange 7，**damageMul 8（狼崽 9）**；霜骨傀儡會被 MVP 召喚，不給 dive。初版照區域 4–5（damageMul 5、狼崽 ranged）時無前排 arcanist,ranger,cleric 死亡 0–0.5 / h，前排沒有數字價值（區域 4–5 是 1.0–1.5 / h）；只調衝鋒資料後無前排後排死亡 3.0 / 2.0 / 4.0 / h（藍裝 20 種子），有前排組 0（8 小時 ≤ 0.63）、經驗差 ≤ 0.2%。狼崽改打施法者是因為打 ranger 時 damageMul 到 10 都打不死；Lv 75 以下與霜巨人王不受影響 | 使用者要求前排要有作用；docs/balance/m23-dives.md 第二輪做法 |
| 2026-12-31 | M25 美術（另一個代理人做、我驗收）：14 隻怪物用同一個已解壓 DCSS 包（CC0）重新上雪白、冰藍、霜骨色（剉冰精 jelly + 糖漿、雪球土撥鼠 quokka_old、冰柱蝙蝠 bat、霜湯圓 giant_amoeba 粉餡、冰川寒蟹 apocalypse_crab、裂谷狼崽 wolf、雪怪幼崽 ice_beast、霜花菇 wandering_mushroom_old、骨風鈴 misc_lantern、霜骨傀儡 skeletal_warrior、霜牙山貓 felids/cat_8、冰泉巫祝 deep_elf_sorcerer〔避開檔名含黑名單詞的 tile〕、雪怪蠻兵 troll、骨塚守衛 death_knight）；霜巨人王 frost_giant_new Scale2x + fit [52,43]，45 px，畫上金冠，art-compose 測試讓它和沙鯨、鮟鱇一樣可到上限，魂卡肖像 cardAt [27,12]；傳說圖示 crystal_white / greatsword_1_new / longbow；三張地面用 Kenney Tiny Dungeon 重新上色、道具 x ≥ 86 texel，巨人遺骨的骷髏與肋骨從 DCSS curse_skull / bone 切出（`art-compose` 版面新增 rect / unshadow）；fx_stomp / blizzard / bone / wrath / frozen 由程式繪製；CREDITS.md 已記 | 沿用 M16–M22 的素材與後製 |
| 2026-12-31 | `--acceptance=m25`：新訪客 `dev:grant --level=75` → 轉職 → ilvl 72 / 75 普通裝 → 地圖頁（含試玩版鎖）→ 魂卡冊（鎖 / 未鎖）→ MVP 頁列出霜巨人王 → 前往 frostfang_1 結算、工作列播放；live 15 項一次通過；`--perf-map` 做 CPU 對照 | 驗收清單 |
| 2026-12-31 | M25 閒置 CPU 對照（同一 build、Lv 75 同隊伍與裝備、面板關閉，`--acceptance=m25 --perf-map`，ps cputime 量 120 s，交替 3 對）：wheatfield_1 2.21 / 2.60 / 2.93%，frostfang_1 2.35 / 2.53 / 2.69%（中位數 2.60 → 2.53），雪嶺沒有比較貴；絕對值同 M22 / M23 在 macOS 上高於 2% | 新怪與地面只換圖，演出走共用閒置時鐘 |
