extends GdUnitTestSuite
## M21 client half: region 4 (fogharbor) in the maps tab, the card book and the MVP lock text
## with the demo lock (regions.json releaseGate in ui.json content.lockedGates, server answer
## MAP_GATED), its art and legendary icons, and the abyssal angler's cues (event script
## `ability`: lure shock, deep tide, lights out with the paper lantern jellies; a `conduct`
## reaction arcing between shocked members) on the shared idle clock.

const FOGHARBOR: Array[String] = ["fogharbor_1", "fogharbor_2", "fogharbor_temple"]
const ANGLER: String = "abyssal_angler"

var names: ClientData


func before_test() -> void:
	names = ClientData.load_default()


func _lock_demo(on: bool) -> void:
	var content: Dictionary = names.record("ui", "content")
	content["lockedGates"] = ["post_demo"] if on else []


func test_demo_lock_marks_the_fogharbor_maps_page_and_mvp() -> void:
	for id: String in FOGHARBOR:
		assert_str(Js.s(names.record("maps", id), "regionId")).is_equal("fogharbor")
		assert_bool(PanelModel.map_gated(id, names)).is_false()
	assert_str(Js.s(names.record("maps", "fogharbor_temple"), "mvpId")).is_equal(ANGLER)
	_lock_demo(true)
	for id: String in FOGHARBOR:
		assert_bool(PanelModel.map_gated(id, names)).is_true()
	for id: String in ["wheatfield_1", "mossgrove_hollow"]:
		assert_bool(PanelModel.map_gated(id, names)).is_false()
	# the card book's region 4 page says the demo has not opened it; open regions do not
	var lines: Dictionary = {}
	for p: Dictionary in ProfileFormat.card_pages(names, {}):
		lines[Js.s(p, "id")] = ProfileFormat.page_line(p)
	assert_str(str(lines.get("fogharbor", ""))).contains(names.name_of("regions", "fogharbor")).ends_with("試玩版未開放")
	assert_str(str(lines.get("wheatfield", ""))).not_contains("試玩版")
	# an MVP event on a gated map gives the MAP_GATED text as its lock reason
	var mvp: MvpModel = MvpModel.new()
	mvp.names = names
	var ev: Dictionary = {"mapId": "fogharbor_temple", "mvpId": ANGLER, "canChallenge": false}
	assert_str(mvp.lock_reason(ev, ["fogharbor_temple"])).is_equal(ErrorMessages.text("MAP_GATED"))
	_lock_demo(false)
	assert_str(mvp.lock_reason(ev, ["fogharbor_temple"])).is_not_equal(ErrorMessages.text("MAP_GATED"))


func test_region_art_and_legendary_icons_are_in_the_manifest() -> void:
	var art: ArtLibrary = ArtLibrary.load_default()
	for id: String in FOGHARBOR:
		assert_bool(art.has("bg/" + Js.s(names.record("maps", id), "background"))).is_true()
	for m: Dictionary in names.rows("monsters"):
		assert_str(Js.s(art.entry("monster/" + Js.s(m, "id")), "source")).is_equal("cc0")
	for id: String in ["icon/fx_lure", "icon/fx_shock", "icon/fx_arc", "icon/fx_tide"]:
		assert_bool(art.has(id)).is_true()
	# the angler stands at the 45 px cap (the strip's tallest figure, like the sand whale)
	assert_int(art.frame_size("monster/" + ANGLER).y).is_equal(45)
	assert_int(Js.arr(art.entry("monster/" + ANGLER), "cardAt").size()).is_equal(2)
	for leg: String in ["harbor_fog_mantle", "mirage_pearl_staff", "lure_lantern_blade"]:
		assert_bool(art.has("icon/legendary_" + leg)).is_true()
	var blade: Dictionary = {"baseId": "sword_60", "slot": "weapon", "legendaryId": "lure_lantern_blade"}
	assert_object(art.item_icon(blade, names)).is_same(art.texture("icon/legendary_lure_lantern_blade"))
	var mantle: Dictionary = {"baseId": "body_48", "slot": "body", "legendaryId": "harbor_fog_mantle"}
	assert_object(art.item_icon(mantle, names)).is_same(art.texture("icon/legendary_harbor_fog_mantle"))


