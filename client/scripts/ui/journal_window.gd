class_name JournalWindow
extends Window
## Offline "旅團日誌" (GDD 11.3) in its own OS window.
##
## It pops up on its own, always on top, in the middle of the screen, while the player may
## be clicking in another program: a click meant for that program used to land on "收下"
## and close the journal before it was read (playtest 2026-12-29 N1). "收下" therefore
## answers only once the journal has been up for ARM_MS (whether or not the pointer entered:
## the journal may open right under it). It holds the GUI focus so Enter / Space work; that
## is the viewport's focus, not the OS window's, and the frame-rate policy still waits for a
## real key or button press (WindowTracker INPUT_META). The title bar's close button always
## works.

## A press this soon after the journal appeared is ignored.
const ARM_MS: int = 1000

## "收下".
var ok_button: Button
var _shown_ms: int = 0


## `party`: the party after the settlement (per-member level lines), may be empty.
## `bag`: {count, capacity, destroyed} after the settlement (the full-bag line), may be empty.
## `notices`: texts of the notices that came with the resume (GET /me), may be empty.
func show_summary(summary: Dictionary, names: ClientData, ui_scale: float, party: Array[Dictionary] = [], bag: Dictionary = {}, notices: Array[String] = []) -> void:
	title = "旅團日誌"
	UiTheme.apply(self)
	content_scale_factor = ui_scale
	size = Vector2i(roundi(440 * ui_scale), roundi(280 * ui_scale))
	always_on_top = WindowSettings.on_top
	transient = false
	wrap_controls = false
	close_requested.connect(queue_free)
	# it pops up on its own at launch and can sit there unread: only the pointer over it or
	# its focus asks for the full frame rate (WindowTracker)
	WindowTracker.make_passive(self)
	_shown_ms = Time.get_ticks_msec()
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
	ok.custom_minimum_size = Vector2(120, 0)
	ok.size_flags_horizontal = Control.SIZE_SHRINK_END
	ok.pressed.connect(func() -> void:
		if accepts_press(Time.get_ticks_msec()):
			queue_free())
	box.add_child(ok)
	ok_button = ok
	# after the caller shows the window (same frame): Enter / Space press "收下"
	ok.grab_focus.call_deferred()


## Whether a press of "收下" at local time `now_ms` closes the journal (see the class note).
func accepts_press(now_ms: int) -> bool:
	return now_ms - _shown_ms >= ARM_MS
