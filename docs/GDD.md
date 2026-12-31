# 《符文旅團》設計規格（GDD）

本文件是實作依據。標示 **[MVP]** 的內容要在試玩版完成；其餘是完整版範圍，先把資料結構設計成容得下它們。
所有數值都是起始值，以 `pnpm sim`（見 CLAUDE.md 第 3 節）的結果調整，調整後在 `docs/DECISIONS.md` 記錄。

本作是**個人線上遊戲**：每位玩家各自掛機，但帳號、背包、所有擲骰都在伺服器。遊戲規則（本文件第 2–11 節）全部實作在 `packages/core`（TypeScript），由伺服器執行；Godot 客戶端只負責演出與操作，不計算任何結果。文中的型別區塊就是 `packages/core` 的 zod schema 來源。系統架構、API 與資料庫見 `docs/ARCHITECTURE.md`。

---

## 1. 世界觀（給文字與命名用）

世界樹「伊格」的根系撐起九塊浮島大陸。千年前的「斷根之災」讓樹根斷裂，魔物從裂隙湧出。
玩家是流浪旅團的團長，帶著夥伴沿樹根旅行、修補裂隙，最終深入世界樹底層的「終焉之根」。

命名規則：
- 怪物：日常食物、植物、器物、民俗 + 一個特徵詞（草莓大福麻糬、蒲公英兔、燈籠精）。
- 地名：自然地貌 + 生活感名詞（風車鎮、樹屋村、駝鈴綠洲）。
- 不用「X 波利」「X 之城」這類與 RO 對應的構詞。

---

## 2. 角色與屬性 [MVP]

### 2.1 屬性

六項屬性：`str` 力量、`agi` 敏捷、`vit` 體質、`int` 智力、`dex` 靈巧、`luk` 幸運。
每升一級得 5 點，初始各 5 點。玩家可手動配點，也提供「自動配點」預設方案（每職業一組比例，寫在 classes.json）。

### 2.2 衍生數值

```
maxHp      = (100 + vit*12 + lv*20) * class.hpMod
maxMp      = (30 + int*6 + lv*4) * class.mpMod
atk        = weapon.atk * (1 + refineBonus) + str*2 + dex*0.5        // 物理
matk       = weapon.matk * (1 + refineBonus) + int*3 + dex*0.3       // 魔法
def        = sum(armor.def) + vit*1
mdef       = sum(armor.mdef) + int*0.5
attacksPerSec = min(5, class.baseAps * (1 + agi*0.01) * (1 + apsBonus))
hit        = 80 + dex + lv
flee       = 50 + agi + lv
critChance = min(0.75, luk*0.003 + dex*0.001 + critBonus)
critMult   = 1.5 + critDmgBonus
mpRegen/s  = 1 + int*0.05
```

### 2.3 門檻被動

單一屬性達 50 / 100 / 150（計入裝備加成）解鎖一個被動。MVP 先做以下 6 個（每屬性 100 的那一個），其餘留資料欄位：

| 屬性 | 門檻 100 被動 |
| --- | --- |
| str | 普通攻擊有 15% 機率造成 2 倍傷害 |
| agi | 攻速超過上限 5 的部分，每 0.1 轉為 1% 閃避 |
| vit | 生命低於 30% 時每秒回復 3% 最大生命 |
| int | 技能冷卻 -10% |
| dex | 無視目標 20% 防禦 |
| luk | 暴擊時 5% 機率額外掉一次寶 |

### 2.4 等級

- 等級上限 100。升級所需經驗：`xpToNext(lv) = floor(11 * lv^3.0)`（M13 平衡後，原為 `50 * lv^2.2`，見 DECISIONS.md）。
- Lv 10 轉基礎職業，Lv 50 轉進階，轉生後 Lv 90 覺醒。
- 技能點：Lv 2 起每級 1 點。
- 洗點：「遺忘之泉水」每日免費 1 次，之後花金幣，價格 = `1000 * lv`。

---

## 3. 職業

### 3.1 職業樹

| 基礎（Lv 10） | 進階 A（Lv 50） | 進階 B（Lv 50） | 覺醒 A / B | 定位 |
| --- | --- | --- | --- | --- |
| `blade_guard` 劍衛 | `blood_berserker` 血怒戰士 | `oathshield` 盾誓者 | 戰狂 / 不落壁壘 | 前排 |
| `arcanist` 秘術師 | `elementalist` 元素使 | `chronomancer` 時律師 | 星穹術士 / 永刻賢者 | 後排輸出 / 輔助 |
| `ranger` 遊獵者 | `hawkeye` 鷹眼射手 | `trapper` 陷阱師 | 天弓 / 荒野之主 | 遠程 |
| `cleric` 聖職者 | `inquisitor` 審判官 | `invoker` 祈禱師 | 光冕聖騎 / 生命之泉 | 補師 / 混合 |
| `shadowstep` 影行者 | `severblade` 斷刃 | `venomist` 毒師 | 夜鴉 / 瘟疫領主 | 刺殺 / 持續傷害 |
| `artificer` 機關師 | `forgewright` 鍛鑄匠 | `puppeteer` 傀儡師 | 神匠 / 機巧軍團長 | 召喚 / 經濟 |
| 隱藏 `soulbinder` 魂契者 | 魂卡收集冊達 100 張解鎖 | | | 收集黨終局 |

MVP 只做三個基礎職業：`blade_guard`、`arcanist`、`ranger`，其他職業在 classes.json 留空殼（`enabled: false`）。

M20 開放第一批進階職業：blade_guard / arcanist / ranger 的 6 個進階（Lv 50，`releaseGate: post_demo`）；技能表見 4.3。進階轉職只往下一層、保留等級、屬性、技能與裝備（同武器類型），不發起始裝備，另加贈 `promotionSkillPoints` 技能點。

轉職時新職業不能用的裝備回到背包；若該職業在 `online.json` `account.classStarterItems` 有起始裝備（秘術師樹枝杖、遊獵者竹弓），伺服器建立一件：該欄位空著就直接裝上，否則放進背包。每位隊員每個職業只會拿到一次（轉職只能往職業樹下一層）。

### 3.2 職業基礎值

| 職業 | hpMod | mpMod | baseAps | 主屬性 | 傷害類型 | 預設站位 |
| --- | --- | --- | --- | --- | --- | --- |
| blade_guard | 1.4 | 0.7 | 1.0 | str / vit | 物理 | 前排 |
| arcanist | 0.8 | 1.5 | 0.7 | int / dex | 魔法 | 後排 |
| ranger | 1.0 | 1.0 | 1.2 | dex / agi | 物理 | 後排 |
| cleric | 1.0 | 1.3 | 0.8 | int / vit | 魔法 | 後排 |
| shadowstep | 0.9 | 0.9 | 1.4 | agi / luk | 物理 | 前排 |
| artificer | 1.1 | 1.0 | 0.9 | dex / luk | 物理 | 後排 |

### 3.3 副職

覺醒後可選一個其他基礎職業為副職，學該職業 3 個被動。資料上以 `subclass` 欄位表示，MVP 不做。

---

## 4. 技能

### 4.1 技能資料結構

```ts
type Skill = {
  id: string; name: string; classId: string;
  kind: 'active' | 'passive';
  maxLevel: number;                 // 通常 10
  requires?: { skillId: string; level: number }[];
  // active only
  target?: 'single' | 'aoe' | 'chain' | 'self' | 'party' | 'line';
  element?: Element;                // 無屬性填 'none'
  damageType?: 'physical' | 'magic';
  multiplier?: Scaling;             // 每級傷害倍率，例如 { base: 1.6, perLevel: 0.12 }
  hits?: number;                    // 多段
  aoeRadius?: number;               // 戰場單位，工作列寬 1 單位 = 1 格
  cooldownSec?: number;
  mpCost?: Scaling;
  statusChance?: number;            // 附加元素狀態機率
  effects?: Effect[];               // 共用效果 DSL（見第 8 節）
  runeSlots?: number;               // 預設 2
};
```

### 4.2 自動施放

- 每位角色最多掛 4 個主動技能，依欄位順序判斷：冷卻好、MP 足夠、射程內有目標 → 施放；都不行 → 普通攻擊。
- 治療類技能另有條件：隊友生命 < 60% 才放。

### 4.3 MVP 技能表

數值是 Lv 1 起始，`perLevel` 為每級增加量。

**劍衛 blade_guard**

| id | 名稱 | 類型 | 目標 | 倍率 | 冷卻 | 說明 |
| --- | --- | --- | --- | --- | --- | --- |
| heavy_slash | 重斬 | 主動 | single | 1.8 (+0.15) | 4s | |
| whirlwind | 旋風斬 | 主動 | aoe r=2 | 1.2 (+0.10) | 7s | |
| war_cry | 戰吼 | 主動 | party | — | 20s | 全隊攻擊 +20%（+2%/級），8 秒 |
| shield_bash | 盾擊 | 主動 | single | 1.0 (+0.08) | 10s | 暈眩 1 秒 |
| sword_mastery | 劍術精通 | 被動 | — | — | — | 攻擊 +2%/級 |
| iron_wall | 鐵壁 | 被動 | — | — | — | 防禦 +4%/級 |
| battle_thirst | 嗜戰 | 被動 | — | — | — | 物理傷害吸血 0.5%/級 |
| counter_stance | 反擊架勢 | 被動 | — | — | — | 被擊中時 2%/級 機率反擊 100% |

**秘術師 arcanist**

| id | 名稱 | 類型 | 目標 | 元素 | 倍率 | 冷卻 | 說明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| fireball | 火球 | 主動 | aoe r=1 | fire | 1.6 (+0.12) | 3s | 灼燒機率 25% |
| ice_spike | 冰錐 | 主動 | single | ice | 1.4 (+0.12) | 3s | 冰凍機率 30% |
| chain_lightning | 雷鏈 | 主動 | chain ×3 | lightning | 0.9 (+0.08) | 6s | 感電機率 25% |
| arcane_shield | 秘能護盾 | 主動 | self | — | — | 15s | 吸收 matk×2 傷害 |
| meditation | 冥想 | 被動 | | | | | MP 回復 +5%/級 |
| elemental_affinity | 元素親和 | 被動 | | | | | 元素狀態機率 +2%/級 |
| mana_surge | 法力湧動 | 被動 | | | | | 魔法暴擊 +1%/級 |
| quick_cast | 快速詠唱 | 被動 | | | | | 冷卻 -1.5%/級 |

**遊獵者 ranger**

