extends GdUnitTestSuite
## "視窗置頂" (2026-12-31): off by default, saved in window.cfg, applied live to the game
## windows (not to popups or transient dialogs), offered in the settings window.

const CFG: String = "user://window-test.cfg"
const AUDIO_CFG: String = "user://audio-window-test.cfg"


func after_test() -> void:
	DirAccess.remove_absolute(ProjectSettings.globalize_path(CFG))
	DirAccess.remove_absolute(ProjectSettings.globalize_path(AUDIO_CFG))
	WindowSettings.on_top = false


func test_default_is_off() -> void:
	assert_bool(ProjectSettings.get_setting("display/window/size/always_on_top", false)).is_false()
	var s: WindowSettings = WindowSettings.load_from(CFG)
	assert_bool(s.always_on_top).is_false()
	assert_bool(WindowSettings.on_top).is_false()
	assert_str(WindowSettings.DEFAULT_PATH).is_equal("user://window.cfg")


func test_toggle_persists() -> void:
	var s: WindowSettings = WindowSettings.load_from(CFG)
	s.always_on_top = true
	assert_int(s.save()).is_equal(OK)
	assert_bool(WindowSettings.load_from(CFG).always_on_top).is_true()
	s.always_on_top = false
	s.save()
	assert_bool(WindowSettings.load_from(CFG).always_on_top).is_false()


func test_apply_reaches_every_game_window_but_not_popups() -> void:
	var host: Window = auto_free(Window.new())
	add_child(host)
	var panel: Window = Window.new()
	panel.transient = false
	host.add_child(panel)
	var nested: Node = Node.new()
	host.add_child(nested)
	var journal: Window = Window.new()
	journal.transient = false
	nested.add_child(journal)
	var menu: PopupMenu = PopupMenu.new()
	host.add_child(menu)
	var dialog: AcceptDialog = AcceptDialog.new()
	panel.add_child(dialog)
	var set: Array[Window] = WindowSettings.apply_to(host, true)
	assert_bool(WindowSettings.on_top).is_true()
	assert_int(set.size()).is_equal(3)
	for w: Window in [host, panel, journal]:
		assert_bool(w.always_on_top).is_true()
	assert_bool(menu.always_on_top).is_false()
	assert_bool(dialog.always_on_top).is_false()
	WindowSettings.apply_to(host, false)
	for w: Window in [host, panel, journal]:
		assert_bool(w.always_on_top).is_false()
	assert_bool(WindowSettings.on_top).is_false()


func test_settings_window_toggle_saves_and_applies() -> void:
	var win: WindowSettings = WindowSettings.load_from(CFG)
	var applied: Array[bool] = []
	var w: AudioSettingsWindow = AudioSettingsWindow.new()
	w.setup(AudioSettings.load_from(AUDIO_CFG), 1.0, Callable(), win, func(x: WindowSettings) -> void: applied.append(x.always_on_top))
	add_child(w)
	# built while the flag is off: the settings window itself is not on top
	assert_bool(w.always_on_top).is_false()
	assert_object(w.on_top_box).is_not_null()
	assert_bool(w.on_top_box.button_pressed).is_false()
	w.on_top_box.button_pressed = true
	assert_array(applied).is_equal([true])
	assert_bool(WindowSettings.load_from(CFG).always_on_top).is_true()
	w.on_top_box.button_pressed = false
	assert_array(applied).is_equal([true, false])
	assert_bool(WindowSettings.load_from(CFG).always_on_top).is_false()
	w.free()


func test_windows_built_later_follow_the_flag() -> void:
	WindowSettings.on_top = true
	var w: AudioSettingsWindow = AudioSettingsWindow.new()
	w.setup(AudioSettings.load_from(AUDIO_CFG), 1.0)
	assert_bool(w.always_on_top).is_true()
	# without a WindowSettings the window has no 視窗 section (older callers)
	assert_object(w.on_top_box).is_null()
	w.free()
