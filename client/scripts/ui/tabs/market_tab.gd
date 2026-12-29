class_name MarketTab
extends PanelTab
## Marketplace page (GDD 15.4), three views:
## - 搜尋: filters (kind, slot, rarity, base / goods, iLv range, price range, sort),
##   pages, the selected listing's server snapshot, buy after a confirmation with the price.
## - 我的掛單: open listings first (cancel; "claim" for an expired item held because the
##   bag was full), then closed ones with status, fee and net from the server; the time
##   left runs on the server clock; today's purchases vs the cap; listing conditions; the
##   sale / expiry notices that arrived over WS.
## - 上架: an item from the bag or a quantity of a material / rune; GET /market/quote (asked
##   again QUOTE_DEBOUNCE_SEC after the goods, quantity or price change, or when the price
##   field loses focus) gives the allowed range, the fee rate and the fee / net of the
##   entered price, or the server's refusal (zh-TW message, listing disabled).
## Every number is the server's (CLAUDE.md 1); seller names are user text, so plain Labels
## and ItemList rows only.

const VIEWS: Array[String] = ["search", "mine", "list"]
const VIEW_TITLES: Array[String] = ["搜尋", "我的掛單", "上架"]
const SOURCES: Array[String] = ["item", "material", "rune"]
const SOURCE_NAMES: Array[String] = ["背包裝備", "材料", "技能符文"]
const QUOTE_DEBOUNCE_SEC: float = 0.3

var view: String = "search"
var view_buttons: Array[Button] = []
var views: Dictionary = {}
var notice_label: Label
var confirm_dialog: ConfirmationDialog
## The search page's filters (MarketModel.search_path keys).
var filters: Dictionary = {"sort": "newest"}
var page_no: int = 1
var searched: bool = false
var selected_listing: String = ""
# search view
var kind_opt: OptionButton
var slot_opt: OptionButton
var rarity_opt: OptionButton
var base_opt: OptionButton
var min_ilvl: SpinBox
var max_ilvl: SpinBox
var min_price: SpinBox
var max_price: SpinBox
var sort_opt: OptionButton
var results: ItemList
var result_ids: Array[String] = []
var page_label: Label
var detail_label: Label
var buy_button: Button
# mine view
var summary_label: Label
var conditions_label: Label
var mine_box: VBoxContainer
var notices_box: VBoxContainer
# list view
var source: String = "item"
var source_opt: OptionButton
var goods_opt: OptionButton
var goods_ids: Array[String] = []
var quantity_spin: SpinBox
var quote_label: Label
var price_spin: SpinBox
var list_button: Button
var list_hint: Label
## The goods picked for listing (item id, material or rune id).
var list_goods: String = ""
## Re-asks the quote once the form has been still for QUOTE_DEBOUNCE_SEC.
var quote_debounce: Timer
var _quoting: bool = false

var _pending_confirm: Callable = Callable()
var _redraw_queued: bool = false
var _tick: Timer


func _build() -> void:
	var root: VBoxContainer = VBoxContainer.new()
	root.size_flags_vertical = Control.SIZE_EXPAND_FILL
	add_child(root)
	var bar: HBoxContainer = HBoxContainer.new()
	root.add_child(bar)
	for i: int in VIEWS.size():
		var v: String = VIEWS[i]
		var b: Button = Button.new()
		b.toggle_mode = true
		b.text = VIEW_TITLES[i]
		b.pressed.connect(func() -> void: show_view(v))
		bar.add_child(b)
		view_buttons.append(b)
	notice_label = UiTheme.label("", 13, UiTheme.ACCENT)
	notice_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	notice_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	notice_label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	notice_label.clip_text = true
	bar.add_child(notice_label)
	var search_view: Control = _build_search()
	var mine_view: Control = _build_mine()
	var list_view: Control = _build_list()
	for c: Control in [search_view, mine_view, list_view]:
		c.size_flags_vertical = Control.SIZE_EXPAND_FILL
		root.add_child(c)
	views = {"search": search_view, "mine": mine_view, "list": list_view}

	confirm_dialog = ConfirmationDialog.new()
	UiTheme.apply(confirm_dialog)
	confirm_dialog.title = "確認"
	confirm_dialog.ok_button_text = "確定"
	confirm_dialog.cancel_button_text = "取消"
	confirm_dialog.confirmed.connect(func() -> void:
		var c: Callable = _pending_confirm
		_pending_confirm = Callable()
		if c.is_valid():
			c.call())
	add_child(confirm_dialog)
	_tick = Timer.new()
	_tick.wait_time = 30.0
	_tick.autostart = true
	_tick.timeout.connect(func() -> void:
		if is_visible_in_tree() and view != "search":
			_queue_redraw())
	add_child(_tick)
	quote_debounce = Timer.new()
	quote_debounce.one_shot = true
	quote_debounce.wait_time = QUOTE_DEBOUNCE_SEC
	quote_debounce.timeout.connect(func() -> void: _auto_quote())
	add_child(quote_debounce)
	if panel.online != null:
		panel.online.market.changed.connect(_queue_redraw)
	visibility_changed.connect(func() -> void:
		if is_visible_in_tree():
			open())
	show_view("search")


