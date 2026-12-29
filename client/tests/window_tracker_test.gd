extends GdUnitTestSuite
## WindowTracker: a popup menu nested under a MenuButton counts as an open window and wears
## the pixel UI theme.


func test_nested_popup_counts_as_open() -> void:
	var host: Control = auto_free(Control.new())
	var t: WindowTracker = WindowTracker.new()
	t.watch(get_tree(), host)
	add_child(host)
	var mb: MenuButton = MenuButton.new()
	host.add_child(mb)
	var p: PopupMenu = mb.get_popup()
	p.add_item("x")
	assert_bool(t.windows.has(p)).is_true()
	# popups get the pixel theme and the Nearest filter
	assert_object(p.theme).is_same(UiTheme.get_theme())
	assert_int(p.canvas_item_default_texture_filter).is_equal(Viewport.DEFAULT_CANVAS_ITEM_TEXTURE_FILTER_NEAREST)
	assert_bool(t.has_open()).is_false()
	p.popup(Rect2i(0, 0, 50, 30))
	assert_bool(t.has_open()).is_true()
	p.hide()
	assert_bool(t.has_open()).is_false()
	# a window added later, anywhere in the tree, is picked up too
	var w: Window = Window.new()
	w.visible = false
	add_child(w)
	assert_bool(t.windows.has(w)).is_true()
	var n: int = t.windows.size()
	w.free()
	assert_int(t.windows.size()).is_equal(n - 1)


func test_passive_card_counts_only_when_hovered_or_focused() -> void:
	var host: Control = auto_free(Control.new())
	var t: WindowTracker = WindowTracker.new()
	t.watch(get_tree(), host)
	add_child(host)
	var card: Window = Window.new()
	card.set_meta(WindowTracker.PASSIVE_META, true)
	card.unfocusable = true
	host.add_child(card)
	card.show()
	assert_bool(t.has_open()).is_false()
	card.set_meta(WindowTracker.HOVER_META, true)
	assert_bool(t.has_open()).is_true()
	card.set_meta(WindowTracker.HOVER_META, false)
	assert_bool(t.has_open()).is_false()
	card.free()


## The offline journal pops up on its own at launch: left unread it does not hold the strip
## at the full frame rate; the pointer over it does.
func test_journal_is_passive_until_hovered() -> void:
	var host: Control = auto_free(Control.new())
	var t: WindowTracker = WindowTracker.new()
	t.watch(get_tree(), host)
	add_child(host)
	var j: JournalWindow = JournalWindow.new()
	j.visible = false
	host.add_child(j)
	j.show_summary({}, ClientData.new(), 1.0)
	j.unfocusable = true  # headless: no OS focus to hand around
	j.show()
	assert_bool(j.get_meta(WindowTracker.PASSIVE_META, false)).is_true()
	assert_bool(t.has_open()).is_false()
	j.mouse_entered.emit()
	assert_bool(t.has_open()).is_true()
	j.mouse_exited.emit()
	assert_bool(t.has_open()).is_false()
	j.free()


## Menus, dialogs and the panel answer input: they stay active whenever they show.
func test_dialog_is_not_passive() -> void:
	var host: Control = auto_free(Control.new())
	var t: WindowTracker = WindowTracker.new()
	t.watch(get_tree(), host)
	add_child(host)
	var d: ConfirmationDialog = ConfirmationDialog.new()
	host.add_child(d)
	d.popup_centered()
	assert_bool(WindowTracker.is_idle_passive(d)).is_false()
	assert_bool(t.has_open()).is_true()
	d.free()


## Focus the OS hands over on its own (launch, show) is not use: a passive window counts
## through its focus only after a key or button press in it, and forgets it on focus loss.
func test_passive_focus_counts_only_after_input() -> void:
	var w: Window = auto_free(Window.new())
	WindowTracker.make_passive(w)
	assert_bool(w.get_meta(WindowTracker.INPUT_META, false)).is_false()
	var move: InputEventMouseMotion = InputEventMouseMotion.new()
	w.window_input.emit(move)
	assert_bool(w.get_meta(WindowTracker.INPUT_META, false)).is_false()
	var key: InputEventKey = InputEventKey.new()
	key.keycode = KEY_ENTER
	key.pressed = true
	w.window_input.emit(key)
	assert_bool(w.get_meta(WindowTracker.INPUT_META, false)).is_true()
	w.focus_exited.emit()
	assert_bool(w.get_meta(WindowTracker.INPUT_META, false)).is_false()
	# without the focus a past press does not count
	w.set_meta(WindowTracker.INPUT_META, true)
	assert_bool(WindowTracker.is_idle_passive(w)).is_true()


## N1 (playtest 2026-12-29): the journal pops up unasked in the middle of the screen; a click
## meant for another program must not close it. "收下" answers only after ARM_MS, and a mouse
## press only after the pointer rested over the journal for DWELL_MS.
func test_journal_ignores_a_stray_click() -> void:
	var j: JournalWindow = JournalWindow.new()
	j.visible = false
	add_child(j)
	j.show_summary({}, ClientData.new(), 1.0)
	j.unfocusable = true
	j.show()
	var t0: int = Time.get_ticks_msec()
	var click: InputEventMouseButton = InputEventMouseButton.new()
	click.button_index = MOUSE_BUTTON_LEFT
	click.pressed = true
	j.window_input.emit(click)
	# right after it appeared: ignored
	assert_bool(j.accepts_press(t0 + 100)).is_false()
	# armed, but the pointer only just arrived (a click on the way to another program)
	var armed: int = t0 + JournalWindow.ARM_MS + 10
	j.pointer_entered(armed - 50)
	assert_bool(j.accepts_press(armed)).is_false()
	# a press of the real button now leaves the journal open
	j.ok_button.pressed.emit()
	await await_idle_frame()
	assert_bool(is_instance_valid(j)).is_true()
	# the pointer rested over it: a deliberate click closes it
	assert_bool(j.accepts_press(armed - 50 + JournalWindow.DWELL_MS)).is_true()
	j.mouse_exited.emit()
	assert_bool(j.accepts_press(armed + JournalWindow.DWELL_MS)).is_false()
	# a key press (Enter on the focused button) needs only the arm time
	var key: InputEventKey = InputEventKey.new()
	key.keycode = KEY_ENTER
	key.pressed = true
	j.window_input.emit(key)
	assert_bool(j.accepts_press(Time.get_ticks_msec() + JournalWindow.ARM_MS)).is_true()
	j.free()


## The panel holds the full frame rate while the player is at it (focus or pointer over it),
## not while it is left open behind another program; its dialogs still count on their own.
func test_panel_counts_only_with_focus_or_pointer() -> void:
	var host: Control = auto_free(Control.new())
	var t: WindowTracker = WindowTracker.new()
	t.watch(get_tree(), host)
	add_child(host)
	var p: Window = Window.new()
	WindowTracker.make_focus_gated(p)
	p.unfocusable = true  # headless: no OS focus
	host.add_child(p)
	p.show()
	assert_bool(t.has_open()).is_false()
	p.mouse_entered.emit()
	assert_bool(t.has_open()).is_true()
	p.mouse_exited.emit()
	assert_bool(t.has_open()).is_false()
	var d: ConfirmationDialog = ConfirmationDialog.new()
	p.add_child(d)
	d.popup_centered()
	assert_bool(t.has_open()).is_true()
	d.hide()
	# (headless hands the focus back to the panel when its dialog closes)
	assert_bool(t.has_open()).is_equal(p.has_focus())
	p.free()
