extends GdUnitTestSuite
## M18 client half: the three new base classes in the class dialog and skill data, the demo
## lock (ui.json content.lockedGates), the new derived stats, and the strip's skill cues and
## party turret (event script `cast` / `summon`).

const NEW_CLASSES: Array[String] = ["cleric", "shadowstep", "artificer"]

var names: ClientData


func before_test() -> void:
	names = ClientData.load_default()


func _lock_demo(on: bool) -> void:
	var content: Dictionary = names.record("ui", "content")
	content["lockedGates"] = ["post_demo"] if on else []


func test_class_cards_come_from_exported_data() -> void:
	var recruit_next: Array[String] = []
	for c: Dictionary in PanelModel.next_classes("recruit", names):
		recruit_next.append(Js.s(c, "id"))
	for id: String in NEW_CLASSES:
		assert_bool(recruit_next.has(id)).is_true()
		var card: Dictionary = PanelModel.class_card(id, names)
		assert_str(Js.s(card, "name")).is_not_empty()
		assert_str(Js.s(card, "description")).is_not_empty()
		assert_int(Js.arr(card, "actives").size()).is_equal(4)
		assert_int(Js.arr(card, "passives").size()).is_equal(4)
		assert_str(Js.s(card, "starter")).is_not_empty()
	var cleric: Dictionary = PanelModel.class_card("cleric", names)
	assert_str(Js.s(cleric, "weapons")).is_equal("法杖（副手：法珠）")
	assert_str(Js.s(cleric, "starter")).is_equal(names.name_of("items", "staff_1"))
	assert_str(Js.s(PanelModel.class_card("shadowstep", names), "weapons")).is_equal("劍")
	assert_str(Js.s(PanelModel.class_card("artificer", names), "starter")).is_equal(names.name_of("items", "bow_1"))


func test_demo_lock_marks_only_the_gated_classes() -> void:
	# local dev data locks nothing
	assert_bool(PanelModel.class_gated("cleric", names)).is_false()
	_lock_demo(true)
	for id: String in NEW_CLASSES:
		assert_bool(PanelModel.class_gated(id, names)).is_true()
		assert_str(PanelModel.class_block_text(PanelModel.class_card(id, names), 30)).is_equal("試玩版尚未開放")
	assert_bool(PanelModel.class_gated("blade_guard", names)).is_false()
	assert_str(PanelModel.class_block_text(PanelModel.class_card("blade_guard", names), 10)).is_empty()
	assert_str(PanelModel.class_block_text(PanelModel.class_card("blade_guard", names), 9)).is_equal("Lv 10 才能轉職")
	# the "you can change class now" hint ignores locked classes
	var only_locked: ClientData = ClientData.new()
	only_locked.add_table("classes", JSON.stringify([
		{"id": "recruit", "tier": "starter"},
		{"id": "cleric", "parentId": "recruit", "unlockLevel": 10, "enabled": true, "releaseGate": "post_demo"},
	]))
	only_locked.add_table("ui", JSON.stringify([{"id": "content", "lockedGates": ["post_demo"]}]))
	var st: Dictionary = {"party": [{"classId": "recruit", "level": 12}]}
	assert_bool(ProgressModel.class_change_ready(st, only_locked)).is_false()
	assert_str(ErrorMessages.text("CLASS_GATED")).contains("試玩版")


func test_class_dialog_buttons_follow_level_and_lock() -> void:
	var dlg: ClassDialog = auto_free(ClassDialog.new())
	add_child(dlg)
	var member: Dictionary = {"classId": "recruit", "level": 10}
	dlg.fill(member, names, ArtLibrary.load_default(), "cleric")
	assert_int(dlg.buttons.size()).is_equal(6)
	var cleric_btn: Button = dlg.buttons["cleric"]
	assert_bool(cleric_btn.disabled).is_false()
	var chosen: Array[String] = []
	dlg.class_chosen.connect(func(id: String) -> void: chosen.append(id))
	cleric_btn.pressed.emit()
	assert_array(chosen).is_equal(["cleric"])
	_lock_demo(true)
	dlg.fill(member, names, ArtLibrary.load_default())
	for id: String in NEW_CLASSES:
		var b: Button = dlg.buttons[id]
		assert_bool(b.disabled).is_true()
		assert_str(b.tooltip_text).is_equal("試玩版尚未開放")
	var guard: Button = dlg.buttons["blade_guard"]
	assert_bool(guard.disabled).is_false()


