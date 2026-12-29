# 試玩版之後的內容規劃（草案，2026-12-29）

試玩版範圍（M0–M17）已完成；剩下的未勾項目都要使用者提供 VPS / Windows / Steam。本文件排出接下來 3 個內容里程碑。
依 CLAUDE.md 第 4 節：規則先寫 core 測試 → 伺服器整合測試 → 客戶端顯示 → 美術；GDD 沒寫清楚的用最簡單的預設，記到 DECISIONS.md。

現況盤點（2026-12-29 讀資料所得）：
- `classes.json`：cleric 聖職者、shadowstep 影行者、artificer 機關師已有空殼（`enabled: false`，數值與 GDD 3.2 一致，武器沿用 staff+orb / sword / bow+quiver）。
- `skills.json` 只有 3 職業 24 招；**GDD 沒有這 3 職業的技能表**。
- `tools/art-map.json` 已有 `class/cleric`（0x72 wizzard_f）、`class/shadowstep`（lizard_m）、`class/artificer`（dwarf_m）與 `monster/sand_whale_saha`。
- `regions.json` 已有 redsand 赤砂荒原（Lv 30–45，`mvp: false`、無 cardPage）；`maps.json` 只有 7 張；`monsters.json` 中 sand_whale_saha（Lv 45 MVP）是空殼，魂卡已定義。
- `items.json` 底材最高 ilvl 30；`affixes.json` 詞綴 tier 最高 minIlvl 20；傳說 12 件都沒有 redsand 來源。
- 戰鬥已支援 party 目標、治療門檻（`healThreshold`）、召喚（`summon` action，`summonRewards: false`）、前排仇恨 `frontShare 0.7`。

---

## M18 三個基礎職業（優先 1，約 3–4 天）

**範圍**：開放 cleric / shadowstep / artificer，每職業 8 招（4 主動 + 4 被動），Lv 10 由 recruit 轉職，與現有 3 職業任意組隊。

**技能草案**（名稱原創，數值為 Lv 1 起始，最後以 sim 調整）：

| 職業 | 主動 | 被動 |
| --- | --- | --- |
| cleric 聖職者 | `holy_bolt` 聖光彈 single holy 1.5(+0.12) 3s；`mending_prayer` 癒合禱言 party 回復 10%(+1%) 最大生命 8s（生命 < 60% 才放）；`sanctum_ring` 聖環 aoe r=2 holy 1.0(+0.08) 8s；`blessing` 祝福 party 防禦 +15%(+1.5%) 10 秒，20s | `devotion` 虔誠 治療 +3%/級；`holy_affinity` 聖光親和 聖屬性傷害 +3%/級；`serene_mind` 寧靜 MP 回復 +5%/級；`exorcism` 驅邪 對 undead / demon +3%/級 |
| shadowstep 影行者 | `twin_fang` 雙牙 single 2 hits 0.8(+0.06) 2s；`shade_strike` 影襲 single dark 1.6(+0.12) 5s 詛咒 30%；`venom_edge` 淬毒刃 single poison 0.6(+0.05) 4s 必上 2 層毒；`smoke_veil` 煙幕 self 閃避 +30(+2) 6 秒，15s | `keen_edge` 鋒銳 暴擊 +1%/級；`shadow_dance` 影舞 閃避 +2/級；`toxin_lore` 毒理 中毒每層傷害 +4%/級；`execution` 處決 暴擊傷害 +3%/級 |
| artificer 機關師 | `bolt_volley` 弩機連射 single 3 hits 0.5(+0.04) 3s；`gear_turret` 齒輪砲台 召喚 12 秒，25s；`oil_bomb` 油彈 aoe r=2 fire 1.1(+0.09) 8s 灼燒 30%；`spring_snare` 彈簧夾 single earth 1.0(+0.08) 10s 必定束縛 | `tinkering` 機關精通 召喚物傷害 +4%/級；`scavenger` 拾荒 金幣尋找 +2%/級；`lucky_find` 好眼力 魔法尋找 +1.5%/級；`steady_aim` 穩定瞄準 命中 +3/級 |

