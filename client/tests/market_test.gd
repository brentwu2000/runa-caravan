extends GdUnitTestSuite
## M12 client: MarketModel (search query building, listing view model, write answers,
## WS notices), Online's market REST / WS glue over fakes, PanelModel.apply_market, the
## market page in the panel, and the zh-TW messages of the marketplace error codes.

const ME: String = "00000000-0000-4000-8000-0000000000ff"
const L1: String = "00000000-0000-4000-8000-0000000001a1"
const L2: String = "00000000-0000-4000-8000-0000000001a2"
const ITEM: String = "00000000-0000-4000-8000-0000000002b1"
const HOUR: int = 3_600_000
const NOW: int = 1_000_000_000

const MARKET_CODES: Array[String] = [
	"ITEM_IN_MARKET", "MARKET_LEVEL_TOO_LOW", "MARKET_PLAYTIME_TOO_LOW", "MARKET_LISTING_LIMIT",
	"MARKET_ITEM_EQUIPPED", "MARKET_ITEM_BOUND", "MARKET_ITEM_RARITY", "MARKET_GOODS_NOT_TRADABLE",
	"MARKET_PRICE_TOO_LOW", "MARKET_PRICE_TOO_HIGH", "MARKET_LISTING_NOT_FOUND",
	"MARKET_LISTING_UNAVAILABLE", "MARKET_OWN_LISTING", "MARKET_DAILY_LIMIT", "NOT_ENOUGH_RUNES",
]


static func item_listing(id: String, status: String, mine: bool, escrowed: bool) -> Dictionary:
	var it: Dictionary = PanelFixture.item(ITEM, "sword_20", "weapon", "magic", "market", null)
	it["ilvl"] = 20
	return {
		"id": id, "kind": "item", "goodsId": "sword_20", "quantity": 1, "item": it,
		"price": 1200, "fee": 60, "net": 1140, "status": status, "sellerName": "<b>甲</b>",
		"mine": mine, "createdAt": NOW - HOUR, "expiresAt": NOW + 47 * HOUR + 5 * 60_000,
		"soldAt": null, "escrowed": escrowed,
	}


static func ore_listing(id: String) -> Dictionary:
	return {
		"id": id, "kind": "material", "goodsId": "refine_ore", "quantity": 50, "item": null,
		"price": 300, "fee": 15, "net": 285, "status": "active", "sellerName": "乙", "mine": false,
		"createdAt": NOW, "expiresAt": NOW + 48 * HOUR, "soldAt": null, "escrowed": true,
	}


static func mine_body(listings: Array) -> Dictionary:
	return {
		"listings": listings, "openCount": 1, "maxOpen": 10, "boughtToday": 2, "dailyPurchaseCap": 30,
		"feePct": 5, "listMinLevel": 20, "listMinPlayHours": 10, "playHours": 12.5, "canList": true,
		"dayResetsAt": NOW + 5 * HOUR,
	}


func _model() -> MarketModel:
	return MarketModel.new(ClientData.load_default())


# ------------------------------------------------------------------ query building

func test_search_path_sends_only_set_filters_in_order() -> void:
	assert_str(MarketModel.search_path({}, 0)).is_equal("/market/search?page=1")
	var f: Dictionary = {
		"sort": "price_asc", "kind": "item", "slot": "weapon", "rarity": "magic", "goodsId": "sword_20",
		"minIlvl": 15, "maxIlvl": 0, "minPrice": 0, "maxPrice": 5000,
	}
	assert_str(MarketModel.search_path(f, 3)).is_equal(
		"/market/search?kind=item&slot=weapon&rarity=magic&goodsId=sword_20&minIlvl=15&maxPrice=5000&sort=price_asc&page=3")
	# materials / runes: the equipment-only filters are dropped
	f["kind"] = "material"
	f["goodsId"] = "refine_ore"
	assert_str(MarketModel.search_path(f, 1)).is_equal("/market/search?kind=material&goodsId=refine_ore&maxPrice=5000&sort=price_asc&page=1")
	# empty strings and negatives are not sent; values are URI-encoded
	assert_str(MarketModel.search_path({"kind": "", "goodsId": "a b", "minPrice": -5}, 1)).is_equal("/market/search?goodsId=a%20b&page=1")


