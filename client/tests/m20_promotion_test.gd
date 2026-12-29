extends GdUnitTestSuite
## M20 client half: promotion into the six Lv 50 advanced classes in the class dialog (cards,
## "+10 技能點", confirm text, locked / gated states), the grouped skill tree, next-goal and
## member-bar hints, the strip's promotion celebration on the idle clock, and the art.

const ADVANCED: Dictionary = {
	"blood_berserker": "blade_guard", "oathshield": "blade_guard",
	"elementalist": "arcanist", "chronomancer": "arcanist",
	"hawkeye": "ranger", "trapper": "ranger",
}

var names: ClientData


func before_test() -> void:
	names = ClientData.load_default()


func _lock_demo(on: bool) -> void:
	var content: Dictionary = names.record("ui", "content")
	content["lockedGates"] = ["post_demo"] if on else []


func test_advanced_cards_are_promotions_with_points_and_inherited_skills() -> void:
	assert_int(PanelModel.promotion_level(names)).is_equal(50)
	for id: String in ADVANCED.keys():
		var parent: String = ADVANCED[id]
		assert_bool(PanelModel.is_promotion(parent, id, names)).is_true()
		var card: Dictionary = PanelModel.class_card(id, names)
		assert_str(Js.s(card, "tier")).is_equal("advanced")
		assert_int(Js.i(card, "points")).is_equal(10)
		assert_int(Js.i(card, "inherited")).is_equal(8)
		assert_int(Js.arr(card, "actives").size()).is_equal(4)
		assert_int(Js.arr(card, "passives").size()).is_equal(4)
		assert_str(Js.s(card, "parentName")).is_equal(names.name_of("classes", parent))
	assert_bool(PanelModel.is_promotion("recruit", "blade_guard", names)).is_false()
	assert_bool(PanelModel.is_promotion("arcanist", "blood_berserker", names)).is_false()


func test_dialog_offers_the_promotion_and_blocks_by_level_promotable_and_gate() -> void:
	var dlg: ClassDialog = auto_free(ClassDialog.new())
	add_child(dlg)
	var art: ArtLibrary = ArtLibrary.load_default()
	var ready: Dictionary = {"classId": "blade_guard", "level": 52, "promotable": ["blood_berserker", "oathshield"]}
	dlg.fill(ready, names, art, "oathshield")
	assert_bool(dlg.promotion).is_true()
	assert_str(dlg.title).contains("晉升進階職業")
	assert_str(dlg.path_label.text).contains("見習生 → 劍衛 → ")
	assert_str(dlg.path_label.text).contains("保留等級")
	assert_int(dlg.grid.columns).is_equal(2)
	assert_array(dlg.buttons.keys()).contains_exactly_in_any_order(["blood_berserker", "oathshield"])
	var b: Button = dlg.buttons["oathshield"]
	assert_bool(b.disabled).is_false()
	assert_str(b.text).is_equal("晉升為%s" % names.name_of("classes", "oathshield"))
	# below Lv 50: the level it needs
	dlg.fill({"classId": "blade_guard", "level": 49, "promotable": []}, names, art)
	assert_bool(_btn(dlg, "blood_berserker").disabled).is_true()
	assert_str(_btn(dlg, "blood_berserker").tooltip_text).is_equal("Lv 50 才能晉升")
	# the server did not list it (whatever the reason): blocked
	dlg.fill({"classId": "blade_guard", "level": 55, "promotable": ["oathshield"]}, names, art)
	assert_bool(_btn(dlg, "blood_berserker").disabled).is_true()
	assert_bool(_btn(dlg, "oathshield").disabled).is_false()
	# the demo build's lock
	_lock_demo(true)
	dlg.fill(ready, names, art)
	assert_str(_btn(dlg, "oathshield").tooltip_text).is_equal("試玩版尚未開放")
	_lock_demo(false)
	# an advanced member has nowhere further to go
	dlg.fill({"classId": "hawkeye", "level": 60, "promotable": []}, names, art)
	assert_int(dlg.buttons.size()).is_equal(0)
	assert_str(dlg.path_label.text).contains("已是最高階職業")


func test_confirm_and_result_texts_say_what_is_kept() -> void:
	var m: Dictionary = {"classId": "ranger", "level": 51}
	var t: String = PanelModel.promotion_confirm_text(m, "hawkeye", names)
	assert_str(t).contains("遊獵者 Lv 51")
	assert_str(t).contains(names.name_of("classes", "hawkeye"))
	assert_str(t).contains("保留：等級")
	assert_str(t).contains("+10 技能點")
	assert_str(t).contains("不能改回遊獵者")
	var r: Dictionary = EquipTab.promotion_text("鷹眼射手", 10, false)
	assert_str(Js.s(r, "short")).is_equal("已晉升為鷹眼射手（+10 技能點）")
	assert_str(Js.s(r, "full")).contains("「技能」頁")