**觸及點**
1. core（先寫測試）：`skills.json` 24 → 48；`classes.json` 三職業 `enabled: true`；`online.account.classStarterItems` 補 cleric staff_1、shadowstep sword_1、artificer bow_1；`combat.json` 新增召喚物 `gear_turret` 定義。測試：每招一個施放 / 效果測試、治療只在 < 60% 放、砲台不計擊殺獎勵、兩個前排時 `frontShare` 平分。
2. 若 DSL 缺「召喚物傷害加成」或「中毒層傷害加成」stat key：在 `schemas.ts` StatKey 加 key（不改公式結構），記 DECISIONS。
3. server：轉職 API 不需改（core 驗 `enabled`）；整合測試補 3 職業轉職 + 起始武器 + 預覽。
4. client：`pnpm export-client-data` 重匯；技能樹頁、轉職選單顯示 6 職業（排版要放得進 1280×720）；`sim_gear.json` 補新職業白裝預設。
5. 美術：三職業英雄圖已在 art-map；補技能圖示（沿用現有圖示來源或程式圖示）、聖光 / 毒 / 砲台的演出（程式粒子即可）；若下載新素材只收 CC0，記 `client/assets/art/CREDITS.md`。

**sim / 平衡驗收**（GDD 14 的數字套到新組合，20 種子中位數）
- 測 4 組：`blade_guard,cleric,ranger`、`shadowstep,arcanist,ranger`、`blade_guard,arcanist,artificer`、`shadowstep,cleric,artificer`。
- 每組：Lv 1→15 45–90 分、Lv 15→30 3–5 小時、wheatfield_1 每小時擊殺 600–1000、同等級地圖死亡 < 3 / 小時、great_mochi（Lv 15）60–120 秒。
- 公平性：每組每小時經驗與原 `blade_guard,arcanist,ranger` 差距 ±20% 內；artificer 的金幣加成讓每小時金幣不超過基準 +25%。
- 原組合的 GDD 14 指標不得退步（回歸）。

**風險**：補師讓死亡趨近 0、拉高可打的地圖等級（以「死亡 < 3」為下限、經驗 ±20% 為上限把關）；砲台召喚加重戰鬥模擬耗時（單次效率計算仍須 < 50 ms）；shadowstep 前排但血量低，雙前排時容易 burst_death。

---

## M19 區域 3 赤砂荒原（優先 2，約 4–6 天）

**範圍**：3 張地圖、15 隻怪（11 一般、2 精英、1 Boss、MVP sand_whale_saha）、魂卡頁、ilvl 31–45 的底材與詞綴 tier、3 件傳說、第 3 隻全服 MVP。

**地圖草案**（沿用 GDD 7.3 遞增規律）

| id | 名稱 | Lv | density | eliteRate | progressToBoss | boss | mvp | unlockAfter |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| redsand_1 | 風蝕石柱 | 30–35 | 5 | 0.10 | 120 | — | — | mossgrove_hollow |
| redsand_2 | 沙海沉船墳場 | 35–40 | 5 | 0.12 | 150 | — | — | redsand_1 |
| redsand_nest | 沙鯨巢穴 | 40–45 | 6 | 0.14 | 180 | sandpit_wormmother | sand_whale_saha | redsand_2 |

**怪物草案**（依 GDD 1 命名規則；避開 RO 怪名如 golem / mimic / pirate skeleton；最後以 ip-check 為準）
一般：`datepalm_crab` 椰棗寄居蟹 31 beast earth、`tumble_cactus` 滾草仙人掌 32 plant wind、`hourglass_beetle` 沙漏甲蟲 33 insect earth、`spice_jar_sprite` 香料罐精 34 spirit fire、`fennec_bandit` 耳廓狐盜 35 beast wind、`sunbask_lizard` 曬日蜥 36 beast fire、`canvas_ray` 帆布魟 37 beast wind（flyer）、`rusted_anchor_walker` 鏽錨行者 38 construct water、`barnacle_deckhand` 藤壺甲板手 39 undead water、`copper_kettle_lurker` 銅壺伏怪 41 construct fire、`mirage_moth` 蜃氣蛾 43 insect dark。
精英：`camelbell_brigand` 駝鈴盜首 40 humanoid fire、`drowned_helmsman` 沉船舵手 42 undead water。
Boss：`sandpit_wormmother` 流沙蠕母 44 beast earth。MVP：`sand_whale_saha` 沙鯨．薩哈 45（補能力：例如 50% 血量潛沙 3 秒無敵後全體地屬性衝擊）。
數值全部走 GDD 6.2 公式（例：Lv 45 MVP HP 約 17 萬）。