func test_quote_path_list_body_and_quote_key() -> void:
	assert_str(MarketModel.quote_path("item", ITEM, 7)).is_equal("/market/quote?kind=item&itemId=" + ITEM)
	assert_str(MarketModel.quote_path("rune", "split", 0)).is_equal("/market/quote?kind=rune&goodsId=split&quantity=1")
	# the entered price rides along (the server answers its fee and net)
	assert_str(MarketModel.quote_path("item", ITEM, 1, 1500)).is_equal("/market/quote?kind=item&itemId=%s&price=1500" % ITEM)
	assert_str(MarketModel.quote_path("material", "refine_ore", 50, 300)).is_equal("/market/quote?kind=material&goodsId=refine_ore&quantity=50&price=300")
	assert_dict(MarketModel.list_body("item", ITEM, 5, 900)).is_equal({"kind": "item", "itemId": ITEM, "price": 900})
	assert_dict(MarketModel.list_body("material", "refine_ore", 50, 300)).is_equal({"kind": "material", "goodsId": "refine_ore", "quantity": 50, "price": 300})
	# items always quote one unit: the quantity spinner does not invalidate an item quote
	assert_str(MarketModel.quote_key_of("item", ITEM, 9)).is_equal(MarketModel.quote_key_of("item", ITEM, 1))
	assert_str(MarketModel.quote_key_of("material", "refine_ore", 9)).is_not_equal(MarketModel.quote_key_of("material", "refine_ore", 10))


# ------------------------------------------------------------------ listing view model

func test_search_line_and_detail_come_from_the_listing() -> void:
	var mk: MarketModel = _model()
	var l: Dictionary = item_listing(L1, "active", false, true)
	var line: String = mk.search_line(l)
	assert_str(line).contains("【魔法】iLv 20").contains("1,200 金幣").contains("賣家 <b>甲</b>")
	assert_str(mk.search_line(ore_listing(L2))).starts_with("精煉礦 ×50").contains("300 金幣")
	var lines: Array[String] = mk.detail_lines(l, NOW, true)
	assert_str("\n".join(lines)).contains("售價 1,200 金幣").contains("剩餘 47 小時 5 分")
	# clock not synced yet: no countdown
	assert_str("\n".join(mk.detail_lines(l, 0, false))).not_contains("剩餘")


func test_status_and_action_per_listing_state() -> void:
	var active: Dictionary = item_listing(L1, "active", true, true)
	assert_str(MarketModel.status_text(active, NOW, true)).is_equal("販售中（剩 47 小時 5 分）")
	assert_str(MarketModel.status_text(active, NOW + 48 * HOUR, true)).is_equal("已到期，等待退回")
	assert_str(MarketModel.status_text(active, 0, false)).is_equal("販售中")
	assert_str(MarketModel.action_for(active)).is_equal("cancel")
	var sold: Dictionary = item_listing(L1, "sold", true, false)
	assert_str(MarketModel.status_text(sold, NOW, true)).is_equal("已售出：手續費 60，實收 1,140 金幣")
	assert_str(MarketModel.action_for(sold)).is_equal("")
	var held: Dictionary = item_listing(L1, "expired", true, true)
	assert_str(MarketModel.status_text(held, NOW, true)).contains("背包已滿")
	assert_str(MarketModel.action_for(held)).is_equal("claim")
	var back: Dictionary = item_listing(L1, "expired", true, false)
	assert_str(MarketModel.status_text(back, NOW, true)).is_equal("已過期，已退回")
	assert_str(MarketModel.action_for(back)).is_equal("")
	assert_str(MarketModel.status_text(item_listing(L1, "cancelled", true, false), NOW, true)).is_equal("已下架")
	assert_str(MarketModel.time_left(NOW + 59_000, NOW)).is_equal("不到 1 分")
	assert_str(MarketModel.time_left(NOW + 12 * 60_000, NOW)).is_equal("12 分")


