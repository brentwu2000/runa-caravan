extends GdUnitTestSuite
## M13 GDD gaps on the client: the NPC shop page (GET /shop, POST /shop/buy), soul-card
## extraction from the bag (confirm first: the item is destroyed), and the respec status
## (today's free respec or the server's gold cost; a paid respec asks first).

var fake: FakeTransport
var panel: PanelWindow

const CATALOGUE: Dictionary = {
	"day": "2027-01-01",
	"items": [
		{"id": "identifyScroll", "price": 1500, "dailyLimit": 10, "boughtToday": 2, "remaining": 8},
		{"id": "guardStone", "price": 80000, "dailyLimit": 2, "boughtToday": 0, "remaining": 2},
		{"id": "cardTongs", "price": 120000, "dailyLimit": 1, "boughtToday": 1, "remaining": 0},
	],
}


func _me(free_left: int) -> Dictionary:
	var me: Dictionary = PanelFixture.me()
	var p: Dictionary = me["player"]
	p["respec"] = {"freeLeft": free_left, "nextCost": {
		PanelFixture.C0: 0 if free_left > 0 else 12000,
		PanelFixture.C1: 0 if free_left > 0 else 11000,
	}}
	return me


func _open(me: Dictionary) -> void:
	fake = FakeTransport.new()
	var api: ApiClient = ApiClient.new(fake, "http://test/v1")
	api.access_token = "A"
	panel = auto_free(PanelWindow.new())
	panel.visible = false
	add_child(panel)
	panel.setup(api, me, ClientData.load_default(), ArtLibrary.load_default(), 1.0)


# ------------------------------------------------------------------ pure helpers

func test_shop_model_clamps_to_remaining_and_gold() -> void:
	var shop: ShopModel = ShopModel.new()
	shop.load_catalogue(CATALOGUE)
	assert_bool(shop.loaded).is_true()
	assert_int(shop.entries.size()).is_equal(3)
	var scroll: Dictionary = shop.entry("identifyScroll")
	assert_int(ShopModel.max_buy(scroll, 5000)).is_equal(3)
	assert_int(ShopModel.max_buy(scroll, 1_000_000)).is_equal(8)
	assert_str(ShopModel.remaining_text(scroll)).is_equal("今日剩 8 / 10")
	assert_str(ShopModel.blocked_reason(shop.entry("guardStone"), 5000)).is_equal("金幣不足")
	assert_str(ShopModel.blocked_reason(shop.entry("cardTongs"), 999999)).is_equal("今日已售完")
	assert_str(ShopModel.blocked_reason(scroll, 5000)).is_equal("")
	shop.apply_buy({"itemId": "identifyScroll", "remaining": 5})
	assert_int(Js.i(shop.entry("identifyScroll"), "remaining")).is_equal(5)
	assert_int(Js.i(shop.entry("identifyScroll"), "boughtToday")).is_equal(5)


func test_respec_hint_and_cost_follow_the_server() -> void:
	var m: PanelModel = PanelModel.from_me(_me(1))
	assert_int(m.respec_cost(PanelFixture.C0)).is_equal(0)
	assert_str(m.respec_hint(PanelFixture.C0)).contains("今日免費 1 次")
	m.apply_respec({"respec": {"freeLeft": 0, "nextCost": {PanelFixture.C0: 12000}}})
	assert_int(m.respec_cost(PanelFixture.C0)).is_equal(12000)
	assert_str(m.respec_hint(PanelFixture.C0)).contains("12,000 金幣")
	# no status from the server (older answer): unknown, no confirmation possible
	assert_int(PanelModel.from_me(PanelFixture.me()).respec_cost(PanelFixture.C0)).is_equal(-1)


func test_extract_response_removes_item_and_returns_cards() -> void:
	var m: PanelModel = PanelModel.from_me(_me(1))
	m.apply_extract({"stateVersion": 9, "destroyedItemId": PanelFixture.SWORD, "extracted": ["windmill_moth_card"],
		"cards": {"windmill_moth_card": {"count": 2, "gold": 0}}, "materials": {"refine_ore": 4, "cardTongs": 0}})
	assert_bool(m.find_item(PanelFixture.SWORD).is_empty()).is_true()
	assert_int(m.loose_cards("windmill_moth_card")).is_equal(2)
	assert_int(m.material("cardTongs")).is_equal(0)
	assert_int(m.state_version).is_equal(9)


func test_confirm_texts_name_the_cost_and_the_loss() -> void:
	var names: ClientData = ClientData.load_default()
	var it: Dictionary = PanelFixture.item(PanelFixture.SWORD, "sword_10", "weapon", "epic", "inventory", null)
	it["cards"] = [{"id": "windmill_moth_card"}, {"id": "windmill_moth_card", "gold": true}]
	var cards: Array[String] = ConfirmText.card_names(it, names)
	assert_int(cards.size()).is_equal(2)
	assert_str(cards[1]).ends_with("（金）")
	var t: String = ConfirmText.extract("長劍", cards, 1)
	assert_str(t).contains("毀掉")
	assert_str(t).contains("持有抽魂鉗 1")
	assert_str(ConfirmText.paid_respec("劍衛 Lv 12", "屬性點", 12000)).contains("12,000 金幣")


