extends GdUnitTestSuite
## HitRegion (Windows interim, docs/plans/windows-click-through.md): the whole window is the
## region (everything drawn), and only the handle area counts as hover.

const STRIP: Vector2 = Vector2(1920, 72)


func test_enabled_only_on_windows() -> void:
	assert_bool(HitRegion.enabled_on("Windows")).is_true()
	assert_bool(HitRegion.enabled_on("macOS")).is_false()
	assert_bool(HitRegion.enabled_on("Linux")).is_false()


func test_region_is_the_whole_window() -> void:
	assert_bool(HitRegion.polygon().is_empty()).is_true()
	# macOS keeps its handle-only polygon
	assert_int(WindowModes.strip_passthrough(Vector2i(STRIP)).size()).is_equal(4)


func test_hover_only_over_the_handle() -> void:
	assert_bool(HitRegion.hovers(Vector2(STRIP.x - 20, 30), STRIP, true, false)).is_true()
	assert_bool(HitRegion.hovers(Vector2(500, 30), STRIP, true, false)).is_false()  # stage
	assert_bool(HitRegion.hovers(Vector2(-5, 30), STRIP, true, false)).is_false()
	var mini: Vector2 = Vector2(WindowModes.MINI_SIZE)
	assert_bool(HitRegion.hovers(Vector2(100, 100), mini, false, false)).is_true()
	assert_bool(HitRegion.hovers(Vector2(100, 100), mini, false, true)).is_false()
	assert_bool(HitRegion.hovers(Vector2(100, WindowModes.MINI_BAR / 2.0), mini, false, true)).is_true()


func test_hover_off_the_handle_does_not_hold_active() -> void:
	# stage hover is CALM / BURST, not ACTIVE: the governor stays at the idle rates
	var stage_hover: bool = HitRegion.hovers(Vector2(500, 30), STRIP, true, false)
	var activity: FpsGovernor.Activity = FpsGovernor.Activity.ACTIVE if stage_hover else FpsGovernor.Activity.CALM
	assert_int(FpsGovernor.target_fps(true, true, false, activity)).is_not_equal(FpsGovernor.ACTIVE_FPS)