func test_mine_summary_conditions_and_quote_text() -> void:
	var mk: MarketModel = _model()
	assert_str(mk.summary_text()).is_equal("讀取中…")
	mk.load_mine(mine_body([item_listing(L1, "active", true, true)]))
	assert_str(mk.summary_text()).is_equal("掛單 1 / 10　今日已購 2 / 30 筆（台灣時間 0 點重置）")
	assert_str(mk.conditions_text()).contains("Lv 20 以上").contains("10 小時以上").contains("12.5 小時").contains("可以上架")
	assert_bool(mk.can_list()).is_true()
	mk.load_quote({"minPrice": 40, "maxPrice": 40000, "medianUnit": null, "feePct": 5}, "item|x|1")
	assert_str(mk.quote_text()).contains("允許售價：40 – 40,000 金幣").contains("近期沒有成交紀錄").contains("手續費 5%")
	mk.load_quote({"minPrice": 40, "maxPrice": 4000, "medianUnit": 120.5, "feePct": 5}, "item|x|1")
	assert_str(mk.quote_text()).contains("中位數：120.5 金幣")
	assert_bool(mk.has_quote("item|x|1")).is_true()
	assert_bool(mk.has_quote("item|y|1")).is_false()
	# fee and net are the server's, shown only for the price they were asked with
	assert_dict(mk.quoted_fee(1001)).is_empty()
	mk.load_quote({"minPrice": 40, "maxPrice": 4000, "medianUnit": null, "feePct": 5, "price": 1001, "fee": 51, "net": 950}, "item|x|1")
	assert_str(mk.quote_text()).contains("以 1,001 金幣成交：手續費 51，實收 950 金幣")
	assert_dict(mk.quoted_fee(1001)).is_equal({"fee": 51, "net": 950})
	assert_dict(mk.quoted_fee(1002)).is_empty()
	# a refusal replaces the quote: the zh-TW message, no listing
	mk.load_quote_refusal("MARKET_ITEM_RARITY", "item|x|1")
	assert_bool(mk.has_quote("item|x|1")).is_false()
	assert_str(mk.refusal_for("item|x|1")).is_equal("MARKET_ITEM_RARITY")
	assert_str(mk.refusal_for("item|y|1")).is_empty()
	assert_str(mk.quote_text()).is_equal("無法上架：" + ErrorMessages.text("MARKET_ITEM_RARITY"))
	mk.clear_quote()
	assert_str(mk.refusal_for("item|x|1")).is_empty()


func test_write_answers_update_mine_and_search() -> void:
	var mk: MarketModel = _model()
	mk.load_mine(mine_body([]))
	mk.load_search({"page": 1, "pageSize": 20, "total": 41, "listings": [item_listing(L1, "active", false, true), ore_listing(L2)]}, {})
	assert_int(mk.page_count()).is_equal(3)
	# own new listing joins "mine"
	mk.apply_write({"listing": item_listing("L3", "active", true, true)})
	assert_str(Js.s(mk.my_listings()[0], "id")).is_equal("L3")
	# a buy: the listing leaves the results, the purchase count is the server's
	mk.apply_write({"listing": item_listing(L1, "sold", false, false), "boughtToday": 3})
	assert_int(mk.search_listings().size()).is_equal(1)
	assert_int(Js.i(mk.mine, "boughtToday")).is_equal(3)
	mk.mark_gone(L2)
	assert_bool(mk.search_listings().is_empty()).is_true()


# ------------------------------------------------------------------ notices

func test_sold_and_expired_notices() -> void:
	var mk: MarketModel = _model()
	mk.load_mine(mine_body([item_listing(L1, "active", true, true)]))
	var t: String = mk.on_sold({"listingId": L1, "kind": "item", "goodsId": "sword_20", "quantity": 1, "price": 1200, "fee": 60, "net": 1140})
	assert_str(t).contains("以 1,200 金幣售出").contains("手續費 60").contains("實收 1,140 金幣")
	# an unknown listing is named from the message's goods
	var t2: String = mk.on_sold({"listingId": "zz", "kind": "material", "goodsId": "refine_ore", "quantity": 50, "price": 300, "fee": 15, "net": 285})
	assert_str(t2).contains("精煉礦 ×50")
	var t3: String = mk.on_expired({"listingId": L1, "returned": false})
	assert_str(t3).contains("背包已滿").contains("領回")
	assert_str(mk.on_expired({"listingId": L1, "returned": true})).contains("已退回")
	assert_int(mk.notices.size()).is_equal(4)
	assert_str(Js.s(mk.notices[0], "kind")).is_equal("expired")
	for i: int in 30:
		mk.on_expired({"listingId": "x%d" % i, "returned": true})
	assert_int(mk.notices.size()).is_equal(MarketModel.MAX_NOTICES)


