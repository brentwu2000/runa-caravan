extends GdUnitTestSuite
## M22 client half: region 5 (skylibrary) in the maps tab, the card book and the MVP lock text
## with the demo lock (regions.json releaseGate in ui.json content.lockedGates, server answer
## MAP_GATED), its art and legendary icons, and the nameless codex's cues (event script
## `ability`: page turn with a page count, burnt pages on a fire hit, erased names marking the
## party, the forbidden chapter letting out bookmark moths) on the shared idle clock.

const SKYLIBRARY: Array[String] = ["skylibrary_1", "skylibrary_2", "skylibrary_vault"]
const CODEX: String = "nameless_codex"

var names: ClientData


func before_test() -> void:
	names = ClientData.load_default()


func _lock_demo(on: bool) -> void:
	var content: Dictionary = names.record("ui", "content")
	content["lockedGates"] = ["post_demo"] if on else []


func test_demo_lock_marks_the_skylibrary_maps_page_and_mvp() -> void:
	for id: String in SKYLIBRARY:
		assert_str(Js.s(names.record("maps", id), "regionId")).is_equal("skylibrary")
		assert_bool(PanelModel.map_gated(id, names)).is_false()
	assert_str(Js.s(names.record("maps", "skylibrary_vault"), "mvpId")).is_equal(CODEX)
	assert_str(Js.s(names.record("maps", "skylibrary_1"), "unlockAfter")).is_equal("fogharbor_temple")
	_lock_demo(true)
	for id: String in SKYLIBRARY:
		assert_bool(PanelModel.map_gated(id, names)).is_true()
	for id: String in ["wheatfield_1", "mossgrove_hollow"]:
		assert_bool(PanelModel.map_gated(id, names)).is_false()
	# the card book's region 5 page says the demo has not opened it; open regions do not
	var lines: Dictionary = {}
	for p: Dictionary in ProfileFormat.card_pages(names, {}):
		lines[Js.s(p, "id")] = ProfileFormat.page_line(p)
	assert_str(str(lines.get("skylibrary", ""))).contains(names.name_of("regions", "skylibrary")).ends_with("試玩版未開放")
	assert_str(str(lines.get("wheatfield", ""))).not_contains("試玩版")
	# an MVP event on a gated map gives the MAP_GATED text as its lock reason
	var mvp: MvpModel = MvpModel.new()
	mvp.names = names
	var ev: Dictionary = {"mapId": "skylibrary_vault", "mvpId": CODEX, "canChallenge": false}
	assert_str(mvp.lock_reason(ev, ["skylibrary_vault"])).is_equal(ErrorMessages.text("MAP_GATED"))
	_lock_demo(false)
	assert_str(mvp.lock_reason(ev, ["skylibrary_vault"])).is_not_equal(ErrorMessages.text("MAP_GATED"))


func test_region_art_and_legendary_icons_are_in_the_manifest() -> void:
	var art: ArtLibrary = ArtLibrary.load_default()
	for id: String in SKYLIBRARY:
		assert_bool(art.has("bg/" + Js.s(names.record("maps", id), "background"))).is_true()
	for m: Dictionary in names.rows("monsters"):
		assert_str(Js.s(art.entry("monster/" + Js.s(m, "id")), "source")).is_equal("cc0")
	for id: String in ["icon/fx_page", "icon/fx_burn", "icon/fx_erase", "icon/fx_chapter"]:
		assert_bool(art.has(id)).is_true()
	# the codex is an MVP-sized figure (taller than any region 5 monster)
	var tallest: int = 0
	for m: Dictionary in names.rows("monsters"):
		var lv: int = Js.i(m, "level")
		if Js.s(m, "tier") != "mvp" and lv > 60 and lv < 75:
			tallest = maxi(tallest, art.frame_size("monster/" + Js.s(m, "id")).y)
	assert_int(art.frame_size("monster/" + CODEX).y).is_greater(tallest)
	assert_int(Js.arr(art.entry("monster/" + CODEX), "cardAt").size()).is_equal(2)
	for leg: String in ["annotated_ring", "bookmark_longbow", "unwritten_tome"]:
		assert_bool(art.has("icon/legendary_" + leg)).is_true()
	var tome: Dictionary = {"baseId": "staff_75", "slot": "weapon", "legendaryId": "unwritten_tome"}
	assert_object(art.item_icon(tome, names)).is_same(art.texture("icon/legendary_unwritten_tome"))
	var ring: Dictionary = {"baseId": "ring_60", "slot": "ring", "legendaryId": "annotated_ring"}
	assert_object(art.item_icon(ring, names)).is_same(art.texture("icon/legendary_annotated_ring"))


