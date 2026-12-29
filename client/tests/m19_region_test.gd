extends GdUnitTestSuite
## M19 client half: region 3 (redsand) in the maps tab with the demo lock (regions.json
## releaseGate in ui.json content.lockedGates, server answer MAP_GATED), its art, the
## legendary icons, and the strip's monster ability cues (event script `ability`: the sand
## whale's dive, sand wave and stun quake) on the shared idle clock.

const REDSAND: Array[String] = ["redsand_1", "redsand_2", "redsand_nest"]

var names: ClientData


func before_test() -> void:
	names = ClientData.load_default()


func _lock_demo(on: bool) -> void:
	var content: Dictionary = names.record("ui", "content")
	content["lockedGates"] = ["post_demo"] if on else []


func test_demo_lock_marks_only_the_redsand_maps() -> void:
	for id: String in REDSAND:
		assert_str(Js.s(names.record("maps", id), "regionId")).is_equal("redsand")
		assert_bool(PanelModel.map_gated(id, names)).is_false()
	_lock_demo(true)
	for id: String in REDSAND:
		assert_bool(PanelModel.map_gated(id, names)).is_true()
	for id: String in ["wheatfield_1", "wheatfield_cellar", "mossgrove_hollow"]:
		assert_bool(PanelModel.map_gated(id, names)).is_false()
	assert_bool(PanelModel.map_gated("nope", names)).is_false()
	assert_str(ErrorMessages.text("MAP_GATED")).is_equal("試玩版尚未開放這個地區")
	_lock_demo(false)


func test_region_art_and_legendary_icons_are_in_the_manifest() -> void:
	var art: ArtLibrary = ArtLibrary.load_default()
	for id: String in REDSAND:
		assert_bool(art.has("bg/" + Js.s(names.record("maps", id), "background"))).is_true()
	for m: Dictionary in names.rows("monsters"):
		assert_str(Js.s(art.entry("monster/" + Js.s(m, "id")), "source")).is_equal("cc0")
	for id: String in ["icon/fx_burrow", "icon/fx_shield", "icon/fx_sand_wave", "icon/fx_stun"]:
		assert_bool(art.has(id)).is_true()
	# a legendary shows its own picture; other items keep the type / slot icon
	var maw: Dictionary = {"baseId": "sword_40", "slot": "weapon", "legendaryId": "wormmother_maw"}
	assert_object(art.item_icon(maw, names)).is_same(art.texture("icon/legendary_wormmother_maw"))
	var plain: Dictionary = {"baseId": "sword_40", "slot": "weapon"}
	assert_object(art.item_icon(plain, names)).is_same(art.texture("icon/item_sword"))
	var old_leg: Dictionary = {"baseId": "head_12", "slot": "head", "legendaryId": "crown_of_mochi"}
	assert_object(art.item_icon(old_leg, names)).is_same(art.texture("icon/item_head"))


func test_sand_whale_cues_run_on_the_idle_clock_without_tweens() -> void:
	var stage: Stage = auto_free(Stage.new())
	stage.setup(ArtLibrary.load_default(), names)
	add_child(stage)
	stage.configure(Rect2(0, 0, 800, 96), 2.0)
	var party: Array[String] = ["blade_guard", "arcanist", "ranger"]
	stage.set_party(party)
	stage.play_event({"kind": "spawn", "monsterId": "sand_whale_saha"})
	await await_millis(700)
	# the idle clock is driven by hand from here (deterministic tick counts)
	stage.paused = true
	var tweens_before: int = get_tree().get_processed_tweens().size()
	stage.play_event({"kind": "ability", "monsterId": "sand_whale_saha", "fx": "burrow", "durationMs": 700})
	stage.play_event({"kind": "ability", "monsterId": "sand_whale_saha", "fx": "sand_wave", "durationMs": 0})
	stage.play_event({"kind": "ability", "monsterId": "sand_whale_saha", "fx": "quake", "durationMs": 1000})
	# nothing happens before the next idle tick, and nothing tweens
	assert_int(stage.burrowed_count()).is_equal(0)
	stage.step_idle_tick()
	assert_int(stage.burrowed_count()).is_equal(1)
	assert_int(stage.tick_fx_count()).is_greater(4)
	assert_int(get_tree().get_processed_tweens().size()).is_equal(tweens_before)
	# 700 ms = 2 ticks at 3 Hz: under the sand on this tick and the next (the mark fades
	# on it), back up on the one after; a second dive meanwhile does not stack
	stage.play_event({"kind": "ability", "monsterId": "sand_whale_saha", "fx": "burrow", "durationMs": 700})
	stage.step_idle_tick()
	assert_int(stage.burrowed_count()).is_equal(1)
	stage.step_idle_tick()
	assert_int(stage.burrowed_count()).is_equal(0)
	# an unknown fx or a monster not on the field draws nothing
	var marks: int = stage.tick_fx_count()
	stage.play_event({"kind": "ability", "monsterId": "sand_whale_saha", "fx": "nope", "durationMs": 0})
	stage.play_event({"kind": "ability", "monsterId": "great_mochi", "fx": "burrow", "durationMs": 500})
	stage.step_idle_tick()
	assert_int(stage.burrowed_count()).is_equal(0)
	assert_int(stage.tick_fx_count()).is_less_equal(marks)