# ------------------------------------------------------------------ Online glue

var _t: int = 0


func _clock() -> int:
	return _t


func _new_sock() -> WsSocket:
	return FakeWsSocket.new()


func _tok() -> String:
	return "A"


func _online() -> Array:
	var fake: FakeTransport = FakeTransport.new()
	var api: ApiClient = ApiClient.new(fake, "http://test/v1")
	api.access_token = "A"
	var ws: WsClient = WsClient.new("ws://h/v1/ws", _new_sock, _tok, _clock)
	var machine: SessionMachine = SessionMachine.new(api, TokenStore.new("user://test_market.cfg"), func() -> float: return 0.0)
	var o: Online = auto_free(Online.new())
	o.setup(api, ws, machine, ClientData.load_default(), _clock)
	o.set_account(ME)
	return [o, fake, machine]


func test_market_sold_over_ws_notifies_and_refetches_mine() -> void:
	var parts: Array = _online()
	var o: Online = parts[0]
	var fake: FakeTransport = parts[1]
	var sold: Dictionary = item_listing(L1, "sold", true, false)
	fake.on("GET /market/mine", [FakeTransport.ok(mine_body([sold]))])
	var heard: Array[String] = []
	o.market_notice.connect(func(t: String) -> void: heard.append(t))
	o.ws.handle_text(JSON.stringify({"type": "market.sold", "data": {"listingId": L1, "kind": "item", "goodsId": "sword_20", "quantity": 1, "price": 1200, "fee": 60, "net": 1140}}))
	await await_millis(20)
	assert_int(heard.size()).is_equal(1)
	assert_str(heard[0]).contains("實收 1,140 金幣")
	assert_array(fake.paths()).contains(["GET /market/mine"])
	assert_str(Js.s(o.market.my_listings()[0], "status")).is_equal("sold")
	# state.invalidate market.* also refetches the own listings
	var before: int = fake.paths().size()
	o.ws.handle_text(JSON.stringify({"type": "state.invalidate", "data": {"reason": "market.expired"}}))
	await await_millis(20)
	assert_array(fake.paths().slice(before)).contains(["GET /market/mine"])
	# market.expired (held: bag full) -> claim notice
	o.ws.handle_text(JSON.stringify({"type": "market.expired", "data": {"listingId": L1, "returned": false}}))
	await await_millis(20)
	assert_str(heard[-1]).contains("領回")


func test_buy_and_list_send_intents_only() -> void:
	var parts: Array = _online()
	var o: Online = parts[0]
	var fake: FakeTransport = parts[1]
	fake.on("POST /market/buy", [FakeTransport.err(409, "MARKET_LISTING_UNAVAILABLE")])
	o.market.load_search({"page": 1, "pageSize": 20, "total": 1, "listings": [item_listing(L1, "active", false, true)]}, {})
	var r: ApiResponse = await o.market_buy(L1)
	assert_str(r.error_code).is_equal("MARKET_LISTING_UNAVAILABLE")
	assert_bool(o.market.search_listings().is_empty()).is_true()
	assert_str(fake.calls[0]["body"]).is_equal(JSON.stringify({"listingId": L1}))
	assert_str(fake.header(0, "Idempotency-Key")).is_not_empty()
	fake.on("POST /market/list", [FakeTransport.ok({"stateVersion": 9, "gold": 5000, "materials": {}, "runes": {}, "listing": ore_listing(L2)})])
	fake.on("GET /market/mine", [FakeTransport.ok(mine_body([]))])
	var lr: ApiResponse = await o.market_list("material", "refine_ore", 50, 300)
	assert_bool(lr.is_ok()).is_true()
	var raw: String = fake.calls[1]["body"]
	var body: Dictionary = Js.parse(raw)
	assert_dict(body).is_equal({"kind": "material", "goodsId": "refine_ore", "quantity": 50.0, "price": 300.0})


