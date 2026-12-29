class_name GuildBossTab
extends PanelTab
## Guild boss (GDD 15.3): the guild's shared pool this week (stage, enhanced), today's
## attempts left with the countdowns to the daily and weekly resets (server time), the
## attack button (the server simulates the fight; its script plays on the strip like an
## MVP), today's own attempts, the in-guild damage ranking, other members' attacks as they
## land (WS guild.update "boss" moves the bar at once), the last weekly reward and the
## guild's place on the weekly guild board.

var title_label: Label
## Boss name row (title + stage): hidden with the HP bar when there is no guild, so the
## section heading "公會 Boss" is not repeated over an empty bar.
var head_row: HBoxContainer
var stage_label: Label
var hp_bar: ProgressBar
var hp_label: Label
var total_label: Label
var attempts_label: Label
var reset_label: Label
var attack_btn: Button
var result_label: Label
var ranking_box: VBoxContainer
var mine_box: VBoxContainer
var feed_box: VBoxContainer
var reward_label: Label
var board_label: Label
var _tick: float = 0.0
var _redraw_queued: bool = false
var _attacking: bool = false


func _build() -> void:
	var v: VBoxContainer = VBoxContainer.new()
	add_child(v)
	var top: VBoxContainer = UiTheme.section(v, "公會 Boss")
	var head: HBoxContainer = HBoxContainer.new()
	head_row = head
	top.add_child(head)
	title_label = UiTheme.label("", 18, UiTheme.ACCENT)
	title_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	title_label.clip_text = true
	head.add_child(title_label)
	stage_label = UiTheme.label("", 15)
	head.add_child(stage_label)
	hp_bar = ProgressBar.new()
	hp_bar.custom_minimum_size = Vector2(0, 26)
	hp_bar.min_value = 0.0
	hp_bar.max_value = 1.0
	hp_bar.step = 0.0
	hp_bar.show_percentage = false
	hp_bar.add_theme_stylebox_override("fill", UiTheme.bar_fill(Color("d0453a")))
	top.add_child(hp_bar)
	hp_label = UiTheme.label("", 13)
	hp_label.set_anchors_preset(Control.PRESET_FULL_RECT)
	hp_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	hp_label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	hp_bar.add_child(hp_label)
	var row: HBoxContainer = HBoxContainer.new()
	top.add_child(row)
	total_label = UiTheme.label("", 13, UiTheme.TEXT_DIM)
	total_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(total_label)
	attempts_label = UiTheme.label("", 15)
	row.add_child(attempts_label)
	attack_btn = UiTheme.button("挑戰公會 Boss！", func() -> void: attack())
	attack_btn.custom_minimum_size = Vector2(170, 40)
	row.add_child(attack_btn)
	reset_label = UiTheme.label("", 13, UiTheme.TEXT_DIM)
	top.add_child(reset_label)
	result_label = UiTheme.label("", 14, UiTheme.OK_COLOR)
	result_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	top.add_child(result_label)

	var h: HBoxContainer = HBoxContainer.new()
	h.size_flags_vertical = Control.SIZE_EXPAND_FILL
	v.add_child(h)
	v.size_flags_vertical = Control.SIZE_EXPAND_FILL
	ranking_box = UiTheme.section(h, "本週公會內傷害排名")
	ranking_box.get_parent().set("size_flags_horizontal", Control.SIZE_EXPAND_FILL)
	var right: VBoxContainer = VBoxContainer.new()
	right.custom_minimum_size = Vector2(520, 0)
	h.add_child(right)
	mine_box = UiTheme.section(right, "我今天的挑戰")
	feed_box = UiTheme.section(right, "成員動態")
	var rw: VBoxContainer = UiTheme.section(right, "週結算與排行")
	reward_label = UiTheme.label("", 13)
	reward_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	rw.add_child(reward_label)
	board_label = UiTheme.label("", 13)
	board_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	rw.add_child(board_label)
	right.add_child(UiTheme.button("重新整理", func() -> void: reload()))
	if panel.online != null:
		panel.online.guild.changed.connect(_queue_redraw)
	visibility_changed.connect(func() -> void:
		if is_visible_in_tree():
			reload())