| id | 名稱 | 類型 | 目標 | 倍率 | 冷卻 | 說明 |
| --- | --- | --- | --- | --- | --- | --- |
| double_shot | 二連矢 | 主動 | single, 2 hits | 0.9 (+0.07) ×2 | 2s | |
| arrow_rain | 箭雨 | 主動 | aoe r=2, 3 hits | 0.7 (+0.05) | 9s | |
| venom_arrow | 毒箭 | 主動 | single | 0.8 (+0.06) | 5s | 元素 poison，必定上 2 層毒 |
| weak_point | 弱點標記 | 主動 | single | — | 12s | 目標受到傷害 +15%（+1%/級），6 秒 |
| hawk_sight | 鷹眼 | 被動 | | | | 暴擊 +1%/級 |
| precise_shot | 靈巧射擊 | 被動 | | | | 命中 +3/級 |
| gale_step | 疾風步 | 被動 | | | | 閃避 +2/級 |
| hunter_instinct | 獵人本能 | 被動 | | | | 對精英以上傷害 +3%/級 |

**聖職者 cleric**（M18，`releaseGate: post_demo`）

| id | 名稱 | 類型 | 目標 | 元素 | 倍率 | 冷卻 | 說明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| mending_prayer | 癒合禱言 | 主動 | party | — | — | 5s | 隊友生命 < 60% 才放；全隊回復最大生命 18%（+1.5%/級） |
| blessing | 祝福 | 主動 | party | — | — | 20s | 全隊防禦 +15%（+1.5%/級），10 秒 |
| sanctum_ring | 聖環 | 主動 | aoe r=2 | holy | 1.4 (+0.10) | 7s | |
| holy_bolt | 聖光彈 | 主動 | single | holy | 1.8 (+0.14) | 3s | |
| devotion | 虔誠 | 被動 | | | | | 治療量 +3%/級（healPower） |
| holy_affinity | 聖光親和 | 被動 | | | | | 聖屬性傷害 +3%/級 |
| serene_mind | 寧靜 | 被動 | | | | | MP 回復 +5%/級 |
| exorcism | 驅邪 | 被動 | | | | | 對 undead / demon 傷害 +3%/級 |

**影行者 shadowstep**（M18，前排，`releaseGate: post_demo`）

| id | 名稱 | 類型 | 目標 | 元素 | 倍率 | 冷卻 | 說明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| smoke_veil | 煙幕 | 主動 | self | — | — | 15s | 自身閃避 +30（+2/級），6 秒 |
| shade_strike | 影襲 | 主動 | single | dark | 2.0 (+0.15) | 5s | 詛咒機率 30% |
| venom_edge | 淬毒刃 | 主動 | single | poison | 0.6 (+0.05) | 4s | 必定上 2 層毒 |
| twin_fang | 雙牙 | 主動 | single, 2 hits | — | 1.0 (+0.08) ×2 | 2s | |
| keen_edge | 鋒銳 | 被動 | | | | | 暴擊 +1%/級 |
| shadow_dance | 影舞 | 被動 | | | | | 閃避 +2/級 |
| toxin_lore | 毒理 | 被動 | | | | | 中毒每層傷害 +4%/級（poisonDamage） |
| execution | 處決 | 被動 | | | | | 暴擊傷害 +3%/級 |

**機關師 artificer**（M18，`releaseGate: post_demo`）

| id | 名稱 | 類型 | 目標 | 元素 | 倍率 | 冷卻 | 說明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| gear_turret | 齒輪砲台 | 主動 | self | — | — | 25s | 召喚砲台 12 秒：攻擊 = 自身 atk ×100%（+6%/級）×(1+召喚物傷害)，攻速 1.2，遠程；怪物不會以它為目標 |
| spring_snare | 彈簧夾 | 主動 | single | earth | 1.0 (+0.08) | 10s | 必定束縛 |
| oil_bomb | 油彈 | 主動 | aoe r=2 | fire | 1.4 (+0.10) | 7s | 灼燒機率 30% |
| bolt_volley | 弩機連射 | 主動 | single, 3 hits | — | 0.7 (+0.05) ×3 | 3s | |
| tinkering | 機關精通 | 被動 | | | | | 召喚物傷害 +4%/級（summonDamage） |
| scavenger | 拾荒 | 被動 | | | | | 金幣尋找 +2%/級 |
| lucky_find | 好眼力 | 被動 | | | | | 魔法尋找 +1.5%/級 |
| steady_aim | 穩定瞄準 | 被動 | | | | | 命中 +3/級 |

職業數值（classes.json）：cleric hpMod 1.0 / baseAps 0.8；shadowstep hpMod 1.15 / baseAps 1.4；artificer hpMod 1.1 / baseAps 1.0。
試玩版建置把 `online.json` 的 `content.demo` 設為 true，這三個職業便無法轉職（`CLASS_GATED`）。平衡結果見 `docs/balance/m18-classes.md`。

**進階職業（M20，Lv 50，`releaseGate: post_demo`）**

轉職保留等級、屬性、技能與裝備；每個進階職業加贈 `promotionSkillPoints` 技能點（目前 10）。預設技能列先放目前職業的主動技，再補基礎職業的。

**血怒戰士 blood_berserker**（← blade_guard，hpMod 1.5 / mpMod 0.75 / baseAps 1.1）

| id | 名稱 | 類型 | 目標 | 元素 | 倍率 | 冷卻 | MP | 說明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| crimson_cleave | 赤血斬 | 主動 | single | — | 2.8 (+0.2) | 4s | 6 (+0.5) | 重斬並回復自身 3%（+0.3%/級）最大生命 |
| rending_gale | 裂風迴旋 | 主動 | aoe r=2, 2 hits | — | 1.9 (+0.13) ×2 | 6s | 10 (+1) | 範圍迴旋斬 2 段 |
| blood_roar | 血怒咆哮 | 主動 | self | — | — | 20s | 10 (+1) | 自身攻擊 +25%（+2%/級）、攻速 +15%（+1%/級），10 秒 |
| bone_breaker | 碎骨重擊 | 主動 | single | — | 3.4 (+0.25) | 10s | 12 (+1) | 強力單體重擊，暈眩 1 秒 |
| boiling_blood | 沸血 | 被動 | | | | | | 生命低於 70% 時傷害 +3%/級 |
| berserk_frame | 狂戰之軀 | 被動 | | | | | | 最大生命 +2%/級 |
| crimson_thirst | 血渴 | 被動 | | | | | | 物理傷害吸血 0.4%/級，MP 回復 +0.2/級 |
| battle_fervor | 戰意高昂 | 被動 | | | | | | 擊倒敵人時攻速 +2%（+1%/級），6 秒，最多 3 層 |

**盾誓者 oathshield**（← blade_guard，hpMod 1.7 / mpMod 0.8 / baseAps 1.0）

| id | 名稱 | 類型 | 目標 | 元素 | 倍率 | 冷卻 | MP | 說明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| oath_bash | 誓約盾擊 | 主動 | single | — | 2.2 (+0.16) | 6s | 8 (+0.5) | 盾擊並暈眩 1 秒 |
| bulwark_vow | 堅壁之誓 | 主動 | party | — | — | 18s | 14 (+1) | 全隊獲得施放者最大生命 8%（+0.8%/級）的護盾，8 秒 |
| radiant_sweep | 光盾橫掃 | 主動 | aoe r=2 | holy | 2.8 (+0.2) | 5s | 10 (+1) | 範圍聖屬性橫掃 |
| rally_banner | 守誓戰旗 | 主動 | party | — | — | 22s | 14 (+1) | 全隊防禦 +25%（+2%/級）、攻擊 +18%（+1.5%/級），12 秒 |
| oath_guard | 誓守 | 被動 | | | | | | 防禦 +4%/級，MP 回復 +0.2/級 |
| stalwart | 不動 | 被動 | | | | | | 最大生命 +2.5%/級 |
| retribution | 報復之盾 | 被動 | | | | | | 被擊中時 3%/級 機率以聖屬性反擊 150% |
| vow_resolve | 誓志 | 被動 | | | | | | 受到的治療 +3%/級 |

**元素使 elementalist**（← arcanist，hpMod 0.85 / mpMod 1.6 / baseAps 0.75）

| id | 名稱 | 類型 | 目標 | 元素 | 倍率 | 冷卻 | MP | 說明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| meteor_fall | 隕火 | 主動 | aoe r=2 | fire | 2.4 (+0.18) | 6s | 24 (+2) | 大範圍火屬性傷害，灼燒機率 30% |
| rime_ring | 凜霜環 | 主動 | aoe r=2 | ice | 1.8 (+0.14) | 7s | 20 (+2) | 範圍冰屬性傷害，冰凍機率 35% |
| storm_lance | 雷槍 | 主動 | chain ×4 | lightning | 1.6 (+0.12) | 5s | 20 (+1.5) | 雷電連鎖 4 個目標，感電機率 30% |
| prism_bolt | 稜光彈 | 主動 | single | earth | 2.6 (+0.2) | 3s | 12 (+1) | 單體地屬性傷害 |
| elemental_mastery | 元素精通 | 被動 | | | | | | 傷害 +2%/級 |
| primal_focus | 本源專注 | 被動 | | | | | | 魔法暴擊 +1.2%/級 |
| flux_circuit | 法力迴路 | 被動 | | | | | | 冷卻 -1.5%/級 |
| mana_overflow | 法力滿溢 | 被動 | | | | | | MP 回復 +6%/級 |

**時律師 chronomancer**（← arcanist，hpMod 0.9 / mpMod 1.7 / baseAps 0.8）

| id | 名稱 | 類型 | 目標 | 元素 | 倍率 | 冷卻 | MP | 說明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| haste_field | 迅時領域 | 主動 | party | — | — | 18s | 22 (+2) | 全隊攻速 +20%（+1.5%/級），10 秒 |
| time_rend | 裂時 | 主動 | single | — | 3.0 (+0.22) | 4s | 14 (+1) | 撕裂時間的單體魔法傷害 |
| rewind | 回溯 | 主動 | party | — | — | 12s | 20 (+2) | 隊友生命低於 50% 時施放：全隊回復 12%（+1%/級）最大生命 |
| lull_pulse | 凝時脈衝 | 主動 | aoe r=2.5 | — | 2.7 (+0.2) | 6s | 18 (+1.5) | 範圍魔法傷害，30% 機率暈眩 1 秒 |
| chrono_flow | 時流 | 被動 | | | | | | 冷卻 -2%/級 |
| omen_sight | 預兆 | 被動 | | | | | | 閃避 +2/級 |
| temporal_echo | 時間回聲 | 被動 | | | | | | 技能 1.5%/級 機率免費再施放一次 |
| hourglass_power | 沙漏之力 | 被動 | | | | | | 魔法攻擊 +2.5%/級 |

**鷹眼射手 hawkeye**（← ranger，hpMod 1.05 / mpMod 1.0 / baseAps 1.3）

