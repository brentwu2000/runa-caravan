# M19 區域 3 赤砂荒原：平衡結果

日期 2026-12-29。資料見 `packages/core/data/`（maps / monsters / cards / regions / items / affixes / legendaries / drop_tables），調整理由見 DECISIONS.md。

指令（20 種子中位數）：

- 進度：`pnpm sim -- --progress=1 --seeds=20 --seed=1000 --hours=18 --party=<組合>`（`--hours` ≥ 16 時報表多出區域 3 的列；原組合另跑 `--seed=42`）。
- 固定地圖 + 8 小時結算對照：`pnpm sim -- --map=<地圖> --level=<Lv> --gear=blue --hours=8 --seeds=20 --seed=1000 --freeze=1`。

量法（tools/simProgress.ts）：

- Lv 30→45：進度跑中隊伍最低等級到 30、45 的時間差。
- 區域 3 首件傳說 / 首張魂卡：隊伍第一次站上 redsand 地圖起算，之後第一件傳說（含保底）/ 第一張魂卡。
- sand_whale_saha：每個種子在隊伍到 Lv 45 那一刻的隊伍（等級、職業、全部掉落裝）各打一次 `challengeMvp`；沒打死算無限大。
- 死亡 / 小時：同 M13（in-range 與 entry 兩種，每張圖都要 < 3）。

## 驗收指標（20 種子中位數）

| 組合 | Lv30→45 (h) | 區域 3 首件傳說 (h) | 區域 3 首張魂卡 (h) | sand_whale_saha (s，20/20 擊殺) | 區域 3 死亡/h 最大 |
| --- | --- | --- | --- | --- | --- |
| 原 blade_guard,arcanist,ranger（seed 1000） | 8.37 | 3.12 | 2.83 | 77.9 | 0.0 |
| 原 blade_guard,arcanist,ranger（seed 42） | 8.28 | 2.47 | 3.13 | 77.7 | 0.0 |
| blade_guard,cleric,ranger | 8.68 | 3.44 | 2.34 | 95.6 | 0.0 |
| shadowstep,arcanist,ranger | 8.43 | 3.17 | 2.73 | 75.1 | 0.0 |
| blade_guard,arcanist,artificer | 8.32 | 2.54 | 3.10 | 88.0 | 0.0 |
| shadowstep,cleric,artificer | 9.13 | 2.59 | 2.58 | 103.3 | 0.0 |

目標：7–11 h、2–6 h、1–4 h、60–120 s、< 3。6 組全部達標；sim 報表 0 個 MISS（GDD 14 原有列也全過，
原組合 Lv1→15 60.5 分、Lv15→30 4.06 h、great_mochi 79.3 / 71.3 s，與 M18 完全相同）。

鯨魚單場：沒有任何一場團滅；最慢單場 138 s（shadowstep,cleric,artificer），最快 55 s（原組合）。

## 各地圖（原組合 seed 1000，進度跑中位數）

| 地圖 | Lv | 停留 (分) | 死亡/h | 擊殺/h | 金幣/h（掉落裝） |
| --- | --- | --- | --- | --- | --- |
| mossgrove_hollow | 25–30 | 103 | 0.0 | 945 | 108,828 |
| redsand_1 | 30–35 | 136 | 0.0 | 958 | 147,411 |
| redsand_2 | 35–40 | 172 | 0.0 | 1,005 | 187,614 |
| redsand_nest | 40–45 | 461（含 Lv45 之後） | 0.0 | 1,104 | 269,691 |

其他 4 組 redsand_nest 金幣/h：285,581–328,955（含 artificer 的隊伍最多）。

## 8 小時離線結算 vs 逐 tick（原組合、藍裝、凍結等級，20 種子）

| 地圖 | Lv | 擊殺/h sim / settle | 經驗/h 差 | 金幣/h sim / settle | 金幣差 | 8 h 金幣（settle） |
| --- | --- | --- | --- | --- | --- | --- |
| mossgrove_hollow | 27 | 900 / 854 | −5.0% | 81,851 / 77,772 | −5.0% | 622,000 |
| redsand_1 | 32 | 843 / 828 | −1.8% | 88,438 / 86,980 | −1.6% | 696,000 |
| redsand_2 | 37 | 893 / 912 | +2.4% | 107,317 / 109,846 | +2.4% | 879,000 |
| redsand_nest | 42 | 922 / 910 | −1.4% | 133,144 / 131,218 | −1.4% | 1,050,000 |

