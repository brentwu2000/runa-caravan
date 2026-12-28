class_name OnboardingWindow
extends Window
## The new-player guide's card (M13) in its own small OS window, like the journal: it
## never blocks the strip, the panel or the idle loop. Shows OnboardingModel's title and
## body (plain-text Labels); "下一步" on the welcome step ("保持自動配點" on step 4 while
## automatic allocation is on), "跳過引導" always. Closing
## the window skips too (the menu's "新手引導" brings it back); "略過此步" on steps 2-5.

signal next_pressed
signal skip_pressed
signal skip_step_pressed

const SIZE: Vector2i = Vector2i(360, 210)

var title_label: Label
var body_label: Label
var next_button: Button
var skip_button: Button
var skip_step_button: Button


func setup(ui_scale: float) -> void:
	title = "新手引導"
	UiTheme.apply(self)
	content_scale_factor = ui_scale
	size = Vector2i(roundi(SIZE.x * ui_scale), roundi(SIZE.y * ui_scale))
	always_on_top = true
	transient = false
	wrap_controls = false
	# shown without activation (Onboarding hands the focus back), still clickable
	unfocusable = false
	close_requested.connect(func() -> void: skip_pressed.emit())
	# a card on screen is not activity: only the pointer over it or its focus asks for the
	# full frame rate (WindowTracker)
	set_meta(WindowTracker.PASSIVE_META, true)
	mouse_entered.connect(func() -> void: set_meta(WindowTracker.HOVER_META, true))
	mouse_exited.connect(func() -> void: set_meta(WindowTracker.HOVER_META, false))
	var bg: PanelContainer = PanelContainer.new()
	bg.add_theme_stylebox_override("panel", UiTheme.frame_box(6))
	bg.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(bg)
	var box: VBoxContainer = VBoxContainer.new()
	box.add_theme_constant_override("separation", 6)
	bg.add_child(box)
	title_label = UiTheme.label("", 15, UiTheme.ACCENT)
	box.add_child(title_label)
	body_label = UiTheme.label("", 13)
	body_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	body_label.clip_text = false
	body_label.size_flags_vertical = Control.SIZE_EXPAND_FILL
	box.add_child(body_label)
	var row: HBoxContainer = HBoxContainer.new()
	row.alignment = BoxContainer.ALIGNMENT_END
	box.add_child(row)
	skip_button = UiTheme.button("跳過引導", func() -> void: skip_pressed.emit())
	row.add_child(skip_button)
	skip_step_button = UiTheme.button("略過此步", func() -> void: skip_step_pressed.emit())
	row.add_child(skip_step_button)
	next_button = UiTheme.button("下一步", func() -> void: next_pressed.emit())
	row.add_child(next_button)


func show_step(model: OnboardingModel) -> void:
	title_label.text = model.title()
	body_label.text = model.body()
	next_button.visible = model.step == OnboardingModel.Step.WELCOME or model.can_keep_auto()
	next_button.text = "保持自動配點" if model.step == OnboardingModel.Step.ATTRIBUTES else "下一步"
	skip_step_button.visible = model.step != OnboardingModel.Step.WELCOME


## Saves this window's image (screenshots for docs).
func image() -> Image:
	var img: Image = get_texture().get_image()
	img.convert(Image.FORMAT_RGBA8)
	return img
