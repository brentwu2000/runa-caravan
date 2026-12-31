class_name WindowSettings
extends RefCounted
## Local window preferences, kept in user://window.cfg. "視窗置頂" (always on top) is OFF
## by default (2026-12-31): the strip / mini window, the panel and the game's own windows
## stack like ordinary windows, and the player can turn the flag on in 設定. Docking to
## the taskbar (screen_get_usable_rect) and mouse passthrough do not depend on it, and
## neither does the 5 FPS state (FpsGovernor reads Window.can_draw()).

const DEFAULT_PATH: String = "user://window.cfg"

## The value in force: windows built later (panel, journal, settings, guide card) read it
## when they are set up. Changed only through apply_to().
static var on_top: bool = false

var always_on_top: bool = false
var path: String = DEFAULT_PATH


static func load_from(p: String = DEFAULT_PATH) -> WindowSettings:
	var s: WindowSettings = WindowSettings.new()
	s.path = p
	var cfg: ConfigFile = ConfigFile.new()
	if cfg.load(p) != OK:
		return s
	s.always_on_top = cfg.get_value("window", "always_on_top", false) == true
	return s


func save() -> Error:
	var cfg: ConfigFile = ConfigFile.new()
	cfg.set_value("window", "always_on_top", always_on_top)
	return cfg.save(path)


## Sets the flag on `root` and on every game window below it (the panel, journal,
## settings and guide windows). Popups (menus, tooltips) and transient dialogs are left
## alone: they already stay above their parent, and Godot refuses an on-top transient
## window. Returns the windows that were set (root first).
static func apply_to(root: Window, flag: bool) -> Array[Window]:
	on_top = flag
	var out: Array[Window] = []
	if root == null:
		return out
	if is_game_window(root):
		root.always_on_top = flag
		out.append(root)
	for n: Node in root.find_children("*", "Window", true, false):
		var w: Window = n as Window
		if w != null and is_game_window(w):
			w.always_on_top = flag
			out.append(w)
	return out


static func is_game_window(w: Window) -> bool:
	return not (w is Popup) and not (w is AcceptDialog) and not w.transient