func _ui() -> Dictionary:
	return panel.names.record("ui", "market") if panel.names != null else {}


func _build_search() -> Control:
	var v: VBoxContainer = VBoxContainer.new()
	var row1: HBoxContainer = HBoxContainer.new()
	v.add_child(row1)
	var kind_labels: Array[String] = []
	for k: String in MarketModel.KINDS:
		kind_labels.append(str(MarketModel.KIND_NAMES[k]))
	kind_opt = PanelTab.option(MarketModel.KINDS, kind_labels, "", func(val: String) -> void:
		set_filter("kind", val)
		_fill_base())
	row1.add_child(kind_opt)
	var slots: Array[String] = [""]
	var slot_labels: Array[String] = ["任何部位"]
	for s: String in PanelModel.SLOTS:
		slots.append(s)
		slot_labels.append(PanelModel.slot_name(s))
	slot_opt = PanelTab.option(slots, slot_labels, "", func(val: String) -> void:
		set_filter("slot", val)
		_fill_base())
	row1.add_child(slot_opt)
	var rarities: Array[String] = [""]
	var rarity_labels: Array[String] = ["任何稀有度"]
	for r: String in Js.strings(Js.arr(_ui(), "equipmentRarities")):
		rarities.append(r)
		rarity_labels.append(PanelModel.rarity_name(r))
	rarity_opt = PanelTab.option(rarities, rarity_labels, "", func(val: String) -> void: set_filter("rarity", val))
	row1.add_child(rarity_opt)
	base_opt = OptionButton.new()
	base_opt.custom_minimum_size = Vector2(180, 0)
	base_opt.clip_text = true
	base_opt.item_selected.connect(func(idx: int) -> void:
		var g: String = base_opt.get_item_metadata(idx)
		set_filter("goodsId", g))
	row1.add_child(base_opt)
	var sort_labels: Array[String] = []
	for s: String in MarketModel.SORTS:
		sort_labels.append(str(MarketModel.SORT_NAMES[s]))
	sort_opt = PanelTab.option(MarketModel.SORTS, sort_labels, "newest", func(val: String) -> void: set_filter("sort", val))
	row1.add_child(sort_opt)

	var row2: HBoxContainer = HBoxContainer.new()
	v.add_child(row2)
	row2.add_child(UiTheme.label("iLv", 13))
	min_ilvl = _spin(0, 999, func(val: int) -> void: set_filter("minIlvl", val))
	row2.add_child(min_ilvl)
	row2.add_child(UiTheme.label("–", 13))
	max_ilvl = _spin(0, 999, func(val: int) -> void: set_filter("maxIlvl", val))
	row2.add_child(max_ilvl)
	row2.add_child(UiTheme.label("　價格", 13))
	min_price = _spin(0, 999_999_999, func(val: int) -> void: set_filter("minPrice", val))
	row2.add_child(min_price)
	row2.add_child(UiTheme.label("–", 13))
	max_price = _spin(0, 999_999_999, func(val: int) -> void: set_filter("maxPrice", val))
	row2.add_child(max_price)
	row2.add_child(UiTheme.label("（0 = 不限）", 12, UiTheme.TEXT_DIM))
	row2.add_child(UiTheme.button("搜尋", func() -> void: search(1)))
	row2.add_child(UiTheme.button("清除條件", func() -> void: reset_filters()))

	var body: HBoxContainer = HBoxContainer.new()
	body.size_flags_vertical = Control.SIZE_EXPAND_FILL
	v.add_child(body)
	var left: VBoxContainer = VBoxContainer.new()
	left.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	body.add_child(left)
	results = ItemList.new()
	results.size_flags_vertical = Control.SIZE_EXPAND_FILL
	results.item_selected.connect(func(i: int) -> void: select_listing(result_ids[i]))
	left.add_child(results)
	var pager: HBoxContainer = HBoxContainer.new()
	left.add_child(pager)
	pager.add_child(UiTheme.button("上一頁", func() -> void: search(page_no - 1)))
	page_label = UiTheme.label("", 13)
	pager.add_child(page_label)
	pager.add_child(UiTheme.button("下一頁", func() -> void: search(page_no + 1)))
	var right: VBoxContainer = VBoxContainer.new()
	right.custom_minimum_size = Vector2(380, 0)
	body.add_child(right)
	var sec: VBoxContainer = UiTheme.section(right, "掛單內容")
	detail_label = UiTheme.label("選擇一筆掛單。", 13)
	detail_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	detail_label.custom_minimum_size = Vector2(360, 220)
	sec.add_child(detail_label)
	buy_button = UiTheme.button("購買", func() -> void: ask_buy(selected_listing))
	sec.add_child(buy_button)
	return v


