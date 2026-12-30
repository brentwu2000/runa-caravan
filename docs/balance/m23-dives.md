# M23 衝鋒後排：平衡結果

日期 2026-12-30。規格見 `docs/plans/combat-formation.md` 第 6–7 節；資料在 `packages/core/data/monsters.json`（`dive`）、`combat.json`（`intercept` / `peel`）、`online.json`（`settle.scriptHits`、`mvp.scriptHitsPerSec`），決定記在 DECISIONS.md。

指令（同 M22，seed 1000 起 20 種子中位數）：

- 進度：`pnpm sim -- --progress=1 --seeds=20 --seed=1000 --hours=56 --party=<組合>`（報表新增 `M23 deaths/h by member` 一行：每位隊員死亡 / 小時、每小時衝鋒數、被攔下比例、引回 / 小時、團滅數）。
- 固定地圖 + 8 小時結算對照：`pnpm sim -- --map=<地圖> --level=<Lv> --gear=blue --hours=8 --seeds=20 --seed=1000 --freeze=1`（同樣多一行每人死亡 / 小時與衝鋒統計）。
- HEAD 對照：同指令在 `415be4e` 的 worktree 跑一次，括號內是 HEAD 的值。

## 第二輪（現行數值）：讓前排在數字上有用

第一輪（下方各節）衝鋒只有演出效果：無前排隊伍死亡仍是 0。第二輪只改資料與兩個選填欄位：

- `dive.damageMul`：抵達後打目標後排的普攻倍率；`dive.triggerRange`：離前線這麼近就擲衝鋒（不必等走到接觸距離，全遠程隊伍才不會在路上就把它打死）。
- 區域 1–2（稻草人隊長、bog_frog、glow_moth）：damageMul 3.5、triggerRange 4；區域 3（fennec_bandit、sunbask_lizard）：damageMul 6、triggerRange 7；區域 4–5：damageMul 5、triggerRange 7；
  區域 3–5 的 chance 各 +0.05（0.35–0.5，規格上限內），冷卻不變。
- `combat.intercept` 0.35 / 0.5 / 0.85 → **0.9 / 0.5 / 0.95**：有前排時幾乎每次都攔得下（完成路程的衝鋒約 9 成被攔；固定跑被攔比例 61–74%，其餘多半在路上被打死）。

固定地圖（藍裝、凍結等級、10 種子 × 1 h；括號 = 拿掉全部 dive）：

| 地圖 Lv | 原組合 死亡/h | 原組合 經驗/h | blade_guard,cleric,ranger 死亡 / 經驗 | **無前排 arcanist,ranger,cleric 死亡/h** | 無前排 經驗/h |
| --- | --- | --- | --- | --- | --- |
| mossgrove_2 22 | 0（0） | −1.2% | 0 / −0.3% | 0（0） | ±0 |
| redsand_2 37 | 0.1（0.1） | −0.9% | 0 / −0.1% | 2.7（0），區域 3 三張圖 0.8–2.7 | −1.2% |
| fogharbor_1 48 | 0.9（0.2） | −0.6% | 0 / −0.6% | **5.3**（0） | −1.6% |
| fogharbor_2 52 | 0.3（0） | −2.1% | 0 / +0.3% | **3.7**（0） | −0.2% |
| skylibrary_1 62 | 0.3（0） | −2.3% | 0.1 / +0.5% | **4.5**（0） | −1.7% |
| skylibrary_2 67 | 0（0） | −2.3% | 0 / −2.4% | 1.5（0） | −1.0% |