func test_new_stats_show_only_when_raised_as_percents() -> void:
	var pairs: Array[Array] = PanelModel.stat_pairs({"atk": 10, "healPower": 0.0, "poisonDamage": 0.12, "summonDamage": 0}, names)
	var labels: Array[String] = []
	for p: Array in pairs:
		labels.append("%s %s" % [p[0], p[1]])
	assert_array(labels).contains(["毒傷加成 12%"])
	for l: String in labels:
		assert_bool(l.begins_with("治療加成") or l.begins_with("召喚物傷害") or l.begins_with("healPower")).is_false()


func test_skills_carry_display_fx_only() -> void:
	assert_str(Js.s(names.record("skills", "mending_prayer"), "fx")).is_equal("heal")
	assert_str(Js.s(names.record("skills", "venom_edge"), "fx")).is_equal("poison")
	assert_str(Js.s(names.record("skills", "shade_strike"), "fx")).is_equal("curse")
	assert_str(Js.s(names.record("skills", "spring_snare"), "fx")).is_equal("bind")
	assert_str(names.name_of("summons", "gear_turret")).is_equal("齒輪砲台")


func test_stage_turret_and_cues_run_on_the_idle_clock_without_tweens() -> void:
	var stage: Stage = auto_free(Stage.new())
	stage.setup(ArtLibrary.load_default(), names)
	add_child(stage)
	stage.configure(Rect2(0, 0, 800, 96), 2.0)
	var party: Array[String] = ["shadowstep", "cleric", "artificer"]
	stage.set_party(party)
	stage.play_event({"kind": "spawn", "monsterId": "mochi_strawberry"})
	await await_millis(700)
	var tweens_before: int = get_tree().get_processed_tweens().size()
	stage.play_event({"kind": "summon", "member": 2, "summonId": "gear_turret", "durationMs": 500})
	stage.play_event({"kind": "summon", "member": 2, "summonId": "gear_turret", "durationMs": 500})
	for fx_skill: String in ["mending_prayer", "venom_edge", "shade_strike", "spring_snare", "holy_bolt"]:
		stage.play_event({"kind": "cast", "member": 1, "skillId": fx_skill})
	# nothing happens before the next idle tick, and nothing tweens
	assert_int(stage.summon_count()).is_equal(0)
	await await_millis(400)
	assert_int(stage.summon_count()).is_equal(1)
	assert_int(stage.tick_fx_count()).is_greater(0)
	assert_int(get_tree().get_processed_tweens().size()).is_equal(tweens_before)
	# marks last a few ticks; the turret leaves on a tick after its duration
	await await_millis(1500)
	assert_int(stage.summon_count()).is_equal(0)
	# an unknown summon id or member draws nothing
	stage.play_event({"kind": "summon", "member": 7, "summonId": "gear_turret", "durationMs": 300})
	stage.play_event({"kind": "summon", "member": 0, "summonId": "nope", "durationMs": 300})
	await await_millis(400)
	assert_int(stage.summon_count()).is_equal(0)


func test_turret_sprite_is_in_the_manifest() -> void:
	var art: ArtLibrary = ArtLibrary.load_default()
	assert_bool(art.has("summon/gear_turret")).is_true()
	for id: String in ["icon/fx_heal", "icon/fx_poison", "icon/fx_curse", "icon/fx_bind", "icon/fx_bolt"]:
		assert_bool(art.has(id)).is_true()
	for id: String in NEW_CLASSES:
		assert_bool(art.has("class/" + id)).is_true()
