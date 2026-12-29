class_name MapsTab
extends PanelTab
## Maps: every map with its unlock state (from GET /me unlockedMaps), change map
## (POST /idle/map), the "why can't I clear" hint from the latest settlement summary
## (fallback / canClear / stuckReason, GDD 5.5), and the MVP auto-go toggle (GDD 6.5,
## stored by the server via POST /idle/mvp-auto; the event itself is on the MVP page).

## A region the demo build has not opened (the class dialog's lock colour).
const GATED_COLOR: Color = Color("e0804a")

var rows_box: VBoxContainer
var hint_box: VBoxContainer
var mvp_toggle: CheckButton


func _build() -> void:
	var h: HBoxContainer = HBoxContainer.new()
	add_child(h)
	var maps: VBoxContainer = UiTheme.section(h, "地圖")
	maps.get_parent().set("size_flags_horizontal", Control.SIZE_EXPAND_FILL)
	maps.size_flags_vertical = Control.SIZE_EXPAND_FILL
	var scroll: ScrollContainer = ScrollContainer.new()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	maps.add_child(scroll)
	rows_box = VBoxContainer.new()
	rows_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(rows_box)

	var right: VBoxContainer = VBoxContainer.new()
	right.custom_minimum_size = Vector2(420, 0)
	h.add_child(right)
	hint_box = UiTheme.section(right, "卡關提示")
	var mvp: VBoxContainer = UiTheme.section(right, "MVP")
	mvp_toggle = CheckButton.new()
	mvp_toggle.text = "MVP 出現時自動前往"
	mvp_toggle.toggled.connect(func(on: bool) -> void: set_mvp_auto_go(on))
	mvp.add_child(mvp_toggle)
	var note: Label = UiTheme.label("設定存在伺服器。打開時，MVP 出現後伺服器會自動替你挑戰，結果與演出顯示在「MVP」頁與工作列。", 11, UiTheme.TEXT_DIM)
	note.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	mvp.add_child(note)


func refresh() -> void:
	clear(rows_box)
	var names: ClientData = panel.names
	var m: PanelModel = panel.model
	for mp: Dictionary in names.rows("maps"):
		var id: String = Js.s(mp, "id")
		var unlocked: bool = m.unlocked_maps.has(id)
		var gated: bool = PanelModel.map_gated(id, names)
		var current: bool = id == m.map_id
		var row: PanelContainer = PanelContainer.new()
		row.add_theme_stylebox_override("panel", UiTheme.box(UiTheme.BUTTON_HOVER if current else UiTheme.PANEL, UiTheme.ACCENT if current else UiTheme.FRAME_DIM, 2 if current else 1, 6))
		rows_box.add_child(row)
		var line: HBoxContainer = HBoxContainer.new()
		row.add_child(line)
		var lr: Array = Js.arr(mp, "levelRange")
		var range_text: String = "Lv %s–%s" % [str(lr[0]) if lr.size() > 0 else "?", str(lr[1]) if lr.size() > 1 else "?"]
		var title: Label = UiTheme.label(Js.s(mp, "name"), 15, UiTheme.TEXT if unlocked else UiTheme.TEXT_DIM)
		title.custom_minimum_size = Vector2(120, 0)
		line.add_child(title)
		var region: Label = UiTheme.label(names.name_of("regions", Js.s(mp, "regionId")), 13, UiTheme.TEXT_DIM)
		region.custom_minimum_size = Vector2(80, 0)
		line.add_child(region)
		var lvl: Label = UiTheme.label(range_text.replace(".0", ""), 13)
		lvl.custom_minimum_size = Vector2(76, 0)
		line.add_child(lvl)
		var boss: String = Js.s(mp, "bossId")
		var boss_l: Label = UiTheme.label("王：%s" % names.name_of("monsters", boss) if not boss.is_empty() else "", 12, UiTheme.TEXT_DIM)
		boss_l.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		# region 3 rows carry both a boss and an MVP: the boss name keeps its own room
		boss_l.custom_minimum_size = Vector2(110 if not boss.is_empty() else 0, 0)
		boss_l.clip_text = true
		boss_l.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		line.add_child(boss_l)
		# the map's MVP (the demo's goal lives in the cellar): a visible tag, not just a tooltip
		var mvp_id: String = Js.s(mp, "mvpId")
		var mvp_l: Label = UiTheme.label("★ MVP：%s" % names.name_of("monsters", mvp_id) if not mvp_id.is_empty() else "", 12, UiTheme.ACCENT)
		mvp_l.custom_minimum_size = Vector2(170 if not mvp_id.is_empty() else 0, 0)
		mvp_l.clip_text = true
		mvp_l.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		mvp_l.mouse_filter = Control.MOUSE_FILTER_PASS
		mvp_l.tooltip_text = "MVP 定時出現在這張地圖；地圖解鎖後可在「MVP」頁或工作列挑戰" if not mvp_id.is_empty() else ""
		line.add_child(mvp_l)
		var state: String = "目前所在" if current else ("已解鎖" if unlocked else ("試玩版未開放" if gated else "未解鎖"))
		var state_l: Label = UiTheme.label(state, 13, UiTheme.ACCENT if current else (UiTheme.OK_COLOR if unlocked else (GATED_COLOR if gated else UiTheme.TEXT_DIM)))
		state_l.custom_minimum_size = Vector2(84, 0)
		line.add_child(state_l)
		var mid: String = id
		var go: Button = UiTheme.button("前往", func() -> void: change_map(mid))
		go.disabled = current or not unlocked
		if gated and not unlocked:
			go.tooltip_text = ErrorMessages.text("MAP_GATED")
		line.add_child(go)
	_draw_hint()
	mvp_toggle.set_pressed_no_signal(m.mvp_auto_go)


func _draw_hint() -> void:
	while hint_box.get_child_count() > 1:
		var c: Node = hint_box.get_child(1)
		hint_box.remove_child(c)
		c.queue_free()
	var lines: Array[String] = PanelModel.stuck_hint(panel.model.last_summary, panel.names)
	var requested: String = Js.s(panel.model.last_summary, "requestedMapId")
	var retreat: Array[String] = PanelModel.retreat_hint(panel.model.last_retreat, panel.names)
	if not retreat.is_empty():
		# a retreat stays explained until the player picks a map (the map it fell back to
		# is clearable, which alone would read as "no problem")
		lines = retreat
	elif panel.model.last_summary.is_empty() or (requested != panel.model.map_id and not Js.b(panel.model.last_summary, "fallback")):
		lines = ["等待目前地圖的下一次結算資料。"]
	elif lines.is_empty():
		lines = ["目前的地圖打得過，沒有卡關。"]
	for t: String in lines:
		var l: Label = UiTheme.label(t, 13)
		l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		hint_box.add_child(l)


func change_map(map_id: String) -> void:
	var r: ApiResponse = await panel.actions.change_map(map_id)
	if r.is_ok():
		panel.model.last_retreat = {}
	panel.report(r, "已前往 %s" % panel.names.name_of("maps", map_id))


## The toggle shows the server's value again after the answer (reverts on failure).
func set_mvp_auto_go(on: bool) -> void:
	panel.report(await panel.actions.set_mvp_auto_go(on), "已%s MVP 自動前往" % ("開啟" if on else "關閉"))