- 有前排的隊伍：死亡 ≤ 0.9 / h、經驗 −0.3 ~ −2.4%（目標 ±5% 內）。
- 無前排：區域 3–5 後排死亡 0.8–5.3 / h（多半落在 2–6），區域 1–2 為 0（溫和）。經驗只少 0.2–1.7%：死亡只讓一人 10 秒不能出手，**沒有達到 −10~−25%**。要讓經驗也掉，得加「死亡懲罰」類規則，不在資料可調範圍。
- 黃裝（同圖）無前排 0.1–2.8 / h、原組合 ≤ 0.4 / h。
- `ranger,shadowstep,arcanist` 其實有前排（shadowstep 是 `row: front`），量出來跟有前排組一樣（≤ 1.5 / h）。
- **進度跑（掉落裝，20 種子）**：無前排組各地圖死亡中位數仍為 0。進度跑的掉落裝比藍 / 黃預設強很多，同級怪打不動；衝鋒的懲罰只對裝備普通的隊伍有感。

進度跑 GDD 14（20 種子中位數，9 組）：原組合全部達標（Lv1→15 61 分、15→30 4.04 h、30→45 8.21 h、45→60 13.32 h、60→75 19.08 h、無名典 79.8 s）。
7 組 Lv 各段與 HEAD 差 ≤ 0.46 h，全部在目標內。剩下的 MISS 都是「進區首件傳說 / 首張魂卡」：
blade_guard,arcanist,artificer 區域 5 傳說 1.77 h、shadowstep,cleric,artificer 區域 5 魂卡 0.63 h、blood_berserker 組區域 5 魂卡 0.78 h，屬於擲骰雜訊（見下）。
另有 shadowstep,arcanist,ranger 的 wheatfield_3 入場死亡 3.0 / h，剛好在門檻上。

**80 種子複核區域 5 首張魂卡（HEAD → M23）**：原組合 2.29 → 1.77 h、blade_guard,cleric,ranger 2.08 → 2.56 h、blood_berserker 組 1.12 → 1.03 h、oathshield 組 1.40 → 1.07 h，全部在 1–4 h；這 4 組在 80 種子下沒有任何 GDD 14 MISS。
有升有降，確認 20 / 40 種子的偏低是雜訊，掉率不調。

8 小時結算 vs 逐 tick（原組合、藍裝）：mossgrove_2 −0.6%、redsand_2 −4.1%、fogharbor_2 −1.0%、skylibrary_1 −3.8%（擊殺），全部在 15% 內。

> 以下第一輪各節的衝鋒參數與統計已被本節取代，留作對照。

## 衝鋒名單（DECISIONS 2026-12-30）

| 地區 | 怪物 | 類型 | chance / cooldown / target / speedMul |
| --- | --- | --- | --- |
| 1 麥田 | scarecrow_captain（精英） | humanoid biped | 0.15 / 12 s / back_random / 1.5 |
| 2 翠苔森林 | bog_frog | 四足野獸 | 0.2 / 10 s / back_random / 1.6 |
| 2 | glow_moth | 飛行昆蟲 | 0.2 / 10 s / caster / 1.6 |
| 3 赤砂 | fennec_bandit | 快速野獸（盜賊） | 0.35 / 8 s / lowest_hp / 1.8 |
| 3 | sunbask_lizard | 快速野獸 | 0.3 / 8 s / ranged / 1.8 |
| 4 霧港 | kelp_noodle_eel | 快速野獸 | 0.35 / 8 s / ranged / 1.8 |
| 4 | salted_fish_ghost | 飛行 undead | 0.35 / 8 s / caster / 1.6 |
| 4 | ropeknot_bosun（精英） | 刺客型 humanoid | 0.4 / 8 s / lowest_hp / 1.6 |
| 5 浮空書庫 | origami_crane | 飛行 | 0.4 / 8 s / caster / 1.8 |
| 5 | quill_hedgehog | 快速野獸 | 0.35 / 8 s / ranged / 1.8 |
| 5 | rice_paper_ghost | 飛行 undead | 0.4 / 8 s / caster / 1.6 |
| 5 | abacus_clerk（精英） | humanoid | 0.45 / 8 s / lowest_hp / 1.6 |

