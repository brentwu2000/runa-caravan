# 剩餘功能試玩 2026-12-23（HEAD e154bf4）

補前三次試玩（`-local.md`、`-local-rerun.md`、`-social.md`）沒測到的部分。

方法：和上次一樣。`client/` 複製成 3 份（專案名稱 "Rune Caravan Playtest4A/B/C"，各自的 user://），用 autoload 驅動腳本呼叫按鈕背後的同一組方法。另外用 6 個 curl 訪客帳號（r1–r6）當檢舉人、交易對象和第二個公會的會長。dev server 在 port 3000 用 HEAD 的程式碼重新啟動，臨時 ADMIN_TOKEN 只放在行程環境變數。測完已停止伺服器，刪除 token 檔、bot token 和 3 個 user:// 資料夾。
截圖與 log：`/private/tmp/claude-501/s/042425399790/scratchpad/playtest4/{shots,logs}/`。
註：試玩期間另一個 agent 在修改工作目錄的 tracked 檔（server / schema）。伺服器跑的是啟動當下的程式碼。

## 給了什麼 / 改了什麼

| 項目 | 內容 |
| --- | --- |
| dev:grant | A、B、C 和 r1–r6 各 `--backdate-hours=12` ×10；A `--gold=2000000`、9 件 rare 裝備 ×3、epic 身體、魂晶、鑽石鑿、魂卡 ×4、守護石、符文；r1–r3 守護石 |
| dev DB（只用來模擬時間）| ① r4 的 `guild_boss_attacks.day` 往前改 5 次（模擬隔天，讓單人公會打倒 18.5 萬 HP）；② 掛單 `expires_at` 改成過去 ×2；③ 週次輪替：兩個公會的 `guild_boss_weeks`／`attacks` 從 2026-W52 搬到 W51（先插新列、搬攻擊、再刪舊列，因為有 FK）|
| 讀取 | 從 `accounts.guest_id` 讀出 bot 的 guestId，用來重新登入（access token 過期）|
| admin | mvp/spawn ×3、chat/reports、chat/review ×2（第二次回 `reviewed:false`）、chat/unmute、錯誤 token → 401 |

狀態碼：200 ×784、409 ×23、403 ×8（權限測試，都是預期的）、429 ×19、401 ×2（bot token 過期）、400 ×4（腳本）。**沒有 5xx**，Godot 沒有 SCRIPT ERROR。

## 正常運作的

- 公會升級（資金不足有提示）、科技（Lv 2 解鎖）。轉讓會長往返 A→B→A，前會長變成成員。權限：幹部可以審核、升級公會、升科技，不能踢人、升降職、轉讓；成員都不行。按鈕只顯示該職位能用的。
- 公會 Boss 擊倒後進入強化版（HP ×2，依人數再加倍：37 萬 → 74 萬），頁面顯示「強化版（本週已擊倒 1 次）」。週結算的獎勵比例跟 DB 一致（1129+71=1200 公會幣、23+1=24 魂晶）。
- 交易所：材料、符文、裝備上架都有確認對話框和手續費；守護石 12 筆成交後，價格上限 10,000 → 14,000，並顯示中位數 1,400（符合 DECISIONS 的公式）。賣家在線時，成交和到期都會跳 toast（到期在 193 秒內）。下架有確認、物品會退回。每日上限 30/30 會擋下並說明。
- 離線通知（售出 / 到期 / 被踢 / MVP 傷害第一）：上線時出現，DB 已 ack，第二次登入不會再出現；離線日誌也列出這些通知。
- 自動禁言：5 位不同檢舉人 → 立刻禁言，顯示解除時間；admin 審核佇列和解除禁言都正常。
- 轉職：3 個開放職業都轉過，另 3 個顯示「未開放」。手動配點、自動配點、洗點、過濾器（排序 / 刪除 / 還原 / 上限 32 條）、魂卡冊、合成金卡、插卡、打孔（上限）、重鑄鎖定，都正常。

## 問題清單

| # | 嚴重度 | 問題 | 重現 | 截圖 | 可能的檔案 |
| --- | --- | --- | --- | --- | --- |
| 1 | minor | 上線時的第一則通知 toast 會被同一次結算的「背包已滿」toast 蓋掉（C 的「交易所成交」、A 的「MVP 首殺」都沒在工作列出現過，只在日誌裡）| 離線時有通知且背包滿 → 上線 | C-c_login-toast-1.png、A-F-reward_login-toast-1.png | `main.gd` `_show_toast` → `_put_toast`（沒有排隊）|
| 2 | minor | 「洗點」按下就直接扣錢（Lv34 每人 34,000、Lv20 每人 20,000，免費次數是每帳號每天 1 次），沒有確認對話框，事先也不顯示費用 | 裝備頁 → 洗點（當天第 2 次）| A-04-equip-allocated-*.png | `equip_tab.gd:80` |
| 3 | minor | 每日購買已滿 30 筆時，「購買」按鈕仍可按、確認對話框照樣跳出，確認後才被擋。1 分鐘內買第 31 筆時，顯示的是「操作太頻繁」而不是上限的訊息 | B 連買 31 筆 | B-81/84/85-*.png | `market_tab.gd` 詳情 / `ask_buy` |
| 4 | minor | 魂卡頁和物品詳情都沒有顯示魂卡的效果（只有部位 / 來源 / 卡名），玩家不知道插了有什麼用 | 魂卡 → 選卡 | A-C1-cards-fused.png、A-C6-bag-epic-detail.png | `cards_tab.gd`、bag 詳情 |
| 5 | minor | 週結算獎勵沒有通知或 toast，只能自己打開公會 Boss 頁才看得到 | 跨週後上線 | C-F-reward_login-gboss.png | `services/notices.ts`（沒有 guild boss 的通知種類）|
| 6 | minor | 公會科技的加成只在公會頁看得到；結算、日誌、能力值都沒有顯示（`gold == killGold`，加成已經算在裡面）| 升科技後看日誌 | A-F-reward_login-win-0.png | `journal_format.gd` |
| 7 | polish | 插金卡的成功訊息沒有「（金）」；「已開啟MVP 自動前往」少一個空格；日誌顯示「超過上限的 1 秒 未計入」；自動禁言的提示沒說是因為被多人檢舉 | — | A-C5、C-62 | `cards_tab.gd`、`maps_tab.gd`、`journal_format.gd`、`chat_tab.gd` |
| 8 | polish（平衡）| 5 人、Lv2 公會的 Boss 是 185 萬 HP。A（Lv34、配點偏）一次約 4.5k，全滅 3 次；r4（Lv28）一次約 14.7k，單人公會（18.5 萬）要打 13 次。正常的 5 人公會一週打不倒 | — | A-51-gboss-d1-after.png | `online.json` hpPerMemberLevel |
| 9 | 資訊 | GDD 寫「幹部可審核申請」，伺服器另外也讓幹部升級公會、升科技（花公會資金），GDD 沒寫到 | — | — | GDD 15 / `services/guild.ts` |

## 沒能測到的

- 真正的週一 0 點：伺服器沒有可注入的時鐘，只能改 DB。全服公會週榜仍然顯示 W52 的分數（Redis 快取），無法判斷真的跨週時會不會清掉。
- MVP 首殺的 toast（被 #1 蓋掉，只在 DB 和日誌確認有這則通知）。
- 交易所搜尋的篩選下拉選單（驅動腳本是直接設定 filters，畫面上的下拉選單沒有跟著變，不算 bug）。
- 聖職者、影行者、機關師（伺服器設定為未開放）；真實滑鼠操作和 Windows 視窗行為。