全部在 15% 內。

## 金幣與消耗

- 8 小時離線收入：藍裝預設 redsand_nest 約 105 萬；進度跑的掉落裝（含金幣尋找詞綴）約 216–263 萬。
  NPC 商店全買一天約 49 萬，超過 2 倍（M19 計畫的門檻），因此提高 ilvl 31 以上的精煉金幣：`loot.refine.goldByIlvl = [{ minIlvl: 31, mult: 1.5 }]`，goldBase 維持 200，區域 1–2（ilvl ≤ 30）完全不變。
- 精煉是唯一隨 ilvl 放大的金幣消耗（`goldBase × 目標² × (ilvl/10 + 1) × 分段倍率`）。成功率期望下，一件裝備從 +0 到 +7：

| ilvl | 無分段 | 有分段（M19） | 9 件（M19） |
| --- | --- | --- | --- |
| 25 | 120,944 | 120,944（×1） | 109 萬 |
| 36 | 158,956 | 238,433（×1.5） | 215 萬 |
| 45 | 190,056 | 285,083（×1.5） | 257 萬 |

  區域 3 一套 ilvl 36–45 裝備上 +7 約等於 8 小時掛機收入；+8 以上每一級的期望花費約是前一級的 1.5 倍。商店價格不變。
- 伺服器 `economy_daily` 會記錄 `refine` 與 `shop` 來源；正式上線後看實際淨流入再調。

## 敵人與魂卡

- 怪物數值全部走 GDD 6.2 公式，能力用既有 DSL（見 GDD 6.3 區域 3 表）。
- sand_whale_saha：能力 `maxHp ×1.6`（公式 HP 約 17 萬 → 27 萬）、50% 血量潛沙（3 秒護盾 = 20% 最大生命，實際打不穿）並地屬性衝擊全隊 ×2.5、每 15 秒沙浪 ×1.2、每 20 秒全隊暈眩 1 秒。
  草案只有潛沙時原組合 50 s（低於 60 s），三段潛沙 + 暈眩只加到 56–80 s，最後以生命倍率拉到 75–103 s。
- 區域 3 一般怪用新掉落表 `redsand_normal`（魂卡機率 0.0003，其餘同 `tier_normal`）。用 `tier_normal`（0.0005）時 5 組有 2 組中位數低於 1 h（0.84 / 0.98 h），
  但 20 種子的首卡時間平均約 2.8 h，屬於抽樣雜訊；降到 0.0003 後中位數 2.3–3.1 h，分布中心落在 1–4 h 中間。精英替身仍用 `tier_elite`。

## 對照 HEAD 5344fee（既有內容不變）

- 5 組進度 sim（8 h，seed 1000；原組合另跑 seed 42）：GDD 14 原有 20 列的數字與 HEAD 完全相同（新的只有 redsand 列）。
- great_mochi（Lv15）與 ancient_mossking（Lv30），藍 / 黃裝，5 組 × 20 種子：每場秒數、傷害、死亡、掉落件數完全相同。
- 固定地圖 wheatfield_3、wheatfield_cellar、mossgrove_2、mossgrove_hollow（含 windmill_keeper / hollow_warden 戰）：輸出完全相同。
- 所以 shield `durationSec`、hpBelow 每條各一把鍵、精煉分段倍率都不影響區域 1–2。

## 觀察

- 區域 3 同級地圖死亡 0 次/h（6 組），比區域 2 更安全；之後若要加壓，優先調精英與 Boss 能力，不動公式。
- Lv 30→45 比計畫推算的 9 h 略快（8.3–9.1 h），仍在 7–11 h 內，沒有調整經驗。
- Lv 45 隊伍身上主要是 ilvl 36–40 的底材（例：sword_40、*_36 防具），舊區域裝備會被淘汰，符合計畫列出的風險。