func _build_mine() -> Control:
	var v: VBoxContainer = VBoxContainer.new()
	var head: HBoxContainer = HBoxContainer.new()
	v.add_child(head)
	summary_label = UiTheme.label("", 14, UiTheme.ACCENT)
	summary_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	head.add_child(summary_label)
	head.add_child(UiTheme.button("重新整理", func() -> void: refresh_mine()))
	conditions_label = UiTheme.label("", 12, UiTheme.TEXT_DIM)
	conditions_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	v.add_child(conditions_label)
	var scroll: ScrollContainer = ScrollContainer.new()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	v.add_child(scroll)
	mine_box = VBoxContainer.new()
	mine_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(mine_box)
	var sec: VBoxContainer = UiTheme.section(v, "成交與到期通知")
	notices_box = VBoxContainer.new()
	notices_box.custom_minimum_size = Vector2(0, 96)
	sec.add_child(notices_box)
	return v


func _build_list() -> Control:
	var v: VBoxContainer = VBoxContainer.new()
	var sec: VBoxContainer = UiTheme.section(v, "上架")
	var row1: HBoxContainer = HBoxContainer.new()
	sec.add_child(row1)
	source_opt = PanelTab.option(SOURCES, SOURCE_NAMES, "item", func(val: String) -> void:
		source = val
		list_goods = ""
		_fill_goods())
	row1.add_child(source_opt)
	goods_opt = OptionButton.new()
	goods_opt.custom_minimum_size = Vector2(360, 0)
	goods_opt.clip_text = true
	goods_opt.item_selected.connect(func(idx: int) -> void: pick_goods(goods_ids[idx]))
	row1.add_child(goods_opt)
	row1.add_child(UiTheme.label("數量", 13))
	quantity_spin = _spin(1, maxi(1, Js.i(_ui(), "maxQuantity", 999)), func(_val: int) -> void: _goods_changed())
	quantity_spin.update_on_text_changed = true
	quantity_spin.value = 1
	row1.add_child(quantity_spin)
	sec.add_child(UiTheme.button("查詢價格範圍", func() -> void: fetch_quote()))
	quote_label = UiTheme.label("", 13)
	quote_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	sec.add_child(quote_label)
	var row2: HBoxContainer = HBoxContainer.new()
	sec.add_child(row2)
	row2.add_child(UiTheme.label("售價（金幣）", 13))
	price_spin = _spin(1, 999_999_999, func(_val: int) -> void: schedule_quote())
	price_spin.update_on_text_changed = true
	price_spin.get_line_edit().focus_exited.connect(func() -> void:
		if not quote_debounce.is_stopped():
			quote_debounce.stop()
			_auto_quote())
	price_spin.custom_minimum_size = Vector2(160, 0)
	row2.add_child(price_spin)
	list_button = UiTheme.button("上架", func() -> void: ask_list())
	row2.add_child(list_button)
	list_hint = UiTheme.label("", 12, UiTheme.TEXT_DIM)
	list_hint.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	sec.add_child(list_hint)
	return v


