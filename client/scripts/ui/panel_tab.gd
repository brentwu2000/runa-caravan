class_name PanelTab
extends MarginContainer
## Base of one management-panel page. Pages draw only from panel.model and send every
## change through panel.actions; refresh() redraws from the model (also how a failed
## action reverts the page).

var panel: PanelWindow
## Shared "are you sure?" dialog (ask_confirm), created on first use.
var _ask_dialog: ConfirmationDialog = null
var _ask_run: Callable = Callable()


func setup(p: PanelWindow) -> void:
	panel = p
	for side: String in ["left", "right", "top", "bottom"]:
		add_theme_constant_override("margin_" + side, 4)
	_build()


func _build() -> void:
	pass


func refresh() -> void:
	pass


## Toggle buttons for the three party members; pressing one selects it panel-wide.
func member_bar() -> HBoxContainer:
	var bar: HBoxContainer = HBoxContainer.new()
	bar.name = "MemberBar"
	return bar


func fill_member_bar(bar: HBoxContainer) -> void:
	for c: Node in bar.get_children():
		bar.remove_child(c)
		c.queue_free()
	for m: Dictionary in panel.model.party:
		var id: String = Js.s(m, "id")
		var b: Button = Button.new()
		b.toggle_mode = true
		b.button_pressed = id == panel.selected_member
		var cls: String = Js.s(m, "classId")
		b.icon = panel.art.frame("class/" + cls, 0)
		b.expand_icon = false
		b.text = member_button_text(m, panel.names)
		if Js.s(panel.names.record("classes", cls), "tier") == "advanced":
			b.tooltip_text = "進階職業（%s 晉升）" % panel.names.name_of("classes", Js.s(panel.names.record("classes", cls), "parentId"))
		b.pressed.connect(func() -> void: panel.select_member(id))
		bar.add_child(b)


## "血怒戰士 Lv 52", with "（可晉升）" / "（可轉職）" while the server lists a class the member
## can change into now (/me `promotable`).
static func member_button_text(m: Dictionary, names: ClientData) -> String:
	var cls: String = Js.s(m, "classId")
	var text: String = "%s Lv %d" % [names.name_of("classes", cls), Js.i(m, "level")]
	var can: Array[String] = Js.strings(Js.arr(m, "promotable"))
	if not can.is_empty():
		text += "（可晉升）" if PanelModel.is_promotion(cls, can[0], names) else "（可轉職）"
	return text


func selected() -> Dictionary:
	return panel.model.member(panel.selected_member)


## OptionButton over (value, label) pairs; `on_change` gets the chosen value.
static func option(values: Array[String], labels: Array[String], current: String, on_change: Callable) -> OptionButton:
	var o: OptionButton = OptionButton.new()
	for i: int in values.size():
		o.add_item(labels[i], i)
		o.set_item_metadata(i, values[i])
		if values[i] == current:
			o.select(i)
	o.item_selected.connect(func(idx: int) -> void:
		var v: String = o.get_item_metadata(idx)
		on_change.call(v))
	return o


static func clear(node: Node) -> void:
	for c: Node in node.get_children():
		node.remove_child(c)
		c.queue_free()


## Shows `text` with 確定 / 取消; `run` is called only on 確定 (paid or irreversible actions).
func ask_confirm(text: String, run: Callable) -> void:
	if _ask_dialog == null:
		_ask_dialog = ConfirmationDialog.new()
		UiTheme.apply(_ask_dialog)
		_ask_dialog.title = "確認"
		_ask_dialog.ok_button_text = "確定"
		_ask_dialog.cancel_button_text = "取消"
		_ask_dialog.confirmed.connect(func() -> void:
			var c: Callable = _ask_run
			_ask_run = Callable()
			if c.is_valid():
				c.call())
		add_child(_ask_dialog)
	_ask_run = run
	_ask_dialog.dialog_text = text
	UiTheme.popup_dialog(_ask_dialog, Vector2i(480, 180))


## The dialog of ask_confirm while it is open (tests and acceptance runs press it).
func pending_confirm_text() -> String:
	return _ask_dialog.dialog_text if _ask_dialog != null and _ask_dialog.visible else ""


## Presses 確定 on the open dialog (tests / acceptance runs).
func accept_confirm() -> void:
	if _ask_dialog != null and _ask_dialog.visible:
		_ask_dialog.hide()
		_ask_dialog.confirmed.emit()
