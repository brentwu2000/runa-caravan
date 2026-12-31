extends GdUnitTestSuite
## OcclusionProbe (Windows strip occlusion, docs/plans/windows-occlusion.md): debounce,
## immediate recovery, our own windows count as seen, hover / open windows override.

const OURS: int = 0  # DisplayServer.MAIN_WINDOW_ID
const PANEL: int = 3
const OTHER: int = DisplayServer.INVALID_WINDOW_ID

var _answer: Array[int] = []
var _calls: int = 0


func _sample(p: Vector2i) -> int:
	_calls += 1
	return _answer[(_calls - 1) % _answer.size()]


func _probe(answer: Array[int]) -> OcclusionProbe:
	_answer = answer
	_calls = 0
	return OcclusionProbe.new(_sample)


func _pts() -> Array[Vector2i]:
	return OcclusionProbe.probe_points(Vector2i(0, 900), OcclusionProbe.handle_rect(Vector2(1920, 72), true, false), 1.0)


func test_enabled_only_on_windows() -> void:
	assert_bool(OcclusionProbe.enabled_on("Windows")).is_true()
	assert_bool(OcclusionProbe.enabled_on("macOS")).is_false()
	assert_bool(OcclusionProbe.enabled_on("Linux")).is_false()


func test_points_inside_strip_handle_scaled() -> void:
	var h: Rect2 = OcclusionProbe.handle_rect(Vector2(960, 72), true, false)
	assert_that(h).is_equal(Rect2(800, 0, 160, 72))
	var pts: Array[Vector2i] = OcclusionProbe.probe_points(Vector2i(100, 1000), h, 2.0)
	assert_int(pts.size()).is_equal(3)
	assert_that(pts[0]).is_equal(Vector2i(100 + 1760, 1000 + 72))
	assert_that(pts[1]).is_equal(Vector2i(100 + 1608, 1000 + 8))
	assert_that(pts[2]).is_equal(Vector2i(100 + 1912, 1000 + 136))
	assert_that(OcclusionProbe.handle_rect(Vector2(320, 180), false, true)).is_equal(Rect2(0, 0, 320, WindowModes.MINI_BAR))
	assert_that(OcclusionProbe.handle_rect(Vector2(320, 180), false, false)).is_equal(Rect2(0, 0, 320, 180))


func test_debounce_two_probes_then_immediate_recovery() -> void:
	var p: OcclusionProbe = _probe([OTHER])
	assert_bool(p.update(0, _pts(), false)).is_false()
	assert_bool(p.update(500, _pts(), false)).is_false()  # within PROBE_MS: not sampled
	assert_int(_calls).is_equal(3)
	assert_bool(p.update(1000, _pts(), false)).is_true()
	assert_bool(p.update(2000, _pts(), false)).is_true()
	_answer = [OURS]
	assert_bool(p.update(3000, _pts(), false)).is_false()
	assert_int(FpsGovernor.target_fps(not p.occluded, true, false, FpsGovernor.Activity.CALM)).is_not_equal(FpsGovernor.BACKGROUND_FPS)


func test_single_covered_probe_does_not_occlude() -> void:
	var p: OcclusionProbe = _probe([OTHER])
	p.update(0, _pts(), false)
	_answer = [OURS]
	p.update(1000, _pts(), false)
	_answer = [OTHER]
	assert_bool(p.update(2000, _pts(), false)).is_false()
	assert_bool(p.update(3000, _pts(), false)).is_true()
	assert_int(FpsGovernor.target_fps(not p.occluded, true, false, FpsGovernor.Activity.ACTIVE)).is_equal(FpsGovernor.BACKGROUND_FPS)


func test_any_point_on_our_own_window_is_seen() -> void:
	# a toast / panel / menu of ours over one probe point, another program over the rest
	var p: OcclusionProbe = _probe([OTHER, PANEL, OTHER])
	for t: int in [0, 1000, 2000, 3000]:
		assert_bool(p.update(t, _pts(), false)).is_false()
	p = _probe([OTHER, OTHER, OURS])
	for t: int in [0, 1000, 2000]:
		assert_bool(p.update(t, _pts(), false)).is_false()


func test_hover_or_open_window_overrides() -> void:
	var p: OcclusionProbe = _probe([OTHER])
	p.update(0, _pts(), false)
	assert_bool(p.update(1000, _pts(), false)).is_true()
	# pointer over the strip / panel open: seen at once, nothing sampled
	var before: int = _calls
	assert_bool(p.update(1100, _pts(), true)).is_false()
	assert_int(_calls).is_equal(before)
	# debounce starts over afterwards
	assert_bool(p.update(1200, _pts(), false)).is_false()
	assert_bool(p.update(2200, _pts(), false)).is_true()


func test_on_top_setting() -> void:
	# on top: no ordinary window covers the handle, the sampler keeps finding the strip
	var p: OcclusionProbe = _probe([OURS])
	for t: int in [0, 1000, 2000, 3000]:
		assert_bool(p.update(t, _pts(), false)).is_false()
	# off: covered -> occluded; toggling the setting (main.gd resets) recovers at once
	p = _probe([OTHER])
	p.update(0, _pts(), false)
	assert_bool(p.update(1000, _pts(), false)).is_true()
	p.reset()
	assert_bool(p.occluded).is_false()
	_answer = [OURS]
	assert_bool(p.update(1001, _pts(), false)).is_false()


func test_default_sampler_is_display_server() -> void:
	var p: OcclusionProbe = OcclusionProbe.new()
	assert_bool(p.sampler.is_valid()).is_true()


func test_is_due_only_when_a_sample_would_be_taken() -> void:
	var p: OcclusionProbe = _probe([OTHER])
	assert_bool(p.is_due(0, false)).is_true()
	assert_bool(p.is_due(0, true)).is_false()
	p.update(0, _pts(), false)
	assert_bool(p.is_due(500, false)).is_false()
	assert_bool(p.is_due(1000, false)).is_true()
