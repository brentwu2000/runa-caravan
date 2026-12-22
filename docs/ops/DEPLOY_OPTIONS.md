# 部署選項（M13，待使用者決定）

> 尚未部署。本文列出試玩版（約 2,000 同時在線，ARCHITECTURE 第 10 節）的 3 個做法，請選一個後再做。
> **價格都是概估**（依 2025–2026 年公開牌價的印象，未含稅、流量超額與匯率），下單前務必到各家官網重新確認。

## 共同前提

- 映像檔：`apps/server/Dockerfile`（多階段、非 root、`NODE_ENV=production`、HEALTHCHECK 打 `/healthz`）。
  **開發機沒有 Docker，映像檔還沒實際建置過**；第一次部署前要先 `docker build` 並跑一次冒煙測試
  （`/readyz`、訪客以外的登入、WS 連線）。
- 遷移是獨立步驟：`prisma migrate deploy`（同一個映像檔，`./node_modules/.bin/prisma migrate deploy`），
  不在伺服器啟動時自動執行。
- 健康檢查：存活 `GET /healthz`；就緒 `GET /readyz`（PostgreSQL + Redis，關機排空中回 503）。
- 關機：SIGTERM → `/readyz` 503 →（`SHUTDOWN_DRAIN_DELAY_MS`）→ 停止接受連線、WS 以 1001 關閉、
  等進行中的請求與排程工作（釋放 Redis 鎖）→ 關閉 DB / Redis；上限 `SHUTDOWN_TIMEOUT_MS`（預設 15 秒）。
  平台的停止寬限期要比它長（例：25 秒）。
- 秘密只用環境變數（`JWT_SECRET`、`ADMIN_TOKEN`、`STEAM_WEB_API_KEY`、`STEAM_APP_ID`、資料庫密碼）。
  正式環境**絕不可**設 `ALLOW_GUEST_LOGIN`。
- 玩家主要在台灣：機房選台灣、東京或新加坡，延遲較低。
- 排程工作（MVP、公會 Boss 週結算、交易所過期、經濟日報表）在伺服器行程內跑，以 Redis 鎖保證多台時只有一台執行；
  所以平台**不能把 CPU 降到零或在沒有請求時暫停**行程。

## 選項 A：單台 VPS + docker compose（建議試玩版先用）

一台 2–4 vCPU / 4–8 GB 的 VPS，用 `docker-compose.prod.example.yml` 跑 Caddy（TLS）、server、PostgreSQL、Redis。

| 項目 | 概估月費 (USD) |
| --- | --- |
| VPS 2 vCPU / 4 GB（Vultr / Linode / DigitalOcean 東京或新加坡；Hetzner 新加坡較貴、歐洲最便宜） | 20–30（Hetzner 歐洲約 8–12） |
| 主機快照 / 備份（約 VPS 價 20%） | 4–6 |
| 資料庫每日 `pg_dump` 到物件儲存（S3 相容，數 GB） | 1–5 |
| **合計** | **約 25–40** |

- 優點：最便宜、最簡單，和本機環境一樣；延遲穩定（DB 與 Redis 在同機）。
- 缺點：單點故障；備份、系統更新、監控要自己做；擴充要手動搬家。
- 要補的事：防火牆只開 80/443/SSH、每日 `pg_dump` + 還原演練、簡單的外部監控（打 `/readyz`）。

## 選項 B：容器平台 + 平台的託管 PostgreSQL / Redis

例：Fly.io（東京 nrt / 新加坡 sin）或 Render（新加坡）。伺服器跑容器，DB 與 Redis 用平台的託管服務。

| 項目 | 概估月費 (USD) |
| --- | --- |
| 伺服器 1 台，2 CPU / 4 GB（需常駐、不可縮到零） | 25–85（Fly 共用 CPU 較便宜；Render 4 GB 方案較貴） |
| 託管 PostgreSQL（小型，含備份） | 20–50 |
| 託管 Redis / Key Value（固定方案；按指令計費的方案在每秒約 70 次結算下可能偏貴） | 10–30 |
| **合計** | **約 60–160** |

- 優點：部署（`fly deploy` / git push）、TLS、重啟、DB 備份都由平台處理；要加第二台較容易。
- 缺點：比 A 貴 2–4 倍；DB 與伺服器分開，每個請求多一點網路延遲；各平台限制不同
  （WS 閒置逾時、停止寬限期、遷移要用 release command 或一次性機器）。

## 選項 C：大型雲端（GCP 台灣 asia-east1 或 AWS 東京）

例：GCP Compute Engine e2-medium + Cloud SQL for PostgreSQL + Memorystore for Redis；
或 AWS EC2 t4g.medium + RDS PostgreSQL + ElastiCache。

| 項目 | 概估月費 (USD) |
| --- | --- |
| VM 2 vCPU / 4 GB | 25–35 |
| 託管 PostgreSQL 最小可用規格 + 儲存 + 備份 | 25–50 |
| 託管 Redis 最小規格 | 15–50 |
| 對外流量、負載平衡器（若使用） | 5–25 |
| **合計** | **約 70–160** |

- 優點：GCP 有台灣機房，延遲最低；託管服務成熟（自動備份、時間點還原、監控），之後要做高可用最順。
- 缺點：設定最多（VPC、IAM、防火牆）；計費項目多、容易有意外費用；
  Cloud Run 這類無伺服器容器要設「CPU 一律分配」與最少 1 個實例，否則排程工作與 WS 不穩。

## 建議

試玩版先選 **A**（台灣附近的 VPS + compose），成本最低且與本機一致；正式上線或同時在線明顯超過 2,000 再評估 B 或 C。
不論哪個選項，第一次部署前都要：建置並冒煙測試映像檔、在目標機器上用 `tools/load-test` 重跑壓測（2 vCPU / 4 GB 的數字才算數）、
演練一次資料庫還原。