# ------------------------------------------------------------------ pages over a fake server

func test_shop_page_lists_and_buys() -> void:
	_open(_me(1))
	var shop: ShopTab = panel.page("shop")
	fake.on("GET /shop", [FakeTransport.ok(CATALOGUE)])
	await shop.load_catalogue()
	assert_int(shop.rows_box.get_child_count()).is_equal(3)
	fake.on("POST /shop/buy", [FakeTransport.ok({"stateVersion": 8, "gold": 2000, "materials": {"refine_ore": 4, "identifyScroll": 2},
		"itemId": "identifyScroll", "quantity": 2, "costGold": 3000, "remaining": 6})])
	await shop.buy_item("identifyScroll", 2)
	assert_int(panel.model.gold).is_equal(2000)
	assert_int(panel.model.material("identifyScroll")).is_equal(2)
	assert_int(Js.i(shop.shop.entry("identifyScroll"), "remaining")).is_equal(6)
	assert_str(panel.status_text).contains("購買 鑑定卷軸 ×2")
	var body_text: String = fake.calls[fake.calls.size() - 1]["body"]
	var sent: Dictionary = JSON.parse_string(body_text)
	assert_str(Js.s(sent, "itemId")).is_equal("identifyScroll")
	assert_int(Js.i(sent, "quantity")).is_equal(2)
	assert_str(fake.header(fake.calls.size() - 1, "Idempotency-Key")).is_not_empty()


func test_shop_daily_limit_error_reloads_the_catalogue() -> void:
	_open(_me(1))
	var shop: ShopTab = panel.page("shop")
	fake.on("GET /shop", [FakeTransport.ok(CATALOGUE)])
	fake.on("POST /shop/buy", [FakeTransport.err(409, "SHOP_DAILY_LIMIT")])
	await shop.buy_item("guardStone", 1)
	assert_str(panel.status_text).is_equal("今天的購買數量已達上限")
	assert_int(panel.model.gold).is_equal(5000)
	assert_array(fake.paths()).contains(["GET /shop"])


func test_paid_respec_asks_first_free_one_does_not() -> void:
	_open(_me(0))
	var eq: EquipTab = panel.page("equip")
	assert_str(eq.respec_label.text).contains("12,000 金幣")
	await eq.reset_attributes()
	assert_int(fake.calls.size()).is_equal(0)
	assert_str(eq.pending_confirm_text()).contains("12,000 金幣")
	var ch: Dictionary = PanelFixture.member(PanelFixture.C0, 0, "blade_guard", 12, [])
	fake.on("POST /party/stats", [FakeTransport.ok({"stateVersion": 9, "gold": 0, "character": ch, "feeGold": 12000,
		"respec": {"freeLeft": 0, "nextCost": {PanelFixture.C0: 12000}}})])
	eq.accept_confirm()
	await get_tree().process_frame
	await get_tree().process_frame
	assert_array(fake.paths()).contains(["POST /party/stats"])
	assert_str(panel.status_text).contains("花費 12,000 金幣")

	_open(_me(1))
	var sk: SkillsTab = panel.page("skills")
	assert_str(sk.respec_label.text).contains("今日免費 1 次")
	fake.on("POST /party/skills", [FakeTransport.ok({"stateVersion": 9, "gold": 5000, "character": ch, "feeGold": 0,
		"respec": {"freeLeft": 0, "nextCost": {PanelFixture.C0: 12000}}})])
	await sk.reset_skills()
	assert_str(sk.pending_confirm_text()).is_equal("")
	assert_array(fake.paths()).contains(["POST /party/skills"])
	assert_int(panel.model.respec_cost(PanelFixture.C0)).is_equal(12000)


func test_bag_extract_button_confirms_then_destroys() -> void:
	var me: Dictionary = _me(1)
	var bag_items: Array = me["bag"]
	var sword: Dictionary = bag_items[0]
	sword["cards"] = [{"id": "windmill_moth_card"}]
	_open(me)
	var bag: BagTab = panel.page("bag")
	bag.select_items([PanelFixture.BOOTS])
	assert_bool(bag.extract_button.visible).is_false()
	bag.select_items([PanelFixture.SWORD])
	assert_bool(bag.extract_button.visible).is_true()
	bag.extract_selected()
	assert_str(bag.pending_confirm_text()).contains("毀掉")
	assert_int(fake.calls.size()).is_equal(0)
	fake.on("POST /items/extract-cards", [FakeTransport.ok({"stateVersion": 9, "destroyedItemId": PanelFixture.SWORD,
		"extracted": ["windmill_moth_card"], "cards": {"windmill_moth_card": {"count": 2, "gold": 0}}, "materials": {"refine_ore": 4, "cardTongs": 0}})])
	bag.accept_confirm()
	await get_tree().process_frame
	await get_tree().process_frame
	assert_bool(panel.model.find_item(PanelFixture.SWORD).is_empty()).is_true()
	assert_int(panel.model.loose_cards("windmill_moth_card")).is_equal(2)
	assert_str(panel.status_text).contains("已取出魂卡")