- 只給 `behavior: aggressive` 的一般 / 精英怪（`data.ts` 擋 Boss、MVP 與 ranged / passive / summoner）；MVP 與 Boss 召喚出的小怪（mini_mochi、paper_lantern_jelly、bookmark_moth）都不衝鋒，所以**所有 MVP / Boss 戰與公會 Boss 的結果跟 HEAD 逐字相同**（見最後一節）。
- 區域 1 沒有四足野獸精英，改用唯一的 aggressive 精英稻草人隊長（chance 0.15、冷卻 12 s，規格上限內）。
- 區域 3 沒有非召喚、非遠程的 humanoid / demon；赤砂盜狐（fennec_bandit，也會被駝鈴盜匪召喚）用 lowest_hp 當刺客型。
- 攔截 `{ base 0.35, perThreat 0.5, max 0.85 }`、引回 `{ intervalSec 3, chance 0.15 }`，用規格建議值，沒有再調（見下方「調整」）。

## GDD 14 指標（20 種子中位數；括號 = HEAD）

| 組合 | Lv1→15 (分) | 15→30 (h) | 30→45 | 45→60 | 60→75 | 沙鯨 s | 鮟鱇 s | 無名典 s | 大麻糬藍 s |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 原 blade_guard,arcanist,ranger | 61 (60.5) | 4.03 (4.06) | 8.28 (8.37) | 13.32 (13.42) | 18.89 (18.99) | 77.2 (78.1) | 71.1 (76.0) | 84.5 (81.6) | 79.3 (79.3) |
| blade_guard,cleric,ranger | 62 (61.5) | 4.38 (4.39) | 8.79 (8.68) | 14.14 (13.94) | 20.31 (20.33) | 95.6 (95.6) | 101.3 (105.3) | 90.4 (96.6) | 86.8 (86.8) |
| shadowstep,arcanist,ranger | 61.5 (60.5) | 4.08 (4.12) | 8.32 (8.43) | 13.23 (13.55) | 18.90 (19.16) | 71.1 (75.1) | 65.7 (68.7) | 74.8 (79.2) | 83.6 (83.6) |
| blade_guard,arcanist,artificer | 61 (60) | 4.02 (4.01) | 8.26 (8.32) | 13.17 (13.34) | 19.00 (18.91) | 82.1 (88.0) | 84.7 (85.5) | 96.0 (100.1) | 85.2 (85.2) |
| shadowstep,cleric,artificer | 62 (62.5) | 4.53 (4.53) | 9.15 (9.13) | 14.49 (14.48) | 20.94 (20.96) | 101.1 (103.3) | 112.7 (117.5) | 103.5 (106.0) | 95.0 (95.0) |
| 進階 blood_berserker,elementalist,hawkeye | 61 (60.5) | 4.03 (4.06) | 8.28 (8.37) | 12.19 (12.32) | 17.09 (17.06) | 77.2 (78.1) | 61.6 (65.7) | 66.7 (65.8) | 79.3 (79.3) |
| 進階 oathshield,chronomancer,trapper | 61 (60.5) | 4.03 (4.06) | 8.28 (8.37) | 13.07 (13.05) | 18.52 (18.49) | 77.2 (78.1) | 91.2 (95.9) | 85.7 (85.1) | 79.3 (79.3) |
| 無前排 arcanist,ranger,cleric | 59 (59) | 3.68 (3.70) | 7.47 (7.40) | 11.93 ✗ (11.79 ✗) | 17.35 (17.03) | 76.1 (74.0) | 77.1 (73.0) | 74.3 (67.6) | 76.8 (76.8) |
| 雙前排 blade_guard,shadowstep,arcanist | 62 (61) | 4.51 (4.45) | 9.30 (9.22) | 14.73 (14.69) | 20.38 (20.69) | 82.1 (82.9) | 83.1 (88.7) | 88.0 (94.2) | 76.5 (76.5) |

