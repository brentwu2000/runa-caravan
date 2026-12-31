# 戰鬥站位與接戰演出（combat-formation）

狀態：設計稿（2026-12-30）。core / server 部分（第 6、7 節）已在 M23 實作，實際格式與數值見 GDD 11.3、`docs/balance/m23-dives.md`；客戶端（第 1–5、8、9 節）已在 M23 實作（`client/scripts/render/formation.gd`、`actor_motion.gd`、`stage.gd`），與本稿的差異（靜止線一律不重疊、錨點 +6 / +30 / +78、Boss 68%、攔截擋在兩排之間）記在 DECISIONS 2026-12-30。來源：使用者要求
「怪物跟人物不應該排隊很僵硬，模型間要不穿模地並排進攻，攻擊判定等等」、
「也會有衝鋒到後排的狀況，突顯前排吸怪的重要性」、
「每個怪物獨立的運動軌跡，人物也是一樣」。

範圍：第 1–6、8、9 節只改客戶端演出（`client/scripts/render/`）。第 7 節（衝鋒後排）是**規則變更**，
在 core 實作，要重跑 sim。角色影格歸另一個團隊管，這裡只用現有的 `idle / attack / hurt / down` 四組影格，不改圖。

---

## 0. 現況與限制

- `stage.gd`：隊伍是固定一列（`MEMBER_GAP` 22 texel，第 0 位在最右），怪物排在固定格（`SLOT_W` 34、第一格 = 隊伍前緣 + 38、
  最多 8 格；寬 Boss 佔多格）。進場用 0.5 s 補間，擊殺時壓扁淡出，空出的格不補位。
- 結算腳本（`packages/core/src/script.ts`）**沒有攻擊或命中事件**：settle 只產生 `spawn`（提前 lead 毫秒）跟 `kill`，
  兩者都**不帶出手者**。客戶端用 `_swing` 輪流指定出手的隊員。另外 `monsterId` 是種類 id，不是個體 id，
  同種怪同時出現時無法分辨是哪一隻。
- Boss / MVP 戰（`bossFight.ts`）的 `Combat` 會記錄 `hit / crit / miss / struck / kill(src,dst) / skill_cast`，
  但 `eventToScript` 把它們全部丟掉了。
- 結算時的擲骰跟腳本時間點共用同一條 rng（`settle.ts` 約 770 行，`rng.float()` 決定擊殺時間）。
  因此**腳本新增任何東西都不能再多抽 main rng**。
- core 戰鬥是一維的：怪物走到 `frontX + range` 就停下，**永遠不會越過前排**。
  目標由 `monsterTarget` 用 `threat.frontShare = 0.7` 加權挑選（後排本來就分到 30% 仇恨，只是位置上沒有跑過去）。
- 效能：CALM 6 / BURST 12（有補間在跑）/ ACTIVE 30，背景 5；待機影格共用 3 Hz 時鐘（`FpsGovernor.idle_tick`）。
  閒置 CPU 必須低於 2%。

## 1. 站位（rest pose）

座標以 texel 為單位（1 texel = `px` 個像素），地面基線 `G = lane.end.y/px - 2`。

- **深度線**：一共 3 條，y 偏移是 `{0, -3, -6}` texel（96 px 高的 strip 頭頂留得下）。越下面越靠前，
  繪製順序用 `z_index = 基準 + y`，影子跟著角色走。
- **職業錨點**（x 從隊伍基準點往右算）：
  - 前排（`row: front`）：x 在 +44 附近，深度線 0 / 1。兩個前排時上下錯開，不前後排隊。
  - 後排遠程 / 施法（`row: back`）：x 在 +14 到 +26，深度線 1 / 2。
  - 召喚物：放在召主前方 +10，深度線用召主的線再往下一條；砲台固定不動（見第 5 節）。
- **怪物群**：錨點從「隊伍最前緣 + 接觸距離 + 6」往右展開，用「列寬 = 身寬 + 4」排成鬆散的 2 到 3 條深度線，
  不再用固定格。寬怪的身寬就是 `bodyW`，自然佔得比較多。
- **抖動（決定性）**：`h = fnv1a(unitKey)`，`dx = (h % 7) - 3`，`dy = ((h >> 3) % 3) - 1`。
  `unitKey` 對隊員是 `member + classId`，對怪物是 `uid`（見第 6 節），沒有 uid 時用 `monsterId + "#" + spawn tMs`。
  不用 `randf()`，同一份腳本每次播放的位置都一樣。
