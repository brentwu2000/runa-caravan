extends GdUnitTestSuite
## Window geometry, frame-rate policy, offline journal text and the art manifest.


func test_strip_sits_on_the_usable_area_bottom() -> void:
	var usable: Rect2i = Rect2i(0, 0, 1920, 1032)  # 1080 minus a 48 px taskbar
	var r: Rect2i = WindowModes.strip_rect(usable)
	assert_object(r).is_equal(Rect2i(0, 936, 1920, 96))


func test_strip_passthrough_is_only_the_handle() -> void:
	var poly: PackedVector2Array = WindowModes.strip_passthrough(Vector2i(1920, 96), 132)
	assert_bool(Geometry2D.is_point_in_polygon(Vector2(1900, 50), poly)).is_true()
	assert_bool(Geometry2D.is_point_in_polygon(Vector2(500, 50), poly)).is_false()


func test_mini_passthrough_toggle() -> void:
	assert_int(WindowModes.mini_passthrough(WindowModes.MINI_SIZE, false).size()).is_equal(0)
	var poly: PackedVector2Array = WindowModes.mini_passthrough(WindowModes.MINI_SIZE, true)
	assert_bool(Geometry2D.is_point_in_polygon(Vector2(100, 10), poly)).is_true()
	assert_bool(Geometry2D.is_point_in_polygon(Vector2(100, 100), poly)).is_false()


func test_mini_rect_and_opacity_steps() -> void:
	var r: Rect2i = WindowModes.mini_rect(Rect2i(0, 0, 1920, 1032))
	assert_object(r.size).is_equal(Vector2i(320, 180))
	assert_int(r.end.y).is_equal(1016)
	assert_float(WindowModes.next_opacity(1.0)).is_equal(0.7)
	assert_float(WindowModes.next_opacity(0.3)).is_equal(1.0)


func test_fps_policy() -> void:
	assert_int(FpsGovernor.target_fps(true, true, false)).is_equal(30)
	assert_int(FpsGovernor.target_fps(false, true, false)).is_equal(5)
	assert_int(FpsGovernor.target_fps(true, false, false)).is_equal(5)
	assert_int(FpsGovernor.target_fps(true, true, true)).is_equal(5)
	# calm strip: idle loops only; routine combat; input / headline moments
	assert_int(FpsGovernor.target_fps(true, true, false, FpsGovernor.Activity.CALM)).is_equal(6)
	assert_int(FpsGovernor.target_fps(true, true, false, FpsGovernor.Activity.BURST)).is_equal(12)
	assert_int(FpsGovernor.target_fps(true, true, false, FpsGovernor.Activity.ACTIVE)).is_equal(30)
	assert_int(FpsGovernor.target_fps(false, true, false, FpsGovernor.Activity.ACTIVE)).is_equal(5)
	assert_int(FpsGovernor.target_fps(true, true, true, FpsGovernor.Activity.CALM)).is_equal(5)
	# the calm loop runs a whole multiple of the idle clock: every idle step lands on a loop
	assert_int(FpsGovernor.CALM_FPS % roundi(FpsGovernor.IDLE_ANIM_FPS)).is_equal(0)
	assert_int(FpsGovernor.idle_tick(0)).is_equal(0)
	assert_int(FpsGovernor.idle_tick(333)).is_equal(0)
	assert_int(FpsGovernor.idle_tick(334)).is_equal(1)
	assert_bool(FpsGovernor.is_background(true, false, false)).is_true()
	assert_bool(FpsGovernor.is_background(true, true, false)).is_false()


func test_journal_lists_rarities_high_to_low() -> void:
	var summary: Dictionary = {
		"dtSec": 7384.0, "discardedSec": 0.0, "kills": 812, "xp": 9100, "gold": 2300, "levelUps": 2,
		"items": {
			"common": {"dropped": 40, "kept": 0, "salvaged": 40, "sold": 0},
			"epic": {"dropped": 1, "kept": 1, "salvaged": 0, "sold": 0},
			"rare": {"dropped": 3, "kept": 2, "salvaged": 1, "sold": 0},
		},
		"cards": ["c1"], "newCards": ["c1"], "legendaries": [], "runes": [], "materials": 0,
	}
	var lines: Array[String] = JournalFormat.lines(summary)
	assert_str(lines[0]).is_equal("離線 2 小時 3 分")
	assert_str(lines[1]).contains("擊殺 812")
	assert_str(lines[2]).is_equal("升級 2 次")
	assert_str(lines[3]).starts_with("史詩")
	assert_str(lines[4]).starts_with("稀有")
	assert_str(lines[4]).contains("保留 2、分解 1")
	assert_str(lines[5]).starts_with("普通")
	assert_str(lines[6]).contains("c1（新）")


func test_art_manifest_lookup_and_placeholder() -> void:
	var lib: ArtLibrary = ArtLibrary.new()
	lib.load_manifest_text(JSON.stringify({
		"rarityColors": {"rare": "#ffd23f"},
		"sprites": {"monster/x": {"file": "res://nope.png", "frameW": 16, "frameH": 16, "frames": 4,
			"anims": {"idle": [0, 1], "hurt": [3]}}},
	}))
	assert_bool(lib.has("monster/x")).is_true()
	assert_object(lib.frame_size("monster/x")).is_equal(Vector2i(16, 16))
	assert_object(lib.rarity_color("rare")).is_equal(Color("ffd23f"))
	var sf: SpriteFrames = lib.sprite_frames("monster/x")
	assert_int(sf.get_frame_count("idle")).is_equal(2)
	assert_bool(sf.get_animation_loop("hurt")).is_false()
	# missing file -> magenta placeholder, not null
	assert_object(lib.texture("monster/x")).is_not_null()


func test_generated_manifest_covers_client_monsters() -> void:
	var lib: ArtLibrary = ArtLibrary.load_default()
	var data: ClientData = ClientData.load_default()
	var parsed: Variant = Js.parse(FileAccess.get_file_as_string("res://data/monsters.json"))
	var rows: Array = parsed
	for m: Dictionary in Js.dicts(rows):
		assert_bool(lib.has("monster/%s" % Js.s(m, "id"))).is_true()
	assert_str(data.name_of("monsters", "mochi_strawberry")).is_not_empty()
	assert_object(lib.texture("fx/beam_legendary")).is_not_null()
