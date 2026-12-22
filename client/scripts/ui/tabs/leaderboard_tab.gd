class_name LeaderboardTab
extends PanelTab
## Leaderboards (GDD 15.2): level, soul cards and one weekly MVP fastest-kill board per
## MVP (with a week picker), top 100 and the caller's own rank, own row highlighted.
## The server caches the boards (60 s); this page only shows what GET returns.

var board_pick: OptionButton
var week_pick: OptionButton
var me_label: Label
var rows_box: VBoxContainer
var boards: Array[String] = ["level", "cards"]
var board: String = "level"
var week: String = ""
var current_week: String = ""
## The last LeaderboardResponse shown (tests and the acceptance run read it).
var last_body: Dictionary = {}
var _loaded: bool = false


func _build() -> void:
	var v: VBoxContainer = VBoxContainer.new()
	add_child(v)
	var bar: HBoxContainer = HBoxContainer.new()
	v.add_child(bar)
	bar.add_child(UiTheme.label("排行榜", 14, UiTheme.ACCENT))
	board_pick = OptionButton.new()
	board_pick.custom_minimum_size = Vector2(280, 0)
	board_pick.item_selected.connect(func(i: int) -> void:
		var b: String = board_pick.get_item_metadata(i)
		select_board(b, ""))
	bar.add_child(board_pick)
	bar.add_child(UiTheme.label("週次", 13, UiTheme.TEXT_DIM))
	week_pick = OptionButton.new()
	week_pick.custom_minimum_size = Vector2(150, 0)
	week_pick.item_selected.connect(func(i: int) -> void:
		var w: String = week_pick.get_item_metadata(i)
		select_board(board, w))
	bar.add_child(week_pick)
	bar.add_child(UiTheme.button("重新整理", func() -> void: load_board()))
	me_label = UiTheme.label("", 15, UiTheme.ACCENT)
	v.add_child(me_label)
	var head: HBoxContainer = _row_box("名次", "名稱", "成績", false, true)
	v.add_child(head)
	var scroll: ScrollContainer = ScrollContainer.new()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	v.add_child(scroll)
	v.size_flags_vertical = Control.SIZE_EXPAND_FILL
	rows_box = VBoxContainer.new()
	rows_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	rows_box.add_theme_constant_override("separation", 2)
	scroll.add_child(rows_box)
	_fill_pickers()
	visibility_changed.connect(func() -> void:
		if is_visible_in_tree() and not _loaded:
			open())


## First view: the board list and this week, then the selected board.
func open() -> void:
	if panel.online == null:
		me_label.text = "尚未連線。"
		return
	_loaded = true
	var r: ApiResponse = await panel.online.boards()
	if r.is_ok():
		boards = Js.strings(Js.arr(r.body(), "boards"))
		current_week = Js.s(r.body(), "week")
		_fill_pickers()
	else:
		panel.report(r, "")
	await load_board()


func select_board(b: String, w: String) -> void:
	board = b
	week = w if LeaderboardView.is_weekly(b) else ""
	_fill_pickers()
	await load_board()


func load_board() -> ApiResponse:
	if panel.online == null:
		return null
	var r: ApiResponse = await panel.online.leaderboard(board, week)
	if r.is_ok():
		last_body = r.body()
		refresh()
	else:
		panel.report(r, "")
	return r


func refresh() -> void:
	if rows_box == null:
		return
	clear(rows_box)
	if last_body.is_empty():
		me_label.text = "載入中…" if panel.online != null else "尚未連線。"
		return
	var mine: String = panel.model.account_id
	me_label.text = LeaderboardView.me_text(last_body)
	var rows: Array[Dictionary] = LeaderboardView.rows(last_body, mine)
	if rows.is_empty():
		rows_box.add_child(UiTheme.label("這個排行榜還沒有紀錄。", 13, UiTheme.TEXT_DIM))
	for row: Dictionary in rows:
		rows_box.add_child(_row_box("%d" % Js.i(row, "rank"), Js.s(row, "name"), Js.s(row, "value"), Js.b(row, "mine"), false))


func _fill_pickers() -> void:
	board_pick.clear()
	for i: int in boards.size():
		board_pick.add_item(LeaderboardView.board_label(boards[i], panel.names), i)
		board_pick.set_item_metadata(i, boards[i])
		if boards[i] == board:
			board_pick.select(i)
	week_pick.clear()
	var weekly: bool = LeaderboardView.is_weekly(board)
	week_pick.disabled = not weekly or current_week.is_empty()
	if not weekly or current_week.is_empty():
		week_pick.add_item("不重置", 0)
		week_pick.set_item_metadata(0, "")
		return
	var weeks: Array[String] = LeaderboardView.weeks_back(current_week)
	for i: int in weeks.size():
		week_pick.add_item("%s%s" % [weeks[i], "（本週）" if i == 0 else ""], i)
		week_pick.set_item_metadata(i, "" if i == 0 else weeks[i])
		if (week.is_empty() and i == 0) or weeks[i] == week:
			week_pick.select(i)


func _row_box(rank: String, who: String, value: String, mine: bool, header: bool) -> HBoxContainer:
	var color: Color = UiTheme.TEXT_DIM if header else (UiTheme.ACCENT if mine else UiTheme.TEXT)
	var pc: PanelContainer = PanelContainer.new()
	pc.add_theme_stylebox_override("panel", UiTheme.box(UiTheme.BUTTON_HOVER if mine else Color(0, 0, 0, 0), UiTheme.ACCENT if mine else Color(0, 0, 0, 0), 2 if mine else 0, 4))
	var h: HBoxContainer = HBoxContainer.new()
	pc.add_child(h)
	var r: Label = UiTheme.label(rank, 14, color)
	r.custom_minimum_size = Vector2(80, 0)
	h.add_child(r)
	var n: Label = UiTheme.label(who + ("（我）" if mine else ""), 14, color)
	n.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	n.clip_text = true
	h.add_child(n)
	var v: Label = UiTheme.label(value, 14, color)
	v.custom_minimum_size = Vector2(160, 0)
	v.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	h.add_child(v)
	var wrap: HBoxContainer = HBoxContainer.new()
	pc.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	wrap.add_child(pc)
	return wrap