| id | 名稱 | 類型 | 目標 | 元素 | 倍率 | 冷卻 | MP | 說明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| piercing_arrow | 貫穿箭 | 主動 | line | — | 2.4 (+0.18) | 4s | 8 (+0.5) | 貫穿射程內一整排敵人 |
| triple_shot | 三連矢 | 主動 | single, 3 hits | — | 0.95 (+0.07) ×3 | 2s | 5 (+0.3) | 連射 3 發 |
| falcon_dive | 獵隼俯衝 | 主動 | single | — | 3.2 (+0.25) | 8s | 10 (+1) | 放出獵隼俯衝，單體高傷害 |
| eagle_focus | 鷹凝 | 主動 | self | — | — | 18s | 10 (+1) | 自身暴擊 +10%（+1%/級）、暴擊傷害 +20%（+2%/級），8 秒 |
| keen_eye | 銳目 | 被動 | | | | | | 暴擊傷害 +3%/級 |
| swift_draw | 疾拉 | 被動 | | | | | | 攻速 +1.5%/級，MP 回復 +0.2/級 |
| vital_shot | 要害射擊 | 被動 | | | | | | 無視防禦 2%/級 |
| giant_hunter | 巨獸獵手 | 被動 | | | | | | 對大型敵人傷害 +4%/級 |

**陷阱師 trapper**（← ranger，hpMod 1.1 / mpMod 1.05 / baseAps 1.2）

| id | 名稱 | 類型 | 目標 | 元素 | 倍率 | 冷卻 | MP | 說明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| spike_trap | 尖刺陷阱 | 主動 | aoe r=2 | earth | 2.4 (+0.17) | 5s | 8 (+0.5) | 範圍地屬性傷害，50% 機率束縛 |
| ember_mine | 焰心地雷 | 主動 | aoe r=2 | fire | 3.0 (+0.22) | 7s | 10 (+1) | 範圍火屬性爆炸，灼燒機率 30% |
| toxic_snare | 毒霧陷阱 | 主動 | aoe r=2 | poison | 1.0 (+0.07) | 7s | 8 (+0.5) | 範圍毒霧，必定上 2 層毒 |
| net_shot | 擲網射擊 | 主動 | single | — | 2.6 (+0.18) | 5s | 6 (+0.5) | 單體傷害並束縛 1.5 秒 |
| trap_craft | 陷阱工藝 | 被動 | | | | | | 對束縛 / 中毒的敵人傷害 +3%/級 |
| wild_lore | 荒野知識 | 被動 | | | | | | 中毒每層傷害 +4%/級 |
| brush_cloak | 草叢隱身 | 被動 | | | | | | 閃避 +2/級 |
| gear_tuning | 獵具改良 | 被動 | | | | | | 攻擊 +2%/級，MP 回復 +0.2/級 |

平衡結果見 `docs/balance/m20-advanced.md`。

### 4.4 技能符文 [MVP 做 10 種]

每個主動技能 2 個符文孔。符文從精英與 MVP 掉落，可隨時拆裝不損毀。

| id | 名稱 | 效果 |
| --- | --- | --- |
| split | 分裂 | single 技能變成 3 發，每發倍率 ×0.5 |
| delay | 延遲 | 命中 2 秒後再爆一次，倍率 ×0.6 |
| convert_fire / convert_ice / convert_lightning / convert_poison | 元素轉換 | 改變技能元素（4 種算 4 個符文） |
| trigger | 觸發 | 不再自動施放；改為被擊中時 20% 機率施放，倍率 ×1.4 |
| spread | 擴散 | aoe 半徑 +1 |
| echo | 連發 | 15% 機率立刻再施放一次 |
| leech | 吸血 | 本技能傷害 3% 轉為生命 |

同一技能不可插兩個同 id 符文。`split` 與 `spread` 互斥（資料欄位 `exclusiveWith`）。

---

## 5. 戰鬥模擬 [MVP]

戰鬥模擬跑在伺服器，用途是**估算效率**，不是即時逐秒權威：玩家換裝、換地圖、升級時，伺服器以本節規則模擬 10 分鐘遊戲時間，算出每分鐘擊殺、死亡率、Boss 擊殺時間等，寫入效率快取；之後的掛機結算（第 11 節）用這份快取抽樣。客戶端看到的戰鬥是依結算結果編排的演出。

### 5.1 時間與場地

- 固定步長 10 tick/秒。
- 場地是一條水平線（工作列），座標 0–40 格。小隊固定在左側 x=4–8，怪物從右側生成並往左走。
- 小隊 3 人（轉生 1 次後開第 4 格）。前排承受 70% 的怪物仇恨，後排平分剩下 30%。
- 一波怪 = 3–6 隻一般怪；每 10 波有 1 波精英；地圖進度條滿 → 區域 Boss。
- **衝鋒後排（M23）**：`monsters.json` 帶 `dive` 的怪物（只給 aggressive 的一般 / 精英怪，Boss、MVP 與 MVP 召喚物不給）走到前排時，每 `cooldownSec` 秒擲一次 `chance`；成功就越過前排，衝向依 `target`（`lowest_hp` 血量比例最低、`ranged` 物理後排、`caster` 法術後排、`back_random` 隨機後排）挑出的後排隊員，移動速度 × `speedMul`，抵達後打那位隊員（普攻 × `damageMul`）；`triggerRange` 讓它在離前線這麼近時就擲衝鋒。
  路上每越過一位活著的前排隊員，那位前排有 `clamp(intercept.base + perThreat × threat, 0, max)` 的機率把它攔下（`combat.json`，目前 0.9 / 0.5 / 0.95），衝鋒者改打這位前排並退回前線；
  站在後排時每 `peel.intervalSec`（3 秒）每位前排有 `peel.chance × (1 + threat)`（0.15）的機率把它引回。目標倒下時衝鋒結束、走回前線。沒有前排的隊伍不能攔截。

### 5.2 傷害公式

```
raw      = (damageType == physical ? atk : matk) * skillMultiplier
mods     = elementMod(attackElem, targetElem) * raceMod * sizeMod * (1 + damageBonus) * markBonus
defense  = physical ? target.def : target.mdef
mitig    = 1 - defense / (defense + 500)          // 永遠 < 1
dmg      = raw * mods * mitig * (isCrit ? critMult : 1) * random(0.95, 1.05)
hitChance = clamp(0.80 + (attacker.hit - target.flee) / 100, 0.30, 0.99)   // 只影響物理
```

### 5.3 元素

元素：`none, fire, ice, lightning, water, earth, wind, holy, dark, poison`。

相剋表（攻擊方 → 防守方，未列出 = 1.0，同元素 = 0.75）：

| 攻擊 \ 防守 | ×1.5 | ×0.5 |
| --- | --- | --- |
| fire | ice, earth | water |
| ice | wind, water | fire |
| lightning | water | earth |
| water | fire | lightning |
| earth | lightning | wind |
| wind | earth | ice |
| holy | dark | holy (0.25) |
| dark | holy | dark (0.25) |
| poison | — | poison (0) |

種族：`beast, plant, insect, undead, demon, humanoid, construct, spirit`。不死族受 holy ×1.5 額外加成。
體型：`small, medium, large`。目前只給卡片與詞綴做針對加成，不影響基礎傷害。

### 5.4 元素狀態與連鎖

元素攻擊依 `statusChance` 附加狀態，持續 4 秒：

| 元素 | 狀態 | 單獨效果 |
| --- | --- | --- |
| fire | burn 灼燒 | 每秒 10% 攻擊方 atk/matk 傷害 |
| ice | freeze 冰凍 | 移速 -50%，3 層時凍結 1 秒 |
| lightning | shock 感電 | 受到傷害 +10% |
| water | wet 潮濕 | 無單獨效果，作為連鎖材料 |
| poison | poison 中毒 | 可疊層，每層每秒 2% 攻擊方傷害，上限 20 層 |
| dark | curse 詛咒 | 治療效果 -50% |
| earth | bind 束縛 | 定身 1 秒 |

連鎖：目標身上已有狀態 A，再被元素 B 打中時觸發反應，消耗狀態 A。

| 已有狀態 | 後手元素 | 反應 id | 效果 |
| --- | --- | --- | --- |
| burn | ice | steam_burst | 半徑 2 爆炸，傷害 = 本次傷害 × 1.5 |
| freeze | lightning | shatter | 本次攻擊必定暴擊 |
| poison | fire | toxic_ignite | 每層毒造成 8% 本次傷害，然後清空毒層 |
| shock | water | conduct | 本次傷害的 50% 跳到附近 4 個目標 |
| curse | holy | purify | 追加一段無視防禦的真實傷害（本次傷害 × 1.0） |
| bind | wind | gale | 3 秒內每秒對半徑 2 造成本次傷害 × 0.3 並擊退 |

反應觸發時畫面上跳出反應名稱（工作列條上用小字）。

### 5.5 死亡與卡關

- 隊員死亡 10 秒後原地復活。全滅 → 退回上一張地圖繼續刷，並記錄卡關原因：
  - `low_damage`：Boss 戰超過 120 秒未擊殺
  - `burst_death`：有隊員在 2 秒內從滿血死亡
  - `resist_gap`：受到傷害的 60% 以上來自單一元素
- 面板顯示最近一次卡關原因與一句建議。

---

## 6. 怪物

### 6.1 資料結構

```ts
type Monster = {
  id: string; name: string;
  tier: 'normal' | 'elite' | 'boss' | 'mvp';
  level: number;
  race: Race; element: Element; size: 'small' | 'medium' | 'large';
  behavior: 'passive' | 'aggressive' | 'ranged' | 'summoner';
  abilities?: Effect[];            // 特殊行為
  shape: 'blob' | 'quad' | 'biped' | 'flyer' | 'plant' | 'object';   // 佔位圖用
  palette: string[];               // 3 色，佔位圖用
  artNote: string;                 // 給日後美術的外型方向
  dropTableId: string;
  cardId: string;
};
```

### 6.2 數值公式

```
hp   = round(25 * level^1.35 * tierMult.hp)   # M13：原 40
atk  = round(3 + level * 1.2) * tierMult.atk  # M13：原 6 + level * 2.2
def  = round(level * 1.5)
mdef = round(level * 1.0)
flee = 40 + level
xp   = round(8 * level^1.3 * tierMult.xp)
gold = round(3 * level * tierMult.gold * random(0.8, 1.2))
tierMult = {
  normal: { hp: 1,  atk: 1,   xp: 1,   gold: 1 },
  elite:  { hp: 3,  atk: 1.5, xp: 5,   gold: 4 },
  boss:   { hp: 8,  atk: 2,   xp: 30,  gold: 20 },
  mvp:    { hp: 40, atk: 2.5, xp: 120, gold: 80 },  # M13：hp 原 25（MVP 實際血量不變）
}
```

估算參考：Lv 15 一般怪約 1,550 HP；Lv 15 MVP 約 38,700 HP。Lv 15 三人隊合計約 300 DPS 時，MVP 約 130 秒，接近第 14 節目標，再由 sim 微調。

### 6.3 MVP 怪物清單（區域 1–2，共 30 種）

**區域 1 麥浪平原（Lv 1–15）**

