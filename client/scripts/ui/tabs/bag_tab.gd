class_name BagTab
extends PanelTab
## Bag (GDD 9.6 / 9.7): item list, details, quick compare (POST /sim/preview), identify,
## equip, salvage, list on the market (opens the market page's form), and the pickup
## filter editor (PUT /items/filter).

var list: ItemList
var item_ids: Array[String] = []
var detail: RichTextLabel
var compare_label: Label
var target_bar: HBoxContainer
var filter_box: VBoxContainer
var filter_rows: Array[Dictionary] = []
var filter_dirty: bool = false
var _count_label: Label
var _selected_ids: Array[String] = []
## member|item of the result in compare_label ("" = none); another selection clears it.
var _compare_key: String = ""
## Soul pliers (GDD 10): shown only for a bag item with socketed cards.
var extract_button: Button


func _build() -> void:
	var h: HBoxContainer = HBoxContainer.new()
	add_child(h)
	var left: VBoxContainer = VBoxContainer.new()
	left.custom_minimum_size = Vector2(300, 0)
	h.add_child(left)
	_count_label = UiTheme.label("", 14, UiTheme.ACCENT)
	left.add_child(_count_label)
	list = ItemList.new()
	list.select_mode = ItemList.SELECT_MULTI
	list.size_flags_vertical = Control.SIZE_EXPAND_FILL
	list.multi_selected.connect(func(_i: int, _s: bool) -> void: _on_selection())
	list.item_selected.connect(func(_i: int) -> void: _on_selection())
	left.add_child(list)

	var mid: VBoxContainer = VBoxContainer.new()
	mid.custom_minimum_size = Vector2(310, 0)
	h.add_child(mid)
	var sec: VBoxContainer = UiTheme.section(mid, "物品資訊")
	detail = RichTextLabel.new()
	detail.custom_minimum_size = Vector2(290, 190)
	detail.fit_content = false
	sec.add_child(detail)
	var act: VBoxContainer = UiTheme.section(mid, "操作")
	act.add_child(UiTheme.label("比較 / 裝備對象：", 12, UiTheme.TEXT_DIM))
	target_bar = member_bar()
	act.add_child(target_bar)
	var row1: HBoxContainer = HBoxContainer.new()
	act.add_child(row1)
	row1.add_child(UiTheme.button("一鍵比較", func() -> void: compare_selected()))
	row1.add_child(UiTheme.button("裝備", func() -> void: equip_selected()))
	var row2: HBoxContainer = HBoxContainer.new()
	act.add_child(row2)
	row2.add_child(UiTheme.button("鑑定（金幣）", func() -> void: identify_selected("gold")))
	row2.add_child(UiTheme.button("鑑定（卷軸）", func() -> void: identify_selected("scroll")))
	act.add_child(UiTheme.button("分解所選物品", func() -> void: salvage_selected()))
	act.add_child(UiTheme.button("上架到交易所", func() -> void: list_selected()))
	extract_button = UiTheme.button("用抽魂鉗取出魂卡（毀掉裝備）", func() -> void: extract_selected())
	extract_button.visible = false
	act.add_child(extract_button)
	compare_label = UiTheme.label("", 13)
	compare_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	act.add_child(compare_label)

	var right: VBoxContainer = VBoxContainer.new()
	right.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	h.add_child(right)
	var fsec: VBoxContainer = UiTheme.section(right, "拾取過濾器（由上而下，第一條符合者生效）")
	fsec.size_flags_vertical = Control.SIZE_EXPAND_FILL
	fsec.get_parent().set("size_flags_vertical", Control.SIZE_EXPAND_FILL)
	var scroll: ScrollContainer = ScrollContainer.new()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	fsec.add_child(scroll)
	filter_box = VBoxContainer.new()
	filter_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(filter_box)
	var fbtn: HBoxContainer = HBoxContainer.new()
	fsec.add_child(fbtn)
	fbtn.add_child(UiTheme.button("新增規則", func() -> void: add_rule()))
	fbtn.add_child(UiTheme.button("儲存過濾器", func() -> void: save_filter()))
	fbtn.add_child(UiTheme.button("還原", func() -> void: revert_filter()))


