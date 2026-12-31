# Windows：strip 被遮住 / 全螢幕程式在前景時降到 5 FPS（研究，2026-12-31）

狀態：2026-12-31 已實作做法 A（`client/scripts/app/occlusion_probe.gd`），待 Windows 實機驗證。Windows 上 strip 已改為不設穿透區域（整個視窗都在區域內，見 `windows-click-through.md`），把手仍在區域內，探測不受影響。背景：2026-12-31 起視窗預設不置頂（DECISIONS），Windows 上 strip
被其他視窗蓋住的情況會變多，而 CLAUDE.md 規則 8 要求「被遮住或全螢幕程式在前景時 5 FPS」。

## 1. 現況

- `FpsGovernor.is_background(can_draw, visible, paused)`：5 FPS 只看 `Window.can_draw()`、strip 是否顯示、是否暫停演出。
- macOS：Godot 監聽 `windowDidChangeOcclusionState:`（NSWindow occlusionState），完全被蓋住時
  `can_draw()` 回 false，所以 macOS 已符合規則 8。
- Windows（Godot `display_server_windows.cpp`，已讀過原始碼）：`window_can_draw()` 只回傳
  `!wd.minimized`，`can_any_window_draw()` 也一樣。被蓋住、全螢幕程式在前景時都還是 true，
  strip 會照 CALM 6 / BURST 12 / ACTIVE 30 FPS 跑。這是已知缺口（fps_governor.gd 檔頭註解、DECISIONS）。

## 2. 可選做法

| 做法 | 能偵測遮蔽？ | 成本 / 風險 | 結論 |
| --- | --- | --- | --- |
| A. `DisplayServer.get_window_at_screen_position()` 探測把手 | 能（把手被蓋住、全螢幕） | 純 GDScript，每秒一次 `WindowFromPoint`，幾乎零成本 | **建議** |
| B. GDExtension（C++，用 `IsWindowVisible` / `DwmGetWindowAttribute(DWMWA_CLOAKED)` / 列舉 z-order / `SHQueryUserNotificationState` 判斷全螢幕） | 最準 | 要建 Windows 原生建置流程（MSVC 或 mingw、godot-cpp）、每個 Godot 版本要重編、匯出多一個 DLL | 等 A 不夠時再做 |
| C. `OS.execute` 呼叫 PowerShell 查前景視窗 | 能 | 每次都要啟動一個行程，CPU 成本遠超省下的量；會跳主控台視窗 | 不採用 |
| D. 啟發式：沒有焦點且滑鼠不在上面 N 秒就降 5 FPS | 不能 | strip 本來就幾乎不會有焦點，等於永遠是 5 FPS；而且分不出「看得到」和「被蓋住」 | 不採用（只能拿來當底線，見 §5） |
| E. Godot 內建：`low_processor_usage_mode`、`application/run/low_processor_mode_sleep_usec` | 不能 | 已在用。編輯器才有「失去焦點時降速」，專案沒有這個設定 | 不足 |
| F. `DisplayServer.window_is_focused` / `NOTIFICATION_APPLICATION_FOCUS_OUT`（WM_ACTIVATEAPP） | 不能 | 只知道別的程式在前景，不知道 strip 有沒有被蓋到 | 只能當輔助訊號 |

## 3. 建議做法 A：把手探測（只在 Windows 啟用）

原理（已讀過 Godot 原始碼確認）：Windows 版的 `get_window_at_screen_position(p)` 會呼叫
`WindowFromPoint(p)`，再對照 Godot 自己的視窗；如果那一點最上面是別的程式的視窗，就回
`INVALID_WINDOW_ID`。滑鼠穿透是用 `SetWindowRgn` 做的，把手區（strip 右端 `HANDLE_WIDTH`
= 160 邏輯 px；mini 是整個視窗，開穿透時是上方 `MINI_BAR`）在視窗區域內，所以那一點如果是
`INVALID_WINDOW_ID`，就代表把手被別的程式蓋住。穿透區不能用來探測：`WindowFromPoint`
本來就會穿過去。

實作草圖（之後在 `main.gd` 做，邏輯放 `FpsGovernor` 方便寫 gdUnit 測試）：

