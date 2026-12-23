extends GdUnitTestSuite
## Display names (GDD 15.1), legendary pity text (GDD 9.2) and card book region pages
## (GDD 10): ProfileFormat, PanelModel rename state, PanelActions.change_name, NameDialog.

var fake: FakeTransport
var api: ApiClient
var model: PanelModel
var actions: PanelActions
var names: ClientData


func before_test() -> void:
	fake = FakeTransport.new()
	api = ApiClient.new(fake, "http://test/v1")
	api.access_token = "A"
	model = PanelModel.from_me(PanelFixture.me())
	actions = PanelActions.new(api, model)
	names = ClientData.new()
	names.add_table("ui", JSON.stringify([
		{"id": "loot", "legendaryPity": 3000},
		{"id": "displayName", "minLength": 2, "maxLength": 12, "changeCooldownDays": 30},
	]))
	names.add_table("regions", JSON.stringify([{"id": "wheatfield", "name": "麥浪平原"}, {"id": "mossgrove", "name": "翠苔森林"}]))
	names.add_table("card_pages", JSON.stringify([
		{"id": "wheatfield", "cards": ["a_card", "b_card"], "bonusText": "經驗 +5%"},
		{"id": "mossgrove", "cards": ["c_card", "d_card", "e_card"], "bonusText": "最大生命 +5%"},
	]))


func test_pity_text_uses_the_exported_threshold() -> void:
	assert_str(ProfileFormat.pity_text(1234, names)).is_equal("傳說保底：1234 / 3000")
	assert_str(ProfileFormat.pity_text(5, ClientData.new())).is_equal("傳說保底：5")


func test_model_reads_pity_from_me_and_settle() -> void:
	var me: Dictionary = PanelFixture.me()
	var p: Dictionary = me["player"]
	p["legendaryPity"] = 42
	model.load_me(me)
	assert_int(model.legendary_pity).is_equal(42)
	model.apply_settle({"state": {"legendaryPity": 77, "party": [], "unlockedMaps": [], "materials": {}, "runes": {}}})
	assert_int(model.legendary_pity).is_equal(77)


func test_card_pages_count_registered_cards_per_region() -> void:
	var pages: Array[Dictionary] = ProfileFormat.card_pages(names, {"a_card": {"count": 1}, "b_card": {"count": 0}, "c_card": {"count": 2}})
	assert_int(pages.size()).is_equal(2)
	assert_str(ProfileFormat.page_line(pages[0])).is_equal("麥浪平原 2 / 2　完成加成：經驗 +5%（已生效）")
	assert_str(ProfileFormat.page_line(pages[1])).is_equal("翠苔森林 1 / 3　完成加成：最大生命 +5%（收齊後生效）")


func test_rename_hint_and_input_check() -> void:
	assert_str(ProfileFormat.rename_hint(false, 0, 1000)).contains("首次改名免費")
	assert_str(ProfileFormat.rename_hint(true, 500, 1000)).contains("現在可以改名")
	# 2027-01-31 00:00 UTC = 08:00 Taipei
	assert_str(ProfileFormat.rename_hint(true, 1801353600000, 0)).is_equal("下次可改名：2027/1/31 08:00")
	assert_str(ProfileFormat.name_input_error("a", names)).is_equal("名稱需為 2–12 字")
	assert_str(ProfileFormat.name_input_error("一二三四五六七八九十壹貳參", names)).is_equal("名稱需為 2–12 字")
	assert_str(ProfileFormat.name_input_error(" 小明 ", names)).is_equal("")


func test_me_without_a_chosen_name_offers_the_free_rename() -> void:
	assert_bool(model.name_chosen).is_false()
	var me: Dictionary = PanelFixture.me()
	var acc: Dictionary = me["account"]
	acc["nameChangedAt"] = 1000
	acc["nextNameChangeAt"] = 2000
	model.load_me(me)
	assert_bool(model.name_chosen).is_true()
	assert_int(model.next_name_change_at).is_equal(2000)


func test_change_name_applies_only_the_server_answer() -> void:
	fake.on("PATCH /me/name", [
		FakeTransport.err(409, "NAME_TAKEN"),
		FakeTransport.ok({"displayName": "小明", "nameChangedAt": 1000, "nextChangeAt": 2592001000}),
	])
	var bad: ApiResponse = await actions.change_name("小明")
	assert_str(bad.error_code).is_equal("NAME_TAKEN")
	assert_str(model.display_name).is_equal("旅人")
	var ok: ApiResponse = await actions.change_name("小明")
	assert_bool(ok.is_ok()).is_true()
	assert_str(model.display_name).is_equal("小明")
	assert_bool(model.name_chosen).is_true()
	assert_int(model.next_name_change_at).is_equal(2592001000)
	assert_str(fake.header(0, "Idempotency-Key")).is_not_empty()


func test_cooldown_error_names_the_next_time() -> void:
	var r: ApiResponse = ApiResponse.from_http(409, JSON.stringify({"error": {"code": "NAME_COOLDOWN", "message": "x", "details": {"nextChangeAt": 1801353600000}}}))
	var data: ClientData = ClientData.load_default()
	assert_str(ProfileFormat.rename_error(r, data)).is_equal("名稱每 30 天只能改一次，下次可改：2027/1/31 08:00")
	# the length reason uses the exported limits
	var too_long: ApiResponse = ApiResponse.from_http(400, JSON.stringify({"error": {"code": "NAME_INVALID", "message": "x", "details": {"reason": "length"}}}))
	var ui: Dictionary = data.record("ui", "displayName")
	assert_str(ProfileFormat.rename_error(too_long, data)).is_equal("名稱長度需為 %d–%d 字" % [Js.i(ui, "minLength"), Js.i(ui, "maxLength")])
	assert_str(ProfileFormat.rename_error(FakeTransport.err(400, "NAME_INVALID"))).contains("2–12 字")


func test_dialog_checks_locally_then_shows_the_server_message() -> void:
	var d: NameDialog = auto_free(NameDialog.new())
	add_child(d)
	d.setup(actions, names)
	d.field.text = "a"
	assert_bool(await d.submit()).is_false()
	assert_str(d.error_label.text).is_equal("名稱需為 2–12 字")
	assert_int(fake.calls.size()).is_equal(0)
	fake.on("PATCH /me/name", [FakeTransport.err(400, "NAME_INVALID"), FakeTransport.ok({"displayName": "小明", "nameChangedAt": 1, "nextChangeAt": 2})])
	d.field.text = "小明"
	assert_bool(await d.submit()).is_false()
	assert_str(d.error_label.text).contains("不當字詞")
	assert_bool(await d.submit()).is_true()
	assert_str(model.display_name).is_equal("小明")
