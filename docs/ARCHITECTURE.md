# 系統架構

《符文旅團》是個人線上遊戲：每位玩家各自掛機，伺服器負責所有規則與擲骰，Godot 客戶端只負責演出與操作。

```
┌──────────────────────┐   HTTPS (REST)    ┌──────────────────────────┐
│ Godot 客戶端          │ ────────────────▶ │ apps/server (Fastify)     │
│ - 工作列條 / 浮窗 / 面板│ ◀──────────────── │ - 驗證、意圖 API、結算     │
│ - 播放演出腳本         │   WebSocket (WSS) │ - MVP 排程、聊天、公會、交易 │
│ - 不計算任何結果       │ ◀───────────────▶ │ - 呼叫 packages/core      │
└──────────────────────┘                   └──────┬─────────┬─────────┘
                                                  │         │
                                          ┌───────▼──┐  ┌───▼─────┐
                                          │PostgreSQL│  │  Redis  │
                                          │ 玩家狀態  │  │排行榜、頻率│
                                          │ 物品、交易 │  │限制、聊天  │
                                          │ 稽核紀錄  │  │pub/sub、  │
                                          └──────────┘  │效率快取   │
                                                        └─────────┘
```

---

## 1. Monorepo 結構

```
rune-caravan/
├─ packages/
│  └─ core/                  # 純 TypeScript 遊戲規則，無 I/O
│     ├─ src/                # rng, stats, effects, combat, efficiency, settle, loot, refine, cards, mvp, guildBoss
│     ├─ data/               # *.json 遊戲數值（唯一來源）
│     └─ test/
├─ apps/
│  └─ server/
│     ├─ src/
│     │  ├─ routes/          # REST 路由，每個檔案一組 API
│     │  ├─ ws/              # WebSocket：事件推播、聊天
│     │  ├─ services/        # 交易邏輯：settle, inventory, market, guild, leaderboard, mvpScheduler, chat
│     │  ├─ db/              # Prisma client、交易輔助
│     │  ├─ auth/            # Steam 票證驗證、訪客登入、JWT
│     │  └─ jobs/            # 定時工作：MVP 排程、公會週結算、交易所過期、經濟報表
│     ├─ prisma/schema.prisma
│     └─ test/               # 整合測試（連測試用 Postgres / Redis）
├─ client/                   # Godot 4 專案
│  ├─ project.godot
│  ├─ scripts/  scenes/  art/  data/   # data/ 由工具從 core 匯出的顯示用資料
│  └─ addons/
├─ tools/                    # sim、ip-check、export-client-data、load-test
├─ docker-compose.yml        # 本機 Postgres + Redis
└─ docs/
```

`packages/core` 被 server 與 tools 引用；客戶端不執行 core，只讀取 `tools/export-client-data` 匯出的顯示資料（名稱、描述文字、圖示 id、技能說明），不含掉率與公式。

---

## 2. 權威原則

| 由伺服器決定 | 客戶端只做 |
| --- | --- |
| 擊殺數、經驗、金幣、等級 | 播放結算回傳的事件腳本 |
| 所有擲骰：掉落、詞綴、精煉、鑑定、魂卡 | 送出意圖（換裝、精煉、選地圖、上架） |
| 時間（`lastSettledAt` 用伺服器時鐘） | 顯示倒數（以伺服器時間校正） |
| MVP 出現、挑戰結果 | 動畫、音效、傷害數字（演出用） |
| 交易成交、公會 Boss 傷害 | UI 樂觀更新，以回應為準 |

客戶端的任何數字與伺服器不一致時，以伺服器為準並覆蓋本地快取。

---

## 3. REST API（v1，前綴 `/v1`）

所有請求與回應用 zod schema 定義在 `apps/server/src/routes/*.schema.ts`，並由工具匯出 JSON Schema 給客戶端開發參考。
所有寫入類 API 需帶 `Idempotency-Key` 標頭（客戶端產生 UUID），伺服器保存 24 小時，重送時回傳同一結果。