- **原組合（GDD 14 的試玩基準）全部達標**，與 HEAD 一樣沒有 MISS；wheatfield_1 每小時擊殺 805、首件傳說 4.36 h、首張魂卡 1.29 h、各地圖同級死亡全 0。
- 7 組的 Lv 區間時間差都在 ±0.35 h 內（HEAD 本身的種子雜訊同量級），全部在目標區間。MVP 時間有升有降（−6 ~ +3 s），因為 Lv 45 / 60 / 75 那一刻的掉落裝不同（地圖戰鬥 rng 序列變了）；MVP 戰本身不變。
- 新出現的 MISS 只有「進區後首件傳說 / 首張魂卡」：blade_guard,cleric,ranger 區域 5 魂卡 0.99 h、shadowstep,arcanist,ranger 區域 5 傳說 1.42 h、blood_berserker 組區域 5 魂卡 0.83 h、雙前排組霧港傳說 1.97 h。掉率與保底完全沒動，這是掉落擲骰序列改變造成的抽樣雜訊（M22 同指標 20 / 40 種子就相差 0.5–1 h）；40 種子複核見下節。
- 無前排組的 Lv 45→60 11.93 h（HEAD 11.79 h）與 wheatfield_3 入場死亡 6/h 在 HEAD 就沒達標，不是本里程碑造成的（無前排組不在 GDD 14 的範圍）。

## 40 種子複核（出現新 MISS 的組合；括號 = HEAD 40 種子）

| 組合 | 區域 3 傳說 / 魂卡 | 區域 4 傳說 / 魂卡 | 區域 5 傳說 / 魂卡 | mossgrove_2 入場死亡 / h |
| --- | --- | --- | --- | --- |
| blade_guard,cleric,ranger | 4.00 (3.44) / 2.23 (2.34) | 3.24 (2.68) / 3.17 (1.97) | 2.93 (2.41) / **0.87 ✗** (2.92) | 0 |
| shadowstep,arcanist,ranger | 3.33 (3.03) / 2.24 (2.73) | 2.35 (3.67) / 2.89 (2.31) | 2.67 (1.75 ✗) / 1.31 (1.67) | 0.5 (0) |
| blood_berserker,elementalist,hawkeye | 3.01 (2.87) / 2.18 (2.55) | 3.36 (2.78) / 2.15 (1.63) | 2.54 (2.01) / **0.94 ✗** (1.35) | 0 |
| oathshield,chronomancer,trapper | 3.01 (2.87) / 2.18 (2.55) | 3.34 (2.70) / 2.56 (1.37) | 3.35 (2.43) / **0.89 ✗** (1.35) | 0 |
| 雙前排 blade_guard,shadowstep,arcanist | 3.90 (3.53) / 2.76 (3.43) | 2.97 (3.80) / 2.43 (3.55) | 2.57 (2.87) / 1.37 (2.83) | 2.0（3.0） |

- 20 種子的區域 4 / 5 傳說 MISS（1.42、1.97 h）在 40 種子都回到區間內（2.67、2.97 h），確認是雜訊；雙前排組 mossgrove_2 入場死亡 2.0 / h（HEAD 3.0）。
- **區域 5 首張魂卡**在 40 種子仍有 3 組偏低（0.87–0.94 h，HEAD 1.35–2.92 h）。魂卡掉率（`skylibrary_normal` 0.04%）、擊殺數（±1.5%）都沒變，差別只來自掉落擲骰序列（地圖戰鬥 rng 多了衝鋒擲骰）；M22 同指標本來就落在 0.74–3.04 h 邊界附近。本里程碑不調掉率（那是 M22 的旋鈕，不是衝鋒），記為觀察項：建議 80 種子再量，若仍偏低再把 `skylibrary_normal.cardChance` 調回 0.035%。

## 衝鋒統計（進度跑 56 h 中位數）