func test_skill_tree_groups_inherited_then_advanced() -> void:
	for id: String in ADVANCED.keys():
		var list: Array[Dictionary] = PanelModel.skills_by_class(id, names)
		assert_int(list.size()).is_equal(16)
		for i: int in 8:
			assert_str(Js.s(list[i], "classId")).is_equal(str(ADVANCED[id]))
			assert_str(Js.s(list[i + 8], "classId")).is_equal(id)


func test_next_goal_and_member_bar_mention_the_promotion() -> void:
	var ready: Dictionary = {"party": [{"classId": "blade_guard", "level": 50, "promotable": ["blood_berserker", "oathshield"]}]}
	var goal: String = ProgressModel.next_goal(ready, names, [])
	assert_str(goal).contains("晉升進階職業")
	assert_str(goal).contains("Lv 50")
	var soon: Dictionary = {"party": [{"classId": "arcanist", "level": 47, "promotable": []}], "unlockedMaps": [], "mapId": ""}
	assert_str(ProgressModel.next_goal(soon, names, [])).contains("還差 3 級")
	var far: Dictionary = {"party": [{"classId": "arcanist", "level": 30, "promotable": []}]}
	assert_int(ProgressModel.promotion_soon(far, names)).is_equal(0)
	# the demo build never points at a locked class
	_lock_demo(true)
	assert_int(ProgressModel.promotion_soon(soon, names)).is_equal(0)
	_lock_demo(false)
	var lead: Dictionary = Js.dicts(Js.arr(ready, "party"))[0]
	assert_str(PanelTab.member_button_text(lead, names)).is_equal("劍衛 Lv 50（可晉升）")
	assert_str(PanelTab.member_button_text({"classId": "recruit", "level": 10, "promotable": ["blade_guard"]}, names)).is_equal("見習生 Lv 10（可轉職）")
	assert_str(PanelTab.member_button_text({"classId": "oathshield", "level": 50, "promotable": []}, names)).is_equal("%s Lv 50" % names.name_of("classes", "oathshield"))


func test_stage_celebrates_a_promotion_once_on_the_idle_clock() -> void:
	var stage: Stage = auto_free(Stage.new())
	stage.setup(ArtLibrary.load_default(), names)
	stage.paused = true
	add_child(stage)
	stage.configure(Rect2(0, 0, 800, 96), 2.0)
	assert_bool(Stage.promoted("blade_guard", "blood_berserker", names)).is_true()
	assert_bool(Stage.promoted("recruit", "blade_guard", names)).is_false()
	assert_bool(Stage.promoted("hawkeye", "hawkeye", names)).is_false()
	var base: Array[String] = ["blade_guard", "arcanist", "ranger"]
	stage.set_party(base)
	stage.step_idle_tick()
	assert_int(stage.tick_fx_count()).is_equal(0)
	var tweens_before: int = get_tree().get_processed_tweens().size()
	var promoted: Array[String] = ["blood_berserker", "arcanist", "ranger"]
	stage.set_party(promoted)
	# nothing before the next tick, then a label and sparkles, no tweens
	assert_int(stage.tick_fx_count()).is_equal(0)
	stage.step_idle_tick()
	# four sparkles around the promoted member and one label
	assert_int(stage.tick_fx_count()).is_equal(5)
	assert_int(get_tree().get_processed_tweens().size()).is_equal(tweens_before)
	for i: int in Stage.TICK_FX_TICKS + 3:
		stage.step_idle_tick()
	assert_int(stage.tick_fx_count()).is_equal(0)
	# the same party again: no second celebration
	stage.set_party(promoted.duplicate())
	stage.step_idle_tick()
	assert_int(stage.tick_fx_count()).is_equal(0)


func test_advanced_heroes_and_cues_are_in_the_manifest() -> void:
	var art: ArtLibrary = ArtLibrary.load_default()
	assert_bool(art.has("icon/fx_promote")).is_true()
	for id: String in ADVANCED.keys():
		assert_bool(art.has("class/" + id)).is_true()
		assert_array(Js.arr(Js.dict(art.entry("class/" + id), "anims"), "idle")).has_size(4)
	# every display fx of the skill data has a strip cue colour
	for sk: Dictionary in names.rows("skills"):
		var fx: String = Js.s(sk, "fx")
		if not fx.is_empty():
			assert_bool(Stage.FX_COLORS.has(fx)).override_failure_message(fx).is_true()


func _btn(dlg: ClassDialog, id: String) -> Button:
	var b: Button = dlg.buttons[id]
	return b
