class_name ShopTab
extends PanelTab
## NPC shop (M13 旅團雜貨商): the server's catalogue (GET /shop: price, daily limit, what is
## left today) and a buy button with a quantity per item (POST /shop/buy). Gold, owned counts
## and remaining counts change only from the server's answers.

var shop: ShopModel = ShopModel.new()
var rows_box: VBoxContainer
var gold_label: Label
var quantities: Dictionary = {}
var _loading: bool = false


func _build() -> void:
	var col: VBoxContainer = VBoxContainer.new()
	col.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	add_child(col)
	var sec: VBoxContainer = UiTheme.section(col, "旅團雜貨商")
	sec.size_flags_vertical = Control.SIZE_EXPAND_FILL
	sec.get_parent().set("size_flags_vertical", Control.SIZE_EXPAND_FILL)
	var top: HBoxContainer = HBoxContainer.new()
	sec.add_child(top)
	var intro: Label = UiTheme.label(ShopModel.INTRO, 12, UiTheme.TEXT_DIM)
	intro.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	intro.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	top.add_child(intro)
	gold_label = UiTheme.label("", 15, UiTheme.ACCENT)
	top.add_child(gold_label)
	top.add_child(UiTheme.button("重新整理", func() -> void: load_catalogue()))
	var scroll: ScrollContainer = ScrollContainer.new()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	sec.add_child(scroll)
	rows_box = VBoxContainer.new()
	rows_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(rows_box)
	visibility_changed.connect(func() -> void:
		if is_visible_in_tree():
			load_catalogue())


func load_catalogue() -> void:
	if _loading:
		return
	_loading = true
	var r: ApiResponse = await panel.actions.shop_catalogue()
	_loading = false
	if not r.is_ok():
		panel.report(r, "")
		return
	shop.load_catalogue(r.body())
	refresh()


func refresh() -> void:
	var m: PanelModel = panel.model
	gold_label.text = "金幣 %s" % GuildModel.num(m.gold)
	clear(rows_box)
	if not shop.loaded:
		rows_box.add_child(UiTheme.label("讀取中…", 13, UiTheme.TEXT_DIM))
		return
	for e: Dictionary in shop.entries:
		rows_box.add_child(_row(e, m))


func _row(e: Dictionary, m: PanelModel) -> PanelContainer:
	var id: String = Js.s(e, "id")
	var row: PanelContainer = PanelContainer.new()
	row.add_theme_stylebox_override("panel", UiTheme.box(UiTheme.PANEL, UiTheme.FRAME_DIM, 1, 6))
	var line: HBoxContainer = HBoxContainer.new()
	line.add_theme_constant_override("separation", 12)
	row.add_child(line)
	var info: VBoxContainer = VBoxContainer.new()
	info.custom_minimum_size = Vector2(380, 0)
	line.add_child(info)
	info.add_child(UiTheme.label(str(PanelModel.MATERIAL_NAMES.get(id, id)), 15))
	var use: Label = UiTheme.label(str(ShopModel.USES.get(id, "")), 11, UiTheme.TEXT_DIM)
	info.add_child(use)
	var price: Label = UiTheme.label("%s 金幣" % GuildModel.num(Js.i(e, "price")), 14, UiTheme.ACCENT)
	price.custom_minimum_size = Vector2(130, 0)
	line.add_child(price)
	var owned: Label = UiTheme.label("持有 %d" % m.material(id), 13)
	owned.custom_minimum_size = Vector2(80, 0)
	line.add_child(owned)
	var left: Label = UiTheme.label(ShopModel.remaining_text(e), 13, UiTheme.TEXT_DIM)
	left.custom_minimum_size = Vector2(110, 0)
	line.add_child(left)
	var most: int = ShopModel.max_buy(e, m.gold)
	var qty: SpinBox = SpinBox.new()
	qty.min_value = 1
	qty.max_value = maxi(1, most)
	qty.value = clampi(Js.i(quantities, id, 1), 1, maxi(1, most))
	qty.custom_minimum_size = Vector2(90, 0)
	qty.value_changed.connect(func(v: float) -> void: quantities[id] = roundi(v))
	line.add_child(qty)
	var buy: Button = UiTheme.button("購買", func() -> void: buy_item(id, roundi(qty.value)))
	var why: String = ShopModel.blocked_reason(e, m.gold)
	buy.disabled = not why.is_empty()
	qty.editable = why.is_empty()
	line.add_child(buy)
	if not why.is_empty():
		line.add_child(UiTheme.label(why, 12, UiTheme.TEXT_DIM))
	return row


func buy_item(item_id: String, quantity: int) -> void:
	var r: ApiResponse = await panel.actions.shop_buy(item_id, quantity)
	if r.is_ok():
		shop.apply_buy(r.body())
		quantities[item_id] = 1
	else:
		# a stale count (another device, the day changed): fetch the server's numbers first,
		# then say why the purchase failed
		await load_catalogue()
	var item_name: String = str(PanelModel.MATERIAL_NAMES.get(item_id, item_id))
	panel.report(r, "購買 %s ×%d（花費 %s 金幣）" % [item_name, quantity, GuildModel.num(Js.i(r.body(), "costGold"))])