| id | 名稱 | Lv | tier | 種族 | 元素 | shape | 外型方向 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| mochi_strawberry | 草莓大福麻糬 | 1 | normal | plant | none | blob | 白色方圓麻糬，頂端露一點草莓紅，只有眼睛和腮紅，沒有嘴 |
| mochi_matcha | 抹茶麻糬 | 3 | normal | plant | earth | blob | 抹茶綠，表面撒粉 |
| mochi_sesame | 芝麻麻糬 | 5 | normal | plant | dark | blob | 黑芝麻色，比較兇的眉毛 |
| dandelion_hare | 蒲公英兔 | 2 | normal | beast | wind | quad | 尾巴是一顆蒲公英絨球，受傷時絨毛飄散 |
| straw_chick | 稻草小雞 | 2 | normal | beast | none | biped | 稻草紮成的小雞 |
| wheat_beetle | 麥穗甲蟲 | 4 | normal | insect | earth | quad | 甲殼紋路像麥穗 |
| windmill_moth | 風車蛾 | 6 | normal | insect | wind | flyer | 翅膀是四片風車葉 |
| scarecrow_imp | 稻草人小鬼 | 8 | normal | humanoid | none | biped | 掛在木棍上蹦跳 |
| field_mouse_thief | 偷麥田鼠 | 9 | normal | beast | none | quad | 背著一小袋麥子 |
| clay_jar_slime | 陶甕軟泥 | 11 | normal | construct | earth | object | 從陶甕口探出的軟泥 |
| rusty_millstone | 鏽石磨 | 13 | normal | construct | earth | object | 會滾動的石磨 |
| gilded_mochi | 金箔麻糬 | 5 | elite | plant | holy | blob | 稀有變種，0.5% 取代一般麻糬出現，擊殺噴金幣 ×10 |
| scarecrow_captain | 稻草人隊長 | 12 | elite | humanoid | none | biped | 戴破草帽、拿乾草叉 |
| windmill_keeper | 磨坊守衛 | 14 | boss | construct | wind | biped | 區域 Boss，木製機關人 |
| great_mochi | 磨坊之主．大麻糬 | 15 | mvp | plant | none | blob | 巨大麻糬，戴麵粉袋做的王冠；50% 血量分裂成 8 隻小麻糬 |

**區域 2 翠苔森林（Lv 15–30）**

| id | 名稱 | Lv | tier | 種族 | 元素 | shape | 外型方向 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| toxic_parasol | 毒傘菇 | 15 | normal | plant | poison | plant | 傘蓋有紫色斑點，會噴孢子 |
| mossling | 苔木人 | 17 | normal | plant | earth | biped | 小樹樁身體長滿苔，死亡時留下回血苔蘚 |
| boarman_grunt | 野豬兵 | 18 | normal | humanoid | earth | biped | 半人半野豬，拿木盾 |
| pinecone_squirrel | 松果松鼠 | 16 | normal | beast | wind | quad | 會丟松果（遠程） |
| glow_moth | 螢光蛾 | 19 | normal | insect | holy | flyer | 會發光，夜晚場景照明來源 |
| bog_frog | 沼澤蛙 | 20 | normal | beast | water | quad | 背上長蓮葉 |
| vine_snapper | 藤蔓捕手 | 22 | normal | plant | earth | plant | 地面伸出的捕蠅草藤 |
| hollow_owl | 樹洞貓頭鷹 | 24 | normal | beast | dark | flyer | 只在樹洞地圖出現 |
| spore_puff | 孢子球 | 21 | normal | plant | poison | blob | 碰到會爆開 |
| bark_beetle | 樹皮甲蟲 | 26 | normal | insect | earth | quad | 高防禦 |
| fern_sprite | 蕨葉精靈 | 28 | normal | spirit | wind | flyer | 會替其他怪回血（summoner 行為改為 healer 可用 abilities 表達） |
| mushroom_elder | 蘑菇長老 | 25 | elite | plant | poison | plant | 戴苔蘚鬍子的老蘑菇 |
| one_eyed_boar_captain | 獨眼野豬隊長 | 27 | elite | humanoid | earth | biped | 會叫野豬兵增援 |
| hollow_warden | 樹洞守門者 | 29 | boss | plant | earth | biped | 區域 Boss |
| ancient_mossking | 苔木古王 | 30 | mvp | plant | earth | biped | 根系纏繞全隊（束縛 2 秒），受火屬性傷害時解除 |

**區域 3 赤砂荒原（Lv 30–45，M19，`releaseGate: post_demo`）**

| id | 名稱 | Lv | tier | 種族 | 元素 | shape | 外型方向 / 能力 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| datepalm_crab | 椰棗寄居蟹 | 31 | normal | beast | earth | quad | 背著椰棗殼；防禦 +30% |
| tumble_cactus | 滾草仙人掌 | 32 | normal | plant | wind | plant | 被擊中 20% 反刺攻擊者（×0.3，冷卻 2 秒） |
| hourglass_beetle | 沙漏甲蟲 | 33 | normal | insect | earth | quad | 背甲是沙漏；防禦 +40% |
| spice_jar_sprite | 香料罐精 | 34 | normal | spirit | fire | object | 遠程，命中 20% 燃燒 |
| fennec_bandit | 耳廓狐盜 | 35 | normal | beast | wind | quad | 蒙面沙漠狐；迴避 +20 |
| sunbask_lizard | 曬日蜥 | 36 | normal | beast | fire | quad | 紅背蜥蜴 |
| canvas_ray | 帆布魟 | 37 | normal | beast | wind | flyer | 遠程，像破帆布滑翔 |
| rusted_anchor_walker | 鏽錨行者 | 38 | normal | construct | water | biped | 鐵錨機關；防禦 +40% |
| barnacle_deckhand | 藤壺甲板手 | 39 | normal | undead | water | biped | 長滿藤壺的水手骸骨 |
| copper_kettle_lurker | 銅壺伏怪 | 41 | normal | construct | fire | object | 死亡時蒸氣爆炸（火 ×0.8，半徑 1） |
| mirage_moth | 蜃氣蛾 | 43 | normal | insect | dark | flyer | 遠程，命中 15% 詛咒 |
| camelbell_brigand | 駝鈴盜首 | 40 | elite | humanoid | fire | biped | 每 20 秒叫 2 隻耳廓狐盜 |
| drowned_helmsman | 沉船舵手 | 42 | elite | undead | water | biped | 每 10 秒周圍（半徑 2）潮濕 |
| sandpit_wormmother | 流沙蠕母 | 44 | boss | beast | earth | plant | 每 12 秒流沙漩渦（地 ×1.0，半徑 3） |
| sand_whale_saha | 沙鯨．薩哈 | 45 | mvp | beast | earth | quad | 生命 ×1.6；50% 潛沙 3 秒（護盾 20% 最大生命）並地屬性衝擊全隊 ×2.5；每 15 秒沙浪 ×1.2；每 20 秒全隊暈眩 1 秒 |

區域 3 一般怪掉落表 `redsand_normal`（魂卡 0.03%，其餘同 `tier_normal`）。

**區域 4 霧港群島（Lv 45–60，M21，`releaseGate: post_demo`）**

| id | 名稱 | Lv | tier | 種族 | 元素 | shape | 外型方向 / 能力 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| chestnut_urchin | 栗殼海膽 | 46 | normal | beast | water | blob | 像爆開的糖炒栗子殼；被擊中 20% 反刺攻擊者（×0.3，冷卻 2 秒） |
| coral_teacup_sprite | 珊瑚茶杯精 | 47 | normal | spirit | water | object | 遠程，命中 20% 潮濕 |
| kelp_noodle_eel | 海帶麵鰻 | 48 | normal | beast | water | quad | 滑溜的海帶麵；迴避 +20 |
| paper_lantern_jelly | 紙燈籠水母 | 49 | normal | spirit | lightning | flyer | 遠程，命中 15% 感電；鮟鱇熄燈時被召來 |
| castanet_clam | 響板蛤 | 50 | normal | beast | water | object | 一開一合喀喀響；防禦 +40% |
| netfloat_puffer | 浮球河豚 | 51 | normal | beast | poison | blob | 被漁網纏住；死亡時周圍（半徑 1.5）中毒 2 層 |
| foghorn_toad | 霧笛蟾蜍 | 52 | normal | beast | wind | quad | 遠程，喉囊像霧笛 |
| salted_fish_ghost | 鹹魚幽魂 | 53 | normal | undead | dark | flyer | 曬魚架上的鹹魚乾；命中 15% 詛咒 |
| powder_keg_imp | 火藥桶小鬼 | 54 | normal | construct | fire | object | 死亡時爆炸（火 ×1.0，半徑 1） |
| inkstone_squid | 墨硯烏賊 | 56 | normal | beast | dark | quad | 遠程，背殼像石硯；生命 +30% |
| tide_stone_lion | 潮石獅 | 58 | normal | construct | earth | quad | 長滿藤壺的神殿石獅；防禦 +40% |
| ropeknot_bosun | 繩結水手長 | 52 | elite | humanoid | water | biped | 每 12 秒甩網，周圍（半徑 2）束縛 1 秒 |
| coral_shrine_keeper | 珊瑚廟祝 | 57 | elite | spirit | holy | biped | 每 8 秒替周圍怪物回復 6% 最大生命 |
| fogbreath_clam | 吐霧巨蜃 | 59 | boss | beast | water | object | 防禦 +30%；每 12 秒海水漩渦（水 ×1.0，半徑 3） |
| abyssal_angler | 深海鮟鱇 | 60 | mvp | beast | water | flyer | 生命 ×2.2；每 12 秒提燈誘光，全隊感電 4 秒（受到傷害 +10%，被牠的水屬性攻擊時觸發導電、傷及身旁隊友）；每 18 秒深海潮湧（水 ×1.2 全隊）；50% 熄燈：召來 3 隻紙燈籠水母、全隊詛咒 8 秒（受到治療 −50%） |

區域 4 一般怪掉落表 `fogharbor_normal`（數值同 `redsand_normal`）。

**區域 5 浮空書庫（Lv 60–75，M22，`releaseGate: post_demo`）**

