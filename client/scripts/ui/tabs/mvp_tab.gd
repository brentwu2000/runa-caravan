class_name MvpTab
extends PanelTab
## MVP (GDD 6.5): open windows with a countdown from server time, the manual challenge
## button, the own attempt (manual or auto-go) with its drops, first-kill / top-damage
## announcements and the next scheduled spawns. The fight is the server's; its script
## plays on the strip.

var events_box: VBoxContainer
var news_box: VBoxContainer
var next_box: VBoxContainer
var auto_label: Label
var _countdowns: Array[Dictionary] = []
var _tick: float = 0.0


func _build() -> void:
	var h: HBoxContainer = HBoxContainer.new()
	add_child(h)
	var left: VBoxContainer = UiTheme.section(h, "開放中的 MVP")
	left.get_parent().set("size_flags_horizontal", Control.SIZE_EXPAND_FILL)
	left.size_flags_vertical = Control.SIZE_EXPAND_FILL
	var scroll: ScrollContainer = ScrollContainer.new()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	left.add_child(scroll)
	events_box = VBoxContainer.new()
	events_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(events_box)

	var right: VBoxContainer = VBoxContainer.new()
	right.custom_minimum_size = Vector2(440, 0)
	h.add_child(right)
	var auto: VBoxContainer = UiTheme.section(right, "自動前往")
	auto_label = UiTheme.label("", 13)
	auto_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	auto.add_child(auto_label)
	news_box = UiTheme.section(right, "公告")
	next_box = UiTheme.section(right, "下次出現")
	right.add_child(UiTheme.button("重新整理 MVP", func() -> void: reload()))
	if panel.online != null:
		panel.online.mvp.changed.connect(refresh)
	visibility_changed.connect(func() -> void:
		if is_visible_in_tree():
			reload())


func reload() -> void:
	if panel.online == null:
		return
	var r: ApiResponse = await panel.online.refresh_mvp()
	if not r.is_ok():
		panel.report(r, "")
	refresh()


func _server_ms() -> int:
	return panel.online.server_ms() if panel.online != null else 0


func refresh() -> void:
	if events_box == null:
		return
	clear(events_box)
	_countdowns.clear()
	auto_label.text = "MVP 出現時自動前往：%s（在「地圖」頁切換）。打開時伺服器會替你報名，結果與演出會自動送到這裡與工作列。" % ("開啟" if panel.model.mvp_auto_go else "關閉")
	if panel.online == null:
		events_box.add_child(UiTheme.label("尚未連線。", 13, UiTheme.TEXT_DIM))
		return
	var mvp: MvpModel = panel.online.mvp
	var now: int = _server_ms()
	var open: Array[Dictionary] = mvp.ranked_events(now, panel.model.unlocked_maps)
	if open.is_empty():
		var none: Label = UiTheme.label("目前沒有開放中的 MVP。出現時工作列會閃燈並顯示倒數。", 13, UiTheme.TEXT_DIM)
		none.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		events_box.add_child(none)
	for e: Dictionary in open:
		_event_card(e, now)
	_fill(news_box, mvp.announcements, "還沒有公告。")
	_fill(next_box, mvp.next_lines(now), "目前開放中的 MVP 結束後才會排定下一次出現時間。")


