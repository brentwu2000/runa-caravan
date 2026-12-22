class_name PanelWindow
extends Window
## Management panel shell (GDD 12, 1280x720, separate OS window). M9 fills it in; for now
## it shows the server's /me snapshot read-only.


func show_me(me: Dictionary, names: ClientData, ui_scale: float) -> void:
	title = "符文旅團 — 管理面板"
	theme = UiTheme.get_theme()
	content_scale_factor = ui_scale
	size = Vector2i(roundi(WindowModes.PANEL_SIZE.x * ui_scale), roundi(WindowModes.PANEL_SIZE.y * ui_scale))
	transient = false
	close_requested.connect(queue_free)
	var bg: PanelContainer = PanelContainer.new()
	bg.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(bg)
	var margin: MarginContainer = MarginContainer.new()
	for side: String in ["left", "right", "top", "bottom"]:
		margin.add_theme_constant_override("margin_" + side, 12)
	bg.add_child(margin)
	var box: VBoxContainer = VBoxContainer.new()
	margin.add_child(box)
	var player: Dictionary = Js.dict(me, "player")
	var lines: Array[String] = [
		"帳號：%s" % Js.s(Js.dict(me, "account"), "displayName"),
		"等級 %d　金幣 %d　地圖：%s" % [Js.i(player, "level"), Js.i(player, "gold"), names.name_of("maps", Js.s(player, "mapId"))],
	]
	for c: Dictionary in Js.dicts(Js.arr(me, "party")):
		lines.append("・%s Lv %d" % [names.name_of("classes", Js.s(c, "classId")), Js.i(c, "level")])
	lines.append("背包 %d / %d" % [Js.arr(me, "bag").size(), Js.i(player, "bagCapacity")])
	lines.append("")
	lines.append("（背包、裝備、技能、魂卡、精煉頁面在 M9 完成）")
	for t: String in lines:
		var l: Label = Label.new()
		l.text = t
		box.add_child(l)