func refresh() -> void:
	var m: PanelModel = panel.model
	_count_label.text = "背包 %d / %d　%s" % [m.bag.size(), m.bag_capacity, ProfileFormat.pity_text(m.legendary_pity, panel.names)]
	_count_label.tooltip_text = "每擊殺 1 隻怪 +1，掉出傳說歸零；達到上限時下一件史詩自動升為傳說"
	_count_label.mouse_filter = Control.MOUSE_FILTER_PASS
	list.clear()
	item_ids.clear()
	for it: Dictionary in m.bag:
		var line: String = PanelModel.item_line(it, panel.names)
		if PanelModel.SLOTS.has(Js.s(it, "slot")) and not PanelModel.party_can_use(panel.names, m.party, it):
			line += "  （轉職後可用）"
		var rim: Color = panel.art.rarity_color(Js.s(it, "rarity"))
		var idx: int = list.add_item(line, UiTheme.framed_icon(panel.art.item_icon(it, panel.names), rim))
		list.set_item_custom_fg_color(idx, rim)
		item_ids.append(Js.s(it, "id"))
		if _selected_ids.has(Js.s(it, "id")):
			list.select(idx, false)
	fill_member_bar(target_bar)
	if _compare_key != _compare_key_now():
		_clear_compare()
	_show_detail()
	if not filter_dirty:
		filter_rows = FilterRules.from_rules(m.filter_rules)
	_draw_filter()


func selected_ids() -> Array[String]:
	return _selected_ids.duplicate()


## Selects items by id (also used by the acceptance run).
func select_items(ids: Array[String]) -> void:
	_selected_ids = ids.duplicate()
	_clear_compare()
	refresh()


func _on_selection() -> void:
	_selected_ids.clear()
	for i: int in list.get_selected_items():
		_selected_ids.append(item_ids[i])
	_clear_compare()
	_show_detail()


func _first() -> String:
	return "" if _selected_ids.is_empty() else _selected_ids[0]


func _show_detail() -> void:
	var it: Dictionary = panel.model.find_item(_first())
	extract_button.visible = not it.is_empty() and not Js.arr(it, "cards").is_empty()
	if it.is_empty():
		detail.text = "選擇一件物品。"
		return
	var lines: Array[String] = [PanelModel.item_title(it, panel.names)]
	lines.append_array(PanelModel.item_details(it, panel.names))
	if PanelModel.SLOTS.has(Js.s(it, "slot")) and not PanelModel.party_can_use(panel.names, panel.model.party, it):
		lines.append("目前的隊員都不能裝備：轉職後可用")
	detail.text = "\n".join(lines)


func compare_selected() -> void:
	var id: String = _first()
	if id.is_empty():
		panel.show_status(ErrorMessages.text("NO_SELECTION"), false)
		return
	var key: String = _compare_key_now()
	var r: ApiResponse = await panel.actions.preview(panel.selected_member, id)
	if r.error_code == "RATE_LIMITED":
		# /sim/preview allows one comparison every few seconds: say when to try again
		panel.report(r, "")
		panel.show_status("比較太頻繁：請 %d 秒後再按「一鍵比較」" % maxi(1, r.retry_after_sec), false)
		return
	# the selection may have changed while waiting: then the result is not shown
	if panel.report(r, "比較完成") and key == _compare_key_now():
		_compare_key = key
		compare_label.text = PanelModel.compare_text(r.body(), panel.names)


func _compare_key_now() -> String:
	return "%s|%s" % [panel.selected_member, _first()]


func _clear_compare() -> void:
	_compare_key = ""
	compare_label.text = ""


func identify_selected(pay_with: String) -> void:
	var id: String = _first()
	if id.is_empty():
		panel.show_status(ErrorMessages.text("NO_SELECTION"), false)
		return
	var r: ApiResponse = await panel.actions.identify(id, pay_with)
	if panel.report(r, "鑑定完成（花費 %s 金幣）" % GuildModel.num(Js.i(r.body(), "costGold"))):
		Sfx.play("identify")
		# GDD 9.6: the identified item turns over (the details already show its affixes)
		FlipFx.flip(detail)