| id | 名稱 | Lv | tier | 種族 | 元素 | shape | 外型方向 / 能力 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| bookmark_moth | 書籤蛾 | 61 | normal | insect | wind | flyer | 遠程，翅膀是兩片流蘇書籤；無名典翻開禁章時被召來 |
| origami_crane | 摺紙鶴 | 62 | normal | construct | wind | flyer | 舊書頁摺成的紙鶴；迴避 +20 |
| inkdrop_tadpole | 墨滴蝌蚪 | 63 | normal | beast | water | blob | 遠程，從墨水池跳出的一滴墨；命中 20% 潮濕 |
| quill_hedgehog | 羽筆刺蝟 | 64 | normal | beast | none | quad | 背上插滿羽毛筆；被擊中 20% 反刺攻擊者（×0.3，冷卻 2 秒） |
| mooncake_paperweight | 月餅紙鎮 | 65 | normal | construct | earth | object | 月餅形銅紙鎮；防禦 +40% |
| rice_paper_ghost | 宣紙幽靈 | 66 | normal | undead | dark | flyer | 寫滿褪色字跡的宣紙；命中 15% 詛咒 |
| candlewick_imp | 燭芯小鬼 | 67 | normal | spirit | fire | object | 讀書燈的燭芯；死亡時爆炸（火 ×1.0，半徑 1） |
| seal_stamp_golem | 印章石偶 | 68 | normal | construct | earth | biped | 會走路的大石印；生命 +30% |
| tea_stain_slime | 茶漬軟泥 | 69 | normal | plant | poison | blob | 打翻的老人茶浸透書頁；死亡時周圍（半徑 1.5）中毒 2 層 |
| brushtail_fox | 毛筆狐 | 71 | normal | beast | dark | quad | 遠程，尾巴是沾墨的大毛筆；命中 15% 標記 4 秒（受到傷害 +10%） |
| scroll_silkworm | 卷軸蠶 | 73 | normal | insect | holy | quad | 身體像捲起的卷軸；被擊中 20% 縮成一捆，3 秒防禦 +50%（冷卻 6 秒） |
| abacus_clerk | 算盤帳房 | 67 | elite | humanoid | earth | biped | 每 12 秒撥算盤記帳，周圍（半徑 2）標記 6 秒（受到傷害 +10%） |
| incense_scribe | 香爐抄經人 | 72 | elite | spirit | holy | biped | 每 10 秒焚香，替周圍怪物加上最大生命 8% 的護盾 5 秒 |
| bookshelf_colossus | 書架巨像 | 74 | boss | construct | earth | biped | 防禦 +30%；每 12 秒書崩（地 ×1.0，半徑 3） |
| nameless_codex | 禁書．無名典 | 75 | mvp | construct | dark | object | 生命 ×2.8；每 10 秒翻一頁，傷害 +10%（最多 6 頁，越拖越痛）；受到火屬性攻擊時 25% 機率燒掉書頁、加成歸零（冷卻 6 秒）；每 16 秒抹名，全隊標記 6 秒（受到傷害 +15%）；50% 翻開禁章，放出 3 隻書籤蛾 |

區域 5 一般怪掉落表 `skylibrary_normal`（魂卡 0.04%，其餘同 `fogharbor_normal`）。

**區域 6 霜牙雪嶺（Lv 75–90，M25，`releaseGate: post_demo`）**

| id | 名稱 | Lv | tier | 種族 | 元素 | shape | 外型方向 / 能力 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| shaved_ice_sprite | 剉冰精 | 76 | normal | spirit | ice | blob | 淋紅糖漿的剉冰；遠程，命中 15% 冰凍 1 層 |
| snowball_marmot | 雪球土撥鼠 | 77 | normal | beast | ice | quad | 滾成雪球的土撥鼠；迴避 +20 |
| icicle_bat | 冰柱蝙蝠 | 78 | normal | beast | wind | flyer | 倒掛的冰柱蝙蝠；衝鋒後排施法者 |
| frost_tangyuan | 霜湯圓 | 79 | normal | plant | ice | blob | 凍成冰球的湯圓；死亡時周圍（半徑 1.5）冰凍 1 層 |
| glacier_crab | 冰川寒蟹 | 80 | normal | beast | water | quad | 背殼結厚冰；防禦 +40% |
| rift_wolf_pup | 裂谷狼崽 | 81 | normal | beast | ice | quad | 灰狼崽；衝鋒後排施法者 |
| yeti_cub | 雪怪幼崽 | 83 | normal | beast | ice | biped | 抱著冰塊的雪怪小孩；生命 +30% |
| hoarfrost_shroom | 霜花菇 | 84 | normal | plant | poison | plant | 傘蓋結霜的紫菇；死亡時周圍（半徑 1.5）中毒 2 層 |
| bone_windchime | 骨風鈴 | 86 | normal | undead | wind | object | 巨人指骨串成的風鈴；遠程，命中 15% 詛咒 |
| rimebone_thrall | 霜骨傀儡 | 87 | normal | undead | ice | biped | 結霜的骨傀儡；被擊中 20% 結冰，3 秒防禦 +50%（冷卻 6 秒）；霜巨人王召喚的僕從 |
| frostfang_lynx | 霜牙山貓 | 88 | normal | beast | ice | quad | 長冰牙的山貓；命中 15% 標記 4 秒（受到傷害 +10%）；衝鋒最虛弱的隊員 |
| icespring_shaman | 冰泉巫祝 | 82 | elite | spirit | water | biped | 每 8 秒灑冰泉水，替周圍怪物回復 6% 最大生命 |
| yeti_brute | 雪怪蠻兵 | 87 | elite | beast | ice | biped | 每 12 秒捶地，周圍（半徑 2）束縛 1 秒；衝鋒最虛弱的隊員 |
| ossuary_warden | 骨塚守衛 | 89 | boss | undead | ice | biped | 防禦 +30%；每 12 秒雪崩（冰 ×1.0，半徑 3） |
| hrimthurs_king | 赫列姆．霜巨人王 | 90 | mvp | humanoid | ice | biped | 生命 ×2.4；每 8 秒霜踏，全隊累積 1 層冰霜（30 秒內不消，第 3 層凍結 1 秒，演出顯示 1 / 3、2 / 3、冰封）；每 18 秒暴風雪（冰 ×1.2 全隊）；66% 血量喚起 2 具霜骨傀儡（40 秒）並發動冰河之怒（全隊冰封 5 秒）；33% 血量再一次冰河之怒 |

區域 6 一般怪掉落表 `frostfang_normal`（魂卡 0.04%，其餘同 `skylibrary_normal`）。衝鋒（M23）：冰柱蝙蝠 caster、裂谷狼崽 caster、霜牙山貓 lowest_hp（chance 0.45 / 0.45 / 0.5）、雪怪蠻兵 lowest_hp（0.5），冷卻 8 秒、triggerRange 7；damageMul 8（狼崽 9，高於區域 4–5 的 5，讓沒有前排的隊伍後排每小時死 1–5 次）；霜巨人王召喚的霜骨傀儡不衝鋒。

### 6.4 完整版 MVP 清單（先建資料空殼）

`sand_whale_saha` 沙鯨．薩哈（M19 已實裝，見 6.3）、`abyssal_angler` 深海鮟鱇（M21 已實裝，見 6.3）、`nameless_codex` 禁書．無名典（M22 已實裝，見 6.3）、`hrimthurs_king` 赫列姆．霜巨人王（M25 已實裝，Lv 85 → 90，見 6.3）、`skoll_sunchaser` 斯庫爾、`ash_bishop` 灰燼主教、`tiger_granny` 虎姑婆、`nian_beast` 年獸、`hel_queen` 赫爾．冥界女王、`nidr_shadow` 尼德之影。

### 6.5 MVP（世界 Boss）規則

- MVP 是**全服事件**：伺服器替每張有 MVP 的地圖排程，每 60–180 分鐘隨機出現一次（測試環境可設 20–40 分鐘），透過 WebSocket 廣播給所有在線玩家，並在世界頻道公告。
- 每次出現開放 10 分鐘挑戰窗口。玩家各自挑戰自己的 MVP 實例（個人線上，不搶怪），每人每次出現限 1 次。設定「MVP 出現時自動前往」打開時自動報名。
- 挑戰由伺服器用戰鬥模擬跑完整場（上限 180 秒），結果與掉落直接入帳；客戶端依回傳的事件腳本播放。
- 窗口內全服第一個擊殺者、全服最高單場傷害者，在世界頻道公告名字，並額外得一份掉落。兩者都在窗口關閉時判定並公告：「第一個擊殺」以遊戲內擊殺時刻（開始挑戰的時間 + 戰鬥秒數）最早者為準（同時刻比戰鬥較短者），自動前往與手動挑戰一視同仁；額外掉落在關閉後入帳並留通知。
- 擊殺紀錄寫入 MVP 排行榜（最快擊殺時間）。

---

## 7. 地圖

### 7.1 資料結構

```ts
type MapDef = {
  id: string; name: string; regionId: string;
  levelRange: [number, number];
  density: number;           // 每波怪數平均值
  eliteRate: number;         // 每波為精英波的機率
  elementBias: Element[];    // 這張圖常見的元素
  spawns: { monsterId: string; weight: number }[];
  bossId?: string;           // 區域 Boss
  mvpId?: string;
  progressToBoss: number;    // 擊殺幾隻怪後出 Boss
  unlockAfter?: string;      // 前一張地圖 id
  background: string;        // 佔位背景色票 id
};
```

### 7.2 區域總表

| # | 區域 id | 名稱 | 城鎮 | Lv | 主題 |
| --- | --- | --- | --- | --- | --- |
| 1 | wheatfield | 麥浪平原 | 風車鎮 | 1–15 | 麥田、蒲公英丘、廢棄磨坊地窖 [MVP] |
| 2 | mossgrove | 翠苔森林 | 樹屋村 | 15–30 | 發光苔蘚林、蘑菇沼澤、樹洞迷宮 [MVP] |
| 3 | redsand | 赤砂荒原 | 駝鈴綠洲 | 30–45 | 風蝕石柱、沙海沉船墳場、沙鯨巢穴 [M19，試玩版關閉] |
| 4 | fogharbor | 霧港群島 | 燈塔港 | 45–60 | 珊瑚淺灘、海盜船骸、沉沒神殿 [M21，試玩版關閉] |
| 5 | skylibrary | 浮空書庫 | 羽筆城 | 60–75 | 漂浮書架迴廊、墨水池、禁書層 [M22，試玩版關閉] |
| 6 | frostfang | 霜牙雪嶺 | 冰泉驛站 | 75–90 | 冰川裂谷、雪怪洞窟、巨人遺骨 [M25，試玩版關閉；原表 75–85，M25 改成 15 級一區] |
| 7 | ashabbey | 灰燼修道院 | 守夜人營地 | 85–95 | 燒毀聖堂、地下墓穴、鐘樓殘骸 |
| 8 | mistisle | 霧嶼 | 燈籠街 | 95–100 | 台灣民俗：廟埕夜市、竹林古道、魔神仔谷 |
| ∞ | rootrift | 根之裂隙 | 旅團營地 | 100+ | 隨機層數，每 10 層一隻守門 MVP |

### 7.3 MVP 地圖（7 張）

