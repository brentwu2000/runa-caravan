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