func equip_selected() -> void:
	var it: Dictionary = panel.model.find_item(_first())
	if it.is_empty():
		panel.show_status(ErrorMessages.text("NO_SELECTION"), false)
		return
	var r: ApiResponse = await panel.actions.equip(panel.selected_member, Js.s(it, "slot"), Js.s(it, "id"))
	if panel.report(r, "已裝備"):
		_selected_ids.clear()


func salvage_selected() -> void:
	if _selected_ids.is_empty():
		panel.show_status(ErrorMessages.text("NO_SELECTION"), false)
		return
	var r: ApiResponse = await panel.actions.salvage(_selected_ids)
	if panel.report(r, "分解完成：精煉礦 +%d" % Js.i(r.body(), "ore")):
		_selected_ids.clear()
		refresh()


## Soul pliers (GDD 10): asks first (the item is destroyed), then POST /items/extract-cards.
func extract_selected() -> void:
	var it: Dictionary = panel.model.find_item(_first())
	if it.is_empty() or Js.arr(it, "cards").is_empty():
		panel.show_status(ErrorMessages.text("NO_SELECTION"), false)
		return
	var cards_out: Array[String] = ConfirmText.card_names(it, panel.names)
	var text: String = ConfirmText.extract(PanelModel.item_title(it, panel.names), cards_out, panel.model.material("cardTongs"))
	var id: String = Js.s(it, "id")
	ask_confirm(text, func() -> void: _extract(id, cards_out))


func _extract(item_id: String, cards_out: Array[String]) -> void:
	var r: ApiResponse = await panel.actions.extract_cards(item_id)
	if panel.report(r, "已取出魂卡：%s（裝備已毀掉）" % "、".join(cards_out)):
		_selected_ids.clear()
		refresh()


## Opens the market page's listing form with the selected item.
func list_selected() -> void:
	var id: String = _first()
	var market: MarketTab = panel.page("market") as MarketTab
	if id.is_empty() or market == null:
		panel.show_status(ErrorMessages.text("NO_SELECTION"), false)
		return
	panel.select_tab("market")
	market.prepare_item(id)


# ------------------------------------------------------------------ filter editor

func add_rule() -> void:
	filter_rows.append(FilterRules.new_row())
	filter_dirty = true
	_draw_filter()


func set_rule_field(index: int, key: String, value: Variant) -> void:
	if index < 0 or index >= filter_rows.size():
		return
	filter_rows[index][key] = value
	filter_dirty = true


func move_rule(index: int, delta: int) -> void:
	var to: int = index + delta
	if to < 0 or to >= filter_rows.size():
		return
	var row: Dictionary = filter_rows[index]
	filter_rows.remove_at(index)
	filter_rows.insert(to, row)
	filter_dirty = true
	_draw_filter()


func remove_rule(index: int) -> void:
	filter_rows.remove_at(index)
	filter_dirty = true
	_draw_filter()


func revert_filter() -> void:
	filter_dirty = false
	refresh()


func save_filter() -> void:
	var problem: String = FilterRules.validate(filter_rows)
	if not problem.is_empty():
		panel.show_status(ErrorMessages.text(problem), false)
		return
	var r: ApiResponse = await panel.actions.save_filter(FilterRules.to_rules(filter_rows))
	# success: the server's rules replace the draft; failure: back to the saved rules
	filter_dirty = false
	panel.report(r, "過濾器已儲存")