func _event_card(e: Dictionary, now: int) -> void:
	var mvp: MvpModel = panel.online.mvp
	var card: PanelContainer = PanelContainer.new()
	card.add_theme_stylebox_override("panel", UiTheme.box(UiTheme.PANEL, UiTheme.ACCENT, 2, 8))
	events_box.add_child(card)
	var v: VBoxContainer = VBoxContainer.new()
	card.add_child(v)
	var top: HBoxContainer = HBoxContainer.new()
	v.add_child(top)
	var icon: TextureRect = TextureRect.new()
	icon.texture = panel.art.frame("monster/" + Js.s(e, "mvpId"), 0)
	icon.stretch_mode = TextureRect.STRETCH_KEEP_CENTERED
	icon.custom_minimum_size = Vector2(56, 56)
	top.add_child(icon)
	var info: VBoxContainer = VBoxContainer.new()
	info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	top.add_child(info)
	info.add_child(UiTheme.label("「%s」出現在「%s」" % [mvp.monster(Js.s(e, "mvpId")), mvp.map_name(Js.s(e, "mapId"))], 16, UiTheme.ACCENT))
	var cd: Label = UiTheme.label("", 14)
	info.add_child(cd)
	_countdowns.append({"label": cd, "event": e})
	_update_countdown(cd, e, now)
	var fk: Dictionary = Js.dict(e, "firstKill")
	info.add_child(UiTheme.label("全服首殺：%s" % ("%s（%.1f 秒）" % [Js.s(fk, "displayName"), Js.f(fk, "seconds")] if not fk.is_empty() else "尚無"), 13, UiTheme.TEXT if not fk.is_empty() else UiTheme.TEXT_DIM))
	var attempt: Dictionary = Js.dict(e, "myAttempt")
	var id: String = Js.s(e, "eventId")
	var btn: Button = UiTheme.button("挑戰！", func() -> void: challenge(id))
	btn.custom_minimum_size = Vector2(110, 40)
	btn.disabled = not Js.b(e, "canChallenge") or not attempt.is_empty()
	var reason: String = mvp.lock_reason(e, panel.model.unlocked_maps)
	btn.tooltip_text = "每次出現限挑戰 1 次；伺服器模擬整場戰鬥（上限 180 秒）" if not btn.disabled else reason
	top.add_child(btn)
	if attempt.is_empty():
		if btn.disabled and not reason.is_empty():
			info.add_child(UiTheme.label("無法挑戰：%s" % reason, 13, UiTheme.ERROR_COLOR))
		return
	var outcome: Dictionary = outcome_of(attempt)
	var killed: bool = Js.b(attempt, "killed")
	v.add_child(UiTheme.label(mvp.result_text(attempt), 14, UiTheme.OK_COLOR if killed else UiTheme.ERROR_COLOR))
	var advice: Label = UiTheme.label(Js.s(outcome, "text"), 13, UiTheme.ACCENT if killed else UiTheme.ERROR_COLOR)
	advice.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	v.add_child(advice)
	var items: Array[Dictionary] = Js.dicts(Js.arr(attempt, "drops"))
	var bonus: Array[Dictionary] = Js.dicts(Js.arr(attempt, "bonusDrops"))
	for it: Dictionary in items:
		v.add_child(UiTheme.label("・" + PanelModel.item_line(it, panel.names), 13))
	for it: Dictionary in bonus:
		v.add_child(UiTheme.label("・%s（額外獎勵）" % PanelModel.item_line(it, panel.names), 13, UiTheme.ACCENT))
	for c: String in Js.strings(Js.arr(attempt, "cards")):
		v.add_child(UiTheme.label("・魂卡：%s" % panel.names.name_of("cards", c), 13, UiTheme.ACCENT))
	if items.is_empty() and bonus.is_empty():
		v.add_child(UiTheme.label("（沒有保留的掉落）", 12, UiTheme.TEXT_DIM))


func challenge(event_id: String) -> ApiResponse:
	var r: ApiResponse = await panel.online.challenge(event_id)
	if r.is_ok():
		# a lost fight is a valid answer but not a success: error colour with the reason
		var outcome: Dictionary = outcome_of(r.body())
		panel.report(r, "")
		panel.show_status(Js.s(outcome, "text"), Js.b(outcome, "ok"))
	else:
		panel.report(r, "")
	refresh()
	return r


## The main scene's outcome for this attempt (knows the demo goal), else computed here.
func outcome_of(attempt: Dictionary) -> Dictionary:
	var known: Dictionary = Js.dict(panel.online.mvp.outcomes, Js.s(attempt, "eventId"))
	if not known.is_empty():
		return known
	return ProgressModel.attempt_outcome(attempt, panel.names, ProgressModel.state_from_panel(panel.model), false)


func _fill(box: VBoxContainer, lines: Array[String], empty_text: String) -> void:
	while box.get_child_count() > 1:
		var c: Node = box.get_child(1)
		box.remove_child(c)
		c.queue_free()
	if lines.is_empty():
		box.add_child(UiTheme.label(empty_text, 13, UiTheme.TEXT_DIM))
	for t: String in lines:
		var l: Label = UiTheme.label(t, 13)
		l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		box.add_child(l)


func _update_countdown(l: Label, e: Dictionary, now: int) -> void:
	l.text = "剩餘挑戰時間 %s" % MvpModel.countdown(e, now)


func _process(delta: float) -> void:
	_tick += delta
	if _tick < 0.5 or _countdowns.is_empty() or not is_visible_in_tree():
		return
	_tick = 0.0
	var now: int = _server_ms()
	var expired: bool = false
	for c: Dictionary in _countdowns:
		var l: Label = c["label"]
		var e: Dictionary = c["event"]
		_update_countdown(l, e, now)
		expired = expired or MvpModel.seconds_left(e, now) <= 0.0
	if expired:
		refresh()