1. 只在 `OS.get_name() == "Windows"` 時啟用。macOS 版的 `get_window_at_screen_position`
   不看 z-order，而 macOS 本來就有 `can_draw()`。
2. 約每 1 秒（跟 `_process` 一起跑，5 FPS 時也會跑），在把手區內取 3 個點（中心、左上內縮、
   右下內縮），換算成螢幕座標：`window.position + 邏輯座標 × ui_scale`。
3. 3 點都回 `INVALID_WINDOW_ID` → 這次算「被遮住」。只要有一點是 strip 或自己的其他視窗
   （面板、日誌、選單）→ 算「看得到」；自己的視窗開著時本來就是 ACTIVE。
4. 連續 2 次「被遮住」（約 2 秒）才進入 background，一次「看得到」就恢復。這樣通知、
   工作列預覽這類短暫蓋到的東西不會讓幀率跳來跳去。
5. `is_background(can_draw and not occluded, visible, paused)`：沿用現有的 5 FPS 與背景音效邏輯
   （`Sfx.set_background`：音樂暫停、戰鬥音效靜音）。`--perf-log` 的 active 原因多記一項 `occluded`。

全螢幕程式在前景時（瀏覽器 F11、影片、遊戲），整個螢幕連把手都會被蓋住，所以也會被偵測到。
開了「視窗置頂」時 strip 不會被一般視窗蓋住，探測自然一直是「看得到」，不必另外處理。

## 4. 風險

- **只看把手**：stage 被蓋住、把手沒被蓋住時，維持原本幀率（strip 還有一部分看得到，可以接受）。
  反過來，只有把手被蓋住時會降到 5 FPS，stage 看得到但動畫變慢。這只是體驗小降，CPU 只會更省。
- **透明的置頂覆蓋層**（遊戲 overlay、錄影工具）：如果它們會接受滑鼠點擊，`WindowFromPoint`
  會回傳它們，可能被誤判成「被遮住」。2 秒去抖動只能擋短暫的情況，要使用者實機確認。
- **座標**：多螢幕、縮放比例不同時，`window.position` 是螢幕像素，把手邏輯座標要乘 `ui_scale`。
  探測點要往內縮 4 px，避開邊界。
- **Godot 升級**：這個行為依賴 Windows 版 `get_window_at_screen_position` 的實作。換 Godot 版本後要重跑 §6 的驗證。
- 被「完全遮住」之外的部分遮蔽、DWM cloaked（虛擬桌面切走）都不會被偵測。切到別的虛擬桌面時，
  `WindowFromPoint` 會回傳那個桌面上的視窗，所以大多也會被當成「被遮住」，要實機確認。

## 5. 底線（不論 A 有沒有做都可以考慮）

CALM 目前是 6 FPS，改成 5 就能讓「沒有事件時」的幀率在數字上符合規則 8。但 BURST / ACTIVE
（戰鬥裝飾、MVP、跑馬燈）在被蓋住時還是會跑，所以這只是補強，不能取代偵測。

## 6. 使用者實機驗證步驟（Windows 11）

用 `--perf-log` 啟動客戶端（每 10 秒印一行 `perf: ... fps_cap=N active=...`），視窗置頂維持預設關閉：

1. 什麼都不蓋 → `fps_cap` 是 6 / 12 / 30 其中之一。
2. 把記事本最大化（蓋住整條 strip 含把手）→ 2–3 秒內 `fps_cap=5`，工作管理員裡 CPU 下降；還原記事本 → 恢復。
3. 瀏覽器 F11 全螢幕播影片 → `fps_cap=5`；離開全螢幕 → 恢復。
4. 小視窗只蓋 stage、不蓋把手 → 維持原本幀率（已知限制）；只蓋把手 → 5（已知限制）。
5. 開啟 設定 → 視窗置頂，重複步驟 2 → strip 在最上層、不會降到 5。
6. 開著 Discord / Xbox Game Bar 等 overlay，確認沒有一直卡在 5；切換虛擬桌面時回報看到的 `fps_cap`。

結果記到 DECISIONS.md，並勾選 ROADMAP 的 Windows 實機項。
