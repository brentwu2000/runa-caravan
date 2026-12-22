class_name ChatTab
extends PanelTab
## Chat (GDD 15.5): world, guild (members only: opens once GuildModel knows a guild) and
## system channels,
## history on open, send over WS `chat.send` (the message shows as "sending" until its
## chat.ack), the server's cooldown (retryAfterSec) and mute, and a report button on other
## players' messages. Filtering, rate and level rules are the server's.

const CHANNEL_IDS: Array[String] = ["world", "guild", "system"]
const CHANNEL_TITLES: Array[String] = ["世界", "公會", "系統"]

var channel: String = "world"
var channel_buttons: Array[Button] = []
var list_box: VBoxContainer
var scroll: ScrollContainer
var input: LineEdit
var send_btn: Button
var note: Label
var guild_note: Label
var _loaded: Dictionary = {}
var _loaded_guild: String = ""
var _tick: float = 0.0
var _redraw_queued: bool = false


func _build() -> void:
	var v: VBoxContainer = VBoxContainer.new()
	add_child(v)
	var bar: HBoxContainer = HBoxContainer.new()
	v.add_child(bar)
	for i: int in CHANNEL_IDS.size():
		var id: String = CHANNEL_IDS[i]
		var b: Button = Button.new()
		b.text = CHANNEL_TITLES[i]
		b.toggle_mode = true
		b.custom_minimum_size = Vector2(90, 0)
		b.pressed.connect(func() -> void: select_channel(id))
		bar.add_child(b)
		channel_buttons.append(b)
	guild_note = UiTheme.label("", 12, UiTheme.TEXT_DIM)
	guild_note.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	bar.add_child(guild_note)
	bar.add_child(UiTheme.button("重新載入", func() -> void: load_history(channel)))

	var frame: PanelContainer = PanelContainer.new()
	frame.add_theme_stylebox_override("panel", UiTheme.box(UiTheme.PANEL_DARK, UiTheme.FRAME_DIM, 2, 6))
	frame.size_flags_vertical = Control.SIZE_EXPAND_FILL
	v.add_child(frame)
	v.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll = ScrollContainer.new()
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	frame.add_child(scroll)
	list_box = VBoxContainer.new()
	list_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	list_box.add_theme_constant_override("separation", 2)
	scroll.add_child(list_box)

	var send: HBoxContainer = HBoxContainer.new()
	v.add_child(send)
	input = LineEdit.new()
	input.placeholder_text = "輸入訊息（最多 200 字，Enter 送出）"
	input.max_length = ChatModel.MAX_LENGTH
	input.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	input.text_submitted.connect(func(_t: String) -> void: send_current())
	send.add_child(input)
	send_btn = UiTheme.button("送出", func() -> void: send_current())
	send_btn.custom_minimum_size = Vector2(90, 0)
	send.add_child(send_btn)
	note = UiTheme.label("", 12, UiTheme.TEXT_DIM)
	v.add_child(note)
	if panel.online != null:
		panel.online.chat.changed.connect(_queue_redraw)
		panel.online.guild.changed.connect(_on_guild_changed)
	visibility_changed.connect(func() -> void:
		if is_visible_in_tree():
			open())


## History for the shown channel the first time it is opened (live messages keep it
## current afterwards).
func open() -> void:
	if panel.online == null or _loaded.has(channel):
		return
	await load_history(channel)


func load_history(ch: String) -> ApiResponse:
	if panel.online == null or (ch == "guild" and not _in_guild()):
		return null
	_loaded[ch] = true
	var r: ApiResponse = await panel.online.load_history(ch)
	if not r.is_ok():
		_loaded.erase(ch)
		panel.report(r, "")
	return r


func _in_guild() -> bool:
	return panel.online != null and panel.online.guild.in_guild()


## Joined / left / another guild: the guild channel's history is loaded again.
func _on_guild_changed() -> void:
	if panel.online == null:
		return
	if panel.online.chat.guild_id != _loaded_guild:
		_loaded.erase("guild")
		_loaded_guild = panel.online.chat.guild_id
	if channel == "guild" and not _in_guild():
		channel = "world"
	_queue_redraw()
	if is_visible_in_tree() and channel == "guild":
		open()


func select_channel(ch: String) -> void:
	channel = ch
	refresh()
	await open()


func send_current() -> void:
	if panel.online == null:
		return
	var text: String = input.text
	var code: String = panel.online.send_chat(channel, text)
	if code.is_empty():
		input.text = ""
	else:
		panel.show_status(ErrorMessages.text(code), false)
	refresh()