func test_quote_sends_the_price_and_keeps_refusals() -> void:
	var parts: Array = _online()
	var o: Online = parts[0]
	var fake: FakeTransport = parts[1]
	fake.on("GET /market/quote?kind=item&itemId=%s&price=900" % ITEM, [FakeTransport.ok({"minPrice": 40, "maxPrice": 4000, "medianUnit": null, "feePct": 5, "price": 900, "fee": 45, "net": 855})])
	var r: ApiResponse = await o.market_quote("item", ITEM, 1, 900)
	assert_bool(r.is_ok()).is_true()
	assert_dict(o.market.quoted_fee(900)).is_equal({"fee": 45, "net": 855})
	fake.on("GET /market/quote?kind=item&itemId=%s&price=900" % ITEM, [FakeTransport.err(409, "MARKET_ITEM_BOUND")])
	await o.market_quote("item", ITEM, 1, 900)
	assert_str(o.market.refusal_for(MarketModel.quote_key_of("item", ITEM, 1))).is_equal("MARKET_ITEM_BOUND")
	# a transient failure (no code / rate limit) is not a refusal
	fake.on("GET /market/quote?kind=rune&goodsId=split&quantity=1&price=5", [FakeTransport.err(429, "RATE_LIMITED")])
	await o.market_quote("rune", "split", 1, 5)
	assert_str(o.market.refusal_for(MarketModel.quote_key_of("rune", "split", 1))).is_empty()


func test_mine_and_search_server_time_sync_the_clock_without_ws() -> void:
	var parts: Array = _online()
	var o: Online = parts[0]
	var fake: FakeTransport = parts[1]
	_t = 5_000
	var body: Dictionary = mine_body([item_listing(L1, "active", true, true)])
	body["serverTime"] = NOW
	fake.on("GET /market/mine", [FakeTransport.ok(body)])
	assert_bool(o.ws.clock.synced).is_false()
	await o.refresh_market_mine()
	assert_bool(o.ws.clock.synced).is_true()
	assert_int(o.server_ms()).is_equal(NOW)
	_t = 5_000 + 60_000
	assert_int(o.server_ms()).is_equal(NOW + 60_000)
	assert_str(MarketModel.status_text(o.market.my_listings()[0], o.server_ms(), o.ws.clock.synced)).is_equal("販售中（剩 47 小時 4 分）")
	# a synced clock (WS) is not overwritten by a later REST stamp
	fake.on("GET /market/search?page=1", [FakeTransport.ok({"serverTime": NOW + 999_999, "page": 1, "pageSize": 20, "total": 0, "listings": []})])
	await o.market_search({}, 1)
	assert_int(o.server_ms()).is_equal(NOW + 60_000)
	# a fresh client syncs from the search too
	var p2: Array = _online()
	var o2: Online = p2[0]
	var f2: FakeTransport = p2[1]
	f2.on("GET /market/search?page=1", [FakeTransport.ok({"serverTime": NOW, "page": 1, "pageSize": 20, "total": 0, "listings": []})])
	await o2.market_search({}, 1)
	assert_bool(o2.ws.clock.synced).is_true()
	assert_int(o2.server_ms()).is_equal(NOW)
	_t = 0


func test_panel_model_applies_market_answers() -> void:
	var m: PanelModel = PanelModel.from_me(PanelFixture.me())
	# listing an item: it leaves the bag (escrow)
	var l: Dictionary = item_listing(L1, "active", true, true)
	l["item"] = PanelFixture.item(PanelFixture.SWORD, "sword_10", "weapon", "epic", "market", null)
	m.apply_market({"stateVersion": 8, "gold": 5000, "materials": {"refine_ore": 4}, "runes": {"split": 1}, "listing": l})
	assert_bool(m.find_item(PanelFixture.SWORD).is_empty()).is_true()
	assert_int(m.runes.size()).is_equal(1)
	# a buy: the bought item is in the bag, gold from the server
	var bought: Dictionary = PanelFixture.item(ITEM, "sword_20", "weapon", "magic", "inventory", null)
	m.apply_market({"stateVersion": 9, "gold": 3800, "materials": {}, "runes": {}, "listing": item_listing(L2, "sold", false, false), "item": bought, "boughtToday": 1})
	assert_int(m.gold).is_equal(3800)
	assert_bool(m.find_item(ITEM).is_empty()).is_false()
	# an older answer does not roll the state back
	m.apply_market({"stateVersion": 5, "gold": 1, "listing": {}})
	assert_int(m.gold).is_equal(3800)


