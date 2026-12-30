class_name CardsTab
extends PanelTab
## Soul cards (GDD 10): the collection book (registered / loose / gold counts from the
## server), socketing a loose card into an item with a free socket, and gold fusion.

const CARD_SLOT_NAMES: Dictionary = {
	"weapon": "武器", "offhand": "副手", "armor": "身體", "head": "頭部", "gloves": "手套",
	"boots": "鞋子", "accessory": "飾品", "any": "任何部位",
}

var grid: GridContainer
var book_label: Label
## Region pages (GDD 10): progress and completion bonus per region.
var pages_box: VBoxContainer
var detail: Label
var target_box: HBoxContainer
var gold_check: CheckBox
var selected_card: String = ""
var target_item: String = ""


func _build() -> void:
	var h: HBoxContainer = HBoxContainer.new()
	add_child(h)
	var book: VBoxContainer = UiTheme.section(h, "魂卡冊")
	book.get_parent().set("size_flags_horizontal", Control.SIZE_EXPAND_FILL)
	book.size_flags_vertical = Control.SIZE_EXPAND_FILL
	book_label = UiTheme.label("", 13)
	book.add_child(book_label)
	pages_box = VBoxContainer.new()
	pages_box.add_theme_constant_override("separation", 0)
	book.add_child(pages_box)
	var scroll: ScrollContainer = ScrollContainer.new()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	book.add_child(scroll)
	grid = GridContainer.new()
	grid.columns = 4
	grid.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(grid)

	var right: VBoxContainer = VBoxContainer.new()
	right.custom_minimum_size = Vector2(380, 0)
	h.add_child(right)
	var sel: VBoxContainer = UiTheme.section(right, "選擇的魂卡")
	detail = UiTheme.label("點選左側的魂卡。", 13)
	detail.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	sel.add_child(detail)
	sel.add_child(UiTheme.button("合成金魂卡（3 張同名 → 1 張金卡）", func() -> void: fuse_selected()))
	var sock: VBoxContainer = UiTheme.section(right, "插卡")
	var sock_note: Label = UiTheme.label("插在有空孔、部位相符的已鑑定裝備。取出需「抽魂鉗」（商店），裝備會毀掉。", 11, UiTheme.TEXT_DIM)
	sock_note.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	sock_note.custom_minimum_size = Vector2(200, 0)
	sock.add_child(sock_note)
	target_box = HBoxContainer.new()
	sock.add_child(target_box)
	gold_check = CheckBox.new()
	gold_check.text = "插入金魂卡"
	sock.add_child(gold_check)
	sock.add_child(UiTheme.button("插卡", func() -> void: insert_selected()))


func refresh() -> void:
	clear(grid)
	var names: ClientData = panel.names
	var cards: Dictionary = panel.model.cards
	var total: int = 0
	var got: int = 0
	for c: Dictionary in names.rows("cards"):
		total += 1
		var id: String = Js.s(c, "id")
		var rec: Dictionary = Js.dict(cards, id)
		var registered: bool = cards.has(id)
		if registered:
			got += 1
		var b: Button = Button.new()
		b.toggle_mode = true
		b.button_pressed = id == selected_card
		b.custom_minimum_size = Vector2(186, 44)
		# registered cards show their monster (idle frame); unknown ones keep the card back
		var mon_key: String = "monster/" + Js.s(c, "monsterId")
		var mvp: bool = Js.s(names.record("monsters", Js.s(c, "monsterId")), "tier") == "mvp"
		b.icon = panel.art.card_icon(mon_key, mvp) if registered and panel.art.has(mon_key) else panel.art.texture("icon/card")
		b.alignment = HORIZONTAL_ALIGNMENT_LEFT
		b.clip_text = true
		b.text = "%s\n×%d　金 ×%d" % [Js.s(c, "name"), Js.i(rec, "count"), Js.i(rec, "gold")] if registered else "？？？\n未登錄"
		b.tooltip_text = "%s（%s）\n%s" % [Js.s(c, "name"), CARD_SLOT_NAMES.get(Js.s(c, "slot"), ""), _effect_lines(Js.s(c, "id"))] if registered else "尚未登錄"
		if not registered:
			b.modulate = Color(1, 1, 1, 0.5)
		var cid: String = id
		b.pressed.connect(func() -> void: select_card(cid))
		grid.add_child(b)
	book_label.text = "已登錄 %d / %d" % [got, total]
	_draw_pages()
	_show_detail()
	_draw_targets()


