# 美術／音效／UI 改版後回歸試玩 2026-12-29（HEAD 3480b53）

對照：`2026-12-23-final.md`。
方法：`client/` 複製 7 份到 scratch（專案名稱 "Rune Caravan PT6A–G"，各自獨立的 user://），跑原本的 acceptance 腳本（m13 一般順序與 `--onboarding-order=deferred`、m9 `--ui-gallery`、m10 ×2、m11 ×2、m12 ×2），另外在副本裡加了只做紀錄的 hook（SFX／劇本事件／toast 寫進 log，MVP 演出期間每 1.5 秒截一張 strip），再用一個 scratch driver 跑效能、彈出選單、音效設定和日誌。dev server 跑在 port 3417，`DEV_CLOCK_OFFSET_MS=0`，ADMIN_TOKEN 只放在行程環境變數；時間快轉都用 `POST /v1/admin/dev/clock`。測完已停止伺服器，刪除 token 和 7 個 user:// 資料夾。
截圖與 log：`/private/tmp/claude-501/s/042425399790/scratchpad/playtest6/{shots,logs}/`

> 注意：共用的 dev DB 現在有時間比真實時間晚約 6 天的資料（dev clock 快轉到 2027-01-04 00:05，第 53 週已結算）。如果之後用 offset 0 啟動伺服器，這些測試帳號的時間戳會在「未來」。

## 遊玩路線與耗時

| 里程碑 | 結果 | 上次 |
| --- | --- | --- |
| 第一次保留裝備 | 0.05 h（布箭袋，限職業）| — |
| 第一件見習生能裝的裝備 | **0.10 h**（皮靴【魔法】）；背包會標示「（轉職後可用）」| 約 0.85 h（R1）|
| 引導 5 步（兩種順序）| 20/20、22/22 項檢查都通過；延後第 3 步的流程 4→5（轉職）→3 正常 | — |
| Lv10 | 1.45 h（只用 API，一直留在金黃麥田沒有換地圖，**不能和 0.60 h 直接比較**）| 0.60 h |
| great_mochi | 擊倒 64.2 秒和 57.0 秒（2 個帳號）| 74.4 秒 |
| 離線 12 h（上限，另有 120 h 沒有計入）| Lv2→16；日誌：傳說 ×2，背包已滿 206 件自動分解 | — |
| 公會 Boss 週結算 | 上線後第一個 toast 就是週結算通知；新的一週 Boss 回滿血，顯示「第 1 週，本公會未上榜」| 相同 |

## 效能（Apple M3，`ps` 取樣 + `vmmap`）

| 狀態 | CPU | physical footprint | 上次 |
| --- | --- | --- | --- |
| 只開 strip（CALM 6 FPS）| 約 1–2%（突發時最高 3.7%）| 230–238 MB | 1.7% / 248 MB |
| 開著面板（ACTIVE 30 FPS）| 2.2–3.5% | **418–423 MB** | 1.2% / 267 MB |
| 關閉面板之後 | 約 1% | 250–256 MB（沒有降回去）| — |

FPS 分級正確：閒置 CALM 6 → 面板／彈出選單／音效設定開著時 ACTIVE 30 → 關閉後回到 CALM。被動的引導卡不會讓 strip 停在 30 FPS。

## 回歸

| # | 嚴重度 | 問題 | 重現 | 截圖／log | 可能的檔案 |
| --- | --- | --- | --- | --- | --- |
| R1 | major | 開面板時記憶體 footprint 420 MB（上次 267），關閉後仍有 252 MB | 開面板 → 等 60 秒 | logs/E-perf-ps.txt | `art_library.gd` 紋理快取（M17）、`ui_theme.gd` 在 2× 的外框紋理 |
| R2 | minor | 開面板時 CPU 2–3.5%（上次 1.2%）| 同上 | logs/E-perf.log | 面板 UI 重繪 |

## 新問題

| # | 嚴重度 | 問題 | 截圖 | 可能的檔案 |
| --- | --- | --- | --- | --- |
| N1 | minor | 離線日誌視窗會在開啟後約 2 秒自己關掉，不是每次都會：7 次啟動中有 3 次（包含 2 次 `--capture`）；加上紀錄之後就沒再重現 | logs/E-journal.log | `journal_window.gd`、`window_tracker.gd` `make_passive`（3480b53）|
| N2 | minor | 確認對話框、改名對話框是用 1× 繪製（480×180、398×163），面板、音效設定、日誌則是 2× → 在 Retina 上會糊 | PT6-dialog-*.png | `panel_tab.gd` ask_confirm、`name_dialog.gd`（content_scale_factor）|
| N3 | polish | 選單「閒置音樂」勾選時的圖示是白色預設勾選框，其他項目是像素風方框，不一致 | popup.png | `main.gd` `_fill_menu`、`ui_theme.gd` |
| N4 | polish | 沒有公會時，公會 Boss 頁「公會 Boss」標題出現兩次，還有一條空的血條 | PT6-gboss.png | `guild_boss_tab.gd` |
| N5 | 資訊 | m12 驗收不穩定：賣家背包在快轉結算時被填滿，下架時回 INVENTORY_FULL（標題列顯示背包 61/60，是 dev:grant 超量給的）| M12-mylistings.png | `market_acceptance.gd` |
| N6 | 資訊 | 沒有測到：MVP 魂卡翻牌（沒掉魂卡）、tooltip 截圖 | — | — |

## 確認正常

MVP 演出：所有事件準時播放（延遲 19–57 ms，沒有被丟掉的），音效在出現／暴擊／擊殺／掉落／勝利時觸發，有掉落光柱和結果橫幅。另外確認：稀有度文字顏色與欄位外框、HUD 與標題列的千分位、toast、音效設定重開後還在、像素主題的彈出選單、日誌、交易所成交通知、公會申請／審核／捐獻／科技、聊天的日期分隔線。伺服器沒有 5xx（409／429／401 都符合預期，401 是時鐘跳躍後自動 refresh），Godot 沒有 SCRIPT ERROR（唯一一個是 scratch driver 自己的錯）。