| id | 名稱 | Lv | density | eliteRate | progressToBoss | boss | mvp |
| --- | --- | --- | --- | --- | --- | --- | --- |
| wheatfield_1 | 金黃麥田 | 1–5 | 3 | 0.05 | 60 | — | — |
| wheatfield_2 | 蒲公英丘 | 5–10 | 4 | 0.06 | 80 | — | — |
| wheatfield_3 | 風車小徑 | 10–14 | 4 | 0.08 | 100 | windmill_keeper | — |
| wheatfield_cellar | 廢棄磨坊地窖 | 13–15 | 5 | 0.10 | 120 | — | great_mochi |
| mossgrove_1 | 發光苔蘚林 | 15–20 | 4 | 0.08 | 100 | — | — |
| mossgrove_2 | 蘑菇沼澤 | 20–25 | 5 | 0.10 | 120 | — | — |
| mossgrove_hollow | 樹洞迷宮 | 25–30 | 5 | 0.12 | 150 | hollow_warden | ancient_mossking |
| redsand_1 | 風蝕石柱 | 30–35 | 5 | 0.10 | 120 | — | — |
| redsand_2 | 沙海沉船墳場 | 35–40 | 5 | 0.12 | 150 | — | — |
| redsand_nest | 沙鯨巢穴 | 40–45 | 6 | 0.14 | 180 | sandpit_wormmother | sand_whale_saha |
| fogharbor_1 | 珊瑚淺灘 | 45–50 | 6 | 0.12 | 150 | — | — |
| fogharbor_2 | 海盜船骸 | 50–55 | 6 | 0.14 | 180 | — | — |
| fogharbor_temple | 沉沒神殿 | 55–60 | 6 | 0.16 | 200 | fogbreath_clam | abyssal_angler |
| skylibrary_1 | 漂浮書架迴廊 | 60–65 | 6 | 0.12 | 150 | — | — |
| skylibrary_2 | 墨水池 | 65–70 | 6 | 0.14 | 180 | — | — |
| skylibrary_vault | 禁書層 | 70–75 | 6 | 0.16 | 200 | bookshelf_colossus | nameless_codex |
| frostfang_1 | 冰川裂谷 | 75–80 | 6 | 0.15 | 150 | — | — |
| frostfang_2 | 雪怪洞窟 | 80–85 | 6 | 0.15 | 180 | — | — |
| frostfang_ossuary | 巨人遺骨 | 85–90 | 6 | 0.16 | 200 | ossuary_warden | hrimthurs_king |

區域 3（M19）接在 mossgrove_hollow 之後（unlockAfter 鏈 + 等級下限）。試玩版（`online.content.demo: true`）的 redsand 區域有 `releaseGate: post_demo`：地圖不會解鎖、換圖回 409 `MAP_GATED`、沙鯨不排程也不能挑戰。

區域 4（M21）接在 redsand_nest 之後，fogharbor 區域同樣帶 `releaseGate: post_demo`（試玩版不解鎖、換圖 409 `MAP_GATED`、鮟鱇不排程也不能挑戰）。

區域 5（M22）接在 fogharbor_temple 之後，skylibrary 區域同樣帶 `releaseGate: post_demo`（試玩版不解鎖、換圖 409 `MAP_GATED`、無名典不排程也不能挑戰）。

區域 6（M25）接在 skylibrary_vault 之後，frostfang 區域同樣帶 `releaseGate: post_demo`（試玩版不解鎖、換圖 409 `MAP_GATED`、霜巨人王不排程也不能挑戰）。frostfang_1 / 2 的 eliteRate 是 0.15（不是 0.12 / 0.14）：沒有 Boss 的第一張圖用 0.12 時每分鐘經驗低於禁書層，sim 會留在區域 5。

---

## 8. 共用效果 DSL [MVP]

裝備詞綴、套裝、魂卡、符文、被動、怪物能力都用同一種結構，避免每個系統各寫一套。

```ts
type Effect =
  | { kind: 'stat'; stat: StatKey; op: 'add' | 'mul'; value: number }
  | { kind: 'damageVs'; filter: { race?: Race; element?: Element; size?: Size; tier?: Tier }; value: number }
  | { kind: 'trigger'; on: 'hit' | 'crit' | 'kill' | 'struck' | 'tick' | 'skillCast';
      chance: number; cooldownSec?: number; action: Action }
  | { kind: 'modifySkill'; skillId?: string; tag?: string; patch: Partial<Skill> }
  | { kind: 'economy'; stat: 'goldFind' | 'magicFind' | 'cardFind' | 'xpGain'; value: number };

type Action =
  | { do: 'damage'; element: Element; multiplier: number; target: 'self_target' | 'aoe'; radius?: number }
  | { do: 'applyStatus'; status: Status; stacks?: number }
  | { do: 'heal'; percentMaxHp: number; target: 'self' | 'party' }
  | { do: 'summon'; summonId: string; durationSec: number }
  | { do: 'buff'; effect: Effect; durationSec: number; target: 'self' | 'party' }
  | { do: 'extraLootRoll' };
```

實作 `collectEffects(character)` 一次把所有來源的效果攤平，`stat` 類先加後乘；`trigger` 類註冊到戰鬥事件匯流排。

---

## 9. 掉落與裝備 [MVP 做到傳說]

### 9.1 裝備欄位

`weapon, offhand, head, body, gloves, boots, belt, amulet, ring1, ring2`（10 格）。

武器類型：`sword, shield`（offhand）、`staff, orb`（offhand）、`bow, quiver`（offhand）。MVP 三職業各自的武器 + 通用防具即可。

### 9.2 稀有度

| rarity | 名稱 | 詞綴數 | 孔數 | 權重（一般怪） | 鑑定 |
| --- | --- | --- | --- | --- | --- |
| common | 普通 | 0 | 0 | 1000 | 否 |
| magic | 魔法 | 1–2 | 0 | 125 | 否 |
| rare | 稀有 | 3–4 | 0 | 16.7 | 否 |
| epic | 史詩 | 4–5 | 1 | 1.67 | 是 |
| legendary | 傳說 | 固定特效 + 3–4 | 1 | 0.2 | 是 |
| mythic | 神話 | 強化特效 + 4 | 2 | 0.02（僅煉獄以上） | 是 |
| ancient | 遠古 | 全部滿值 + 4 | 3 | 0.002（僅終焉、裂隙） | 是 |

掉落流程（每隻怪死亡時）：

1. 是否掉裝備：normal 18%、elite 100%（1–2 件）、boss 100%（3 件）、mvp 100%（6 件 + 保證 1 件史詩以上）。
2. 擲稀有度：上表權重 × `(1 + magicFind)`，只放大 rare 以上的權重。精英權重 ×3、Boss ×10、MVP ×30（rare 以上）。
3. ilvl = 怪物等級；底材從 `items.json` 中 `minIlvl <= ilvl` 且符合欄位的底材隨機。
4. 詞綴：從該欄位可用詞綴池抽，同一件不重複，每條詞綴的數值在其 tier 範圍內均勻抽；tier 由 ilvl 決定。
5. 傳說：從「掉落來源包含此地圖或此怪物」的傳說清單中抽；沒有符合的就降為史詩。
6. 保底：`legendaryPity` 每擊殺 +1，掉出傳說歸零；達 3000 時下一件史詩自動升為傳說。面板顯示目前計數。

另外每隻怪獨立擲：金幣（必定）、魂卡（第 10 節）、符文（精英 2%、Boss 10%、MVP 50%）、精煉材料（normal 5%）。

### 9.3 詞綴（MVP 至少 30 條）

資料結構：

```ts
type AffixDef = {
  id: string; slots: Slot[] | 'any';
  group: string;                 // 同 group 不可同時出現
  tiers: { minIlvl: number; min: number; max: number }[];
  effect: Effect;                // value 由擲出的數字填入
  text: string;                  // 例：'攻擊 +{v}%'
};
```

tier：每條詞綴 8 階，minIlvl 1 / 10 / 20 / 30 / 40 / 50 / 60 / 70（30、40 兩階為 M19 外推、50 為 M21 外推、60 / 70 為 M22 外推：下限 = 前一階上限，上限 = 前一階上限 × (1 + 0.6 × (前一次的上限成長倍率 − 1))，成長遞減）。

至少涵蓋：各屬性加點、atk/matk %、攻速、暴擊率、暴擊傷害、最大生命、防禦、各元素抗性（MVP 先做 fire/ice/lightning/poison/earth）、各元素傷害、對各種族傷害、吸血、MP 回復、冷卻縮減、金幣尋找、魔法尋找、經驗加成、狀態機率。

### 9.4 MVP 傳說（至少 12 件，每件一個改玩法特效）

| id | 名稱 | 欄位 | 特效 | 掉落來源 |
| --- | --- | --- | --- | --- |
| crown_of_mochi | 麻糬王冠 | head | 擊殺時 5% 機率召喚一隻小麻糬戰鬥 10 秒 | great_mochi |
| millennium_ring_staff | 萬年年輪 | weapon(staff) | 束縛狀態的敵人受到魔法傷害 +40% | ancient_mossking |
| edge_of_the_cliff | 懸崖邊緣 | belt | 生命低於 30% 時傷害 +60%，治療效果 -50% | mossgrove 全區 |
| last_glance | 最後一眼 | weapon(bow) | 對生命低於 20% 的目標必定暴擊 | mossgrove_hollow |
| frost_bloom | 霜花 | amulet | 冰凍的敵人死亡時爆炸，半徑 2，倍率 1.0 | wheatfield 全區 |
| windmill_heart | 風車之心 | body | 攻速 +15%，每秒疊 1 層，最多 10 層，被擊中清空 | windmill_keeper |
| spore_cloak | 孢子斗篷 | body | 被擊中時對周圍施加 1 層中毒 | toxic_parasol, mushroom_elder |
| scarecrow_hat | 稻草人的帽子 | head | 怪物對你的仇恨 +50%，防禦 +30% | scarecrow_captain |
| golden_dust_pouch | 金粉袋 | belt | 金幣尋找 +40%，金箔麻糬出現率 ×2 | gilded_mochi |
| echoing_bell | 回音鈴 | amulet | 所有技能 10% 機率重複施放 | 任意 elite |
| root_grip | 抓根手套 | gloves | 地屬性技能必定附加束縛 | mossgrove_2 |
| twin_sparks | 雙火花 | ring | 觸發元素連鎖時，額外觸發一次相同連鎖 | 任意 boss |
| mirage_veil | 蜃影披紗 | body | 被擊中時 15% 機率 3 秒內迴避 +60（冷卻 6 秒） | redsand 全區（M19） |
| wormmother_maw | 蠕母之顎 | weapon(sword) | 暴擊時對目標周圍（半徑 1.5）造成 60% 地屬性傷害（冷卻 1 秒） | sandpit_wormmother（M19） |
| saha_whalesong | 鯨歌長弓 | weapon(bow) | 每第 5 次命中對目標周圍（半徑 2）造成 120% 地屬性傷害 | sand_whale_saha（M19） |
| harbor_fog_mantle | 港霧斗篷 | body | 每 10 秒獲得最大生命 12% 的護盾，持續 5 秒 | fogharbor 全區（M21） |
| mirage_pearl_staff | 蜃珠法杖 | weapon(staff) | 命中 25% 使目標周圍（半徑 2）潮濕（冷卻 2 秒）；對潮濕敵人傷害 +30% | fogbreath_clam（M21） |
| lure_lantern_blade | 誘光提燈劍 | weapon(sword) | 每第 4 次命中使目標周圍（半徑 2）感電；對感電敵人傷害 +20% | abyssal_angler（M21） |
| annotated_ring | 批註戒 | ring | 施放技能時 20% 機率 5 秒內傷害 +15%（冷卻 6 秒） | skylibrary 全區（M22） |
| bookmark_longbow | 書籤長弓 | weapon(bow) | 命中時 20% 機率標記目標 4 秒（受到傷害 +15%，冷卻 3 秒） | bookshelf_colossus（M22） |
| unwritten_tome | 無字之書 | weapon(staff) | 每 10 秒魔法攻擊 +6%，最多 5 層（15 秒沒續寫就消失） | nameless_codex（M22） |
| icespring_pendant | 冰泉墜飾 | amulet | 被擊中時 15% 機率結出冰殼，護盾最大生命 10%、4 秒（冷卻 8 秒） | frostfang 全區（M25） |
| giantbone_greatsword | 巨骨大劍 | weapon(sword) | 命中時 20% 機率震落冰錐，周圍（半徑 1.5）冰屬性 ×0.6（冷卻 3 秒） | ossuary_warden（M25） |
| frostking_hornbow | 霜王角弓 | weapon(bow) | 每第 4 次命中多射一支冰箭，冰屬性 ×1.0 | hrimthurs_king（M25） |