func report_message(message_id: String, who: String) -> ApiResponse:
	var r: ApiResponse = await panel.online.report(message_id)
	var already: bool = r.is_ok() and Js.b(r.body(), "alreadyReported")
	panel.report(r, "已經檢舉過這則訊息" if already else "已檢舉 %s 的訊息，感謝回報" % who)
	return r


func _queue_redraw() -> void:
	if _redraw_queued:
		return
	_redraw_queued = true
	refresh.call_deferred()


func refresh() -> void:
	_redraw_queued = false
	if list_box == null:
		return
	for i: int in CHANNEL_IDS.size():
		channel_buttons[i].set_pressed_no_signal(CHANNEL_IDS[i] == channel)
	var guild_btn: Button = channel_buttons[CHANNEL_IDS.find("guild")]
	guild_btn.disabled = not _in_guild()
	guild_btn.tooltip_text = "" if _in_guild() else "加入公會後開放"
	guild_note.text = "" if _in_guild() else "公會頻道：加入公會後開放"
	clear(list_box)
	if panel.online == null:
		list_box.add_child(UiTheme.label("尚未連線。", 13, UiTheme.TEXT_DIM))
		return
	var chat: ChatModel = panel.online.chat
	var msgs: Array[Dictionary] = chat.visible_messages(channel)
	if msgs.is_empty():
		list_box.add_child(UiTheme.label("這個頻道還沒有訊息。", 13, UiTheme.TEXT_DIM))
	for m: Dictionary in msgs:
		list_box.add_child(_message_row(m, chat))
	_update_note()
	_scroll_to_end.call_deferred()


func _message_row(m: Dictionary, chat: ChatModel) -> HBoxContainer:
	var row: HBoxContainer = HBoxContainer.new()
	var system: bool = Js.s(m, "channel") == "system" or Js.s(m, "senderId").is_empty()
	var own: bool = not system and Js.s(m, "senderId") == chat.my_account_id
	var color: Color = UiTheme.ACCENT if system else (UiTheme.TEXT_DIM if Js.b(m, "pending") else (Color("bfe3ff") if own else UiTheme.TEXT))
	var l: Label = UiTheme.label(ChatModel.line(m), 14, color)
	l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	l.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(l)
	if chat.can_report(m):
		var id: String = Js.s(m, "id")
		var who: String = Js.s(m, "senderName")
		var b: Button = UiTheme.button("檢舉", func() -> void: report_message(id, who))
		b.add_theme_font_size_override("font_size", 11)
		b.tooltip_text = "檢舉這則訊息（被 5 位不同玩家檢舉會自動禁言並送審）"
		row.add_child(b)
	return row


func _update_note() -> void:
	if panel.online == null:
		return
	var chat: ChatModel = panel.online.chat
	var o: Online = panel.online
	var parts: Array[String] = []
	var can_type: bool = channel == "world" or (channel == "guild" and _in_guild())
	if channel == "system":
		parts.append("系統頻道只顯示公告（MVP、全服大事）。")
	elif channel == "guild" and not _in_guild():
		parts.append(ErrorMessages.text("GUILD_REQUIRED"))
	if not o.ws_up():
		parts.append("即時連線中斷，正在重新連線…")
		can_type = false
	if chat.is_muted(o.server_ms()):
		var mins: int = ceili((chat.muted_until_ms - o.server_ms()) / 60000.0)
		parts.append("你被禁言中（約 %d 分鐘後解除）。" % mins if mins < 60 * 24 * 365 else "你被永久禁言。")
		can_type = false
	var cd: float = chat.cooldown_left_sec(o.local_ms())
	if cd > 0.0:
		parts.append("發言太快，%d 秒後可再發言。" % ceili(cd))
		can_type = false
	if not chat.last_error.is_empty():
		parts.append("上一則：" + chat.last_error)
	if parts.is_empty():
		parts.append("公會頻道：只有公會成員看得到，每 3 秒 1 則。" if channel == "guild" else "世界頻道：旅團等級 10 以上可發言，每 3 秒 1 則。")
	note.text = "　".join(parts)
	input.editable = channel == "world" or (channel == "guild" and _in_guild())
	send_btn.disabled = not can_type


func _scroll_to_end() -> void:
	if scroll != null:
		scroll.scroll_vertical = roundi(scroll.get_v_scroll_bar().max_value)


func _process(delta: float) -> void:
	_tick += delta
	if _tick < 0.5 or not is_visible_in_tree():
		return
	_tick = 0.0
	_update_note()