**觸及點**
1. core（先寫測試）：`monsters.json` +14、補 sand_whale_saha 能力；`maps.json` +3；`cards.json` +14 張一般 / 精英 / Boss 卡；`regions.json` redsand 補 `cardPage`（建議 `magicFind +3%`）並 `mvp: true`；`items.json` 每類底材補 ilvl 35 / 40 / 45（武器每 5 級一階、防具每 12 級一階照舊延伸）；`affixes.json` 各詞綴補 minIlvl 30 / 40 tier（數值依現有 tier 間比例外推）；`legendaries.json` +3（來源：redsand 全區、sandpit_wormmother、sand_whale_saha）。validate 需通過外鍵。
2. server：MVP 排程依 `maps.mvpId` 自動納入（不改程式）；整合測試：redsand_1 解鎖條件、第 3 隻 MVP 排程與挑戰、排行榜多一榜。
3. client：地圖選擇頁、魂卡冊頁籤、MVP 倒數多一張圖；背景色票 `redsand_*`。
4. 美術：`tools/art-map.json` 新增 14 隻怪物 key，優先用已引進的 DCSS（CC0）tiles 以 ramp 調成沙漠配色；找不到的用 `art-finish` 程式繪製；地圖背景可找 CC0 沙漠 tileset（Kenney 等），出處逐一記 CREDITS.md。

**sim / 平衡驗收**（20 種子中位數）
- Lv 30→45：**7–11 小時**（GDD 未定，見下方待定 #1）。
- sand_whale_saha 擊殺時間（Lv 45 隊伍、掉落裝）：60–120 秒（比照 great_mochi）。
- 區域 3 同等級地圖死亡 < 3 / 小時；`canClear` 在 levelRange 下限為 true。
- 區域 3 第一件傳說：進區後 2–6 小時內（含保底）；第一張魂卡 1–4 小時。
- 8 小時離線結算與逐 tick sim 差距 < 15%（沿用 M5 標準）。
- 金幣：8 小時離線收入記錄到 DECISIONS，與商店一日消耗（約 49 萬）比較，超過 2 倍就提高商店或精煉金幣消耗。

**風險**：level^1.35 的怪物 HP 與 level^3 的經驗曲線讓區域 3 時長偏長（推算約 9 小時），需微調 xp tierMult 而非改公式；ilvl 外推的詞綴讓舊區域裝備瞬間淘汰；新增 14 張卡後魂卡冊頁籤排版。

---

## M20 第一批進階職業（優先 3，草案，未寫入 ROADMAP）

Lv 50 轉進階；區域 4 霧港群島（45–60）開放前需要。先做三個原始職業的 6 個進階（blood_berserker、oathshield、elementalist、chronomancer、hawkeye、trapper），每職業 4 主動 + 4 被動並繼承基礎技能。GDD 沒有任何進階技能表，需整批設計。驗收：Lv 50 轉職後同組隊伍每小時經驗提升 10–25%。之後再接區域 4、轉生（Lv 100）、難度分級。

---

## GDD 未定義處與預設（實作時記 DECISIONS.md）

1. **Lv 30→45 時長**：GDD 14 只到 Lv 30。依經驗曲線外推（15→30 約 4 小時，需經驗 / 每隻經驗比值增加約 2.3 倍）定 7–11 小時。
2. **三職業技能表**：GDD 4.3 只有 3 職業；採上表草案。
3. **武器類型**：GDD 9.1 只有 sword / staff / bow；沿用 classes.json 現有設定（cleric staff+orb、shadowstep sword、artificer bow+quiver），不新增 dagger / hammer 底材。
4. **雙前排仇恨**：`frontShare 0.7` 由前排平分，後排平分其餘 30%。
5. **同職業重複**：允許隊伍內重複職業（不加限制最簡單）。
6. **區域 3 怪物、地圖、Boss、魂卡頁加成、傳說**：GDD 只有 MVP 名稱；採上表草案。
7. **詞綴 / 底材 ilvl 30 以上**：依現有 tier 間比例外推。
8. **砲台等召喚物**：不給擊殺獎勵（沿用 `summonRewards: false`），血量與攻擊以召喚者 atk 的倍率計。

## 需要使用者決定的事項

- **試玩版是否包含新內容**：Steam 新品節試玩版要維持 3 職業 / 區域 1–2，還是一起開放？建議用資料旗標（例如 `online.json` 的內容上限）讓試玩版維持原範圍、正式版開放。這是產品範圍的方向決定。
- 無涉及金流或個資的項目。其餘（部署主機、Steam 金鑰、Windows 實機確認）沿用先前待辦。