| 組合 | 衝鋒 / h | 被攔下 | 引回 / h | 死亡 / h（每人） | 團滅 |
| --- | --- | --- | --- | --- | --- |
| 原 blade_guard,arcanist,ranger | 26.8 | 19% | 0 | 0 / 0 / 0 | 0 |
| blade_guard,cleric,ranger | 34.3 | 25% | 0 | 0 / 0 / 0 | 0 |
| shadowstep,arcanist,ranger | 24.9 | 24% | 0 | 0 / 0 / 0 | 0 |
| blade_guard,arcanist,artificer | 25.8 | 19% | 0 | 0 / 0 / 0 | 0 |
| shadowstep,cleric,artificer | 34.8 | 29% | 0.06 | 0 / 0 / 0 | 0 |
| blood_berserker,elementalist,hawkeye | 11.8 | 17% | 0 | 0 / 0 / 0 | 0 |
| oathshield,chronomancer,trapper | 21.1 | 17% | 0 | 0 / 0 / 0 | 0 |
| 無前排 arcanist,ranger,cleric | 7.1 | 0%（不能攔） | 0 | 0 / 0 / 0 | 0 |
| 雙前排 blade_guard,shadowstep,arcanist | 52.1 | 28% | 0.23 | 0 / 0.018 / 0.018 | 0 |

- 「被攔下」以**開始的衝鋒**為分母。衝鋒者常在路上就被打死或凍住（skylibrary_1 原組合 1 小時：開始 137、抵達 68、攔下 31、途中死亡 38），完成路程的衝鋒裡單前排約 31%、雙前排約 68% 被攔下，符合 0.35 一次 / 兩次擲骰的期望。
- 引回幾乎不發生：衝鋒者在後排平均活不到 3 秒。
- 無前排組衝鋒反而最少：全遠程隊伍在射程 10 外就把怪打死，怪物很少走到前線擲骰。

固定地圖（藍裝、凍結等級、10 種子 × 1 h，`blade_guard,arcanist,ranger` vs 同組拿掉全部 `dive`）：

| 地圖 Lv | 後排承受傷害占比 | 死亡 / h（後排） | 擊殺 / h |
| --- | --- | --- | --- |
| mossgrove_2 22 | 34.9%（34.0%） | 0.10（0） | 949（962） |
| redsand_2 37 | 32.2%（30.7%） | 0.10（0.10） | 873（889） |
| fogharbor_1 48 | 32.3%（31.5%） | 0.40（0.20） | 927（934） |
| fogharbor_2 52 | 35.0%（32.6%） | 0.20（0） | 958（971） |
| skylibrary_1 62 | 31.7%（29.8%） | 0.30（0） | 946（957） |

- 衝鋒讓後排多吃 1–2.4 個百分點的傷害、後排死亡 0.1–0.4 / h、擊殺 −1%（前排近戰打不到後排的衝鋒者）。全部遠低於「死亡 < 3 / h」。
- 無前排組（arcanist,ranger,cleric）在同樣地圖死亡 0、擊殺與 HEAD 相差 < 1%：現在的怪物傷害打不死同級後排，所以**數值上看不出前排的價值**，只有演出看得出。要讓「沒有前排會痛」在數字上成立，得提高怪物攻擊或衝鋒者的單擊傷害（GDD 6.2 公式），這會動到全部地區的平衡，不在本里程碑範圍（記為觀察項）。
- 雙前排組經驗 / 小時沒有高出基準：Lv 1→75 每段都比原組合慢 2–10%（打得慢），符合「不應高出 10%」。

## 調整

- 依規格順序先看 `intercept`：單前排完成路程的攔截率 31%、雙前排 68%，已在預期，未調。
- `dive.chance` / `cooldownSec` 照規格上限內的初值；所有試玩指標第一輪就達標，死亡幾乎為 0，沒有需要調低的地方，也沒有動 `frontShare`。
- 雙前排組 mossgrove_2 入場固定跑死亡 3.0 / h（HEAD 2.5），剛好在門檻上（`< 3`）；它不是 GDD 14 的組合，40 種子複核見下節。

## 8 小時結算 vs 逐 tick（原組合、藍裝、凍結等級，20 種子）