# ------------------------------------------------------------------ market page

func _panel() -> Array:
	var parts: Array = _online()
	var o: Online = parts[0]
	var panel: PanelWindow = auto_free(PanelWindow.new())
	panel.visible = false
	panel.online = o
	add_child(panel)
	panel.setup(o.api, PanelFixture.me(), ClientData.load_default(), ArtLibrary.load_default(), 1.0)
	return [panel, o, parts[1]]


func test_page_search_buy_failure_and_listing_needs_a_quote() -> void:
	var lp: Array = _panel()
	var panel: PanelWindow = lp[0]
	var o: Online = lp[1]
	var fake: FakeTransport = lp[2]
	var tab: MarketTab = panel.page("market")
	fake.on("GET /market/search?kind=item&slot=weapon&sort=price_desc&page=1", [FakeTransport.ok({"page": 1, "pageSize": 20, "total": 1, "listings": [item_listing(L1, "active", false, true)]})])
	tab.kind_opt.select(1)
	tab.kind_opt.item_selected.emit(1)
	tab.slot_opt.select(1)
	tab.slot_opt.item_selected.emit(1)
	tab.sort_opt.select(2)
	tab.sort_opt.item_selected.emit(2)
	var r: ApiResponse = await tab.search(1)
	assert_bool(r.is_ok()).is_true()
	assert_int(tab.results.item_count).is_equal(1)
	assert_str(tab.page_label.text).is_equal("第 1 / 1 頁（共 1 筆）")
	tab.select_listing(L1)
	assert_str(tab.buy_button.text).is_equal("購買（1,200 金幣）")
	tab.ask_buy(L1)
	assert_str(tab.confirm_dialog.dialog_text).contains("1,200 金幣").contains("<b>甲</b>")
	tab.confirm_dialog.hide()
	fake.on("POST /market/buy", [FakeTransport.err(409, "MARKET_DAILY_LIMIT")])
	fake.on("GET /market/mine", [FakeTransport.ok(mine_body([]))])
	var gold: int = panel.model.gold
	var br: ApiResponse = await tab.buy(L1)
	assert_str(br.error_code).is_equal("MARKET_DAILY_LIMIT")
	assert_str(panel.status_text).is_equal(ErrorMessages.text("MARKET_DAILY_LIMIT"))
	assert_int(panel.model.gold).is_equal(gold)
	# listing without a quote is stopped on this side; with one, the range bounds the price
	tab.prepare_item(PanelFixture.BOOTS)
	assert_str(tab.view).is_equal("list")
	assert_bool(tab.list_button.disabled).is_true()
	tab.ask_list()
	assert_str(panel.status_text).is_equal(ErrorMessages.text("MARKET_QUOTE_REQUIRED"))
	# new goods: the range is asked first without a price, a valid price (here the floor:
	# no history) is prefilled and quoted for its fee / net
	var boots: String = "GET /market/quote?kind=item&itemId=" + PanelFixture.BOOTS
	fake.on(boots, [FakeTransport.ok({"minPrice": 40, "maxPrice": 40000, "medianUnit": null, "feePct": 5})])
	fake.on(boots + "&price=40", [FakeTransport.ok({"minPrice": 40, "maxPrice": 40000, "medianUnit": null, "feePct": 5, "price": 40, "fee": 2, "net": 38})])
	await tab.fetch_quote()
	assert_bool(tab.quote_debounce.is_stopped()).is_true()
	assert_bool(tab.list_button.disabled).is_false()
	assert_int(roundi(tab.price_spin.min_value)).is_equal(40)
	assert_int(roundi(tab.price_spin.max_value)).is_equal(40000)
	assert_int(roundi(tab.price_spin.value)).is_equal(40)
	assert_str(tab.quote_label.text).contains("手續費 5%").contains("以 40 金幣成交：手續費 2，實收 38 金幣")
	# typing a price re-quotes after the debounce; the fee / net shown are the server's
	fake.on(boots + "&price=1500", [FakeTransport.ok({"minPrice": 40, "maxPrice": 40000, "medianUnit": null, "feePct": 5, "price": 1500, "fee": 75, "net": 1425})])
	var before: int = fake.calls.size()
	tab.price_spin.value = 1500
	assert_bool(tab.quote_debounce.is_stopped()).is_false()
	assert_int(fake.calls.size()).is_equal(before)
	await await_millis(int(MarketTab.QUOTE_DEBOUNCE_SEC * 1000) + 200)
	assert_array(fake.paths().slice(before)).is_equal([boots + "&price=1500"])
	assert_str(tab.quote_label.text).contains("手續費 75，實收 1,425 金幣")
	tab.ask_list()
	assert_str(tab.confirm_dialog.dialog_text).contains("1,500 金幣").contains("手續費 75").contains("實收 1,425 金幣")
	tab.confirm_dialog.hide()
	# a price outside the range (the range moved): the quote is still 200 with its
	# priceError; the field moves into the range and the quote is asked again
	fake.on(boots + "&price=1500", [FakeTransport.ok({"minPrice": 2000, "maxPrice": 5000, "medianUnit": null, "feePct": 5, "price": 1500, "fee": 75, "net": 1425, "priceError": "MARKET_PRICE_TOO_LOW"})])
	fake.on(boots + "&price=2000", [FakeTransport.ok({"minPrice": 2000, "maxPrice": 5000, "medianUnit": null, "feePct": 5, "price": 2000, "fee": 100, "net": 1900, "priceError": null})])
	await tab.fetch_quote()
	assert_int(roundi(tab.price_spin.value)).is_equal(2000)
	assert_int(roundi(tab.price_spin.min_value)).is_equal(2000)
	assert_str(panel.status_text).is_equal("%s：售價需在 2,000 – 5,000 金幣之間，已調整為 2,000" % ErrorMessages.text("MARKET_PRICE_TOO_LOW"))
	assert_bool(tab.list_button.disabled).is_false()
	# the list itself refused with the range in its details (409): same move, no listing
	var refusal: ApiResponse = ApiResponse.from_http(409, JSON.stringify({"error": {"code": "MARKET_PRICE_TOO_LOW", "message": "x", "details": {"minPrice": 2500, "maxPrice": 5000}}}))
	fake.on("POST /market/list", [refusal])
	fake.on(boots + "&price=2500", [FakeTransport.ok({"minPrice": 2500, "maxPrice": 5000, "medianUnit": null, "feePct": 5, "price": 2500, "fee": 125, "net": 2375, "priceError": null})])
	var lr: ApiResponse = await tab.list_now(2000)
	assert_bool(lr.is_ok()).is_false()
	assert_int(roundi(tab.price_spin.value)).is_equal(2500)
	assert_str(panel.status_text).contains("2,500 – 5,000").contains("已調整為 2,500").contains("確認後再上架")
	assert_str(tab.quote_label.text).contains("手續費 125，實收 2,375 金幣")
	# an unlistable item: the server's refusal (zh-TW) and no listing
	tab.prepare_item(PanelFixture.SWORD)
	var sword: String = "GET /market/quote?kind=item&itemId=" + PanelFixture.SWORD
	fake.on(sword, [FakeTransport.err(409, "MARKET_ITEM_RARITY")])
	await tab.fetch_quote()
	assert_str(tab.quote_label.text).contains(ErrorMessages.text("MARKET_ITEM_RARITY"))
	assert_bool(tab.list_button.disabled).is_true()
	assert_str(panel.status_text).is_equal(ErrorMessages.text("MARKET_ITEM_RARITY"))
	var n: int = fake.calls.size()
	tab.ask_list()
	assert_int(fake.calls.size()).is_equal(n)
	assert_str(panel.status_text).is_equal(ErrorMessages.text("MARKET_ITEM_RARITY"))
	# a market notice reaches the panel's status line and the page's notice list
	o.ws.handle_text(JSON.stringify({"type": "market.expired", "data": {"listingId": L1, "returned": true}}))
	await await_millis(20)
	assert_str(panel.status_text).contains("已退回")


func test_every_market_error_code_has_a_message() -> void:
	for c: String in MARKET_CODES:
		assert_bool(ErrorMessages.has_code(c)).override_failure_message(c).is_true()
		assert_str(ErrorMessages.text(c)).is_not_equal("操作失敗（%s）" % c)
	assert_str(ErrorMessages.text("MARKET_ITEM_RARITY")).contains("史詩以上不能交易")
