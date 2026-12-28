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
