class_name RuneChip
extends PanelContainer
## A draggable owned rune (drag it onto a RuneSlot of a learned active skill).

var rune_id: String = ""


func setup(id: String, text: String, tooltip: String) -> void:
	rune_id = id
	add_theme_stylebox_override("panel", UiTheme.box(UiTheme.BUTTON, UiTheme.FRAME, 2, 4))
	tooltip_text = tooltip
	mouse_default_cursor_shape = Control.CURSOR_DRAG
	var l: Label = UiTheme.label(text, 13)
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(l)


func _get_drag_data(_at: Vector2) -> Variant:
	var preview: Label = UiTheme.label("◆ " + tooltip_text.get_slice("\n", 0), 13, UiTheme.ACCENT)
	set_drag_preview(preview)
	return {"rune": rune_id}