func reload() -> void:
	if panel.online == null:
		return
	var gm: GuildModel = panel.online.guild
	if not gm.loaded:
		var m: ApiResponse = await panel.online.refresh_guild()
		if not m.is_ok():
			panel.report(m, "")
			return
	if not gm.in_guild():
		refresh()
		return
	var r: ApiResponse = await panel.online.refresh_guild_boss()
	if r != null and not r.is_ok():
		panel.report(r, "")
	await panel.online.guild_boss_board()
	refresh()


func attack() -> ApiResponse:
	if panel.online == null or not panel.online.guild.in_guild() or _attacking:
		return null
	_attacking = true
	attack_btn.disabled = true
	var r: ApiResponse = await panel.online.attack_guild_boss()
	_attacking = false
	panel.report(r, GuildModel.attack_text(r.body()) if r.is_ok() else "")
	refresh()
	return r


func _server_ms() -> int:
	return panel.online.server_ms() if panel.online != null else 0


func _queue_redraw() -> void:
	if _redraw_queued:
		return
	_redraw_queued = true
	refresh.call_deferred()


func refresh() -> void:
	_redraw_queued = false
	if hp_bar == null:
		return
	var boss_id: String = Js.s(panel.names.record("ui", "guild"), "bossMonsterId") if panel.names != null else ""
	var boss_name: String = panel.names.name_of("monsters", boss_id) if panel.names != null else ""
	var in_guild: bool = panel.online != null and panel.online.guild.in_guild()
	head_row.visible = in_guild
	hp_bar.visible = in_guild
	if not in_guild:
		title_label.text = "公會 Boss"
		stage_label.text = ""
		hp_bar.value = 0.0
		hp_label.text = ""
		total_label.text = "尚未連線。" if panel.online == null else "加入公會後，每天可挑戰 3 次公會 Boss。"
		attempts_label.text = ""
		attack_btn.disabled = true
		reset_label.text = ""
		result_label.text = ""
		for b: VBoxContainer in [ranking_box, mine_box, feed_box]:
			_fill(b, [], "")
		reward_label.text = ""
		board_label.text = ""
		return
	var gm: GuildModel = panel.online.guild
	var st: Dictionary = gm.boss
	if st.is_empty():
		title_label.text = "公會 Boss：%s" % boss_name
		total_label.text = "載入中…"
		attack_btn.disabled = true
		return
	var view: Dictionary = GuildModel.pool_view(Js.dict(st, "pool"))
	title_label.text = "公會 Boss：%s" % _boss_name(boss_name)
	stage_label.text = Js.s(view, "stage")
	stage_label.add_theme_color_override("font_color", UiTheme.ERROR_COLOR if Js.b(view, "enhanced") else UiTheme.TEXT)
	hp_bar.value = Js.f(view, "pct")
	hp_label.text = Js.s(view, "hp")
	total_label.text = "%s（每次挑戰由伺服器模擬 60 秒，傷害扣在全公會共同血量上）" % Js.s(view, "total")
	var left: int = Js.i(st, "attemptsLeft")
	attempts_label.text = "今日剩餘 %d / %d 次" % [left, Js.i(st, "attemptsPerDay")]
	attack_btn.disabled = left <= 0 or _attacking
	attack_btn.tooltip_text = "今天的次數用完了" if left <= 0 else "伺服器模擬 60 秒戰鬥，演出在工作列播放"
	_update_countdowns()
	result_label.text = GuildModel.attack_text(gm.last_attack) if not gm.last_attack.is_empty() else ""

	var ranks: Array[String] = []
	for r: Dictionary in Js.dicts(Js.arr(st, "ranking")):
		var me: String = "（我）" if Js.s(r, "accountId") == gm.my_account_id else ""
		ranks.append("%d. %s%s　%s（%d 次）" % [Js.i(r, "rank"), Js.s(r, "displayName"), me, GuildModel.num(Js.i(r, "damage")), Js.i(r, "attempts")])
	_fill(ranking_box, ranks, "本週還沒有人挑戰。")
	var mine: Array[String] = []
	var n: int = 0
	for a: Dictionary in Js.dicts(Js.arr(st, "myAttempts")):
		n += 1
		mine.append("第 %d 次：%s 傷害（%.0f 秒）%s%s" % [n, GuildModel.num(Js.i(a, "damage")), Js.f(a, "seconds"), "　強化版" if Js.i(a, "stage") > 0 else "", "　擊倒！" if Js.b(a, "defeated") else ""])
	_fill(mine_box, mine, "今天還沒有挑戰。")
	_fill(feed_box, gm.boss_feed, "其他成員挑戰時會即時顯示在這裡。")
	var rw: String = GuildModel.reward_text(Js.dict(st, "lastReward"), panel.names)
	reward_label.text = "上次週結算獎勵：" + (rw if not rw.is_empty() else "尚無（每週一 0 點依擊倒次數 × 個人傷害比例發放魂晶、符文、公會幣）")
	board_label.text = _board_text(gm.board)