func test_codex_cues_run_on_the_idle_clock_without_tweens() -> void:
	var stage: Stage = auto_free(Stage.new())
	stage.setup(ArtLibrary.load_default(), names)
	add_child(stage)
	stage.configure(Rect2(0, 0, 800, 96), 2.0)
	var party: Array[String] = ["blade_guard", "arcanist", "ranger"]
	stage.set_party(party)
	stage.play_event({"kind": "spawn", "monsterId": CODEX})
	await await_millis(700)
	# the idle clock is driven by hand from here (deterministic tick counts)
	stage.paused = true
	var tweens_before: int = get_tree().get_processed_tweens().size()
	# a page turns: its name with the page count and a page flipping beside the book
	assert_int(stage.codex_pages()).is_equal(0)
	stage.play_event({"kind": "ability", "monsterId": CODEX, "fx": "page_turn", "durationMs": 60000})
	assert_int(stage.tick_fx_count()).is_equal(0)
	stage.step_idle_tick()
	assert_int(stage.codex_pages()).is_equal(1)
	assert_int(stage.tick_fx_count()).is_equal(2)
	assert_int(get_tree().get_processed_tweens().size()).is_equal(tweens_before)
	# the count is display only and stops at the server's maxStacks (6)
	for _i: int in 7:
		stage.play_event({"kind": "ability", "monsterId": CODEX, "fx": "page_turn", "durationMs": 60000})
		stage.step_idle_tick()
	assert_int(stage.codex_pages()).is_equal(Stage.CODEX_MAX_PAGES)
	# erased names: a mark over every member for the server's durationMs, and its name
	for _i: int in 4:
		stage.step_idle_tick()
	var before: int = stage.tick_fx_count()
	stage.play_event({"kind": "ability", "monsterId": CODEX, "fx": "erase_name", "durationMs": 1000})
	stage.step_idle_tick()
	assert_int(stage.tick_fx_count()).is_equal(before + 1 + 3)
	# a fire hit burns the pages: flames on the book, the count back to zero
	before = stage.tick_fx_count()
	stage.play_event({"kind": "ability", "monsterId": CODEX, "fx": "burn_pages", "durationMs": 0})
	stage.step_idle_tick()
	assert_int(stage.codex_pages()).is_equal(0)
	assert_int(stage.tick_fx_count()).is_greater(before - 4)
	# with no page to burn the cue draws nothing (the server's trigger fired on an empty book)
	for _i: int in 6:
		stage.step_idle_tick()
	before = stage.tick_fx_count()
	stage.play_event({"kind": "ability", "monsterId": CODEX, "fx": "burn_pages", "durationMs": 0})
	stage.step_idle_tick()
	assert_int(stage.tick_fx_count()).is_less_equal(before)
	# the forbidden chapter: three bookmark moths appear in place (no tween), no dark
	var monsters: int = stage.monster_count()
	stage.play_event({"kind": "ability", "monsterId": CODEX, "fx": "forbidden_chapter", "durationMs": 30000, "summonId": "bookmark_moth", "count": 3})
	stage.step_idle_tick()
	assert_int(stage.monster_count()).is_equal(monsters + 3)
	assert_bool(stage.is_dark()).is_false()
	assert_int(get_tree().get_processed_tweens().size()).is_equal(tweens_before)
	# a moth's kill event takes one of them off the field
	stage.play_event({"kind": "kill", "monsterId": "bookmark_moth"})
	assert_int(stage.monster_count()).is_equal(monsters + 2)
	# a new MVP fight starts with a closed book
	stage.play_mvp({"mvpId": CODEX, "script": []}, "MVP", "")
	assert_int(stage.codex_pages()).is_equal(0)

