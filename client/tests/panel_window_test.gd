extends GdUnitTestSuite
## The panel window end to end over a fake transport: every page builds from GET /me,
## a failed action shows the zh-TW message and the page reverts to the server state.

var fake: FakeTransport
var panel: PanelWindow


func before_test() -> void:
	fake = FakeTransport.new()
	var api: ApiClient = ApiClient.new(fake, "http://test/v1")
	api.access_token = "A"
	panel = auto_free(PanelWindow.new())
	panel.visible = false
	add_child(panel)
	panel.setup(api, PanelFixture.me(), ClientData.load_default(), ArtLibrary.load_default(), 1.0)


func test_all_pages_build() -> void:
	assert_int(panel.pages.size()).is_equal(12)
	var market: MarketTab = panel.page("market")
	assert_bool(market.results != null and market.view == "search").is_true()
	# M10 pages build without a network (online == null) and say so
	var chat: ChatTab = panel.page("chat")
	assert_bool(chat.send_btn != null).is_true()
	var lb: LeaderboardTab = panel.page("ranks")
	assert_int(lb.board_pick.item_count).is_equal(2)
	var mvp: MvpTab = panel.page("mvp")
	assert_int(mvp.events_box.get_child_count()).is_equal(1)
	var bag: BagTab = panel.page("bag")
	assert_int(bag.list.item_count).is_equal(2)
	assert_int(bag.filter_rows.size()).is_equal(1)
	var maps: MapsTab = panel.page("maps")
	assert_int(maps.rows_box.get_child_count()).is_equal(ClientData.load_default().rows("maps").size())
	assert_bool(maps.mvp_toggle.disabled).is_false()
	assert_bool(maps.mvp_toggle.button_pressed).is_false()


func test_failed_rune_drop_shows_message_and_reverts() -> void:
	fake.on("POST /party/skills", [FakeTransport.err(409, "DUPLICATE_RUNE")])
	var sk: SkillsTab = panel.page("skills")
	await sk.drop_rune("heavy_slash", 1, "split")
	assert_bool(panel.status_ok).is_false()
	assert_str(panel.status_text).is_equal("同一技能不能插兩個相同符文")
	assert_array(Js.arr(Js.dict(panel.model.member(PanelFixture.C0), "skillRunes"), "heavy_slash")).is_equal(["split"])


func test_staged_points_are_capped_and_cleared_on_failure() -> void:
	var eq: EquipTab = panel.page("equip")
	for i: int in 8:
		eq.stage("str", 1)
	assert_int(Js.i(eq.staged, "str")).is_equal(5)
	fake.on("POST /party/stats", [FakeTransport.err(409, "NOT_ENOUGH_POINTS")])
	await eq.confirm_allocation()
	assert_bool(eq.staged.is_empty()).is_true()
	assert_str(panel.status_text).is_equal("沒有可用的點數")
	assert_int(Js.i(Js.dict(panel.model.member(PanelFixture.C0), "allocated"), "str")).is_equal(2)


func test_filter_draft_reverts_after_failed_save() -> void:
	var bag: BagTab = panel.page("bag")
	bag.add_rule()
	assert_int(bag.filter_rows.size()).is_equal(2)
	fake.on("PUT /items/filter", [FakeTransport.err(400, "UNKNOWN_AFFIX")])
	await bag.save_filter()
	assert_str(panel.status_text).is_equal("過濾器的詞綴條件不存在")
	assert_int(bag.filter_rows.size()).is_equal(1)


func test_refine_success_plays_sfx() -> void:
	var it: Dictionary = PanelFixture.item(PanelFixture.OLD_SWORD, "sword_5", "weapon", "magic", "equipped", PanelFixture.C0)
	it["refine"] = 1
	fake.on("POST /items/refine", [FakeTransport.ok({"stateVersion": 9, "item": it, "gold": 4000, "materials": {"refine_ore": 3}, "success": true, "from": 0, "to": 1, "guardUsed": false, "cost": {"ore": 1, "gold": 400}})])
	var smithy: SmithyTab = panel.page("smithy")
	smithy.select_item(PanelFixture.OLD_SWORD)
	var n: int = Sfx.played.size()
	await smithy.refine_selected()
	assert_bool(smithy.last_success).is_true()
	assert_str(Sfx.played[n]).is_equal("refine_success")
	assert_str(panel.status_text).contains("精煉成功")
	assert_int(Js.i(panel.model.find_item(PanelFixture.OLD_SWORD), "refine")).is_equal(1)


func test_staged_points_belong_to_their_member() -> void:
	var eq: EquipTab = panel.page("equip")
	panel.select_member(PanelFixture.C0)
	eq.stage("str", 3)
	panel.select_member(PanelFixture.C1)
	assert_bool(eq.staged.is_empty()).is_true()
	# confirming on the other member sends nothing
	await eq.confirm_allocation()
	assert_int(fake.calls.size()).is_equal(0)
	eq.stage("int", 1)
	var body: Dictionary = {"stateVersion": 8, "gold": 5000, "character": panel.model.member(PanelFixture.C1)}
	fake.on("POST /party/stats", [FakeTransport.ok(body)])
	await eq.confirm_allocation()
	var sent: Dictionary = _body(0)
	assert_str(Js.s(sent, "characterId")).is_equal(PanelFixture.C1)
	assert_int(Js.i(Js.dict(sent, "points"), "int")).is_equal(1)
	assert_int(Js.dict(sent, "points").size()).is_equal(1)
	# the first member's draft is still there
	panel.select_member(PanelFixture.C0)
	assert_int(Js.i(eq.staged, "str")).is_equal(3)


