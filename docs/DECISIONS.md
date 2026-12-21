# DECISIONS

GDD 沒寫清楚時所做的設計 / 技術決定。一行一條。

| 日期 | 決定 | 理由 |
| --- | --- | --- |
| 2026-12-21 | 引擎鎖定 Godot 4.7.2.stable.official（`godot --version`） | CLAUDE.md §1：開工時記錄版本，之後不隨意升版 |
| 2026-12-21 | 測試框架用 gdUnit4 v6.2.3（官方 GitHub release 原始碼 zipball） | 該版本修正了 Godot 4.7 相容問題，是 2026-11 最新版 |
| 2026-12-21 | 技術方向由 Tauri/TS 改為 Godot；舊骨架保留在 git tag `archive/tauri-m0` | 使用者決定；保留歷史以便參考 ip-check 等做法 |
| 2026-12-21 | lint 的「全域隨機」只抓前面不是 `.` 或識別字的 `randf(` 等呼叫；`.pick_random(` / `.shuffle(` 一律擋；`#` 註解內容不檢查 | 允許 `rng.randf()` 這種透過 Rng 物件的呼叫，避免註解誤報 |
| 2026-12-21 | ip_check 會先把 snake_case / camelCase 識別字拆開再比對，也比對檔名 | 資料 id 用 snake_case，純整字比對會漏掉 `xxx_red` 這類 id |
| 2026-12-21 | 工具共用邏輯放 `tools/ip_matcher.gd`、`tools/lint_rules.gd`、`tools/file_walk.gd`（class_name），由 gdUnit4 測試 | `-s` 腳本本身難以單元測試，抽出 RefCounted 類別才能測 |
| 2026-12-21 | `check.sh` 第一步先跑 `godot --headless --import` | 讓 class_name 全域類別在 `-s` 工具腳本中可用 |
| 2026-12-21 | `check` 新增 `tools/parse_check.gd`：逐一 `load()` 腳本並以 `can_instantiate()` 判定 | Godot 的 `--import` / `--check-only` 遇到解析或型別錯誤時仍回傳 0，否則未被測試載入的腳本錯誤會漏網 |