M19 底材：武器 sword / staff / bow 每 5 級一階延伸到 35 / 40 / 45；盾、珠、箭袋與防具每 12 級一階延伸到 36；項鍊、戒指每 15 級一階延伸到 30 / 45。ilvl 45 底材只會從 Lv 45 的 sand_whale_saha 掉落。

M21 底材：武器每 5 級延伸到 50 / 55 / 60，盾、珠、箭袋與防具延伸到 48 / 60，項鍊、戒指延伸到 60；ilvl 60 底材只會從 Lv 60 的 abyssal_angler 掉落。

M22 底材：武器每 5 級延伸到 65 / 70 / 75，盾、珠、箭袋與防具延伸到 72，項鍊、戒指延伸到 75；ilvl 75 底材只會從 Lv 75 的 nameless_codex 掉落。

M25 底材：武器每 5 級延伸到 80 / 85 / 90，盾、珠、箭袋與防具延伸到 84，項鍊、戒指延伸到 90；ilvl 90 底材只會從 Lv 90 的 hrimthurs_king 掉落。詞綴補 minIlvl 80 / 90 兩階（每階增幅為上一階的 0.65 倍，整數詞綴至少 +1）。

### 9.5 精煉 [MVP 做到 +10]

成功率（%）：

| +1–4 | +5 | +6 | +7 | +8 | +9 | +10 | +11 | +12 | +13 | +14 | +15 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 100 | 90 | 80 | 70 | 60 | 50 | 40 | 30 | 25 | 20 | 15 | 10 |

- 每 +1：武器 atk/matk +4%，防具 def +3%（`refineBonus`）。
- 失敗：+5–+9 維持原等級，消耗材料；+10 起失敗降 1 級。使用「守護石」不降級。
- 鍛冶屋（營地建築）每級成功率 +1%，最多 +5%。
- 花費：材料 `refine_ore` × (目標等級)，金幣 `200 * 目標等級^2 * (ilvl/10 + 1) * ilvl 倍率`；ilvl 倍率取 `loot.refine.goldByIlvl` 中 minIlvl ≤ ilvl 的最高一段（M19：ilvl 31 起 ×1.5，ilvl 30 以下 ×1，區域 1–2 不變；M21：ilvl 46 起 ×2，區域 3 不變；M22：ilvl 61 起 ×2.5，區域 4 不變；M25：ilvl 76 起 ×3，區域 5 不變）。
- +7 以上的裝備變成帳號綁定。

### 9.6 其他強化

- **鑑定**：epic 以上掉落時是未鑑定狀態，花 `50 * ilvl` 金幣或 1 張鑑定卷軸打開。打開時播放翻面動畫。
- **重鑄**：花魂晶重擲一條詞綴（玩家選哪條），同一件裝備重鑄過的那條鎖定，之後只能重擲那一條。
- **打孔**：「鑽石鑿」為史詩以上加孔，上限 3。
- **一鍵比較**：在面板點新裝備時呼叫伺服器預覽 API，以目前隊伍跑 1 次快速估算（同種子、30 秒模擬），顯示 DPS 與承傷變化百分比。每位玩家每 3 秒最多 1 次。

### 9.7 拾取過濾器

規則清單，由上而下第一條符合者生效，動作為 `keep | salvage | sell`。條件可組合：rarity、slot、classId 可用、sockets、affix 包含。內建預設：「普通（白）自動分解，除非有孔；魔法以上保留」（新玩家前期掉落要看得到，2026-12-23 試玩調整）。既有帳號已存的過濾器不改寫。背包滿時依過濾器處理新物品，仍放不下則自動分解最低稀有度。

---

## 10. 魂卡 [MVP]

- 每種怪物一張魂卡，`cardId = <monsterId>_card`。
- 掉率：normal 0.05%、elite 0.2%、boss 0.5%、mvp 0.01%（每次擊殺）。受 `cardFind` 影響。以每小時 800 隻計，約 2 小時見到第一張卡。
- 插卡：插在有孔的裝備上；卡片有 `slots` 限制（例如武器卡、防具卡、飾品卡）。插上後不能拔，但可以用「抽魂鉗」（稀有道具）取出並毀掉裝備。
- 收集冊：首次獲得即登錄，之後插上裝備也算數。每收齊一個區域頁給永久加成（例如 wheatfield 頁：全隊經驗 +5%）。
- 合成：3 張同名 → 1 張金魂卡，效果 ×1.5。
- 掉落演出：全螢幕短暫金光（在工作列模式時，工作列條整條閃金色）、卡片翻面動畫；MVP 卡額外自動截圖存到 `screenshots/`。

MVP 魂卡效果（30 張，示例，其餘依怪物特性自訂，每張必須是 Effect DSL）：

| cardId | 欄位 | 效果 |
| --- | --- | --- |
| mochi_strawberry_card | armor | 最大生命 +8%，luk +2 |
| gilded_mochi_card | accessory | 金幣尋找 +15%，魂卡尋找 +3% |
| dandelion_hare_card | boots | 閃避 +10 |
| windmill_moth_card | weapon | 風屬性傷害 +15% |
| toxic_parasol_card | weapon | 攻擊時 10% 機率附加 1 層中毒 |
| mossling_card | armor | 每秒回復 0.5% 最大生命 |
| boarman_grunt_card | weapon | 對 humanoid 傷害 +20% |
| glow_moth_card | weapon | 對 undead 與 dark 屬性傷害 +20% |
| great_mochi_card | armor | 每擊殺 10 隻怪，召喚小麻糬 15 秒 |
| ancient_mossking_card | weapon | 地屬性攻擊 15% 機率束縛，束縛目標受到傷害 +25% |

---

## 11. 掛機結算（線上與離線同一套）[MVP]

### 11.1 效率快取

觸發條件：換裝、插卡、精煉成功、配點、技能或符文變更、換地圖、升級。伺服器把這些變更合併，3 秒內只重算一次。

```ts
type Efficiency = {
  loadoutHash: string; mapId: string; computedAt: number;
  killsPerMin: Record<string, number>;   // monsterId → 每分鐘擊殺
  xpPerMin: number; goldPerMin: number;
  deathsPerHour: number;
  canClear: boolean;                     // 打不動時為 false，結算改用上一張地圖
  bossKillSec?: number;
  stuckReason?: 'low_damage' | 'burst_death' | 'resist_gap';
};
```

模擬 10 分鐘遊戲時間（6000 tick），固定以 `hash(loadoutHash + mapId)` 為種子，相同配置得到相同效率。

### 11.2 結算

- 玩家狀態記錄 `lastSettledAt`（伺服器時間）。結算時 `dt = now - lastSettledAt`，客戶端無法偽造時間。
- 在線：客戶端每 30 秒呼叫一次結算，伺服器拒絕間隔 < 10 秒的請求。
- 離線：登入時結算，`dt` 上限 12 小時（營地「訓練場」可延長，完整版）。超過的部分直接捨棄。
- 每種怪的擊殺數 `~ Poisson(killsPerMin × dt分鐘)`；經驗、金幣依擊殺數計算。
- 掉落：擊殺數 ≤ 20,000 時逐隻擲骰（走完整掉落流程、保底、魔法尋找）；超過時，普通 / 魔法裝以二項分布一次算出數量，稀有以上仍逐件產生。
- 新物品依拾取過濾器在伺服器端處理（保留、分解、賣出）；背包滿時照第 9.7 節規則。
- 結算在一個資料庫交易內完成：更新等級、金幣、背包、保底計數、收集冊、`lastSettledAt`、RNG state，並寫入物品稽核紀錄。

### 11.3 給客戶端的演出腳本

結算回傳摘要，以及**最近一段**（最多 30 秒）的事件腳本，供客戶端播放：

```ts
type SettleResponse = {
  summary: { dtSec: number; kills: number; xp: number; gold: number; levelUps: number;
             drops: ItemSummary[]; cards: string[]; offline: boolean };
  script: { tMs: number; kind: 'spawn' | 'kill' | 'drop' | 'card' | 'reaction' | 'levelUp'
                              | 'cast' | 'summon' | 'hit' | 'charge' | 'peel';
            monsterId?: string; itemId?: string; rarity?: Rarity; reaction?: string;
            member?: number; skillId?: string; summonId?: string; durationMs?: number;
            uid?: number; incoming?: boolean; attack?: 'melee' | 'ranged' | 'cast';
            result?: 'crit' | 'miss'; endMs?: number; intercepted?: number }[];
  state: PlayerStateDelta;
};
```