- **分離（不穿模）**：每個單位有自己的 AABB，寬 = `bodyW + 2`（左右各留 1 texel），高 = 影格高。
  每次重新決定位置時跑 `Separation.solve(units, iters=4)`：同一條或相鄰深度線的單位如果 x 區間重疊，
  就沿 x 各推開一半，推到 lane 邊界時改推另一邊，最後四捨五入成整數 texel。
  隊伍跟怪物群之間另外有一條「交戰線」約束，互不重疊；只有第 7 節的衝鋒者例外，它會改走另一條深度線繞過去。
  單位最多 3 + 2 + 8 個，O(n²) 跑 4 次大約是 800 次比較，只在事件發生時跑，不是每格都跑。

## 2. 每個單位各自的運動軌跡

每個 actor 都有自己的運動狀態（`ActorMotion`），沒有「整排一起移動」：

```
{ key, pos: Vector2i(texel), home: Vector2i, goal: Vector2i, lane: int,
  speed: float(texel/s), curve: int(texel, 路徑中段的 y 拱起), t0_ms, t1_ms, state }
state: REST | APPROACH | LUNGE | RECOIL | HURT | DOWN | CHARGE | KITE | SIDESTEP
```

- **速度**：怪物用 `speedClass` 決定（從 `shape` 推：quad / flyer 快、blob / object 慢，加上 ±10% 的 hash 微調），
  隊員依 row 決定（前排快一點）。速度只影響演出，不讀 core 的數值，也不回寫 core。
- **路徑**：從 `pos` 到 `goal` 走二次貝茲，中點的 y 加上 `curve`（由 hash 決定，±2 texel），
  中途可以換到相鄰深度線，所以會有輕微的漂移。`t0` 跟 `t1` 由事件時間推回去算（第 3 節），
  每個單位另外加 `0–80 ms` 的 hash 時間差，讓動作不會同時起步。
- **固定步長操控**：不用每格物理模擬。只要還有單位不是 REST，就以 12 Hz（BURST 的頻率）固定步長更新：
  算出路徑參數 → 跑一次局部分離（只推鄰居）→ 取整數 texel，位置有變才寫 `position`。
  全部單位回到 REST 後就停掉更新、不再重繪。
- **怪物各自接近**：進場時每隻從畫面右側外面的不同 y、不同時間差出發，走自己的弧線到自己的 home，
  不是整群一起滑進來。等擊殺的空檔裡，每隻怪在 home 附近 ±2 texel 走一小步（受擊後退一步、再踱回來），
  這些小步排在 3 Hz 共用時鐘上，CALM 檔不需要補間。
- **隊員各自調整位置**：近戰隊員自己走到目標旁的接觸點；遠程發現衝鋒者到了，就往後退 6–8 texel（KITE）；
  施法者在別人站上自己的 AABB 時往旁邊挪一條深度線（SIDESTEP）；結束後各自走回 home。

## 3. 接戰（攻擊判定的演出）

對每一次「X 打 Y、在 `hitMs` 命中」：

1. **近戰**：接觸點 = Y 的 AABB 邊緣減去 X 的半寬再減 1 texel（邊對邊，不重疊），
   深度線選 Y 那條，或相鄰的空線。APPROACH 在 `hitMs - 250 - 走路時間` 開始，
   LUNGE（`attack` 影格，往前 3 texel）讓命中影格剛好落在 `hitMs`，接著 RECOIL（後退 2 texel、120 ms），
   然後留在原地等下一擊或回 home。同一個目標有好幾個近戰時，各自分到不同深度線的接觸點，
   最多 3 個，第 4 個以後在旁邊等。
2. **遠程 / 施法**：留在 home，`attack` 影格在 `hitMs - 飛行時間` 播出。投射物用現有的 fx 圖，
   從手部飛向 Y 的中心，`hitMs` 剛好到。
3. **受擊**：Y 在 `hitMs` 播 `hurt`，往後退 1 texel 再回來。傷害數字照舊（純演出）。
4. **擊殺**：`down` 加上壓扁淡出（現有的 `_despawn`）。死者一移除，剩下的怪物**各自**把 home 往前補到新的錨點，
  每隻有自己的時間差跟速度，平順靠攏，不是整排瞬移。
