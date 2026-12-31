extends GdUnitTestSuite
## M25 client half: region 6 (frostfang) in the maps tab, the card book and the MVP lock text
## with the demo lock (regions.json releaseGate in ui.json content.lockedGates, server answer
## MAP_GATED), its art and legendary icons, and the frost giant king's cues (event script
## `ability`: frost stomps counting the party's frost stacks from the event's `stacks` up to
## the freeze, the blizzard, rimebone thralls rising, glacial wrath encasing the party) on the shared idle clock.

const FROSTFANG: Array[String] = ["frostfang_1", "frostfang_2", "frostfang_ossuary"]
const KING: String = "hrimthurs_king"

var names: ClientData


func before_test() -> void:
	names = ClientData.load_default()


func _lock_demo(on: bool) -> void:
	var content: Dictionary = names.record("ui", "content")
	content["lockedGates"] = ["post_demo"] if on else []


func test_demo_lock_marks_the_frostfang_maps_page_and_mvp() -> void:
	for id: String in FROSTFANG:
		assert_str(Js.s(names.record("maps", id), "regionId")).is_equal("frostfang")
		assert_bool(PanelModel.map_gated(id, names)).is_false()
	assert_str(Js.s(names.record("maps", "frostfang_ossuary"), "mvpId")).is_equal(KING)
	assert_str(Js.s(names.record("maps", "frostfang_1"), "unlockAfter")).is_equal("skylibrary_vault")
	_lock_demo(true)
	for id: String in FROSTFANG:
		assert_bool(PanelModel.map_gated(id, names)).is_true()
	for id: String in ["wheatfield_1", "mossgrove_hollow"]:
		assert_bool(PanelModel.map_gated(id, names)).is_false()
	# the card book's region 6 page says the demo has not opened it; open regions do not
	var lines: Dictionary = {}
	for p: Dictionary in ProfileFormat.card_pages(names, {}):
		lines[Js.s(p, "id")] = ProfileFormat.page_line(p)
	assert_str(str(lines.get("frostfang", ""))).contains(names.name_of("regions", "frostfang")).ends_with("試玩版未開放")
	assert_str(str(lines.get("wheatfield", ""))).not_contains("試玩版")
	# an MVP event on a gated map gives the MAP_GATED text as its lock reason
	var mvp: MvpModel = MvpModel.new()
	mvp.names = names
	var ev: Dictionary = {"mapId": "frostfang_ossuary", "mvpId": KING, "canChallenge": false}
	assert_str(mvp.lock_reason(ev, ["frostfang_ossuary"])).is_equal(ErrorMessages.text("MAP_GATED"))
	_lock_demo(false)
	assert_str(mvp.lock_reason(ev, ["frostfang_ossuary"])).is_not_equal(ErrorMessages.text("MAP_GATED"))


func test_region_art_and_legendary_icons_are_in_the_manifest() -> void:
	var art: ArtLibrary = ArtLibrary.load_default()
	for id: String in FROSTFANG:
		assert_bool(art.has("bg/" + Js.s(names.record("maps", id), "background"))).is_true()
	for m: Dictionary in names.rows("monsters"):
		assert_str(Js.s(art.entry("monster/" + Js.s(m, "id")), "source")).is_equal("cc0")
	for id: String in ["icon/fx_stomp", "icon/fx_blizzard", "icon/fx_bone", "icon/fx_wrath", "icon/fx_frozen"]:
		assert_bool(art.has(id)).is_true()
	# the king is an MVP-sized figure (taller than any region 6 monster)
	var tallest: int = 0
	for m: Dictionary in names.rows("monsters"):
		var lv: int = Js.i(m, "level")
		if Js.s(m, "tier") != "mvp" and lv > 75 and lv < 90:
			tallest = maxi(tallest, art.frame_size("monster/" + Js.s(m, "id")).y)
	assert_int(art.frame_size("monster/" + KING).y).is_greater(tallest)
	assert_int(Js.arr(art.entry("monster/" + KING), "cardAt").size()).is_equal(2)
	for leg: String in ["icespring_pendant", "giantbone_greatsword", "frostking_hornbow"]:
		assert_bool(art.has("icon/legendary_" + leg)).is_true()
	var bow: Dictionary = {"baseId": "bow_90", "slot": "weapon", "legendaryId": "frostking_hornbow"}
	assert_object(art.item_icon(bow, names)).is_same(art.texture("icon/legendary_frostking_hornbow"))
	var pendant: Dictionary = {"baseId": "amulet_75", "slot": "amulet", "legendaryId": "icespring_pendant"}
	assert_object(art.item_icon(pendant, names)).is_same(art.texture("icon/legendary_icespring_pendant"))