func _spin(lo: int, hi: int, on_change: Callable) -> SpinBox:
	var sp: SpinBox = SpinBox.new()
	sp.min_value = lo
	sp.max_value = hi
	sp.step = 1
	sp.rounded = true
	sp.custom_minimum_size = Vector2(90, 0)
	sp.value_changed.connect(func(val: float) -> void: on_change.call(roundi(val)))
	return sp


# ------------------------------------------------------------------ flows

func show_view(v: String) -> void:
	view = v
	for i: int in VIEWS.size():
		view_buttons[i].button_pressed = VIEWS[i] == v
		var c: Control = views[VIEWS[i]]
		c.visible = VIEWS[i] == v
	if v == "list":
		_fill_goods()
	refresh()


## Shown: the own listings (conditions, purchases) and, once, the first search page.
func open() -> void:
	if panel.online == null:
		refresh()
		return
	await refresh_mine()
	if not searched:
		await search(1)


func refresh_mine() -> ApiResponse:
	if panel.online == null:
		return null
	var r: ApiResponse = await panel.online.refresh_market_mine()
	if not r.is_ok():
		panel.report(r, "")
	return r


func set_filter(key: String, value: Variant) -> void:
	filters[key] = value


func reset_filters() -> void:
	filters = {"sort": "newest"}
	for o: OptionButton in [kind_opt, slot_opt, rarity_opt]:
		o.select(0)
	sort_opt.select(0)
	for sp: SpinBox in [min_ilvl, max_ilvl, min_price, max_price]:
		sp.set_value_no_signal(0)
	_fill_base()


func search(page: int) -> ApiResponse:
	if panel.online == null:
		return null
	var p: int = maxi(1, page)
	if searched and p > panel.online.market.page_count():
		return null
	var r: ApiResponse = await panel.online.market_search(filters, p)
	searched = true
	if r.is_ok():
		page_no = maxi(1, Js.i(r.body(), "page", p))
	else:
		panel.report(r, "")
	refresh()
	return r


func select_listing(listing_id: String) -> void:
	selected_listing = listing_id
	_draw_detail()


## Buy asks first, with the listing's price.
func ask_buy(listing_id: String) -> void:
	var l: Dictionary = panel.online.market.find_listing(listing_id) if panel.online != null else {}
	if l.is_empty():
		panel.show_status(ErrorMessages.text("NO_SELECTION"), false)
		return
	var limit: String = panel.online.market.buy_limit_text()
	if not limit.is_empty():
		panel.show_status(limit + "（台灣時間 0 點重置）", false)
		return
	confirm("確定要以 %s 金幣購買「%s」嗎？\n（賣家 %s）" % [GuildModel.num(Js.i(l, "price")), panel.online.market.goods_name(l), Js.s(l, "sellerName")],
			func() -> void: buy(listing_id))


func buy(listing_id: String) -> ApiResponse:
	var l: Dictionary = panel.online.market.find_listing(listing_id)
	var what: String = panel.online.market.goods_name(l)
	var r: ApiResponse = await panel.online.market_buy(listing_id)
	if r.is_ok():
		panel.model.apply_market(r.body())
		selected_listing = ""
		Sfx.play("identify")
	panel.report(r, "購買成功：%s（花費 %s 金幣）" % [what, GuildModel.num(Js.i(Js.dict(r.body(), "listing"), "price"))])
	refresh()
	return r


## Cancel (active) or claim (expired, held while the bag was full); cancel asks first.
func ask_cancel(listing_id: String) -> void:
	var l: Dictionary = panel.online.market.find_listing(listing_id)
	if MarketModel.action_for(l) == "claim":
		cancel(listing_id)
		return
	confirm("確定要下架「%s」嗎？物品會退回背包。" % panel.online.market.goods_name(l), func() -> void: cancel(listing_id))


func cancel(listing_id: String) -> ApiResponse:
	var l: Dictionary = panel.online.market.find_listing(listing_id)
	var claim: bool = MarketModel.action_for(l) == "claim"
	var r: ApiResponse = await panel.online.market_cancel(listing_id)
	if r.is_ok():
		panel.model.apply_market(r.body())
	panel.report(r, ("已領回「%s」" if claim else "已下架「%s」，物品已退回") % panel.online.market.goods_name(Js.dict(r.body(), "listing") if r.is_ok() else l))
	refresh()
	return r


