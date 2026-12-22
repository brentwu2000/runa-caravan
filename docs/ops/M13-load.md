# M13 壓測結果（2026-12-22，本機）

> **注意**：這是開發機（Apple M3 8 核、16 GB）上的數字，不是 GDD / ARCHITECTURE 第 10 節要求的
> 2 vCPU / 4 GB 雲端機器。伺服器、PostgreSQL、Redis 與壓測程式跑在同一台。正式的驗收數字要在選定的部署目標
> （`docs/ops/DEPLOY_OPTIONS.md`）上用同一個指令重跑。

## 環境

| 項目 | 值 |
| --- | --- |
| 機器 | MacBook Pro，Apple M3（8 核：4 效能 + 4 節能），16 GB，macOS 26.5.1 |
| Node | v26.7.0（伺服器以 `node --import tsx src/main.ts` 執行，與 Docker 映像檔相同方式） |
| PostgreSQL | 17.12（Homebrew，預設設定：shared_buffers 128 MB、max_connections 100），獨立資料庫 `rune_load`（測完已刪除） |
| Redis | 8.12.2（Homebrew），獨立 db 13（測完已清空） |
| 伺服器設定 | `NODE_ENV=production`、`ALLOW_GUEST_LOGIN=1`（壓測專用）、`LOG_LEVEL=info`（每個請求寫 JSON 日誌）、Prisma 連線池 20 |
| 壓測程式 | `tools/load-test/run.ts`（k6 未安裝；自寫 Node 驅動，node:http keep-alive + 內建 WebSocket） |

## 情境

```bash
pnpm load-test -- --url=http://127.0.0.1:3100 --players=2000 --ramp=120 --duration=480 \
  --server-pid=<pid> --deps-ps=postgres,redis-server \
  --psql-url=postgresql://rune:rune@localhost:5432/rune_load --out=tools/out/m13-load/run2.json
```

- 2,000 名模擬玩家，120 秒內線性登入（訪客登入 → `GET /v1/me` → WebSocket `/v1/ws`）。
- 每人每 30 秒 `POST /v1/idle/settle`（隨機相位、帶 Idempotency-Key）。
- 每次結算後 10% 機率卸下再穿回武器（2 次 `POST /v1/party/equip`）。
- 登入完成後把 `rune_load` 的隊伍等級拉到 10（世界頻道門檻），每人平均每 5 分鐘在世界頻道發一句（指數分布），
  每句廣播給全部 2,000 個連線，量到 `chat.ack` 為止。
- 總長 480 秒，穩定期（登入結束後）360 秒；延遲是用戶端量到的完整來回時間。

## 結果（第 2 次執行；第 1 次數字相近）

| 指標 | 第 1 次 | 第 2 次 |
| --- | --- | --- |
| 結算 p50 / p95 / p99 / max（ms，穩定期） | 7 / 22 / 59 / 750 | **7 / 18 / 40 / 688** |
| 結算數 / 穩定期速率 | 27,251 / 66.6 次/秒 | 27,251 / 66.6 次/秒 |
| 換裝 p50 / p95 / p99（ms） | 6 / 15 / 29 | 6 / 15 / 27 |
| 聊天 ack p50 / p95 / p99（ms） | 2 / 12 / 38 | 2 / 10 / 21 |
| 訪客登入 p50 / p95 / p99（ms，登入期） | — | 8 / 14 / 22 |
| 錯誤率 | 0.05%（20 則 `chat: RATE_LIMITED`） | 0.05%（19 則 `chat: RATE_LIMITED`） |
| HTTP 錯誤（結算 / 換裝 / 登入） | 0 | 0 |
| WebSocket | 2,000 同時連線、收到 469 萬則訊息、0 次非預期斷線 | 同左 |
| 伺服器 CPU（ps %CPU，100% = 1 核） | 穩定期平均 26%、最高 45% | 穩定期平均 25%、最高 65% |
| 伺服器 RSS | 最高 323 MB | 最高 281 MB、結束時 251 MB |
| PostgreSQL CPU（所有後端合計，穩定期手動取樣 6 次） | — | 24–32% |
| Redis CPU | — | 1–2% |

`RATE_LIMITED` 是伺服器正常的聊天限流（同一人兩句間隔太短，指數分布偶爾產生），不是故障。

GDD 目標「結算 p95 < 200 ms」在這台機器上達成（p95 18–22 ms，約 10 倍餘裕）。
整個系統穩定期大約用掉 0.55 顆 M3 效能核（Node 約 0.25 + PostgreSQL 約 0.28 + Redis 0.02）。
一般雲端 vCPU（多半是超執行緒）單核效能約是 M3 效能核的 1/2–1/3，所以估計 2 vCPU 機器要用到約 1.1–1.6 vCPU：
**可能達標但餘裕不大，需在目標機器上實測**。

## 剖析與熱點

第 2 次執行時伺服器加 `--cpu-prof`：整段 82% 時間閒置；非閒置部分最多的是 `writev`（3.1%，世界頻道廣播給 2,000 個連線），
其次是 Prisma 用戶端與 pg 驅動（各 < 1%）、zod 驗證、GC（0.6%）。沒有 N+1 查詢或缺索引的跡象，因此**沒有為壓測修改伺服器熱點**。
（本里程碑為經濟日報表新增了 `item_audit(at)` 索引，見下。）

## 已知的樂觀之處（實際負載可能更重）

- 所有訪客的起始隊伍相同，效率快取（`eff:<loadoutHash>:<mapId>`）幾乎全部命中；換裝只在兩種組合之間切換。
  真實玩家的裝備各不相同，快取失誤時每次重算約數十 ms CPU（ARCHITECTURE 10：< 50 ms）。
- 每次結算只涵蓋 30 秒，掉落與物品寫入很少；離線數小時後的第一次結算會寫入較多物品。
- 沒有 MVP 挑戰、公會 Boss、交易所流量；排程工作照常在跑。
- 壓測程式與伺服器同機，迴路網路延遲近乎 0。
- 改用 `node:http` 而非 `fetch`：本機 Node 26 的 `fetch` 在連線閒置數秒後重用時出現 2–24 秒的停頓（curl 與 node:http 都正常），
  會污染延遲數字。

## 關機

壓測後對伺服器送 SIGTERM：日誌 `shutting down` → `shutdown complete`（3 ms，當時已無連線），行程以 0 結束。
有連線與進行中工作時的行為由 `apps/server/test/integration/health.test.ts` 驗證（WS 收到 1001、進行中的請求完成、等排程工作釋放 Redis 鎖）。