## One line per region page: "麥浪平原 3 / 16　完成加成：經驗 +5%（收齊後生效）".
func _draw_pages() -> void:
	clear(pages_box)
	for p: Dictionary in ProfileFormat.card_pages(panel.names, panel.model.cards):
		var done: bool = Js.b(p, "done")
		var gated: bool = Js.b(p, "gated")
		var l: Label = UiTheme.label(ProfileFormat.page_line(p), 12, UiTheme.ACCENT if done else (MapsTab.GATED_COLOR if gated else UiTheme.TEXT_DIM))
		l.tooltip_text = ErrorMessages.text("MAP_GATED") if gated else "收齊此區域的所有魂卡，全隊永久獲得加成"
		l.mouse_filter = Control.MOUSE_FILTER_PASS
		pages_box.add_child(l)


func _show_detail() -> void:
	if selected_card.is_empty():
		detail.text = "點選左側的魂卡。"
		return
	var c: Dictionary = panel.names.record("cards", selected_card)
	var rec: Dictionary = Js.dict(panel.model.cards, selected_card)
	detail.text = "%s\n%s\n部位：%s　來源：%s\n持有 %d 張　金卡 %d 張" % [
		Js.s(c, "name"), _effect_lines(selected_card), str(CARD_SLOT_NAMES.get(Js.s(c, "slot"), "")),
		panel.names.name_of("monsters", Js.s(c, "monsterId")), Js.i(rec, "count"), Js.i(rec, "gold"),
	]


func _draw_targets() -> void:
	clear(target_box)
	var values: Array[String] = [""]
	var labels: Array[String] = ["（選擇裝備）"]
	for it: Dictionary in panel.model.all_items():
		if Js.b(it, "identified", true) and Js.i(it, "sockets") > Js.arr(it, "cards").size():
			values.append(Js.s(it, "id"))
			labels.append(PanelModel.item_line(it, panel.names))
	if not values.has(target_item):
		target_item = ""
	var o: OptionButton = option(values, labels, target_item, func(v: String) -> void: target_item = v)
	o.custom_minimum_size = Vector2(340, 0)
	o.clip_text = true
	target_box.add_child(o)


func select_card(card_id: String) -> void:
	selected_card = card_id
	refresh()


func select_target(item_id: String) -> void:
	target_item = item_id
	refresh()


func insert_selected() -> void:
	if selected_card.is_empty() or target_item.is_empty():
		panel.show_status(ErrorMessages.text("NO_SELECTION"), false)
		return
	var gold: bool = gold_check.button_pressed
	var r: ApiResponse = await panel.actions.insert_card(target_item, selected_card, gold)
	panel.report(r, "已插入 %s%s：%s" % [panel.names.name_of("cards", selected_card), "（金）" if gold else "", PanelModel.card_effect_text(panel.names, selected_card, gold)])


## "效果：…\n金卡效果：…" (the gold line only when it says something else).
func _effect_lines(card_id: String) -> String:
	var normal: String = PanelModel.card_effect_text(panel.names, card_id)
	var gold: String = PanelModel.card_effect_text(panel.names, card_id, true)
	return "效果：%s" % normal + ("\n金卡效果：%s" % gold if gold != normal else "")


func fuse_selected() -> void:
	if selected_card.is_empty():
		panel.show_status(ErrorMessages.text("NO_SELECTION"), false)
		return
	panel.report(await panel.actions.fuse(selected_card), "合成金魂卡成功")