## Picks the goods to list ("" = none); the quote of the previous goods no longer applies.
func pick_goods(id: String) -> void:
	list_goods = id
	panel.show_status("", true)
	_goods_changed()


## From the bag page: list this item.
func prepare_item(item_id: String) -> void:
	source = "item"
	source_opt.select(0)
	list_goods = item_id
	show_view("list")


func _goods_changed() -> void:
	if panel.online != null and not panel.online.market.quote_key.is_empty():
		panel.online.market.clear_quote()
	_draw_list()
	schedule_quote()


## Asks the server again once the form has been still for QUOTE_DEBOUNCE_SEC.
func schedule_quote() -> void:
	if quote_debounce != null and quote_debounce.is_inside_tree():
		quote_debounce.start()


func _auto_quote() -> void:
	if panel.online == null or list_goods.is_empty() or view != "list":
		return
	await fetch_quote(true)


func _quantity() -> int:
	return 1 if source == "item" else roundi(quantity_spin.value)


## GET /market/quote for the picked goods and the entered price. The range bounds the
## price field; a price it had to move is quoted again, so the fee / net shown are always
## the server's for the price in the field. A refusal shows its message and disables listing
## (`quiet`: the debounced re-quotes leave the status line alone; the form shows the answer).
## `keep_price`: quote the price in the field even without a quote yet (a refusal moved it).
func fetch_quote(quiet: bool = false, keep_price: bool = false) -> ApiResponse:
	if quote_debounce != null:
		quote_debounce.stop()
	if list_goods.is_empty():
		panel.show_status(ErrorMessages.text("NO_SELECTION"), false)
		return null
	var key: String = MarketModel.quote_key_of(source, list_goods, _quantity())
	var mk: MarketModel = panel.online.market
	# new goods: ask for the allowed range first (no price), then prefill a valid price
	var fresh: bool = not mk.has_quote(key) and not keep_price
	var price: int = 0 if fresh else roundi(price_spin.value)
	_quoting = true
	var r: ApiResponse = await panel.online.market_quote(source, list_goods, _quantity(), price)
	_quoting = false
	if r.is_ok() and mk.has_quote(key):
		var q: Dictionary = r.body()
		_set_price_range(Js.i(q, "minPrice", 1), Js.i(q, "maxPrice", 1))
		if fresh:
			_set_price(MarketModel.prefill_price(q, _quantity()))
		var perr: String = MarketModel.price_error(q)
		var into: int = clampi(price, Js.i(q, "minPrice", 1), maxi(Js.i(q, "minPrice", 1), Js.i(q, "maxPrice", 1)))
		if not perr.is_empty() and price > 0 and into != price:
			# the price left the range (the range moved): into the range and quoted again
			_set_price(into)
			var moved: ApiResponse = await fetch_quote(true, true)
			panel.show_status("%s：售價需在 %s – %s 金幣之間，已調整為 %s" % [ErrorMessages.text(perr), GuildModel.num(Js.i(q, "minPrice")), GuildModel.num(Js.i(q, "maxPrice")), GuildModel.num(roundi(price_spin.value))], false)
			return moved
		if roundi(price_spin.value) != price:
			return await fetch_quote(quiet)
	if not quiet:
		panel.report(r, "")
	_draw_list()
	return r


func _set_price_range(lo: int, hi: int) -> void:
	price_spin.set_block_signals(true)
	price_spin.min_value = maxi(1, lo)
	price_spin.max_value = maxi(maxi(1, lo), hi)
	price_spin.set_block_signals(false)


func _set_price(v: int) -> void:
	price_spin.set_block_signals(true)
	price_spin.value = v
	price_spin.set_block_signals(false)


