extends GdUnitTestSuite
## View-model building from GET /me and applying write responses (PanelModel).

var names: ClientData


func before() -> void:
	names = ClientData.load_default()


func test_from_me_reads_player_party_bag_and_sorts_members() -> void:
	var m: PanelModel = PanelModel.from_me(PanelFixture.me())
	assert_bool(m.loaded).is_true()
	assert_int(m.gold).is_equal(5000)
	assert_str(m.map_id).is_equal("wheatfield_2")
	assert_array(m.unlocked_maps).is_equal(["wheatfield_1", "wheatfield_2"])
	assert_int(m.party.size()).is_equal(2)
	assert_str(Js.s(m.party[0], "id")).is_equal(PanelFixture.C0)
	assert_int(m.bag.size()).is_equal(2)
	assert_int(m.material("refine_ore")).is_equal(4)
	assert_str(Js.s(m.equipped(PanelFixture.C0, "weapon"), "id")).is_equal(PanelFixture.OLD_SWORD)
	assert_int(m.all_items().size()).is_equal(3)


func test_free_runes_subtract_slotted_ones() -> void:
	var m: PanelModel = PanelModel.from_me(PanelFixture.me())
	var free: Dictionary = m.free_runes()
	# split: owned 1, slotted by both members -> -1 (server would reject a third)
	assert_int(Js.i(free, "split")).is_equal(-1)
	assert_int(Js.i(free, "leech")).is_equal(2)


func test_equip_response_swaps_bag_and_equipment() -> void:
	var m: PanelModel = PanelModel.from_me(PanelFixture.me())
	var ch: Dictionary = PanelFixture.member(PanelFixture.C0, 0, "blade_guard", 12, [
		PanelFixture.item(PanelFixture.SWORD, "sword_10", "weapon", "epic", "equipped", PanelFixture.C0),
	])
	m.apply_party({"stateVersion": 8, "gold": 4900, "character": ch})
	assert_int(m.gold).is_equal(4900)
	assert_str(Js.s(m.equipped(PanelFixture.C0, "weapon"), "id")).is_equal(PanelFixture.SWORD)
	var bag_ids: Array[String] = []
	for it: Dictionary in m.bag:
		bag_ids.append(Js.s(it, "id"))
	assert_array(bag_ids).contains_exactly_in_any_order([PanelFixture.BOOTS, PanelFixture.OLD_SWORD])
	assert_str(Js.s(m.find_item(PanelFixture.OLD_SWORD), "location")).is_equal("inventory")


func test_item_write_replaces_equipped_item_and_resources() -> void:
	var m: PanelModel = PanelModel.from_me(PanelFixture.me())
	var it: Dictionary = PanelFixture.item(PanelFixture.OLD_SWORD, "sword_5", "weapon", "magic", "equipped", PanelFixture.C0)
	it["refine"] = 1
	m.apply_item({"stateVersion": 9, "item": it, "gold": 4000, "materials": {"refine_ore": 3}})
	assert_int(Js.i(m.find_item(PanelFixture.OLD_SWORD), "refine")).is_equal(1)
	assert_int(m.gold).is_equal(4000)
	assert_int(m.material("refine_ore")).is_equal(3)


func test_settle_merges_party_items_cards_and_keeps_equipment() -> void:
	var m: PanelModel = PanelModel.from_me(PanelFixture.me())
	var c0: Dictionary = PanelFixture.member(PanelFixture.C0, 0, "blade_guard", 13, [])
	c0.erase("equipment")
	var newbie: Dictionary = PanelFixture.item("00000000-0000-4000-8000-0000000000b1", "boots_1", "boots", "magic", "inventory", null)
	m.apply_settle({
		"summary": {"requestedMapId": "wheatfield_2", "mapId": "wheatfield_1", "fallback": true, "canClear": false, "stuckReason": "low_damage"},
		"state": {
			"stateVersion": 10, "level": 13, "gold": 6000, "mapId": "wheatfield_1", "unlockedMaps": ["wheatfield_1", "wheatfield_2"],
			"party": [c0], "newItems": [newbie], "destroyedItemIds": [PanelFixture.BOOTS],
			"cards": {"mossling_card": {"count": 1, "gold": 0}}, "materials": {"refine_ore": 9}, "runes": {"split": 2},
		},
	})
	assert_int(Js.i(m.member(PanelFixture.C0), "level")).is_equal(13)
	assert_str(Js.s(m.equipped(PanelFixture.C0, "weapon"), "id")).is_equal(PanelFixture.OLD_SWORD)
	assert_bool(m.find_item(PanelFixture.BOOTS).is_empty()).is_true()
	assert_bool(m.find_item("00000000-0000-4000-8000-0000000000b1").is_empty()).is_false()
	assert_int(m.loose_cards("mossling_card")).is_equal(1)
	assert_int(m.loose_cards("windmill_moth_card")).is_equal(1)
	assert_str(m.map_id).is_equal("wheatfield_1")


