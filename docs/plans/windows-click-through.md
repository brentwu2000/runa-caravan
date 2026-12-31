# Windows：strip 穿透與繪製（研究 + 暫行做法，2026-12-31）

狀態：暫行做法已實作（`client/scripts/app/hit_region.gd`），待 Windows 實機驗證。正式做法（§4 GDExtension）尚未實作。

## 1. 問題（原始碼查證，未實機）

- Godot 4.7.2 `window_set_mouse_passthrough` / `Window.mouse_passthrough_polygon` 在 Windows 用
  `SetWindowRgn`（`platform/windows/display_server_windows.cpp` `_update_window_mouse_passthrough`）。
  視窗區域外的部分**不繪製**，類別文件也寫明：「On Windows, the portion of a window that lies outside
  the region is not drawn, while on Linux (X11) and macOS it is.」原本 strip 只把把手放進多邊形，Windows
  上會只剩右端把手、隊伍和怪物都看不到；浮窗開「點擊穿透」時也只剩標題列。
- `WINDOW_FLAG_MOUSE_PASSTHROUGH` 在 Windows 只是 `WM_NCHITTEST` 回 `HTTRANSPARENT`，滑鼠訊息只會轉給
  **同一執行緒**的視窗（文件：「passed to the underlying window of the same application」），點不到桌面或
  其他程式。Godot 沒有使用 `WS_EX_LAYERED` / `WS_EX_TRANSPARENT`。
- 也試過「游標下挖洞」（區域扣掉游標周圍一條）：洞裡一樣不繪製，看起來是一塊跟著游標的空洞，放棄。

結論：純 GDScript 在 Windows 做不到「畫得到、點得穿」。

## 2. 暫行做法（已實作，只在 Windows）

- 區域永遠是整個視窗（`HitRegion.polygon()` 回空陣列）：strip / 浮窗全部繪製。
- strip **不穿透**：strip 那一條（工作列上方）的點擊由 strip 接收、不做事；浮窗的「點擊穿透」在 Windows 沒有效果
  （只有標題列可拖曳，下方點擊被吞掉）。
- Hover（ACTIVE 30 FPS、遮蔽探測暫停）只算把手區（`OcclusionProbe.handle_rect`：strip 右端 `HANDLE_WIDTH`；
  浮窗穿透時是 `MINI_BAR`，否則整個視窗）。Windows 上 OS 只要游標在視窗內就送 mouse_entered，所以改由
  `main.gd._input` 的滑鼠移動事件判斷，游標停在 stage 上不會維持 30 FPS。不輪詢游標。
- `OcclusionProbe` 不受影響：把手在視窗區域內，`WindowFromPoint` 照樣命中。
- macOS / Linux 路徑不變（只含把手的穿透多邊形）。

## 3. 影響

strip 高度那一條會擋住其後方視窗最下緣的點擊（strip 在工作列上方、不擋工作列）。使用者可改用浮窗模式或把 strip
暫停隱藏。

## 4. 正式做法：小型 GDExtension（未實作）

做法：把手放到另一個小的 Godot `Window`（一般視窗，接收滑鼠），stage 視窗由擴充套件設成
`WS_EX_LAYERED | WS_EX_TRANSPARENT`，整個 stage 照常繪製、點擊直接穿到後面的程式；這樣不需要逐點 hit-test。
（替代方案：stage 與把手同一視窗，以低頻 `GetCursorPos` 或 `WM_NCHITTEST` 子類化在游標進入把手時拿掉
`WS_EX_TRANSPARENT`；較複雜，且切換旗標時有一幀延遲。）

需要：
- **API 面**：一個 GDScript 可呼叫的類別，例如 `WinClickThrough.set_click_through(window_id: int, on: bool)`，內部用
  `DisplayServer.window_get_native_handle(WINDOW_HANDLE, id)` 取 HWND，`GetWindowLongPtrW / SetWindowLongPtrW(GWL_EXSTYLE)`
  加上 `WS_EX_LAYERED | WS_EX_TRANSPARENT`，再 `SetLayeredWindowAttributes(hwnd, 0, 255, LWA_ALPHA)`。約 50–100 行 C++。
- **godot-cpp**：用對應 Godot 4.7 的分支 / tag（`godot-cpp` 的 4.x 版本號與引擎相同），`.gdextension` 設
  `compatibility_minimum = "4.7"`；Godot 升版時確認 extension API 相容，必要時重編。
- **建置**：SCons。macOS 交叉編譯：`brew install mingw-w64 scons`，`scons platform=windows use_mingw=yes arch=x86_64 target=template_release`
  （debug 版給編輯器用另編 `template_debug`）；或在 Windows 上用 MSVC。放 `client/addons/win_click_through/`
  （`.gdextension` + `bin/*.dll`），匯出預設要把 dll 帶進去；`pnpm check` 只在 dll 存在時做 Windows 匯出檢查。
- **大小**：release dll 約 1–3 MB（godot-cpp 靜態連結，`-Os` + strip 後可再小）。

風險：
- Godot 每次改視窗樣式（`_update_window_style`：切換置頂、無邊框、焦點旗標等）會重設 `GWL_EXSTYLE`，擴充套件設的旗標會被清掉
  → 每次切換置頂 / 模式後要重新套用，並在實機確認。
- `WS_EX_LAYERED` 與 Godot 的透明背景（DWM blur-behind）、Vulkan / D3D12 flip-model swapchain 的相容性需實機驗證
  （可能出現黑底或不透明）；D3D12 + DirectComposition 路徑用 `WS_EX_NOREDIRECTIONBITMAP`，可能要限定 Vulkan 或
  在該路徑另行測試。
- 把手拆成獨立視窗後，兩個視窗的位置、置頂、z-order 要同步（貼齊工作列、`OcclusionProbe` 改探測把手視窗）。
- 未簽章的 dll 可能被防毒或 SmartScreen 標記；原生程式碼崩潰會讓整個客戶端崩潰。
- 需要 Windows 實機或 VM 才能驗證，CI（macOS）只能確認能編譯、能載入失敗時退回暫行做法。