## List asks first, with the price and the server's fee and net for it (quoted again when
## the field changed since the last quote).
func ask_list() -> void:
	var key: String = MarketModel.quote_key_of(source, list_goods, _quantity())
	if list_goods.is_empty():
		panel.show_status(ErrorMessages.text("NO_SELECTION"), false)
		return
	var mk: MarketModel = panel.online.market
	if not mk.refusal_for(key).is_empty():
		panel.show_status(ErrorMessages.text(mk.refusal_for(key)), false)
		return
	if not mk.has_quote(key):
		panel.show_status(ErrorMessages.text("MARKET_QUOTE_REQUIRED"), false)
		return
	var price: int = roundi(price_spin.value)
	if mk.quoted_fee(price).is_empty():
		var r: ApiResponse = await fetch_quote()
		if r == null or not r.is_ok() or not mk.has_quote(key):
			return
		price = roundi(price_spin.value)
	var fee: Dictionary = mk.quoted_fee(price)
	confirm("確定要以 %s 金幣上架「%s」嗎？\n成交時手續費 %s，實收 %s 金幣（由伺服器計算），到期未售出會退回。" % [
		GuildModel.num(price), _goods_label(source, list_goods, _quantity()), GuildModel.num(Js.i(fee, "fee")), GuildModel.num(Js.i(fee, "net"))],
			func() -> void: list_now(price))


func list_now(price: int) -> ApiResponse:
	quote_debounce.stop()
	var r: ApiResponse = await panel.online.market_list(source, list_goods, _quantity(), price)
	if r.is_ok():
		panel.model.apply_market(r.body())
		var l: Dictionary = Js.dict(r.body(), "listing")
		list_goods = ""
		panel.report(r, "上架完成：%s 售價 %s 金幣（成交時手續費 %s，實收 %s 金幣）" % [
			panel.online.market.goods_name(l), GuildModel.num(Js.i(l, "price")), GuildModel.num(Js.i(l, "fee")), GuildModel.num(Js.i(l, "net"))])
		_fill_goods()
		refresh()
	elif MarketModel.has_range(r.error_details):
		# the range moved since the quote: the refusal says it, the field moves into it,
		# the quote is asked again and the player confirms the new price
		var lo: int = Js.i(r.error_details, "minPrice")
		var hi: int = maxi(lo, Js.i(r.error_details, "maxPrice"))
		panel.online.market.clear_quote()
		_set_price_range(lo, hi)
		_set_price(clampi(price, lo, hi))
		await fetch_quote(true, true)
		panel.show_status("%s：售價需在 %s – %s 金幣之間，已調整為 %s，確認後再上架" % [ErrorMessages.text(r.error_code), GuildModel.num(lo), GuildModel.num(hi), GuildModel.num(roundi(price_spin.value))], false)
	else:
		panel.report(r, "")
		_fill_goods()
		refresh()
	return r


func confirm(text: String, run: Callable) -> void:
	_pending_confirm = run
	confirm_dialog.dialog_text = text
	UiTheme.popup_dialog(confirm_dialog, Vector2i(480, 170))


# ------------------------------------------------------------------ drawing

func _queue_redraw() -> void:
	if _redraw_queued:
		return
	_redraw_queued = true
	refresh.call_deferred()


func refresh() -> void:
	_redraw_queued = false
	if results == null:
		return
	var mk: MarketModel = panel.online.market if panel.online != null else MarketModel.new(panel.names)
	notice_label.text = "" if mk.notices.is_empty() else Js.s(mk.notices[0], "text")
	notice_label.tooltip_text = notice_label.text
	match view:
		"search":
			_draw_search(mk)
		"mine":
			_draw_mine(mk)
		"list":
			_fill_goods()


func _draw_search(mk: MarketModel) -> void:
	results.clear()
	result_ids.clear()
	for l: Dictionary in mk.search_listings():
		var idx: int = results.add_item(mk.search_line(l))
		var it: Dictionary = Js.dict(l, "item")
		if not it.is_empty():
			results.set_item_custom_fg_color(idx, panel.art.rarity_color(Js.s(it, "rarity")))
		result_ids.append(Js.s(l, "id"))
		if Js.s(l, "id") == selected_listing:
			results.select(idx)
	if mk.search.is_empty():
		page_label.text = ""
	else:
		page_label.text = "第 %d / %d 頁（共 %d 筆）" % [Js.i(mk.search, "page", 1), mk.page_count(), Js.i(mk.search, "total")]
	if base_opt.item_count == 0:
		_fill_base()
	_draw_detail()