func test_stuck_hint_from_summary() -> void:
	var lines: Array[String] = PanelModel.stuck_hint({"requestedMapId": "wheatfield_2", "mapId": "wheatfield_1", "fallback": true, "canClear": false, "stuckReason": "burst_death"}, names)
	assert_int(lines.size()).is_equal(3)
	assert_str(lines[0]).contains("蒲公英丘").contains("金黃麥田")
	assert_str(lines[1]).contains("2 秒")
	assert_array(PanelModel.stuck_hint({"requestedMapId": "wheatfield_1", "mapId": "wheatfield_1", "fallback": false, "canClear": true}, names)).is_empty()
	assert_array(PanelModel.stuck_hint({}, names)).is_empty()


func test_item_texts() -> void:
	var it: Dictionary = PanelFixture.item(PanelFixture.SWORD, "sword_5", "weapon", "epic", "inventory", null)
	it["refine"] = 3
	assert_str(PanelModel.item_title(it, names)).is_equal("+3 鐵劍")
	it["identified"] = false
	assert_str(PanelModel.item_title(it, names)).is_equal("未鑑定的 +3 鐵劍")
	assert_str(PanelModel.affix_text({"id": "str_flat", "value": 4}, names)).is_equal("力量 +4")
	var details: Array[String] = PanelModel.item_details(PanelFixture.item(PanelFixture.SWORD, "sword_10", "weapon", "epic", "inventory", null), names)
	assert_str("\n".join(details)).contains("孔：空孔")


func test_class_tree_skills_and_auto_cast_order() -> void:
	assert_array(PanelModel.class_chain("blade_guard", names)).is_equal(["blade_guard", "recruit"])
	var next: Array[String] = []
	for c: Dictionary in PanelModel.next_classes("recruit", names):
		next.append(Js.s(c, "id"))
	assert_array(next).contains(["blade_guard", "arcanist", "ranger"])
	assert_bool(PanelModel.class_skills("recruit", names).is_empty()).is_true()
	assert_bool(PanelModel.class_skills("blade_guard", names).size() > 3).is_true()
	var m: Dictionary = PanelFixture.member(PanelFixture.C0, 0, "blade_guard", 12, [])
	assert_array(PanelModel.auto_cast_order(m)).is_equal(["heavy_slash"])
	m["skills"] = {"heavy_slash": 1, "whirlwind": 2, "war_cry": 1, "sword_mastery": 3}
	m["skillBar"] = ["war_cry", "heavy_slash"]
	assert_array(PanelModel.auto_cast_order(m)).is_equal(["war_cry", "heavy_slash"])
	# learned active skills left off the bar (passives never listed)
	assert_array(PanelModel.off_bar_skills(m, names)).is_equal(["whirlwind"])
	assert_int(PanelModel.auto_cast_slots(names)).is_equal(4)


func test_auto_cast_moves() -> void:
	var order: Array[String] = ["a", "b", "c"]
	assert_array(PanelModel.moved(order, 2, -1)).is_equal(["a", "c", "b"])
	assert_array(PanelModel.moved(order, 0, 1)).is_equal(["b", "a", "c"])
	assert_array(PanelModel.moved(order, 0, -1)).is_equal(["a", "b", "c"])
	assert_array(PanelModel.moved(order, 2, 1)).is_equal(["a", "b", "c"])
	assert_array(order).is_equal(["a", "b", "c"])


func test_compare_text_shows_unavailable_changes() -> void:
	var b: Dictionary = {
		"slot": "weapon", "seconds": 30, "targetId": "windmill_keeper",
		"dpsBefore": 120.0, "dpsAfter": 150.0, "dpsChangePct": 25.0,
		"takenBefore": 0.0, "takenAfter": 0.0, "takenChangePct": null,
	}
	var t: String = PanelModel.compare_text(b, names)
	assert_str(t).contains(names.name_of("monsters", "windmill_keeper"))
	assert_str(t).contains("DPS 120.0 → 150.0（+25.0%）")
	assert_str(t).contains("沒有被攻擊，無法比較")
	b["dpsChangePct"] = null
	b["dpsBefore"] = 0.0
	b["takenBefore"] = 10.0
	b["takenAfter"] = 8.0
	b["takenChangePct"] = -20.0
	t = PanelModel.compare_text(b, names)
	assert_str(t).contains("（無法比較）")
	assert_str(t).contains("承受傷害 10.0 → 8.0 /秒（-20.0%）")


func test_percent_affixes_show_percent_values() -> void:
	var pct: String = ""
	for a: Dictionary in names.rows("affixes"):
		if Js.s(a, "text").contains("{v}%"):
			pct = Js.s(a, "id")
			break
	assert_str(pct).is_not_empty()
	assert_str(PanelModel.affix_text({"id": pct, "value": 0.05}, names)).contains("+5%")
	assert_str(PanelModel.affix_text({"id": pct, "value": 0.125}, names)).contains("+12.5%")