5. **怪物打隊員**：怪物用同一套 LUNGE 打接觸點上的隊員，受擊的隊員播 `hurt`。
   settle 腳本沒有怪物出手的事件，就在 `spawn` 到 `kill` 之間依決定性的節奏補 0–1 次（只有演出）。

settle 腳本沒有 `hitMs` 時的推導方式：`kill.tMs` 就是最後一擊的時間；
在 `[spawn.tMs + 進場時間, kill.tMs]` 之間依出手者的節奏（前排 450 ms、遠程 600 ms）
往回排 1–3 次「先前的命中」，數量由 hash 決定。

## 4. 運動預算與 FPS 檔位

- 所有位移都是 Tween，或第 2 節的 12 Hz 固定步長；只要有一項在跑，`FpsGovernor` 就是 BURST，
  沒有新的帳本或新的檔位。
- 位置一律取整數 texel（像素位置是 `px` 的整數倍）。補間的終點是整數，中間的值在每一步取整。
- **CALM 零逐格工作**：沒有事件時，所有單位最慢在 K = 2 個 idle tick 內回到 REST，
  停掉固定步長更新，不再有補間；只剩 3 Hz 的待機影格跟怪物踱步。
- 每份腳本（30 s）的事件密度大約跟現在的 spawn/kill 相同（每秒 1–2 組），
  每次事件會多 2–4 段補間，BURST 的總時間預計增加不到 30%，要做 A/B 量測（第 9 節）。
- MVP 演出本來就是 ACTIVE，照現有方式處理。

## 5. 特殊情況

- **寬 Boss / MVP**：home 固定在怪物群中央偏右，不做踱步，`LUNGE` 縮成 1 texel。
  近戰接觸點依 Boss 的 bodyW 決定，最多可以 3 人同時接觸（每條深度線一人）。
  Boss 出現時小怪群改用 Boss 兩側剩下的空間。
- **鑽地（burrow）**：隱藏期間 AABB 不參與分離，其他單位可以站過去；現身時如果原位被佔，
  就由分離器推開別人，不推 Boss 自己。
- **砲台召喚**：靜止的 AABB，參與分離但不會被推動。投射物依第 3 節第 2 點的時間發射。
- **水母召喚 / 召喚出的怪物**：從召主旁邊用各自的弧線散開（instant 生成也一樣），
  數量多時排到後面的深度線；最多 8 隻的上限不變，超過時最舊的照舊淡出。
- **窄螢幕放 8 隻**：怪物群的列寬可以從「身寬 + 4」縮到「身寬 + 0」，再不夠就使用第 3 條深度線。
  如果仍然放不下，降低畫面上的同時怪物數（`_max_units`），**絕不允許重疊**。
- **全滅 / 休息**：所有隊員播 `down`，怪物停在原地 REST；
  復活時隊員各自從倒地點走回 home。休息狀態（無腳本）全部 REST。

## 6. 腳本需要的資料

全部是**演出用的欄位，只記錄 id 跟時間**，不影響任何結果。

| 欄位 | 事件 | 來源 |
| --- | --- | --- |
| `uid?: number` | spawn / kill / drop / card / ability / bossHp | settle：視窗中第 j 隻怪的序號；boss：Combatant.uid |
| `member?: number` | kill（最後一擊的隊員） | boss：`kill.src`；settle：見下方 |
| `kind: 'hit'` + `src` / `dst` / `ranged?` | 新事件（只有 boss / MVP 戰） | `Combat` 已經記錄的 hit / crit / miss / struck，抽樣到最多每秒 4 筆 |
| `kind: 'charge'` + `uid`, `member`, `endMs` | 新事件（第 7 節） | core 的衝鋒 |

> M23 實作與上表的差異：`hit` 用 `member` + `uid` + `incoming?` + `attack`（melee / ranged / cast）+ `result?`（crit / miss），
> settle 也有（獨立 rng，每殺最多 3 筆）；Boss 戰每秒最多 2 位出手者（每秒 4 筆會讓 180 秒的 MVP 超過 500 筆）；
> 另有 `peel`（前排 `member` 把 `uid` 引回）；`kill.member` 由 core 決定（settle 用獨立 rng，Boss 戰用 `kill.src`）。