| 方法 | 路徑 | 說明 | 頻率限制 |
| --- | --- | --- | --- |
| POST | /auth/steam | 送 Steam 票證，回 JWT（存取 15 分鐘 + 更新 30 天） | 10 / 分 / IP |
| POST | /auth/guest | 訪客登入，僅 `NODE_ENV != production`（壓測專用開關 `ALLOW_GUEST_LOGIN=1` 例外，正式環境禁用）。試玩模式 `DEMO_GUEST_LOGIN=1`（任何環境，優先於前兩者）：已存在的試玩 guestId 直接登入；新帳號每 IP（IPv6 以 /64 計）每小時 `DEMO_GUEST_PER_IP_HOUR` 個（預設 5，超過 429 `RATE_LIMITED`；只有真的建立成功才計入，`DEMO_FULL` 會退回額度），總數上限 `DEMO_GUEST_MAX`（預設 5000，滿了 503 `DEMO_FULL`，advisory lock 內計數），帳號標 `is_demo`；非試玩帳號的 guestId 回 401 | 試玩模式 60 / 時 / IP |
| POST | /auth/refresh | 換新 JWT | 30 / 時 / 帳號（依 refresh token 所屬帳號）；每 IP 上限 600 / 時（共用 IP） |
| GET | /me | 完整玩家狀態（小隊、裝備、背包、收集冊、設定、未讀通知 `notices`） | 60 / 分 |
| POST | /notices/ack | 已讀通知（body `{ids}`；重複 / 別人的 id 不動作，回 `{acked}`） | 60 / 分 |
| POST | /idle/settle | 掛機結算（GDD 11.2），回摘要 + 演出腳本 + 狀態差異 | 間隔 ≥ 10 秒 |
| POST | /idle/map | 切換地圖 | 30 / 分 |
| POST | /idle/mvp-auto | 「MVP 出現時自動前往」開關（GDD 6.5，偏好設定，不需先結算） | 30 / 分 |
| POST | /party/equip | 穿脫裝備 | 120 / 分 |
| POST | /party/stats | 配點 / 自動配點 / 洗點 | 60 / 分 |
| POST | /party/skills | 技能點、自動施放欄位、符文 | 120 / 分 |
| POST | /party/class-change | 轉職 | 10 / 分 |
| POST | /items/identify | 鑑定 | 120 / 分 |
| POST | /items/refine | 精煉（回傳成功與否與新狀態） | 60 / 分 |
| POST | /items/reforge | 重鑄 | 60 / 分 |
| POST | /items/socket | 打孔 / 插卡 | 60 / 分 |
| POST | /items/salvage | 分解（可批次） | 60 / 分 |
| PUT | /items/filter | 更新拾取過濾器 | 30 / 分 |
| POST | /cards/fuse | 金魂卡合成 | 60 / 分 |
| POST | /sim/preview | 一鍵比較（GDD 9.6） | 1 / 3 秒 |
| POST | /mvp/challenge | 挑戰目前出現中的 MVP（body `{eventId}`；回戰鬥結果、掉落、演出腳本） | 每次出現 1 次（10 / 分） |
| GET | /mvp/current | 開放中的 MVP 窗口、自己的挑戰結果（含自動前往的腳本）、下次出現時間 | 60 / 分 |
| GET | /leaderboards | 排行榜清單（`level`、`cards`、`mvp/<mvpId>`）與本週 | 30 / 分 |
| GET | /leaderboards/:id | 排行榜前 100 與自己名次（`level`、`cards`） | 30 / 分 |
| GET | /leaderboards/mvp/:mvpId | MVP 最快擊殺週榜（`?week=YYYY-Www` 查舊週） | 30 / 分 |
| GET | /chat/history | 頻道最近 200 則（`?channel=world\|guild\|system`；guild 為自己的公會） | 30 / 分 |
| POST | /guilds | 建立公會（body `{name}`；Lv 20、50,000 金幣） | 5 / 時 |
| GET | /guilds | 公會列表 / 搜尋（`?q=&page=`） | 60 / 分 |
| GET | /guilds/mine | 自己的公會（或 null）與自己的申請 | 60 / 分 |
| GET | /guilds/:id | 公會資訊（成員、科技、資金；幹部以上看得到申請） | 60 / 分 |
| POST | /guilds/:id/apply · /withdraw · /leave | 申請加入、撤回申請、退出（會長只能在剩自己時退出＝解散） | 30 / 分 |
| POST | /guilds/:id/approve · /reject | 審核申請（幹部以上；body `{accountId}`） | 30 / 分 |
| POST | /guilds/:id/kick · /promote · /demote · /transfer | 會長：踢人、升降幹部、轉讓（body `{accountId}`） | 30 / 分 |
| POST | /guilds/:id/donate | 捐獻（body `{currency: guildCoin\|gold, amount}`）→ 公會資金與個人貢獻 | 30 / 分 |
| POST | /guilds/:id/level-up · /tech | 幹部以上：用資金升公會等級、升科技（body `{techId}`） | 30 / 分 |
| POST | /guilds/:id/boss/attack | 公會 Boss 挑戰（每人每日 3 次，台灣時間換日；資料庫強制） | 10 / 分 |
| GET | /guilds/:id/boss | 公會 Boss 狀態：本週血量（與下一次出手同規則：`hpPerMemberLevel`（105k）× 公會等級 × max(目前成員, 本週出手過的不同帳號)，只增不減）、今日剩餘次數、公會內排名、上次週結算獎勵 | 60 / 分 |
| GET | /leaderboards/guildboss | 公會 Boss 週榜（公會本週總傷害，`?week=YYYY-Www`） | 30 / 分 |
| GET | /market/search | 交易所搜尋（分頁，只列未過期的 active）：`?kind=item\|material\|rune&slot=&rarity=&goodsId=&minIlvl=&maxIlvl=&minPrice=&maxPrice=&sort=price_asc\|price_desc\|newest&page=` → `{serverTime, page, pageSize, total, listings[]}`（`serverTime` 供沒有 WS 對時的客戶端跑倒數） | 60 / 分 |
| GET | /market/mine | 自己的掛單（託管中在前，再列最近 30 筆已結束）、`openCount/maxOpen`、今日已購 `boughtToday/dailyPurchaseCap`、`feePct`、上架條件與 `canList`、`dayResetsAt`、`serverTime` | 60 / 分 |
| GET | /market/quote | 上架前的價格範圍：`?kind=item&itemId=` 或 `?kind=material\|rune&goodsId=&quantity=`，可加 `&price=` → `{minPrice, maxPrice, medianUnit, feePct, price, fee, net}`（fee / net 由伺服器以 core `marketFee` 試算，未帶 price 時為 null）。先跑與 POST /market/list 相同的拒絕檢查（上架條件、稀有度、綁定、魂卡、穿戴中、已在交易所、不可交易），不可上架時回相同錯誤碼 | 60 / 分 |
| POST | /market/list | 上架（body `{kind:'item', itemId, price}` 或 `{kind:'material'\|'rune', goodsId, quantity, price}`；`card` 一律拒絕）；物品移到 `market` 位置託管 | 20 / 時 |
| POST | /market/buy | 購買（body `{listingId}`）；每日筆數上限由資料庫強制（`MARKET_DAILY_LIMIT`） | 30 / 分 |
| POST | /market/cancel | 下架（body `{listingId}`）；也用來領回過期但當時背包滿的物品 | 30 / 時 |
| POST | /chat/report | 檢舉訊息（body `{messageId, reason?}`） | 20 / 日 |
| POST | /admin/chat/mute · /admin/chat/unmute · /admin/chat/review | 管理：禁言（hour / day / permanent）、解禁、標記已審核（標頭 `x-admin-token`，未設 `ADMIN_TOKEN` 時不存在） | 120 / 分 / IP |
| GET | /admin/chat/reports | 管理：近 7 天檢舉（依被檢舉帳號分組）與自動禁言審核清單 | 120 / 分 / IP |
| GET | /admin/market/flags | 管理：交易所審核清單（同一對帳號 7 日內互相成交 ≥ 3 筆，`market_flags`） | 120 / 分 / IP |
| POST | /admin/demo/purge | 管理：刪除久未活動的試玩帳號（body `{inactiveDays=14, dryRun=true, limit=500}`，預設只回報）。活動 = 建立、最後結算（players.last_settled_at）、最後一次發 refresh token 取最新；公會成員與用過交易所（賣方或買方）的帳號保留（回 `kept` 數）。物品經 `inventory.ts` 銷毀（`item_audit` destroy，reason `demo_purge`）後刪帳號，其餘資料隨 FK 連鎖刪除；同時移出等級、魂卡與各週 MVP 排行榜；登入與清除同時發生時回 401 而非 500 | 120 / 分 / IP |
| POST | /admin/mvp/spawn | 管理：立刻讓某張地圖的 MVP 出現 | 120 / 分 / IP |
| POST | /admin/dev/clock | 開發用（只在設了 `DEV_CLOCK_OFFSET_MS` 的非 production 伺服器存在；production 啟動即拒絕）：把伺服器時鐘往前推（body `{advanceSec=0, runJobs=false}`，只能往前），`runJobs` 時順便跑一次 MVP 排程、公會 Boss 週結算、交易所過期；回 `{offsetMs, serverTime, jobs}`。用來實測換日 / 換週 | 120 / 分 / IP |
| GET | /admin/economy/daily | 管理：經濟日報表（`?from=&to=` 台灣日 YYYY-MM-DD，預設最近 30 天，最多 366 天） | 120 / 分 / IP |
| POST | /admin/economy/daily/run | 管理：立即（重新）計算某一天（body `{day}`；覆寫同一列，重跑結果相同） | 120 / 分 / IP |
| PATCH | /me/name | 改名（30 天一次） | — |

