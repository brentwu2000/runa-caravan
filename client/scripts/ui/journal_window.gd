class_name JournalWindow
extends Window
## Offline "旅團日誌" (GDD 11.3) in its own OS window.


## `party`: the party after the settlement (per-member level lines), may be empty.
## `bag`: {count, capacity, destroyed} after the settlement (the full-bag line), may be empty.
## `notices`: texts of the notices that came with the resume (GET /me), may be empty.
func show_summary(summary: Dictionary, names: ClientData, ui_scale: float, party: Array[Dictionary] = [], bag: Dictionary = {}, notices: Array[String] = []) -> void:
	title = "旅團日誌"
	UiTheme.apply(self)
	content_scale_factor = ui_scale
	size = Vector2i(roundi(440 * ui_scale), roundi(280 * ui_scale))
	always_on_top = true
	transient = false
	wrap_controls = false
	close_requested.connect(queue_free)
	# it pops up on its own at launch and can sit there unread: only the pointer over it or
	# its focus asks for the full frame rate (WindowTracker)
	WindowTracker.make_passive(self)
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
	var head: Label = Label.new()
	head.text = "旅團日誌 — 你不在的時候"
	head.add_theme_font_size_override("font_size", 16)
	box.add_child(head)
	var text: RichTextLabel = RichTextLabel.new()
	text.fit_content = false
	text.size_flags_vertical = Control.SIZE_EXPAND_FILL
	text.text = "\n".join(JournalFormat.lines(summary, names, party, bag) + JournalFormat.notice_lines(notices))
	box.add_child(text)
	var ok: Button = Button.new()
	ok.text = "收下"
	ok.pressed.connect(queue_free)
	box.add_child(ok)