func test_king_cues_run_on_the_idle_clock_without_tweens() -> void:
	var stage: Stage = auto_free(Stage.new())
	stage.setup(ArtLibrary.load_default(), names)
	add_child(stage)
	stage.configure(Rect2(0, 0, 800, 96), 2.0)
	var party: Array[String] = ["blade_guard", "arcanist", "ranger"]
	stage.set_party(party)
	stage.play_event({"kind": "spawn", "monsterId": KING})
	await await_millis(700)
	# the idle clock is driven by hand from here (deterministic tick counts)
	stage.paused = true
	var tweens_before: int = get_tree().get_processed_tweens().size()
	# a stomp: its name with the server's stack count and frost at the king's feet
	assert_int(stage.frost_stacks()).is_equal(0)
	stage.play_event({"kind": "ability", "monsterId": KING, "fx": "frost_stomp", "durationMs": 30000, "status": "freeze", "stacks": 1})
	assert_int(stage.tick_fx_count()).is_equal(0)
	stage.step_idle_tick()
	assert_int(stage.frost_stacks()).is_equal(1)
	assert_int(stage.tick_fx_count()).is_equal(2)
	assert_int(get_tree().get_processed_tweens().size()).is_equal(tweens_before)
	for _i: int in 6:
		stage.step_idle_tick()
	stage.play_event({"kind": "ability", "monsterId": KING, "fx": "frost_stomp", "durationMs": 30000, "status": "freeze", "stacks": 2})
	stage.step_idle_tick()
	assert_int(stage.frost_stacks()).is_equal(2)
	# the third stack freezes the party: an ice block over every member for durationMs
	for _i: int in 6:
		stage.step_idle_tick()
	var before: int = stage.tick_fx_count()
	stage.play_event({"kind": "ability", "monsterId": KING, "fx": "frost_stomp", "durationMs": 1000, "status": "freeze", "stacks": 3})
	stage.step_idle_tick()
	assert_int(stage.frost_stacks()).is_equal(Stage.FROST_TOLL)
	assert_int(stage.tick_fx_count()).is_equal(before + 2 + 3)
	# the count is the server's: a stack number past the toll is shown as the toll
	stage.play_event({"kind": "ability", "monsterId": KING, "fx": "frost_stomp", "durationMs": 1000, "status": "freeze", "stacks": 9})
	stage.step_idle_tick()
	assert_int(stage.frost_stacks()).is_equal(Stage.FROST_TOLL)
	# blizzard: snow over every member and its name
	for _i: int in 6:
		stage.step_idle_tick()
	before = stage.tick_fx_count()
	stage.play_event({"kind": "ability", "monsterId": KING, "fx": "blizzard", "durationMs": 0})
	stage.step_idle_tick()
	assert_int(stage.tick_fx_count()).is_greater_equal(before + 1 + 3)
	# the bones rise: two rimebone thralls appear in place (no tween)
	var monsters: int = stage.monster_count()
	stage.play_event({"kind": "ability", "monsterId": KING, "fx": "bone_rise", "durationMs": 40000, "summonId": "rimebone_thrall", "count": 2})
	stage.step_idle_tick()
	assert_int(stage.monster_count()).is_equal(monsters + 2)
	assert_bool(stage.is_dark()).is_false()
	# glacial wrath: an ice crown over the king, every member encased for durationMs
	for _i: int in 8:
		stage.step_idle_tick()
	before = stage.tick_fx_count()
	stage.play_event({"kind": "ability", "monsterId": KING, "fx": "glacial_wrath", "durationMs": 5000})
	stage.step_idle_tick()
	assert_int(stage.tick_fx_count()).is_greater_equal(before + 1 + 1 + 3)
	assert_int(get_tree().get_processed_tweens().size()).is_equal(tweens_before)
	# a thrall's kill event takes one of them off the field
	stage.play_event({"kind": "kill", "monsterId": "rimebone_thrall"})
	assert_int(stage.monster_count()).is_equal(monsters + 1)
	# a new MVP fight starts with no frost counted
	stage.play_mvp({"mvpId": KING, "script": []}, "MVP", "")
	assert_int(stage.frost_stacks()).is_equal(0)
