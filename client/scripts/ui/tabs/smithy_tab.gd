class_name SmithyTab
extends PanelTab
## Smithy (GDD 9.5 / 9.6): refine (optional guard stone), reforge one affix, add a socket.
## Success / failure come only from the server's answer; the flash and Sfx.play() are the
## presentation of that answer.

var list: ItemList
var item_ids: Array[String] = []
var selected_item: String = ""
var detail: RichTextLabel
var mats: Label
var guard_check: CheckBox
var result_label: Label
var affix_box: HBoxContainer
var flash: ColorRect
var affix_index: int = 0
var last_success: bool = false


func _build() -> void:
	var h: HBoxContainer = HBoxContainer.new()
	add_child(h)
	var left: VBoxContainer = UiTheme.section(h, "已鑑定的裝備")
	left.custom_minimum_size = Vector2(400, 0)
	left.size_flags_vertical = Control.SIZE_EXPAND_FILL
	list = ItemList.new()
	list.size_flags_vertical = Control.SIZE_EXPAND_FILL
	list.item_selected.connect(func(i: int) -> void: select_item(item_ids[i]))
	left.add_child(list)

	var right: VBoxContainer = VBoxContainer.new()
	right.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	h.add_child(right)
	var info: VBoxContainer = UiTheme.section(right, "物品")
	var holder: Control = Control.new()
	holder.custom_minimum_size = Vector2(0, 205)
	info.add_child(holder)
	detail = RichTextLabel.new()
	detail.set_anchors_preset(Control.PRESET_FULL_RECT)
	holder.add_child(detail)
	flash = ColorRect.new()
	flash.set_anchors_preset(Control.PRESET_FULL_RECT)
	flash.mouse_filter = Control.MOUSE_FILTER_IGNORE
	flash.color = Color(1, 0.85, 0.3, 0)
	holder.add_child(flash)
	mats = UiTheme.label("", 13, UiTheme.TEXT_DIM)
	info.add_child(mats)

	var ref: VBoxContainer = UiTheme.section(right, "精煉")
	ref.add_child(UiTheme.label("+5 起失敗會消耗材料，+10 起失敗降 1 級；守護石可防止降級。費用由伺服器計算。", 11, UiTheme.TEXT_DIM))
	var rrow: HBoxContainer = HBoxContainer.new()
	ref.add_child(rrow)
	rrow.add_child(UiTheme.button("精煉", func() -> void: refine_selected()))
	guard_check = CheckBox.new()
	rrow.add_child(guard_check)
	result_label = UiTheme.label("", 15, UiTheme.ACCENT)
	ref.add_child(result_label)

	var rf: VBoxContainer = UiTheme.section(right, "重鑄（消耗魂晶）")
	rf.add_child(UiTheme.label("重擲一條詞綴；重鑄過的那條會鎖定，之後只能重擲同一條。", 11, UiTheme.TEXT_DIM))
	affix_box = HBoxContainer.new()
	rf.add_child(affix_box)
	var sk: VBoxContainer = UiTheme.section(right, "打孔（消耗鑽石鑿）")
	sk.add_child(UiTheme.label("史詩以上的裝備可以加孔，最多 3 孔。", 11, UiTheme.TEXT_DIM))
	sk.add_child(UiTheme.button("打孔", func() -> void: add_socket_selected()))


func refresh() -> void:
	list.clear()
	item_ids.clear()
	var names: ClientData = panel.names
	for it: Dictionary in panel.model.all_items():
		if not Js.b(it, "identified", true):
			continue
		var line: String = PanelModel.item_line(it, names)
		if Js.s(it, "location") == "equipped":
			var who: Dictionary = panel.model.member(Js.s(it, "characterId"))
			line = "［%s］%s" % [names.name_of("classes", Js.s(who, "classId")), line]
		var idx: int = list.add_item(line)
		list.set_item_custom_fg_color(idx, panel.art.rarity_color(Js.s(it, "rarity")))
		item_ids.append(Js.s(it, "id"))
		if Js.s(it, "id") == selected_item:
			list.select(idx)
	var m: PanelModel = panel.model
	mats.text = "持有：精煉礦 %s　魂晶 %d　鑽石鑿 %d　守護石 %d　金幣 %s" % [
		GuildModel.num(m.material("refine_ore")), m.material("soulCrystal"), m.material("diamondChisel"), m.material("guardStone"), GuildModel.num(m.gold),
	]
	guard_check.text = "使用守護石（持有 %d）" % m.material("guardStone")
	var it2: Dictionary = m.find_item(selected_item)
	if it2.is_empty():
		detail.text = "選擇一件裝備。"
	else:
		var lines: Array[String] = [PanelModel.item_title(it2, names)]
		lines.append_array(PanelModel.item_details(it2, names))
		detail.text = "\n".join(lines)
	_draw_affixes(it2)


func _draw_affixes(item: Dictionary) -> void:
	clear(affix_box)
	var values: Array[String] = []
	var labels: Array[String] = []
	var affixes: Array[Dictionary] = Js.dicts(Js.arr(item, "affixes"))
	for i: int in affixes.size():
		values.append(str(i))
		labels.append(PanelModel.affix_text(affixes[i], panel.names))
	if values.is_empty():
		affix_box.add_child(UiTheme.label("沒有詞綴可重鑄。", 12, UiTheme.TEXT_DIM))
		return
	affix_index = clampi(affix_index, 0, values.size() - 1)
	affix_box.add_child(option(values, labels, str(affix_index), func(v: String) -> void: affix_index = v.to_int()))
	affix_box.add_child(UiTheme.button("重鑄", func() -> void: reforge_selected()))


func select_item(item_id: String) -> void:
	selected_item = item_id
	result_label.text = ""
	refresh()


func refine_selected() -> void:
	if selected_item.is_empty():
		panel.show_status(ErrorMessages.text("NO_SELECTION"), false)
		return
	var r: ApiResponse = await panel.actions.refine(selected_item, guard_check.button_pressed)
	if not r.is_ok():
		panel.report(r, "")
		return
	var b: Dictionary = r.body()
	last_success = Js.b(b, "success")
	var cost: Dictionary = Js.dict(b, "cost")
	var spent: String = "花費 精煉礦 %s、金幣 %s" % [GuildModel.num(Js.i(cost, "ore")), GuildModel.num(Js.i(cost, "gold"))]
	if Js.b(b, "guardUsed"):
		spent += "、守護石 1"
	if last_success:
		result_label.text = "精煉成功！+%d → +%d" % [Js.i(b, "from"), Js.i(b, "to")]
		Sfx.play("refine_success")
		_flash(Color(1, 0.85, 0.3))
	else:
		result_label.text = "精煉失敗　+%d → +%d" % [Js.i(b, "from"), Js.i(b, "to")]
		Sfx.play("refine_fail")
		_flash(Color(0.9, 0.2, 0.2))
	panel.report(r, "%s（%s）" % [result_label.text, spent])


func _flash(c: Color) -> void:
	flash.color = Color(c.r, c.g, c.b, 0.75)
	var tw: Tween = create_tween()
	tw.tween_property(flash, "color:a", 0.0, 0.6)


func reforge_selected() -> void:
	if selected_item.is_empty():
		panel.show_status(ErrorMessages.text("NO_SELECTION"), false)
		return
	panel.report(await panel.actions.reforge(selected_item, affix_index), "重鑄完成")


func add_socket_selected() -> void:
	if selected_item.is_empty():
		panel.show_status(ErrorMessages.text("NO_SELECTION"), false)
		return
	panel.report(await panel.actions.add_socket(selected_item), "打孔成功")
