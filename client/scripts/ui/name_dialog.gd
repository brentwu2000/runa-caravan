class_name NameDialog
extends AcceptDialog
## Rename (GDD 15.1): a name field, the rename hint (free first rename / next allowed
## time) and the server's validation message. PATCH /me/name through PanelActions; the
## panel header shows the new name once the server accepted it.

signal name_changed(display_name: String)

var actions: PanelActions
var names: ClientData
var field: LineEdit
var hint: Label
var error_label: Label
## Server time (ms) for the hint (the panel passes Online.server_ms when connected).
var server_ms: Callable = func() -> int: return roundi(Time.get_unix_time_from_system() * 1000.0)


func setup(panel_actions: PanelActions, client_data: ClientData) -> void:
	actions = panel_actions
	names = client_data
	title = "改名"
	UiTheme.apply(self)
	ok_button_text = "確定改名"
	dialog_hide_on_ok = false
	exclusive = false
	var box: VBoxContainer = VBoxContainer.new()
	box.custom_minimum_size = Vector2(360, 0)
	add_child(box)
	box.add_child(UiTheme.label("顯示名稱會出現在排行榜、聊天、公會與 MVP 公告。", 12, UiTheme.TEXT_DIM))
	field = LineEdit.new()
	var ui: Dictionary = names.record("ui", "displayName") if names != null else {}
	field.max_length = Js.i(ui, "maxLength", ProfileFormat.NAME_MAX_DEFAULT)
	field.placeholder_text = "2–12 字"
	field.text_submitted.connect(func(_t: String) -> void: submit())
	box.add_child(field)
	hint = UiTheme.label("", 12, UiTheme.ACCENT)
	box.add_child(hint)
	error_label = UiTheme.label("", 12, UiTheme.ERROR_COLOR)
	error_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	box.add_child(error_label)
	confirmed.connect(func() -> void: submit())
	refresh()


func refresh() -> void:
	var m: PanelModel = actions.model
	field.text = m.display_name
	var now: int = server_ms.call()
	hint.text = ProfileFormat.rename_hint(m.name_chosen, m.next_name_change_at, now)
	error_label.text = ""


## Validates the length locally, then asks the server. Returns true when renamed.
func submit() -> bool:
	var text: String = field.text.strip_edges()
	var local: String = ProfileFormat.name_input_error(text, names)
	if not local.is_empty():
		error_label.text = local
		return false
	if text == actions.model.display_name:
		error_label.text = "名稱沒有改變"
		return false
	error_label.text = ""
	var r: ApiResponse = await actions.change_name(text)
	if not r.is_ok():
		error_label.text = ProfileFormat.rename_error(r, names)
		return false
	name_changed.emit(actions.model.display_name)
	hide()
	return true