func _draw_filter() -> void:
	clear(filter_box)
	var names: ClientData = panel.names
	var rarities: Array[String] = []
	var rarity_labels: Array[String] = []
	for r: Dictionary in names.rows("rarities"):
		rarities.append(Js.s(r, "id"))
		rarity_labels.append(PanelModel.rarity_name(Js.s(r, "id")))
	var slots: Array[String] = [""]
	var slot_labels: Array[String] = ["任何部位"]
	for s: String in PanelModel.SLOTS:
		slots.append(s)
		slot_labels.append(PanelModel.slot_name(s))
	var classes: Array[String] = [""]
	var class_labels: Array[String] = ["任何職業"]
	for c: Dictionary in names.rows("classes"):
		if Js.b(c, "enabled", true):
			classes.append(Js.s(c, "id"))
			class_labels.append("%s 可用" % Js.s(c, "name"))
	var affixes: Array[String] = [""]
	var affix_labels: Array[String] = ["任何詞綴"]
	for a: Dictionary in names.rows("affixes"):
		affixes.append(Js.s(a, "id"))
		affix_labels.append("含「%s」" % Js.s(a, "text").replace("{v}", "N"))
	var ops: Array[String] = FilterRules.RARITY_OPS.duplicate()
	var op_labels: Array[String] = []
	for o: String in ops:
		op_labels.append(str(FilterRules.RARITY_OP_NAMES[o]))
	var acts: Array[String] = FilterRules.ACTIONS.duplicate()
	var act_labels: Array[String] = []
	for a: String in acts:
		act_labels.append(str(FilterRules.ACTION_NAMES[a]))

	if filter_rows.is_empty():
		filter_box.add_child(UiTheme.label("沒有規則：全部保留。", 12, UiTheme.TEXT_DIM))
	for i: int in filter_rows.size():
		var row: Dictionary = filter_rows[i]
		var idx: int = i
		var box: PanelContainer = PanelContainer.new()
		box.add_theme_stylebox_override("panel", UiTheme.box(UiTheme.PANEL, UiTheme.FRAME_DIM, 1, 4))
		filter_box.add_child(box)
		var v: VBoxContainer = VBoxContainer.new()
		box.add_child(v)
		# flow rows: the filter column is what is left of 1280 px after the list and the
		# item column, so a rule wraps instead of widening the panel
		var l1: HFlowContainer = HFlowContainer.new()
		v.add_child(l1)
		l1.add_child(UiTheme.label("%d." % (i + 1), 13, UiTheme.ACCENT))
		l1.add_child(option(ops, op_labels, Js.s(row, "rarity_op"), func(val: String) -> void: set_rule_field(idx, "rarity_op", val)))
		l1.add_child(option(rarities, rarity_labels, Js.s(row, "rarity"), func(val: String) -> void: set_rule_field(idx, "rarity", val)))
		l1.add_child(option(slots, slot_labels, Js.s(row, "slot"), func(val: String) -> void: set_rule_field(idx, "slot", val)))
		l1.add_child(UiTheme.label("→", 13))
		l1.add_child(option(acts, act_labels, Js.s(row, "action"), func(val: String) -> void: set_rule_field(idx, "action", val)))
		var l2: HFlowContainer = HFlowContainer.new()
		v.add_child(l2)
		l2.add_child(option(classes, class_labels, Js.s(row, "class_id"), func(val: String) -> void: set_rule_field(idx, "class_id", val)))
		l2.add_child(UiTheme.label("孔 ≥", 12))
		var sp: SpinBox = SpinBox.new()
		sp.min_value = 0
		sp.max_value = 3
		sp.value = Js.i(row, "min_sockets")
		sp.value_changed.connect(func(val: float) -> void: set_rule_field(idx, "min_sockets", roundi(val)))
		l2.add_child(sp)
		var aff: OptionButton = option(affixes, affix_labels, Js.s(row, "affix"), func(val: String) -> void: set_rule_field(idx, "affix", val))
		aff.custom_minimum_size = Vector2(120, 0)
		aff.clip_text = true
		aff.fit_to_longest_item = false
		l2.add_child(aff)
		l2.add_child(UiTheme.button("↑", func() -> void: move_rule(idx, -1)))
		l2.add_child(UiTheme.button("↓", func() -> void: move_rule(idx, 1)))
		l2.add_child(UiTheme.button("✕", func() -> void: remove_rule(idx)))
		if not Js.dict(row, "extra").is_empty():
			v.add_child(UiTheme.label("其他條件（保留不變）：%s" % JSON.stringify(Js.dict(row, "extra")), 11, UiTheme.TEXT_DIM))