共用回應欄位（客戶端只顯示、不自己算，數值由 core 產生）：

- 物品 `ItemDto.stats`：精煉後的基礎數值 `{atk?, matk?, def?, mdef?}`（core `itemDisplayStats`，只列非 0、取到 0.1；不含詞綴 / 魂卡，那些在 `affixes` / `effects`）。所有回物品的端點都有（/me 背包與裝備、結算 newItems、MVP 掉落、鑑定 / 精煉等 /items 回應、交易所掛單；掛單依目前資料重算）。
- 隊員 `CharacterDto.derived`：core `displayStats`（裝備、屬性、門檻被動、收集冊 / 公會科技加成，不含戰鬥中 buff）`{maxHp, maxMp, atk, matk, def, mdef, hit, flee}` 取整、`{aps, critChance, critDmg}` 取到 0.01。出現在 /me、/party/*、結算 state.party。
- /idle/settle `summary`：`levelUps` 為全隊合計、`levelsGained[]` 與 `memberLevels[{from,to}]` 為各隊員；`retreat {fromMapId, toMapId, reason?}` 只在 GDD 5.5 撤退時出現；`guildBonus` 為本次結算套用的公會科技加成（百分比，依 stat：如 `{xpGain: 4, goldFind: 3, maxHp: 3}`，沒有公會為 `{}`，已含在 xp / gold 內）；`bagFullSalvaged` 為背包滿規則分解的件數（新掉落放不下 + 被擠出的背包物品，與過濾器分解分開計）。
- /party/class-change：`unequippedItemIds`（回背包）、`grantedItemIds`（職業起始裝備，`online.json` `account.classStarterItems`）。
- /me `notices[]`：`{id, kind, at, data}`，未讀、舊到新、最多 20 筆；與事件同一交易寫入，客戶端顯示後 POST /notices/ack。kind / data：`market_sold {listingId, kind, goodsId, quantity, price, fee, net}`、`market_expired {listingId, kind, goodsId, quantity, returned}`、`guild_kicked {guildId, guildName}`、`mvp_first_kill {eventId, mvpId, mapId, seconds, itemIds}`、`mvp_top_damage {eventId, mvpId, mapId, damage, itemIds}`、`guild_boss_weekly {week, guildId, defeats, damage, rank, attackers, rewards: {materials, runes}}`（rank = 公會內傷害名次，與週結算獎勵同一交易寫入）。WS 即時事件照舊。
- /market/quote 一定回 `minPrice / maxPrice / medianUnit / feePct`；帶 `price` 時另回 `fee / net` 與 `priceError`（`MARKET_PRICE_TOO_LOW | MARKET_PRICE_TOO_HIGH | null`），超出範圍不再回 409。POST /market/list 價格不合時 409 且 `error.details = {minPrice, maxPrice}`。
- 錯誤格式可帶 `error.details`（機器可讀的補充，目前只有價格範圍）。
- MVP：首殺在窗口關閉時判定（`mvp_attempts.at + seconds` 最早，再比秒數、帳號 id），`mvp.firstKill` 與系統頻道公告在關閉時發出、`mvp.end.firstKill` 同一人；挑戰回應的 `firstKill` 固定 false、`bonusDrops` 固定 []；首殺 / 最高傷害額外掉落在關閉後各發一次（`first_kill_rewarded` / `top_damage_rewarded`），排程每輪補發失敗者。關閉交易提交後、公告發出前若伺服器重啟，`mvp.firstKill` / `mvp.end` 與系統頻道公告可能遺失（不重送），但結果已寫入事件列，額外掉落與通知仍會由補發迴圈發出。

健康檢查（不在 `/v1` 下，不需登入、不限流、不寫請求日誌）：`GET /healthz` 存活（只要行程能回應）；`GET /readyz` 就緒（PostgreSQL `SELECT 1` 與 Redis `PING` 各 1 秒內成功，關機排空中回 503）。

錯誤格式統一：`{ "error": { "code": "INVENTORY_FULL", "message": "背包已滿" } }`，code 用大寫蛇形，客戶端依 code 顯示在地化訊息。

---

## 4. WebSocket（`/v1/ws`，帶 JWT 連線）

伺服器 → 客戶端訊息（`{ "type": ..., "data": ... }`）：

| type | 何時 |
| --- | --- |
| `hello` | 連線成功（accountId、serverTime、heartbeatSec） |
| `pong` | 回應客戶端 `ping`（serverTime） |
| `mvp.spawn` / `mvp.end` | MVP 出現 / 窗口結束（含首殺與最高傷害） |
| `mvp.firstKill` | 全服首殺公告（窗口關閉時，與 `mvp.end` 同時） |
| `mvp.result` | 自動前往的挑戰結果（只給本人；腳本用 GET /mvp/current 取） |
| `chat.message` | 世界 / 公會 / 系統訊息 |
| `chat.ack` | 自己的 `chat.send` 已送出（clientId、id） |
| `chat.muted` | 自己被禁言 `{until, reason: auto 或 admin}`；解除時 `{until:null, reason:null}`。`CHAT_MUTED` 錯誤帶 `details {until, reason}`，`/me.account.chatMute` 同形或 null |
| `error` | 訊息被拒（code、message、replyTo、clientId、retryAfterSec） |
| `guild.update` | 公會變動（只給成員與當事人）：`{guildId, reason, accountId, by, boss?}`，reason 見 `routes/guilds.schema.ts`；`boss` 為挑戰後的血量池與該次傷害 |
| `market.sold` | 自己的掛單成交（只給賣家）：`{listingId, kind, goodsId, quantity, price, fee, net}`，隨後 `state.invalidate {reason:'market.sold'}` |
| `market.expired` | 自己的掛單過期（只給賣家）：`{listingId, returned}`；`returned=false` 表示背包滿、物品仍託管，可用 `/market/cancel` 領回；退回時另送 `state.invalidate {reason:'market.expired'}` |
| `server.notice` | 維護公告 |
| `state.invalidate` | 伺服器端狀態變了（例如交易成交），客戶端重抓 `/me` |

客戶端 → 伺服器：`chat.send`（`{channel, text, clientId?}`）、`ping`。其他寫入一律走 REST。
連線：`/v1/ws?access_token=<JWT>` 或 `Authorization: Bearer`；伺服器每 30 秒送 WebSocket ping frame，下一輪前沒收到 pong 或任何訊息就斷線。
多台伺服器時以 Redis pub/sub 轉發廣播。

---

## 5. 資料庫（PostgreSQL，Prisma）

主要資料表：

| 表 | 重點欄位 |
| --- | --- |
| `accounts` | id, steamId (unique), guestId (unique), displayName, createdAt, bannedUntil, chatMutedUntil, playSeconds, isDemo（試玩訪客帳號，可清除） |
| `players` | accountId, level, xp, gold, mapId, lastSettledAt, rngState, legendaryPity, filterRules (jsonb), stateVersion |
| `characters` | playerId, slot (0–3), classId, level 相關, stats (jsonb), skills (jsonb), autoCast (jsonb) |
| `items` | id (uuid), ownerPlayerId, location (`inventory` / `equipped` / `market` / `mail`), baseId, rarity, ilvl, affixes (jsonb), refine, sockets (jsonb), identified, bound, createdAt |
| `card_collection` | playerId, cardId, count, firstAt |
| `efficiency_cache` | 也可只放 Redis；DB 保留最近一次供除錯 |
| `item_audit` | itemId, action (`create`/`destroy`/`transfer`/`modify`), fromPlayer, toPlayer, reason, at |
| `guilds` / `guild_members` / `guild_applications` / `guild_donations` / `guild_techs` | 名稱在未解散公會中唯一（不分大小寫）；每人一個公會；每公會一位會長（部分唯一索引） |
| `guild_boss_weeks` / `guild_boss_attacks` / `guild_boss_rewards` | 週（台灣 ISO 週）血量池與階段；每次挑戰（帳號＋日＋序號唯一）；週結算發獎（公會＋週＋帳號主鍵，冪等） |
| `market_listings` | id, sellerId, kind (`item`/`material`/`rune`), itemId（託管中唯一，部分索引）, goodsId, quantity, slot/rarity/ilvl（搜尋）, snapshot, priceKey, price, fee, status (`active`/`sold`/`cancelled`/`expired`), createdAt, expiresAt, closedAt（託管結束；過期但背包滿時為 null）, soldAt, buyerId, retryAt（背包滿時下次重試退回的時間）；成交紀錄也是價格上限的 7 日中位數來源（每對帳號不分方向只算一票，且需 ≥ 3 名不同買家與賣家、≥ 5 個不同帳號對；上限另有回收價 × 200 的絕對封頂，見 core `marketPriceRange`）與每日購買計數 |
| `notices` | id, playerId, kind, data (jsonb), createdAt, ackedAt（null = 未讀；索引 playerId, ackedAt, createdAt） |
| `market_flags` | id, accountA < accountB, trades, gold, firstAt, lastAt；同一對帳號在 `reviewPairDays` 內互相成交達 `reviewPairTrades` 筆時寫入的審核清單（不自動處罰） |
| `chat_messages` | channel, senderId, text, at（保留 30 天） |
| `chat_reports` / `moderation_actions` | |
| `idempotency_keys` | accountId, key, responseJson, createdAt（保留 24 小時） |
| `economy_gold_ledger` | day（台灣日）, accountId, source, goldIn, goldOut, events；改 `players.gold` 的交易內同時 upsert（每帳號一列，無熱點）；保留 90 天 |
| `economy_daily` | day（台灣日）、金幣產出 / 回收（扣除玩家間轉移 market_buy / market_sale）、各來源明細、各稀有度物品產出 / 銷毀（item_audit）、交易所成交筆數 / 金額 / 手續費、活躍玩家（當日有結算）、新帳號 |

規則：
- 會改玩家資源的操作，一律在單一資料庫交易內完成，並 `SELECT ... FOR UPDATE` 鎖住 `players` 那一列；`players.stateVersion` 每次 +1。
- 鎖順序固定：`players` 列（多人時依帳號 id 遞增）→ `guilds` 列 → `guild_boss_weeks` 列 / `mvp_events` 列 / `market_listings` 列；不可反向。
- 位置 `market` 的物品（交易所託管）只有 `services/market.ts` 能動；其他 API 拿到會回 `ITEM_IN_MARKET`。
- 物品只能透過 `services/inventory.ts` 的函式建立、銷毀、轉移，函式內必寫 `item_audit`。
- 遷移用 `prisma migrate`；正式環境只跑 `migrate deploy`。

---

## 6. Redis 用途

- 排行榜：sorted set（`lb:level`、`lb:cards`、`lb:mvp:<id>:<week>`、`lb:guildboss:<week>`）。
- 頻率限制：每帳號每路由的滑動視窗計數。
- 效率快取：`eff:<loadoutHash>:<mapId>`，TTL 24 小時。
- 聊天：世界 / 系統頻道與每個公會（`chat:recent:guild:<guildId>`）最近 200 則（list）、pub/sub。
- MVP 排程狀態與挑戰窗口。

---

## 7. 定時工作（`apps/server/src/jobs/`）

| 工作 | 頻率 |
| --- | --- |
| MVP 排程與窗口結束（關閉時判定首殺 / 最高傷害並公告；額外掉落補發失敗者每輪重試，單筆失敗只記 log 並退避 2^n 分鐘、最多 1 小時，不擋其他筆） | 每 10 秒檢查 |
| 交易所過期下架（每輪最多 `expiryBatchSize` 筆，新過期的優先；退回賣家；背包滿則保留託管、`expiryRetrySec` 後重試） | 每 5 分鐘（`market.expiryCheckIntervalSec`），Redis 鎖 |
| 公會 Boss 週結算與重置 | 每 60 秒檢查已結束的週（週一 00:00 Asia/Taipei 換週即重置），Redis 鎖 |
| 排行榜週重置 | 每週一 00:00 Asia/Taipei |
| 經濟日報表（前一個台灣日；回補最近 7 天缺的日子；結果覆寫同一列） | 每 5 分鐘檢查，00:05 之後執行，Redis 鎖 |
| 清除過期 idempotency key、聊天紀錄；通知（`notices`）已讀 30 天 / 未讀 90 天後刪除（與 idempotency 清除同一輪、同一把 Redis 鎖） | 每日 |

多台伺服器時用 Redis 鎖確保同一工作只有一台執行。

---

## 8. 客戶端網路層（Godot）

- `client/scripts/net/api.gd`（autoload）：包 `HTTPRequest`，自動帶 JWT、Idempotency-Key、逾時 10 秒、失敗重試（只重試 GET 與帶相同 key 的寫入）。
- `client/scripts/net/ws.gd`（autoload）：`WebSocketPeer`，斷線每 10 秒重連，收到訊息轉成 Godot signal。
- `client/scripts/net/session.gd`：登入流程。開發版用訪客登入；正式版用 GodotSteam 取得驗證票證（之後的里程碑再接）。
- 伺服器位址由 `client/config/env.cfg` 決定（dev / staging / prod），不寫死在程式。
- 客戶端只保留顯示用快取，關閉時不寫任何遊戲狀態到本機。

---

## 9. 環境與部署

- 本機：`docker compose up -d` 起 Postgres 與 Redis；`pnpm dev:server`。
- 設定一律用環境變數（`.env`，提供 `.env.example`，`.env` 不進版控）：`DATABASE_URL`、`REDIS_URL`、`JWT_SECRET`、`STEAM_WEB_API_KEY`、`STEAM_APP_ID`、`NODE_ENV`、`MVP_INTERVAL_MIN`；試玩訪客登入 `DEMO_GUEST_LOGIN`（只有 `1` 開啟，其他非空值啟動失敗）、`DEMO_GUEST_PER_IP_HOUR`、`DEMO_GUEST_MAX`；開發用 `DEV_CLOCK_OFFSET_MS`（伺服器時鐘往前偏移毫秒數並開放 `POST /v1/admin/dev/clock`，production 設了就啟動失敗）。
- 伺服器打包成 Docker image。部署目標試玩版階段先不決定，ROADMAP M13 再處理。
- 日誌：結構化 JSON（pino），每個請求帶 requestId 與 accountId。
- 映像檔：`apps/server/Dockerfile`（從 repo 根目錄建置）；範例 `docker-compose.prod.example.yml`；遷移用同一映像檔獨立執行 `prisma migrate deploy`。部署選項見 `docs/ops/DEPLOY_OPTIONS.md`。
- 優雅關機（`src/shutdown.ts`）：SIGTERM → `/readyz` 503、回應加 `Connection: close` →（`SHUTDOWN_DRAIN_DELAY_MS`）→ 停排程 → 關閉監聽、WS 以 1001 關閉、等進行中的請求 → 等進行中的排程工作（釋放 Redis 鎖）→ 關 DB / Redis；總上限 `SHUTDOWN_TIMEOUT_MS`（預設 15 秒，逾時 exit 1）。

---

## 10. 容量目標（試玩版）

- 單台伺服器（2 vCPU / 4 GB）支撐 2,000 名同時在線：結算約 67 次 / 秒，p95 < 200 ms。
- 效率重算單次 < 50 ms（6000 tick）。
- 用 `tools/load-test` 模擬登入、結算、換裝、聊天混合流量驗證。