`cast` / `summon`（M18）是技能演出：自動施放列上有 `fx`（治療 / 毒 / 詛咒 / 束縛）的技能出 `cast`，召喚砲台的技能出 `summon`（附持續時間），每 max(冷卻, `online.settle.scriptCueMinGapSec`) 秒一次，不擲骰、不影響結算。
**接戰演出（M23）**：所有怪物事件（spawn / kill / drop / card / ability / bossHp）帶 `uid`（結算是視窗內第 j 隻怪的序號 1、2…；MVP / 公會 Boss 是戰鬥 uid），`kill` 帶最後一擊的 `member`。另有三種只供演出的事件：
`hit`（`member` 打 `uid`，`incoming: true` 是 `uid` 打 `member`；`attack` = `melee` / `ranged` / `cast`；Boss 戰另有 `result` = `crit` / `miss`）、
`charge`（`uid` 從 tMs 衝向後排 `member`，`endMs` 抵達或被攔，`intercepted` = 攔下它的前排）與 `peel`（前排 `member` 把 `uid` 引回）。Boss 戰的這三種事件另帶 `monsterId`（召喚出的小怪沒有 spawn 事件，靠它決定畫什麼）；途中被打死的衝鋒者 `endMs` = 死亡時間；結算的 `hit` 一定早於該怪的 `kill`。
結算的 `hit` / `charge` 用另一條以輸入 rngState 雜湊為種子的 rng 產生（每殺最多 `scriptHits.maxPerKill` 筆、整份最多 `max` 筆；衝鋒率取效率快取的 `divesPerKill`），Boss 戰的 `hit` 取自戰鬥記錄、每秒最多 `online.mvp.scriptHitsPerSec` 位出手者；
這些事件只放進原本空著的毫秒，既有事件的時間與所有結算結果都不變。

MVP / 公會 Boss 戰的腳本另有 `ability`（M19）：怪物觸發效果帶顯示用 `fx`（`burrow` 潛沙、`sand_wave` 沙浪、`quake` 震地）時，觸發的那一刻出一筆，附 `monsterId`、`fx` 與 `durationMs`（動作的 durationSec，瞬間為 0）；只供演出，拿掉 `fx` 戰鬥結果不變。
客戶端依腳本時間點生成怪物、播攻擊與死亡動畫、噴掉寶光柱；傷害數字與普通攻擊是演出用，只要讓怪物在腳本時間點死亡即可。腳本播完前若收到下一份，接續播放，不中斷。

離線結算顯示「旅團日誌」畫面，依稀有度由高到低列出收穫。

### 11.4 玩家狀態儲存

- 所有玩家狀態存在 PostgreSQL，客戶端只有快取。
- 每位玩家有自己的 RNG state，存在資料庫，每次結算延續同一序列（便於重現與稽核）。
- 資料結構變更用資料庫遷移（見 ARCHITECTURE.md）。

---

## 12. 視窗模式 [MVP]

| 模式 | 尺寸 | 行為 |
| --- | --- | --- |
| strip 工作列條 | 高 96 px，寬 = 螢幕工作區寬，可調 | 透明、無邊框、預設不置頂（設定可開啟）、預設點擊穿透；滑鼠移到右端的把手才可互動 |
| mini 迷你浮窗 | 320×180 | 可拖曳、可調透明度 30–100%、可設點擊穿透 |
| panel 管理面板 | 1280×720 | 一般視窗，關閉時回到前一個模式 |

- strip 模式放在工作列正上方（用螢幕 work area 計算）。macOS 放在 Dock 上方。
- 系統匣圖示選單：切換模式、暫停、開面板、離開。
- 通知只在三種事件出現（閃燈，不彈窗、不發聲）：MVP 出現、魂卡掉落、背包滿。
- 偵測到其他程式全螢幕時，降到 5 FPS 並隱藏 strip；結算照常每 30 秒呼叫。
- 斷線時 strip 顯示「離線中」小圖示，客戶端每 10 秒重連一次；重連後的結算會補上斷線期間的收穫（受 12 小時上限）。

---

## 13. 完整版系統（MVP 只留資料欄位）

- **轉生**：Lv 100 後等級歸 1，保留裝備與魂卡，得根源點投入天賦盤（攻擊、生存、掉寶、離線、召喚 5 分支），第 1 轉開第 4 個隊員格，第 3 轉開「終焉」難度。
- **寵物**：用「誘餌」捕捉生命低於 10% 的一般怪，約 40 種，跟隨隊伍給 1 個被動，親密度滿進化外觀。
- **營地建築**：鍛冶屋、倉庫、訓練場、展示櫃。
- **賽季**：每季 10 週、季內限定詞綴規則、季末角色併回永久服。
- **難度**：普通 / 惡夢 / 煉獄 / 終焉，怪物等級 +0 / +25 / +50 / +75，換怪物變種與掉落表。

---

## 15. 線上功能 [MVP]

### 15.1 帳號

- 正式版以 Steam 登入（客戶端取得 Steam 驗證票證，伺服器向 Steam 驗證）。開發與測試用訪客登入（僅在非正式環境開放）。
- 一個 Steam 帳號一個角色存檔（一支 3 人小隊）。顯示名稱 2–12 字，過濾黑名單字詞，可每 30 天改一次。

### 15.2 排行榜

| 排行榜 | 排序依據 | 重置 |
| --- | --- | --- |
| 等級 | 等級，同級比達成時間（早者勝） | 不重置 |
| 魂卡收集 | 收集冊張數 | 不重置 |
| MVP 最快擊殺 | 每隻 MVP 各一榜，秒數 | 每週 |
| 公會 Boss | 公會本週總傷害 | 每週 |

顯示前 100 名與自己的名次。每 60 秒更新快取即可，不必即時。

### 15.3 公會

- 建立公會：Lv 20 以上、花 50,000 金幣。名稱 2–10 字，過濾黑名單。
- 人數上限 30。職位：會長、幹部（最多 3）、成員。會長可轉讓、踢人、升降幹部；幹部（與會長）可審核加入申請，並可動用公會資金升級公會、升級科技；成員都不行。
- 公會頻道（聊天）。
- **公會 Boss**（非同步合力）：每週一 00:00（台灣時間）重置。Boss 血量 = `105,000 × 成員數 × 公會等級`（`online.json` `hpPerMemberLevel`，推導見 `docs/balance/guild-boss.md`：一般玩家每次約 1.5 萬傷害，每人用掉每週次數的 2/3（14 次）就能讓 2 級公會一週擊倒一次；成員數取「目前成員」與「本週出手過的不同帳號」較大者，週中人數增加時血量池同步加上差額，有人離開不減少，輪流換人也不會變便宜）。每位成員每天 3 次挑戰，每次由伺服器模擬 60 秒，造成的傷害扣在共同血量上。
  - 擊倒後當週可再挑戰「強化版」，血量 ×2，獎勵更好。
  - 週結算獎勵依公會進度（擊倒幾次）× 個人貢獻比例發放：魂晶、符文箱、公會幣。
- 公會等級：用公會幣捐獻升級，每級 +1 名額上限（最多 30）、解鎖公會科技（全員小加成，例如經驗 +2%）。試玩版只做到公會等級 3。

### 15.4 交易所

- 只能用金幣買賣，成交收 5% 手續費（金幣回收）。
- 可上架：精煉材料、技能符文、未鑑定的魔法 / 稀有裝備、消耗品。不可上架：魂卡、史詩以上裝備、已鑑定裝備、帳號綁定物品。
- 上架條件：Lv 20 以上且帳號累計遊玩 10 小時以上。每人同時最多 10 筆，掛單 48 小時未成交自動下架退回。
- 每人每日購買上限 30 筆。每件物品價格不得低於系統回收價、不得高於該物品近 7 日成交中位數的 10 倍（無成交紀錄時上限為回收價 × 1000）。
- 購買與上架都在資料庫交易內完成，以列鎖避免重複成交；所有物品轉移寫入稽核紀錄。

### 15.5 聊天

- 頻道：世界、公會、系統（MVP 公告、全服神話掉落、+10 精煉成功）。
- 訊息上限 200 字；每人每 3 秒 1 則；Lv 10 以下不能在世界頻道發言（擋機器人）。
- 敏感字過濾（`data/chat_blocklist.txt`），命中字以 * 取代。
- 檢舉與禁言：玩家可檢舉訊息；管理員工具可禁言（1 小時 / 1 天 / 永久）。被 5 名不同玩家檢舉的帳號自動禁言 1 小時並進入審核清單。
- 只保留最近 200 則世界頻道訊息供新登入玩家顯示；完整紀錄保存 30 天供審核。

### 15.6 防作弊與防機器人

- 客戶端只送「意圖」（換裝、精煉、上架、選地圖），不送任何結果。
- 所有 API 有每帳號頻率限制；異常模式（例如 24 小時不間斷操作面板、大量上架）記錄到審核清單，不自動處罰。
- 經濟監控：每日統計金幣產出 / 回收、交易所成交量、各稀有度產出，存成報表供調整。

---

## 14. 平衡目標（sim 驗收用）

以「同等級、普通難度、白裝起步、自動配點」的三人隊（blade_guard + arcanist + ranger）跑 sim：

| 指標 | 目標區間 |
| --- | --- |
| Lv 1 → 15 | 45–90 分鐘 |
| Lv 15 → 30 | 3–5 小時 |
| 每小時擊殺數（wheatfield_1） | 600–1000 |
| 第一件傳說 | 2–6 小時內（含保底） |
| 第一張魂卡 | 1–4 小時 |
| great_mochi 擊殺時間（Lv 15 隊伍、藍黃裝） | 60–120 秒 |
| 普通難度死亡次數 / 小時（同等級地圖） | < 3 |
| Lv 30 → 45（M19，`--hours` ≥ 16） | 7–11 小時 |
| 區域 3 進區後第一件傳說 / 第一張魂卡 | 2–6 / 1–4 小時 |
| sand_whale_saha 擊殺時間（Lv 45 隊伍、進度跑的掉落裝） | 60–120 秒 |
| M20 進階轉職後每小時經驗（redsand_nest，Lv 50–60、藍裝、與未轉職同組比） | +10–25% |
| M20 sand_whale_saha（Lv 50 藍裝、轉職後） | 比未轉職快，且 ≥ 45 秒 |
| Lv 45 → 60（M21，`--hours` ≥ 36） | 12–18 小時 |
| 區域 4 進區後第一件傳說 / 第一張魂卡 | 2–6 / 1–4 小時 |
| abyssal_angler 擊殺時間（Lv 60 隊伍、進度跑的掉落裝） | 60–120 秒 |
| M21 進階轉職後每小時經驗（區域 4 同級地圖，Lv 50–60、藍裝、與未轉職同組比） | +10–25%（坦克 / 輔助組的下限） |
| Lv 60 → 75（M22，`--hours` ≥ 52） | 17–25 小時 |
| 區域 5 進區後第一件傳說 / 第一張魂卡 | 2–6 / 1–4 小時 |
| nameless_codex 擊殺時間（Lv 75 隊伍、進度跑的掉落裝） | 60–120 秒 |
| Lv 75 → 90（M25，`--hours` ≥ 76） | 22–32 小時 |
| 區域 6 進區後第一件傳說 / 第一張魂卡 | 2–6 / 1–4 小時 |
| hrimthurs_king 擊殺時間（Lv 90 隊伍、進度跑的掉落裝） | 60–120 秒 |

sim 跑 20 個不同種子取中位數。未達標就調資料，不要改公式結構；真的需要改公式，記到 DECISIONS.md。