func _draw_detail() -> void:
	if panel.online == null:
		return
	var mk: MarketModel = panel.online.market
	var l: Dictionary = mk.find_listing(selected_listing)
	if l.is_empty() or Js.s(l, "status") != "active":
		detail_label.text = "選擇一筆掛單。"
		buy_button.disabled = true
		return
	detail_label.text = "\n".join(mk.detail_lines(l, panel.online.server_ms(), panel.online.ws.clock.synced))
	var limit: String = mk.buy_limit_text()
	buy_button.disabled = Js.b(l, "mine") or not limit.is_empty()
	if Js.b(l, "mine"):
		buy_button.text = "自己的掛單"
	elif not limit.is_empty():
		buy_button.text = limit
	else:
		buy_button.text = "購買（%s 金幣）" % GuildModel.num(Js.i(l, "price"))
	buy_button.tooltip_text = "台灣時間 0 點重置" if not limit.is_empty() else ""


func _draw_mine(mk: MarketModel) -> void:
	summary_label.text = mk.summary_text()
	conditions_label.text = mk.conditions_text()
	PanelTab.clear(mine_box)
	var now: int = panel.online.server_ms() if panel.online != null else 0
	var clock_ok: bool = panel.online != null and panel.online.ws.clock.synced
	if mk.my_listings().is_empty():
		mine_box.add_child(UiTheme.label("還沒有掛單。到「上架」把背包裡的物品、材料或符文賣給其他玩家。", 13, UiTheme.TEXT_DIM))
	for l: Dictionary in mk.my_listings():
		var id: String = Js.s(l, "id")
		var box: PanelContainer = PanelContainer.new()
		box.add_theme_stylebox_override("panel", UiTheme.box(UiTheme.PANEL, UiTheme.FRAME_DIM, 1, 4))
		mine_box.add_child(box)
		var row: HBoxContainer = HBoxContainer.new()
		box.add_child(row)
		var what: Label = UiTheme.label(mk.goods_name(l), 13)
		var it: Dictionary = Js.dict(l, "item")
		if not it.is_empty():
			what.add_theme_color_override("font_color", panel.art.rarity_color(Js.s(it, "rarity")))
		what.custom_minimum_size = Vector2(220, 0)
		what.clip_text = true
		row.add_child(what)
		var price: Label = UiTheme.label("%s 金幣" % GuildModel.num(Js.i(l, "price")), 13, UiTheme.ACCENT)
		price.custom_minimum_size = Vector2(120, 0)
		row.add_child(price)
		var st: Label = UiTheme.label(MarketModel.status_text(l, now, clock_ok), 13, UiTheme.TEXT_DIM if not Js.b(l, "escrowed") else UiTheme.TEXT)
		st.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(st)
		match MarketModel.action_for(l):
			"cancel":
				row.add_child(UiTheme.button("下架", func() -> void: ask_cancel(id)))
			"claim":
				row.add_child(UiTheme.button("領回", func() -> void: ask_cancel(id)))
	PanelTab.clear(notices_box)
	if mk.notices.is_empty():
		notices_box.add_child(UiTheme.label("目前沒有新通知。", 12, UiTheme.TEXT_DIM))
	for n: Dictionary in mk.notices:
		var nl: Label = UiTheme.label(Js.s(n, "text"), 12, UiTheme.OK_COLOR if Js.s(n, "kind") == "sold" else UiTheme.TEXT)
		nl.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		notices_box.add_child(nl)


## Base / goods picker of the search: items of the chosen slot, or materials, or runes.
func _fill_base() -> void:
	base_opt.clear()
	var kind: String = Js.s(filters, "kind")
	base_opt.add_item("任何物品", 0)
	base_opt.set_item_metadata(0, "")
	var ids: Array[String] = []
	var labels: Array[String] = []
	if kind == "" or kind == "item":
		var slot: String = Js.s(filters, "slot")
		for r: Dictionary in panel.names.rows("items"):
			if slot.is_empty() or Js.s(r, "slot") == slot:
				ids.append(Js.s(r, "id"))
				labels.append(Js.s(r, "name"))
	if kind == "material":
		for m: String in Js.strings(Js.arr(_ui(), "materials")):
			ids.append(m)
			labels.append(str(PanelModel.MATERIAL_NAMES.get(m, m)))
	if kind == "rune":
		for r: Dictionary in panel.names.rows("runes"):
			ids.append(Js.s(r, "id"))
			labels.append(Js.s(r, "name"))
	var keep: String = Js.s(filters, "goodsId")
	var kept: bool = false
	for i: int in ids.size():
		base_opt.add_item(labels[i], i + 1)
		base_opt.set_item_metadata(i + 1, ids[i])
		if ids[i] == keep:
			base_opt.select(i + 1)
			kept = true
	if not kept:
		base_opt.select(0)
		filters["goodsId"] = ""