- **settle 的 `member`**：不能抽 main rng。做法是用 `new Rng(hashSeed(seed, 'script-member'))` 開一條獨立的 rng，
  依 class row 加權挑選，或直接讓客戶端用 hash 決定（第一版建議由客戶端決定，core 不改）。
- 測試（core / vitest）：
  1. 同一個 seed，加欄位前後的 `SettleResult`（扣除 script）逐欄 deep-equal：
     kills、exp、gold、newItems、cards、level，以及 rng 最後的 state。
  2. `normalizeScript` 之後，舊事件的 `tMs` 序列不變。
  3. boss fight 加上 `hit` 抽樣前後，`combat` 結果（擊殺時間、死亡、掉落）相同，因為只是讀取已記錄的事件。
  4. 腳本大小上限：一場 120 s 的 MVP 不超過 500 筆 `hit`。

## 7. 衝鋒後排（規則變更，在 core 實作）

### 7.1 機制

- **monsters.json 新增選填欄位 `dive`**，用 zod 驗證：
  `{ chance: 0..1, cooldownSec, target: 'lowest_hp' | 'ranged' | 'caster' | 'back_random', speedMul }`。
  - 怪物到達前排的接觸距離時，若冷卻已到，就用 `chance` 擲骰（走 combat 自己的 rng）。
    成功的話，目標改成依 `target` 規則挑選的後排隊員，並且允許怪物的 x 越過 `frontX`，
    改用該隊員的 x 計算距離。移動速度 × `speedMul`。
  - 抵達後一般攻擊後排，直到目標死亡、被攔截，或被嘲諷。
- **前排對策（通用機制，不設計新技能）**：
  - **攔截**：衝鋒者越過每一位活著的前排隊員時，那位前排有
    `p = clamp(intercept.base + intercept.perThreat × threat, 0, intercept.max)` 的機率把它攔下，
    怪物的目標改成這位前排，位置停在 `frontX`。數值放在 `combat.json` 新的 `intercept`，
    建議 `{base: 0.35, perThreat: 0.5, max: 0.85}`，只有 `row: front` 的隊員能攔截。
  - **引回（peel）**：衝鋒者打到後排時，每位活著的前排每 `peel.intervalSec` 秒
    有 `peel.chance × (1 + threat)` 的機率把仇恨拉回自己，衝鋒者會走回 `frontX`。
  - 所以沒有前排的隊伍不會被攔截，後排直接吃到衝鋒。這就是「前排吸怪」的價值所在。
- **腳本與記錄**：combat 新增記錄事件 `dive {src, dst, t}`、`intercept {src, dst, t}`，
  以及衝鋒結束時的 `dive_end`。`bossFight` 轉成 `charge` 腳本事件
  （`uid, member, tMs = 開始, endMs = 抵達或被攔`, `intercepted?: member`）。
  settle 則依效率快取中的 `divesPerKill`，用**另一條獨立的 rng** 在演出時間點標出 `charge`
  （純演出，不改擊殺、掉落、時間）。
- **演出**：衝鋒者從怪物群出發，走大弧線繞過前排（先換到前排沒站的那條深度線，curve 加大到 4 texel），
  衝向後排的接觸點。被攔截時，前排往衝鋒者的路徑側移 4 texel、播 `attack`，衝鋒者在攔截點停下。
  後排遠程在衝鋒者抵達前 KITE。

### 7.2 哪些怪會衝鋒（依地區漸進）

| 地區 | 候選（依種族 / shape） | 參數上限 |
| --- | --- | --- |
| 1 麥田 | 不給 normal；只有 1 隻 elite（四足野獸）用 `back_random` | chance ≤ 0.15、cooldown ≥ 12 s |
| 2 翠苔森林 | 四足野獸、飛行昆蟲各 1–2 隻 | chance ≤ 0.25 |
| 3 起 | 刺客型 humanoid / demon（`lowest_hp`）、飛行類（`caster`）、快速野獸（`ranged`） | chance 0.3–0.5 |
| MVP / Boss | 不衝鋒（避免 MVP 戰的時間跑出 60–120 s）；它召喚出來的小怪可以有 | — |

實際名單在實作時由 `monsters.json` 依 race / shape / behavior 挑選，記到 DECISIONS.md。
`behavior: passive` 跟 `summoner` 不給。

### 7.3 平衡