| 地圖 Lv | 擊殺/h sim / settle | 經驗差 | 金幣差 | 衝鋒 / h（被攔） |
| --- | --- | --- | --- | --- |
| mossgrove_2 22 | 960 / 955 | −0.5% | −0.4% | 73.4（28%） |
| redsand_2 37 | 876 / 852 | −2.4% | −2.5% | 94.8（30%） |
| fogharbor_2 52 | 957 / 950 | −1.0% | −0.8% | 67.6（32%） |
| skylibrary_1 62 | 944 / 955 | +1.3% | +1.3% | 133.1（29%） |

全部在 15% 內。效率快取新增 `divesPerKill`（怪物 id → 每殺衝鋒數）與 `interceptRate`，只供結算腳本的 `charge` 演出；沒有衝鋒的地圖不出這兩個欄位，快取內容與 HEAD 相同。

## 演出事件與腳本大小

- 結算（30 秒視窗）：每殺最多 3 筆（`scriptHits.maxPerKill`；擊殺那一擊 + 之前依出手節奏 450 / 600 ms 的命中 + 50% 一筆怪物反擊），整份最多 240 筆；`charge` 依 `divesPerKill`。
- MVP / 公會 Boss：戰鬥記錄的 hit / crit / miss，每秒最多 2 位出手者（最久沒顯示的優先），180 秒的 MVP 約 340 筆（< 500）。
- 腳本 JSON 大小（20 種子 8 h 結算中位數 / 最大；MVP 一場）：

| 腳本 | HEAD | M23 |
| --- | --- | --- |
| 結算 wheatfield_1 Lv5 | 1,067 / 1,533 B | 2,059 / 3,378 B |
| 結算 mossgrove_2 Lv22 | 1,003 / 1,650 B | 2,277 / 3,447 B |
| 結算 skylibrary_1 Lv62 | 1,402 / 2,210 B | 2,917 / 4,292 B |
| MVP great_mochi（83 s） | 6.4 KB | 21.1 KB |
| MVP nameless_codex（180 s） | 16.5 KB | 52.0 KB（cue 帶 monsterId） |

  預算定為結算 < 32 KB、MVP < 64 KB（core 測試會擋）。結算最多 120 殺時約 2 筆 / 殺。

## 對照 HEAD 415be4e（結果不變的部分）

一次性比對（同一批輸入在 HEAD worktree 與 M23 各跑一次，拿掉新欄位 `uid / member(kill) / incoming / attack / result / endMs / intercepted` 與 `hit / charge / peel` 事件後逐字比較）：

- 90 次結算（30 個 rngState × 0.005 / 0.5 / 8 h，wheatfield_1 效率）：摘要、新物品、狀態、rngState、既有事件的時間**全部相同**。
- 51 場 MVP / Boss 挑戰（17 隻 × 3 種子）與 3 次公會 Boss：**全部相同**。
- 16 張地圖的效率快取：沒有衝鋒者的 wheatfield_1 / wheatfield_2 / mossgrove_hollow / skylibrary_vault（這批取樣沒抽到精英）相同；其餘有衝鋒者的地圖不同（規則變更）。
- core 測試（`packages/core/test/formation.test.ts`）長期守住同一件事：把 `scriptHits.max` 與 `scriptHitsPerSec` 設 0 時，結算 / MVP / 公會 Boss 的結果、rng 狀態與既有事件時間跟開啟時完全相同；拿掉所有 `dive` 時沒有衝鋒者的地圖效率逐字相同。

## 給職業團隊（Codex）的項目

見 `docs/plans/combat-formation.md` 7.4；實測補充：職業與技能都不提供 `threat`（只有傳說 scarecrow_hat 與稻草人隊長魂卡有），所以大多數隊伍的攔截只用基礎 0.35，`perThreat` 幾乎沒有作用；前排要「吸怪」得靠 Codex 決定是否給坦克職業 threat 或嘲諷。
