class_name AudioSettingsWindow
extends Window
## "設定" in its own OS window. 音效 (M14): a slider and a mute box per bus (主音量 / 音效 /
## 音樂) and the two music switches. 視窗 (2026-12-31): the "視窗置頂" box (WindowSettings,
## user://window.cfg, off by default), applied at once to every game window through
## `apply_window` and saved on each toggle. Every change applies at once and is saved to
## user://audio.cfg (AudioSettings); nothing here touches the server. A slider saves when
## it is released (or SAVE_DELAY_S after its last keyboard / wheel step, or when the
## window closes), not on every step of a drag.

const ROWS: Array[Array] = [["Master", "主音量"], ["SFX", "音效"], ["BGM", "音樂"]]
const SAVE_DELAY_S: float = 0.6

var settings: AudioSettings
## Applies a changed AudioSettings (defaults to the Sfx autoload).
var apply: Callable = Callable()
var sliders: Dictionary = {}
var mutes: Dictionary = {}
var idle_box: CheckBox
var fight_box: CheckBox
var window_settings: WindowSettings = null
## Applies a changed WindowSettings (main.gd: the flag on the strip and its windows).
var apply_window: Callable = Callable()
var on_top_box: CheckBox
## A slider change not yet written to audio.cfg.
var dirty: bool = false
var _save_timer: Timer


func setup(s: AudioSettings, ui_scale: float, apply_fn: Callable = Callable(), win: WindowSettings = null, apply_window_fn: Callable = Callable()) -> void:
	settings = s
	apply = apply_fn
	window_settings = win
	apply_window = apply_window_fn
	title = "設定"
	UiTheme.apply(self)
	content_scale_factor = ui_scale
	size = Vector2i(roundi(360 * ui_scale), roundi((290 if win == null else 350) * ui_scale))
	always_on_top = WindowSettings.on_top
	transient = false
	wrap_controls = false
	close_requested.connect(queue_free)
	_save_timer = Timer.new()
	_save_timer.one_shot = true
	_save_timer.timeout.connect(flush)
	add_child(_save_timer)
	var bg: PanelContainer = PanelContainer.new()
	bg.add_theme_stylebox_override("panel", UiTheme.frame_box(-4))
	bg.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(bg)
	var margin: MarginContainer = MarginContainer.new()
	for side: String in ["left", "right", "top", "bottom"]:
		margin.add_theme_constant_override("margin_" + side, 12)
	bg.add_child(margin)
	var box: VBoxContainer = VBoxContainer.new()
	box.add_theme_constant_override("separation", 6)
	margin.add_child(box)
	box.add_child(UiTheme.label("音效", 16, UiTheme.ACCENT))
	var grid: GridContainer = GridContainer.new()
	grid.columns = 4
	grid.add_theme_constant_override("h_separation", 8)
	box.add_child(grid)
	for row: Array in ROWS:
		var bus: String = row[0]
		grid.add_child(UiTheme.label(str(row[1]), 13))
		var sl: HSlider = HSlider.new()
		sl.min_value = 0
		sl.max_value = 100
		sl.step = 5
		sl.value = roundf(s.get_volume(bus) * 100.0)
		sl.custom_minimum_size = Vector2(150, 18)
		sl.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		grid.add_child(sl)
		var pct: Label = UiTheme.label("%d%%" % roundi(sl.value), 12, UiTheme.TEXT_DIM)
		pct.custom_minimum_size = Vector2(36, 0)
		grid.add_child(pct)
		sl.value_changed.connect(func(v: float) -> void:
			pct.text = "%d%%" % roundi(v)
			settings.set_volume(bus, v / 100.0)
			_changed(false))
		sl.drag_ended.connect(func(_moved: bool) -> void: flush())
		var mute: CheckBox = CheckBox.new()
		mute.text = "靜音"
		mute.button_pressed = s.is_muted(bus)
		mute.toggled.connect(func(on: bool) -> void:
			settings.set_muted(bus, on)
			_changed())
		grid.add_child(mute)
		sliders[bus] = sl
		mutes[bus] = mute
	idle_box = CheckBox.new()
	idle_box.text = "閒置時播放背景音樂"
	idle_box.button_pressed = s.idle_music
	idle_box.toggled.connect(func(on: bool) -> void:
		settings.idle_music = on
		_changed())
	box.add_child(idle_box)
	fight_box = CheckBox.new()
	fight_box.text = "MVP／公會 Boss 戰鬥音樂"
	fight_box.button_pressed = s.fight_music
	fight_box.toggled.connect(func(on: bool) -> void:
		settings.fight_music = on
		_changed())
	box.add_child(fight_box)
	var note: Label = UiTheme.label("工作列被遮住、隱藏或暫停演出時：音樂暫停、戰鬥音效靜音。", 11, UiTheme.TEXT_DIM)
	note.autowrap_mode = TextServer.AUTOWRAP_ARBITRARY
	box.add_child(note)
	if win != null:
		box.add_child(UiTheme.label("視窗", 16, UiTheme.ACCENT))
		on_top_box = CheckBox.new()
		on_top_box.text = "視窗置頂"
		on_top_box.button_pressed = win.always_on_top
		on_top_box.toggled.connect(func(on: bool) -> void:
			window_settings.always_on_top = on
			window_settings.save()
			if apply_window.is_valid():
				apply_window.call(window_settings))
		box.add_child(on_top_box)
		var top_note: Label = UiTheme.label("開啟後工作列條、浮窗與面板會保持在其他程式上方（預設關閉）", 11, UiTheme.TEXT_DIM)
		top_note.autowrap_mode = TextServer.AUTOWRAP_ARBITRARY
		box.add_child(top_note)
	var ok: Button = UiTheme.button("關閉", queue_free)
	box.add_child(ok)


## Applies at once; saves now, or (a slider step) after SAVE_DELAY_S / on release.
func _changed(save_now: bool = true) -> void:
	if apply.is_valid():
		apply.call(settings)
	dirty = true
	if save_now:
		flush()
	elif _save_timer != null and _save_timer.is_inside_tree():
		_save_timer.start(SAVE_DELAY_S)


## Writes a pending change to audio.cfg (no-op when nothing changed).
func flush() -> void:
	if not dirty:
		return
	dirty = false
	if _save_timer != null:
		_save_timer.stop()
	settings.save()


func _exit_tree() -> void:
	flush()