## Goods picker of the listing form: bag items, owned tradable materials, free runes.
func _fill_goods() -> void:
	if goods_opt == null:
		return
	goods_opt.clear()
	goods_ids.clear()
	var m: PanelModel = panel.model
	match source:
		"item":
			var tradable: Array[String] = Js.strings(Js.arr(_ui(), "equipmentRarities"))
			for it: Dictionary in m.bag:
				var line: String = PanelModel.item_line(it, panel.names)
				if not tradable.is_empty() and not tradable.has(Js.s(it, "rarity")):
					line += "（不可交易）"
				_add_goods(Js.s(it, "id"), line)
		"material":
			for k: String in Js.strings(Js.arr(_ui(), "materials")):
				if m.material(k) > 0:
					_add_goods(k, "%s（持有 %d）" % [str(PanelModel.MATERIAL_NAMES.get(k, k)), m.material(k)])
		"rune":
			var free: Dictionary = m.free_runes()
			for k: String in free.keys():
				if Js.i(free, k) > 0:
					_add_goods(k, "%s（未插入 %d）" % [panel.names.name_of("runes", k), Js.i(free, k)])
	if goods_ids.is_empty():
		list_goods = ""
	elif not goods_ids.has(list_goods):
		list_goods = goods_ids[0]
	if not list_goods.is_empty():
		goods_opt.select(goods_ids.find(list_goods))
		var mk: MarketModel = panel.online.market if panel.online != null else null
		var key: String = MarketModel.quote_key_of(source, list_goods, _quantity())
		if mk != null and not mk.has_quote(key) and mk.refusal_for(key).is_empty() and quote_debounce.is_stopped() and not _quoting:
			schedule_quote()
	_draw_list()


func _add_goods(id: String, label: String) -> void:
	goods_opt.add_item(label, goods_ids.size())
	goods_ids.append(id)


func _goods_label(kind: String, id: String, quantity: int) -> String:
	match kind:
		"item":
			return PanelModel.item_title(panel.model.find_item(id), panel.names)
		"material":
			return "%s ×%d" % [str(PanelModel.MATERIAL_NAMES.get(id, id)), quantity]
	return "符文「%s」 ×%d" % [panel.names.name_of("runes", id), quantity]


func _draw_list() -> void:
	if quote_label == null:
		return
	var mk: MarketModel = panel.online.market if panel.online != null else MarketModel.new(panel.names)
	quantity_spin.editable = source != "item"
	var key: String = MarketModel.quote_key_of(source, list_goods, _quantity())
	var quoted: bool = mk.has_quote(key)
	var refusal: String = mk.refusal_for(key)
	quote_label.text = mk.quote_text() if quoted or not refusal.is_empty() else MarketModel.new().quote_text()
	quote_label.add_theme_color_override("font_color", UiTheme.TEXT if refusal.is_empty() else UiTheme.ERROR_COLOR)
	price_spin.editable = quoted
	list_button.disabled = not quoted or list_goods.is_empty() or not refusal.is_empty()
	if not mk.mine.is_empty() and not mk.can_list():
		# below the gates the server offers nothing to list: say why the picker is empty
		list_hint.text = mk.conditions_text()
	elif mk.mine.is_empty() and goods_ids.is_empty():
		list_hint.text = "沒有可以上架的%s。%s" % [SOURCE_NAMES[SOURCES.find(source)], MarketModel.gates_text(panel.names)]
	elif goods_ids.is_empty():
		list_hint.text = "沒有可以上架的%s。" % SOURCE_NAMES[SOURCES.find(source)]
	elif not mk.mine.is_empty() and not mk.can_list():
		list_hint.text = mk.conditions_text()
	else:
		list_hint.text = "上架後物品由交易所保管；可在「我的掛單」下架取回。"
