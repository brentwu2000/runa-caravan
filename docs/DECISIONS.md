# DECISIONS

GDD 沒寫清楚時所做的設計 / 技術決定。一行一條。

| 日期 | 決定 | 理由 |
| --- | --- | --- |
| 2026-12-21 | React 維持 18.3.1（npm 最新為 19） | CLAUDE.md 技術棧指定 React 18 |
| 2026-12-21 | TypeScript 用 6.0.3 而非最新 7.x | typescript-eslint 8.76 的 peer 需求為 `<6.1.0` |
| 2026-12-21 | `src/core` 用 ESLint `no-restricted-imports` / `no-restricted-globals` 擋 React、Pixi、Tauri、DOM | 讓 CLAUDE.md 規則 2 由工具強制，而非靠人記 |
| 2026-12-21 | ip-check 也比對檔名（含二進位檔），二進位內容跳過 | 資產檔名同樣受 IP 規則約束 |
| 2026-12-21 | App 圖示由程式產生（`src-tauri/app-icon.png` → `tauri icon`） | 不得從網路下載圖片 |
| 2026-12-21 | ip-check 會先把 snake_case / camelCase 識別字拆開再比對 | 資料 id 用 snake_case，純整字比對會漏掉 `xxx_red` 這類 id |
