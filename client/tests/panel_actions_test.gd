extends GdUnitTestSuite
## PanelActions: API calls, settle-required retry, model updates only on success.

var fake: FakeTransport
var api: ApiClient
var model: PanelModel
var actions: PanelActions
var settled_count: int = 0


func _settle_ok() -> ApiResponse:
	return FakeTransport.ok({
		"summary": {"requestedMapId": "wheatfield_2", "mapId": "wheatfield_2", "fallback": false, "canClear": true},
		"script": [],
		"state": {"stateVersion": 20, "level": 12, "gold": 5100, "mapId": "wheatfield_2", "unlockedMaps": ["wheatfield_1", "wheatfield_2"], "party": [], "newItems": [], "destroyedItemIds": [], "cards": {}, "materials": {"refine_ore": 4}, "runes": {"split": 1, "leech": 2}},
	})


func _equip_ok() -> ApiResponse:
	return FakeTransport.ok({"stateVersion": 21, "gold": 5100, "character": PanelFixture.member(PanelFixture.C0, 0, "blade_guard", 12, [
		PanelFixture.item(PanelFixture.SWORD, "sword_10", "weapon", "epic", "equipped", PanelFixture.C0),
	])})


func _body(i: int) -> Dictionary:
	var text: String = fake.calls[i]["body"]
	var v: Variant = Js.parse(text)
	return v if v is Dictionary else {}


func before_test() -> void:
	fake = FakeTransport.new()
	api = ApiClient.new(fake, "http://test/v1")
	api.access_token = "A"
	model = PanelModel.from_me(PanelFixture.me())
	actions = PanelActions.new(api, model)
	settled_count = 0
	actions.settled.connect(func(_b: Dictionary) -> void: settled_count += 1)


func test_settle_required_settles_then_retries_once_with_a_new_key() -> void:
	fake.on("POST /party/equip", [FakeTransport.err(409, "SETTLE_REQUIRED"), _equip_ok()])
	fake.on("POST /idle/settle", [_settle_ok()])
	var r: ApiResponse = await actions.equip(PanelFixture.C0, "weapon", PanelFixture.SWORD)
	assert_bool(r.is_ok()).is_true()
	assert_array(fake.paths()).is_equal(["POST /party/equip", "POST /idle/settle", "POST /party/equip"])
	assert_str(fake.header(0, "Idempotency-Key")).is_not_equal(fake.header(2, "Idempotency-Key"))
	assert_int(actions.last_attempts).is_equal(2)
	assert_int(settled_count).is_equal(1)
	assert_str(Js.s(model.equipped(PanelFixture.C0, "weapon"), "id")).is_equal(PanelFixture.SWORD)
	assert_int(model.gold).is_equal(5100)


func test_settle_too_soon_still_retries() -> void:
	fake.on("POST /idle/map", [FakeTransport.err(409, "SETTLE_REQUIRED"), FakeTransport.ok({"mapId": "wheatfield_1", "stateVersion": 30})])
	fake.on("POST /idle/settle", [FakeTransport.err(429, "SETTLE_TOO_SOON", PackedStringArray(["Retry-After: 4"]))])
	var r: ApiResponse = await actions.change_map("wheatfield_1")
	assert_bool(r.is_ok()).is_true()
	assert_str(model.map_id).is_equal("wheatfield_1")
	assert_int(fake.calls.size()).is_equal(3)


func test_retries_only_once() -> void:
	fake.on("POST /party/class-change", [FakeTransport.err(409, "SETTLE_REQUIRED")])
	fake.on("POST /idle/settle", [_settle_ok()])
	var r: ApiResponse = await actions.class_change(PanelFixture.C0, "blade_guard")
	assert_str(r.error_code).is_equal("SETTLE_REQUIRED")
	assert_array(fake.paths()).is_equal(["POST /party/class-change", "POST /idle/settle", "POST /party/class-change"])


## M18: a class change hands out the starter weapon as ids only; the bag is fetched again.
func test_class_change_with_starter_weapon_reloads_the_bag() -> void:
	var c0: Dictionary = model.member(PanelFixture.C0).duplicate(true)
	c0["classId"] = "shadowstep"
	fake.on("POST /party/class-change", [FakeTransport.ok({"stateVersion": 9, "character": c0, "unequippedItemIds": [], "grantedItemIds": ["00000000-0000-4000-8000-0000000000aa"], "pointsReset": true})])
	var me: Dictionary = PanelFixture.me()
	var starter: Dictionary = PanelFixture.item("00000000-0000-4000-8000-0000000000aa", "sword_1", "weapon", "common", "inventory", null)
	var bag: Array = Js.arr(me, "bag")
	bag.append(starter)
	fake.on("GET /me", [FakeTransport.ok(me)])
	var r: ApiResponse = await actions.class_change(PanelFixture.C0, "shadowstep")
	assert_bool(r.is_ok()).is_true()
	assert_array(fake.paths()).is_equal(["POST /party/class-change", "GET /me"])
	assert_bool(model.find_item("00000000-0000-4000-8000-0000000000aa").is_empty()).is_false()


func test_failed_settle_does_not_retry_and_model_is_unchanged() -> void:
	fake.on("POST /party/skills", [FakeTransport.err(409, "SETTLE_REQUIRED")])
	fake.on("POST /idle/settle", [FakeTransport.err(500, "INTERNAL_ERROR")])
	var before: String = JSON.stringify(model.party)
	var r: ApiResponse = await actions.set_runes(PanelFixture.C0, "heavy_slash", ["split", "leech"])
	assert_str(r.error_code).is_equal("SETTLE_REQUIRED")
	assert_int(fake.calls.size()).is_equal(2)
	assert_str(JSON.stringify(model.party)).is_equal(before)


func test_other_errors_are_returned_without_retry_or_model_change() -> void:
	fake.on("POST /items/refine", [FakeTransport.err(409, "NOT_ENOUGH_MATERIALS")])
	var r: ApiResponse = await actions.refine(PanelFixture.OLD_SWORD, true)
	assert_str(r.error_code).is_equal("NOT_ENOUGH_MATERIALS")
	assert_int(fake.calls.size()).is_equal(1)
	assert_int(model.material("refine_ore")).is_equal(4)
	assert_bool(actions.busy).is_false()


func test_request_bodies_match_the_server_schemas() -> void:
	fake.on("POST /party/stats", [FakeTransport.ok({"stateVersion": 2, "gold": 1, "autoBuild": false})])
	await actions.allocate(PanelFixture.C0, {"str": 3})
	await actions.set_auto_build(false)
	var raw: String = fake.calls[0]["body"]
	assert_str(raw).is_equal('{"action":"allocate","characterId":"%s","points":{"str":3}}' % PanelFixture.C0)
	assert_dict(_body(1)).is_equal({"action": "autoBuild", "enabled": false})
	assert_bool(model.auto_build).is_false()
	fake.on("POST /party/equip", [FakeTransport.ok({"stateVersion": 3, "gold": 1, "character": PanelFixture.member(PanelFixture.C0, 0, "blade_guard", 12, [])})])
	await actions.equip(PanelFixture.C0, "weapon", "")
	assert_dict(_body(2)).is_equal({"characterId": PanelFixture.C0, "slot": "weapon", "itemId": null})
	assert_bool(model.find_item(PanelFixture.OLD_SWORD).is_empty()).is_false()
	fake.on("PUT /items/filter", [FakeTransport.ok({"stateVersion": 4, "rules": []})])
	await actions.save_filter([])
	assert_dict(_body(3)).is_equal({"rules": []})
	assert_array(model.filter_rules).is_empty()