func test_auto_cast_order_sends_the_new_bar_and_reverts_on_failure() -> void:
	var c0: Dictionary = panel.model.member(PanelFixture.C0)
	c0["skills"] = {"heavy_slash": 1, "whirlwind": 1}
	c0["skillBar"] = ["heavy_slash", "whirlwind"]
	panel.select_member(PanelFixture.C0)
	var sk: SkillsTab = panel.page("skills")
	var ok_member: Dictionary = c0.duplicate(true)
	ok_member["autoCast"] = ["whirlwind", "heavy_slash"]
	ok_member["skillBar"] = ["whirlwind", "heavy_slash"]
	fake.on("POST /party/skills", [
		FakeTransport.ok({"stateVersion": 8, "gold": 5000, "feeGold": 0, "character": ok_member}),
		FakeTransport.err(409, "TOO_MANY_SKILLS"),
	])
	await sk.move_skill(1, -1)
	var sent: Dictionary = _body(0)
	assert_str(Js.s(sent, "action")).is_equal("order")
	assert_array(Js.arr(sent, "skillIds")).is_equal(["whirlwind", "heavy_slash"])
	assert_array(PanelModel.auto_cast_order(panel.model.member(PanelFixture.C0))).is_equal(["whirlwind", "heavy_slash"])
	assert_bool(panel.status_ok).is_true()
	await sk.move_skill(0, 1)
	assert_bool(panel.status_ok).is_false()
	assert_str(panel.status_text).is_equal("自動施放欄已滿")
	assert_array(PanelModel.auto_cast_order(panel.model.member(PanelFixture.C0))).is_equal(["whirlwind", "heavy_slash"])


func test_mvp_auto_go_toggle_is_stored_by_the_server() -> void:
	var maps: MapsTab = panel.page("maps")
	fake.on("POST /idle/mvp-auto", [
		FakeTransport.ok({"stateVersion": 8, "mvpAutoGo": true}),
		FakeTransport.err(400, "VALIDATION_ERROR"),
	])
	await maps.set_mvp_auto_go(true)
	assert_bool(panel.model.mvp_auto_go).is_true()
	assert_bool(maps.mvp_toggle.button_pressed).is_true()
	assert_dict(_body(0)).is_equal({"enabled": true})
	await maps.set_mvp_auto_go(false)
	assert_bool(panel.status_ok).is_false()
	assert_bool(panel.model.mvp_auto_go).is_true()
	assert_bool(maps.mvp_toggle.button_pressed).is_true()


func test_compare_result_clears_when_the_selection_changes() -> void:
	var bag: BagTab = panel.page("bag")
	bag.select_items([PanelFixture.SWORD])
	fake.on("POST /sim/preview", [FakeTransport.ok({
		"slot": "weapon", "seconds": 30, "targetId": "scarecrow_imp", "dpsBefore": 10.0, "dpsAfter": 12.0,
		"dpsChangePct": 20.0, "takenBefore": 0.0, "takenAfter": 0.0, "takenChangePct": null,
	})])
	await bag.compare_selected()
	assert_str(bag.compare_label.text).contains("+20.0%")
	# a redraw with the same selection keeps it; another selection (programmatic) clears it
	panel.refresh_all()
	assert_str(bag.compare_label.text).contains("+20.0%")
	bag.select_items([PanelFixture.BOOTS])
	assert_str(bag.compare_label.text).is_empty()
	bag.select_items([PanelFixture.SWORD])
	assert_str(bag.compare_label.text).is_empty()


func _body(i: int) -> Dictionary:
	var text: String = fake.calls[i]["body"]
	var v: Variant = Js.parse(text)
	return v if v is Dictionary else {}


func test_switching_tabs_or_a_new_action_clears_the_status() -> void:
	panel.select_tab("guild")
	panel.show_status("公會名稱已被使用", false)
	panel.select_tab("market")
	assert_str(panel.status_text).is_empty()
	assert_bool(panel.status_ok).is_true()
	panel.show_status("上架完成：布箭袋", true)
	panel.select_tab("bag")
	assert_str(panel.status_text).is_empty()
	# a new action (busy) clears the last one's message before its own answer
	panel.show_status("上架完成：布箭袋", true)
	panel.actions.busy_changed.emit(true)
	assert_str(panel.status_text).is_empty()
	panel.actions.busy_changed.emit(false)


func test_unspent_points_mark_the_tabs_and_the_goal_line() -> void:
	# every fixture member has attribute and skill points; turn automatic allocation off
	panel.model.auto_build = false
	panel.refresh_all()
	assert_str(panel.tabs.get_tab_title(PanelWindow.TAB_NAMES.find("equip"))).is_equal("裝備與屬性 ●")
	assert_str(panel.tabs.get_tab_title(PanelWindow.TAB_NAMES.find("skills"))).is_equal("技能與符文 ●")
	assert_str(panel.goal_label.text).contains("分配隊員的屬性")
	panel.model.auto_build = true
	panel.refresh_all()
	assert_str(panel.tabs.get_tab_title(PanelWindow.TAB_NAMES.find("equip"))).is_equal("裝備與屬性")
