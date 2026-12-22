class_name RuneSlot
extends PanelContainer
## One rune socket of a skill: accepts a dropped RuneChip; right-click clears it.
## show_pending() is the optimistic look while the request is in flight; the page redraw
## after the response replaces it (or reverts it on failure).

signal rune_dropped(skill_id: String, index: int, rune_id: String)
signal clear_requested(skill_id: String, index: int)

var skill_id: String = ""
var index: int = 0
var rune_id: String = ""
var enabled: bool = true
var _label: Label


func setup(skill: String, slot_index: int, current: String, text: String, can_use: bool) -> void:
	skill_id = skill
	index = slot_index
	rune_id = current
	enabled = can_use
	custom_minimum_size = Vector2(92, 26)
	_label = UiTheme.label(text, 12, UiTheme.TEXT if not current.is_empty() else UiTheme.TEXT_DIM)
	_label.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_label.clip_text = true
	add_child(_label)
	_style(UiTheme.FRAME if not current.is_empty() else UiTheme.FRAME_DIM)
	tooltip_text = "拖曳符文到這裡；右鍵移除" if can_use else "先學會技能才能插符文"


func show_pending(text: String) -> void:
	_label.text = text
	_label.add_theme_color_override("font_color", UiTheme.ACCENT)
	_style(UiTheme.ACCENT)


func _style(border: Color) -> void:
	add_theme_stylebox_override("panel", UiTheme.box(UiTheme.PANEL_DARK if enabled else Color(0.12, 0.11, 0.15), border, 2, 3))


func _can_drop_data(_at: Vector2, data: Variant) -> bool:
	if not enabled or not data is Dictionary:
		return false
	var d: Dictionary = data
	return d.has("rune")


func _drop_data(_at: Vector2, data: Variant) -> void:
	var d: Dictionary = data
	rune_dropped.emit(skill_id, index, Js.s(d, "rune"))


func _gui_input(event: InputEvent) -> void:
	var mb: InputEventMouseButton = event as InputEventMouseButton
	if mb != null and mb.pressed and mb.button_index == MOUSE_BUTTON_RIGHT and not rune_id.is_empty():
		clear_requested.emit(skill_id, index)
