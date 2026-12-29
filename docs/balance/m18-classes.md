# M18 三個基礎職業：平衡結果

日期 2026-12-29。指令：`pnpm sim -- --progress=1 --seeds=20 --seed=1000 --party=<組合>`（20 種子中位數），
固定地圖：`pnpm sim -- --party=<組合> --map=<地圖> --level=<Lv> --gear=<預設> --seeds=20 --seed=1000 --settle=0`。
最終數值見 `packages/core/data/skills.json`、`classes.json`、`combat.json` 的 `summons`，調整理由見 DECISIONS.md。

## GDD 14 指標（progress，20 種子中位數）

| 組合 | Lv1→15 (分) | Lv15→30 (h) | wheatfield_1 殺/h | great_mochi 藍 (s) | great_mochi 黃 (s) | 同級地圖死亡/h 最大 | 首件傳說 (h) | 首張魂卡 (h) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 原 blade_guard,arcanist,ranger | 60.5 | 4.06 | 805 | 79.3 (20/20) | 71.3 | 2.0 | 4.25 | 1.77 |
| blade_guard,cleric,ranger | 61.5 | 4.39 | 805 | 86.8 (18/20) | 76.2 | 1.0 | 4.37 | 1.89 |
| shadowstep,arcanist,ranger | 60.5 | 4.12 | 805 | 83.6 (18/20) | 73.2 | 2.0 | 4.22 | 1.96 |
| blade_guard,arcanist,artificer | 60.0 | 4.01 | 805 | 85.2 (20/20) | 75.4 | 1.0 | 3.91 | 2.44 |
| shadowstep,cleric,artificer | 62.5 | 4.53 | 805 | 95.0 (18/20) | 80.7 | 1.0 | 4.24 | 2.71 |

目標：45–90 分、3–5 h、600–1000、60–120 s、< 3。全部達標，sim 報表 0 個 MISS。
原組合數字與加入新職業前完全相同（core 改動對既有職業不影響擲骰順序）。
wheatfield_1 的 Lv 1 白裝測試全員仍是見習生，所以 5 組相同。

## 每小時經驗 / 金幣（固定地圖，20 種子中位數）

| 組合 | wheatfield_3 Lv10 白 xp/h | mossgrove_2 Lv20 藍 xp/h | mossgrove_hollow Lv25 藍 xp/h | 金幣/h（hollow） |
| --- | --- | --- | --- | --- |
| 原 blade_guard,arcanist,ranger | 671,327 | 1,283,456 | 1,813,452 | 79,649 |
| blade_guard,cleric,ranger | 633,710 (−5.6%) | 1,135,056 (−11.6%) | 1,648,296 (−9.1%) | 72,197 (−9.4%) |
| shadowstep,arcanist,ranger | 665,207 (−0.9%) | 1,268,195 (−1.2%) | 1,794,875 (−1.0%) | 78,555 (−1.4%) |
| blade_guard,arcanist,artificer | 663,110 (−1.2%) | 1,285,224 (+0.1%) | 1,804,976 (−0.5%) | 84,270 (+5.8%) |
| shadowstep,cleric,artificer | 604,607 (−9.9%) | 1,120,368 (−12.7%) | 1,546,436 (−14.7%) | 71,843 (−9.8%) |

公平性：經驗差距全部在 ±20% 內（最大 −14.7%）；含 artificer 的隊伍金幣最多 +5.8%（上限 +25%）。
另以 Lv15→30 時長看：最慢 4.53 h，比原組合 4.06 h 多 11.6%。

## 效能

`computeEfficiency`（mossgrove_hollow，Lv25 藍裝）單次：原組合 9.3 ms、shadowstep,cleric,artificer 10.2 ms、
blade_guard,arcanist,artificer 6.0 ms（< 50 ms）。

## 觀察

- 補師的回復只在隊友 < 60% 時施放，死亡沒有趨近 0（同級地圖仍 0–1 次/h），沒有拉高可打地圖等級。
- shadowstep 單前排時 70% 仇恨全在它身上；草案 hpMod 0.9 會在 great_mochi 分裂後被秒，改 1.15。
- 聖職者傷害約為秘術師 75–85%，以治療與祝福補足；含聖職者的組合經驗低 6–15%，在容許範圍內。