- GDD §14 的所有指標都要用基準隊伍（blade_guard + arcanist + ranger）重跑，並且全部通過。
  基準隊伍有前排，地區 1–2 只放溫和的衝鋒，預計只會影響「死亡 < 3/h」跟擊殺數。
- 另外新增要量的項目，記到 DECISIONS.md：
  1. 後排隊員的死亡 / 小時：依職業分開統計（sim 要新增 `deathsByMember` 輸出）。
  2. **無前排隊伍**（例如 arcanist + ranger + 補師）的死亡 / 小時跟擊殺數：預期明顯變差，但不能卡關
     （`burst_death` 全滅率 < 1/h）。
  3. 雙前排隊伍：衝鋒幾乎都被攔下，經驗 / 小時不應高出基準 10% 以上。
  4. 各 MVP 的擊殺時間：只有召喚小怪有衝鋒的 MVP 要重量。
  5. 效率快取的格式加上 `divesPerKill`，同時確認 settle 跟逐 tick sim 仍然一致（`pnpm sim` 本來就會比對）。
- 調整順序：先調 `intercept` → 再調 `dive.chance` / `cooldownSec` → 最後才動 `frontShare`。

### 7.4 要交給職業團隊（Codex）的項目，不在本稿設計

- 是否讓特定前排職業或技能提高 `threat`，或加上「攔截率加成」詞條（目前只用現有的 `threat` 屬性）。
  M23 實測：沒有職業或技能提供 `threat`（只有傳說 scarecrow_hat 與稻草人隊長魂卡），攔截幾乎都只用基礎 0.35。
- M23 實測：同級怪物的傷害打不死後排，無前排隊伍（arcanist + ranger + cleric）死亡仍是 0、擊殺不變；
  前排的價值目前只在演出上看得到。要不要讓坦克職業在數值上更必要（例如 threat、嘲諷、或後排職業的生存力），請一併評估。
- 坦克 / 守護類的進階職業可能需要一個主動的嘲諷類技能來配合 peel，請評估。
- 後排有位移技能的職業（例如刺殺類）是否要能自己脫離衝鋒者。

## 8. 實作切分（建議）

1. `client/scripts/render/formation.gd`（`class_name Formation`，純計算、可以測試）：
   負責錨點、hash 抖動、`Separation.solve`、接觸點。
2. `client/scripts/render/actor_motion.gd`：每個單位的運動狀態跟 12 Hz 步進。
3. `stage.gd` 改為呼叫上面兩個檔案，換掉 slot 系統；`slot_span` 改由 AABB 取代。
4. core 第 6 節的欄位 → core 第 7 節的衝鋒（另一個里程碑，要重跑 sim）。

## 9. 測試計畫與驗收

gdUnit（`client/tests/formation_test.gd`、`actor_motion_test.gd`）：

- 對 200 組用 seed 產生的佈局（隊伍 1–3 人 + 召喚物 0–2、怪物 0–8 隻且混入寬怪、lane 寬 320–1280 texel），
  解完分離後任兩個 AABB 都不重疊，所有位置都是整數 texel，而且都在 lane 內。
- 同樣的輸入產生的位置完全相同（決定性）。
- 近戰接觸：命中當下，攻擊者跟目標的 AABB 間距在 0–1 texel 之間。
- 命中影格的時間跟 `hitMs` 相差不超過一個 BURST 格（≤ 84 ms）。
- 停止條件：最後一個事件之後 K = 2 個 idle tick 內所有單位都是 REST，固定步長更新已停，`tween` 數量為 0。
- 衝鋒演出：路徑上的每一步都跟前排的 AABB 不重疊（因為走另一條深度線）。
- 擊殺補位之後，仍然不重疊。

效能 A/B（照 DECISIONS 2026-12-24 的方法）：閒置 120 s 跟一般刷怪 120 s 各測兩輪，
新舊版的 CPU 差距不超過 0.3 個百分點，而且閒置低於 2%；BURST 時間占比也要記錄。

驗收截圖（`docs/screenshots/M<n>-formation-*.png`）：
`wheatfield_1`（3 人 + 6 怪，有深度錯落）、`fogharbor_1`（8 怪的窄寬度）、
近戰接觸那一格、遠程投射物命中那一格、衝鋒被攔截、衝鋒抵達後排、MVP（寬 Boss + 3 人接觸）、全滅。
每張都要人工確認沒有穿模、沒有文字超框。