func _boss_name(fallback: String) -> String:
	for e: Dictionary in Js.dicts(Js.arr(panel.online.guild.last_attack, "script")):
		if Js.s(e, "kind") == "spawn":
			return panel.names.name_of("monsters", Js.s(e, "monsterId"))
	return fallback


func _board_text(b: Dictionary) -> String:
	if b.is_empty():
		return ""
	var mine: Dictionary = Js.dict(b, "mine")
	var lines: Array[String] = ["全服公會週榜（%s）：%s" % [GuildModel.week_text(Js.s(b, "week")), "本公會第 %d 名（%s）" % [Js.i(mine, "rank"), GuildModel.num(Js.i(mine, "damage"))] if not mine.is_empty() else "本公會未上榜"]]
	var shown: int = 0
	for e: Dictionary in Js.dicts(Js.arr(b, "entries")):
		if shown >= 3:
			break
		shown += 1
		lines.append("%d. %s　%s" % [Js.i(e, "rank"), Js.s(e, "name"), GuildModel.num(Js.i(e, "damage"))])
	return "\n".join(lines)


func _update_countdowns() -> void:
	var st: Dictionary = panel.online.guild.boss if panel.online != null else {}
	if st.is_empty():
		reset_label.text = ""
		return
	var now: int = _server_ms()
	reset_label.text = "次數重置（台灣時間 0 點）：%s　本週結算（週一 0 點）：%s" % [
		GuildModel.duration((Js.i(st, "dayResetsAt") - now) / 1000.0),
		GuildModel.duration((Js.i(st, "weekResetsAt") - now) / 1000.0)]


func _fill(box: VBoxContainer, lines: Array[String], empty_text: String) -> void:
	while box.get_child_count() > 1:
		var c: Node = box.get_child(1)
		box.remove_child(c)
		c.queue_free()
	if lines.is_empty() and not empty_text.is_empty():
		box.add_child(UiTheme.label(empty_text, 13, UiTheme.TEXT_DIM))
	for t: String in lines:
		var l: Label = UiTheme.label(t, 13)
		l.clip_text = true
		box.add_child(l)


func _process(delta: float) -> void:
	_tick += delta
	if _tick < 0.5 or not is_visible_in_tree() or panel.online == null:
		return
	_tick = 0.0
	var st: Dictionary = panel.online.guild.boss
	if st.is_empty():
		return
	_update_countdowns()
	# a reset passed: the server has new attempts / a new week
	if _server_ms() >= Js.i(st, "dayResetsAt") + 2000:
		panel.online.guild.boss = {}
		reload()