func test_angler_cues_run_on_the_idle_clock_without_tweens() -> void:
	var stage: Stage = auto_free(Stage.new())
	stage.setup(ArtLibrary.load_default(), names)
	add_child(stage)
	stage.configure(Rect2(0, 0, 800, 96), 2.0)
	var party: Array[String] = ["blade_guard", "arcanist", "ranger"]
	stage.set_party(party)
	stage.play_event({"kind": "spawn", "monsterId": ANGLER})
	await await_millis(700)
	# the idle clock is driven by hand from here (deterministic tick counts)
	stage.paused = true
	var tweens_before: int = get_tree().get_processed_tweens().size()
	# the lure shocks the party for 1000 ms (3 ticks at 3 Hz), the tide lands the same tick
	stage.play_event({"kind": "ability", "monsterId": ANGLER, "fx": "lure", "durationMs": 1000})
	stage.play_event({"kind": "ability", "monsterId": ANGLER, "fx": "abyss_tide", "durationMs": 0})
	assert_int(stage.tick_fx_count()).is_equal(0)
	stage.step_idle_tick()
	# two labels, the lantern, a spark and a tide crest per member
	assert_int(stage.tick_fx_count()).is_equal(2 + 1 + 3 + 3)
	assert_int(get_tree().get_processed_tweens().size()).is_equal(tweens_before)
	# a conduct reaction while shocked arcs between the three members (two arcs)
	# (the reaction's floating name is the existing tweened damage-text style; the arcs are not)
	var before: int = stage.tick_fx_count()
	stage.play_event({"kind": "reaction", "reaction": "conduct"})
	var tweens_text: int = get_tree().get_processed_tweens().size()
	stage.step_idle_tick()
	assert_int(stage.tick_fx_count()).is_equal(before + 2)
	assert_int(get_tree().get_processed_tweens().size()).is_equal(tweens_text)
	# lights out: the strip goes dark and three jellies appear in place, no tween
	assert_bool(stage.is_dark()).is_false()
	var monsters: int = stage.monster_count()
	stage.play_event({"kind": "ability", "monsterId": ANGLER, "fx": "lights_out", "durationMs": 30000, "summonId": "paper_lantern_jelly", "count": 3})
	stage.step_idle_tick()
	assert_bool(stage.is_dark()).is_true()
	assert_int(stage.monster_count()).is_equal(monsters + 3)
	assert_int(get_tree().get_processed_tweens().size()).is_equal(tweens_text)
	# a second lights-out while dark adds nothing
	stage.play_event({"kind": "ability", "monsterId": ANGLER, "fx": "lights_out", "durationMs": 30000, "summonId": "paper_lantern_jelly", "count": 3})
	stage.step_idle_tick()
	assert_int(stage.monster_count()).is_equal(monsters + 3)
	# the dark lifts after BLACKOUT_TICKS ticks (freed on the tick after its last one)
	for _i: int in Stage.BLACKOUT_TICKS:
		stage.step_idle_tick()
	await await_idle_frame()
	assert_bool(stage.is_dark()).is_false()
	# a jelly's kill event takes one of them off the field
	stage.play_event({"kind": "kill", "monsterId": "paper_lantern_jelly"})
	assert_int(stage.monster_count()).is_equal(monsters + 2)
	# a lights-out naming a monster without art (or none) darkens but brings nobody
	stage.play_event({"kind": "ability", "monsterId": ANGLER, "fx": "lights_out", "durationMs": 30000, "summonId": "nope", "count": 3})
	stage.step_idle_tick()
	assert_bool(stage.is_dark()).is_true()
	assert_int(stage.monster_count()).is_equal(monsters + 2)
	# an unknown fx or a monster not on the field draws nothing
	var marks: int = stage.tick_fx_count()
	stage.play_event({"kind": "ability", "monsterId": ANGLER, "fx": "nope", "durationMs": 0})
	stage.play_event({"kind": "ability", "monsterId": "great_mochi", "fx": "lure", "durationMs": 500})
	stage.step_idle_tick()
	assert_int(stage.tick_fx_count()).is_less_equal(marks)
