extends GdUnitTestSuite
## M23 formation (docs/plans/combat-formation.md 1, 9): the solver never lets two boxes
## overlap, positions are whole texels inside the lane, layouts are deterministic.

const WIDE: Array[String] = ["great_mochi", "nameless_codex", "abyssal_angler", "sand_whale_saha"]
const CLASSES: Array[String] = ["blade_guard", "arcanist", "ranger", "cleric", "shadowstep", "artificer", "oathshield", "hawkeye"]

var art: ArtLibrary
var names: ClientData
var _seed: int = 1


func before() -> void:
	art = ArtLibrary.load_default()
	names = ClientData.load_default()


## Test-only LCG (the layouts are seeded inputs, not game results).
func _next(n: int) -> int:
	_seed = (_seed * 1103515245 + 12345) & 0x7FFFFFFF
	return (_seed >> 8) % maxi(1, n)


func test_jitter_is_deterministic_and_bounded() -> void:
	for k: String in ["m0:blade_guard", "0:1", "mochi#3", ""]:
		var j: Vector2i = Formation.jitter(k)
		assert_bool(j.x >= -3 and j.x <= 3 and j.y >= -1 and j.y <= 1).is_true()
		assert_that(Formation.jitter(k)).is_equal(j)
	assert_int(Formation.hash32("a")).is_equal(0xe40c292c)


func test_solver_never_overlaps_500_random_layouts() -> void:
	_seed = 7
	for _n: int in 500:
		var lo: int = _next(20)
		var hi: int = lo + 160 + _next(1100)
		var xs: Array[int] = []
		var ws: Array[int] = []
		var wts: Array[float] = []
		var lanes: Array[int] = []
		var total: int = 0
		for _k: int in 1 + _next(14):
			var w: int = 10 + _next(40)
			if total + w > hi - lo:
				break
			total += w
			xs.append(lo + _next(hi - lo))
			ws.append(w)
			wts.append(Formation.PINNED_WEIGHT if _next(6) == 0 else 1.0)
			lanes.append(_next(2))
		var out: Array[int] = Formation.solve(xs, ws, wts, lo, hi)
		assert_array(Formation.conflict_pairs(out, ws, lanes)).is_empty()
		for i: int in out.size():
			assert_bool(Formation.left_of(out[i], ws[i]) >= lo and Formation.right_of(out[i], ws[i]) <= hi).is_true()
		# deterministic
		assert_array(Formation.solve(xs, ws, wts, lo, hi)).is_equal(out)


func test_contact_x_is_edge_to_edge() -> void:
	for tw: int in [17, 18, 34, 48]:
		for aw: int in [18, 19, 25]:
			for g: int in [0, 1, 4]:
				var left: int = Formation.contact_x(200, tw, aw, -1, g)
				var right: int = Formation.contact_x(200, tw, aw, 1, g)
				assert_int(Formation.gap(left, aw, 200, tw)).is_equal(g)
				assert_int(Formation.gap(right, aw, 200, tw)).is_equal(g)


func _stage(lane_w: int, clock: int) -> Stage:
	var stage: Stage = Stage.new()
	stage.setup(art, names)
	stage.paused = true
	stage.clock_ms = clock
	add_child(stage)
	stage.configure(Rect2(0, 0, lane_w * 2, 96), 2.0)
	return stage


## Runs the stage's playback frames (BURST rate) from its clock to `until`.
func _run(stage: Stage, until: int) -> void:
	while stage.clock_ms < until:
		stage.clock_ms += Stage.STEP_MS
		stage.advance(stage.clock_ms)


func test_stage_layouts_never_overlap_200_seeds() -> void:
	var monsters: Array[String] = []
	for m: Dictionary in names.rows("monsters"):
		if Js.s(m, "tier") != "mvp" and art.has("monster/" + Js.s(m, "id")):
			monsters.append(Js.s(m, "id"))
	_seed = 23
	var checked: int = 0
	for n: int in 200:
		var lane_w: int = 320 + _next(961)
		var stage: Stage = _stage(lane_w, 100000)
		var party: Array[String] = []
		for _k: int in 1 + _next(3):
			party.append(CLASSES[_next(CLASSES.size())])
		stage.set_party(party)
		for k: int in _next(3):
			stage._summon(k % party.size(), "gear_turret", 60000)
		if _next(3) == 0:
			stage.play_event({"tMs": 0, "kind": "spawn", "monsterId": WIDE[_next(WIDE.size())], "uid": 900})
		for u: int in 1 + _next(8):
			stage.play_event({"tMs": 0, "kind": "spawn", "monsterId": monsters[_next(monsters.size())], "uid": u})
		_run(stage, stage.clock_ms + 3000)
		assert_array(stage.overlap_pairs()).override_failure_message("seed %d lane %d" % [n, lane_w]).is_empty()
		for m: ActorMotion in stage.motions():
			assert_int(m.x).is_equal(m.home_x)
			var p: Vector2 = m.node.position
			assert_float(fmod(p.x, 2.0)).is_equal(0.0)
			assert_float(fmod(p.y, 2.0)).is_equal(0.0)
			assert_bool(Formation.left_of(m.x, m.w) >= stage._lo_t() and Formation.right_of(m.x, m.w) <= stage._hi_t()).is_true()
		assert_bool(stage.at_rest()).is_true()
		checked += 1
		stage.free()
	assert_int(checked).is_equal(200)


func test_same_inputs_same_layout() -> void:
	var homes: Array[Array] = []
	for _r: int in 2:
		var stage: Stage = _stage(640, 5000)
		stage.set_party(["blade_guard", "arcanist", "ranger"] as Array[String])
		for u: int in 6:
			stage.play_event({"tMs": 0, "kind": "spawn", "monsterId": "mochi_strawberry", "uid": u + 1})
		_run(stage, 8000)
		var row: Array[Vector2i] = []
		for m: ActorMotion in stage.motions():
			row.append(Vector2i(m.x, m.lane))
		homes.append(row)
		stage.free()
	assert_array(homes[0]).is_equal(homes[1])


func test_eight_monsters_fit_a_narrow_strip_or_fewer_stay() -> void:
	var stage: Stage = _stage(330, 1000)
	stage.set_party(["blade_guard", "arcanist", "ranger"] as Array[String])
	for u: int in 8:
		stage.play_event({"tMs": 0, "kind": "spawn", "monsterId": "kelp_noodle_eel" if u % 2 == 0 else "fogbreath_clam", "uid": u + 1})
	_run(stage, 5000)
	assert_int(stage.monster_count()).is_greater_equal(6)
	assert_array(stage.overlap_pairs()).is_empty()
	stage.free()


## 2-D boxes: the two resting lanes are further apart in depth than a footprint plus both
## jitters, so units on different lanes may share x (side by side, y-sorted); the same lane
## never; the passing lane blocks no one.
func test_boxes_are_two_dimensional() -> void:
	assert_int(absi(Formation.LANE_DY[0] - Formation.LANE_DY[1])).is_greater_equal(Formation.FOOT_DEPTH + 2 * Formation.JITTER_DY)
	assert_bool(Formation.conflicts(50, 12, 0, 52, 12, 0)).is_true()
	assert_bool(Formation.conflicts(50, 12, 1, 52, 12, 1)).is_true()
	assert_bool(Formation.conflicts(50, 12, 0, 50, 12, 1)).is_false()
	assert_bool(Formation.conflicts(50, 12, 2, 50, 12, 0)).is_false()
	# a pack stands two deep: some monsters share x with one on the other lane
	var ws: Array[int] = [12, 12, 12, 12]
	var keys: Array[String] = ["a", "b", "c", "d"]
	var pins: Array[bool] = [false, false, false, false]
	var homes: Array[Vector2i] = Formation.pack_homes(ws, keys, pins, 100, 400)
	var lanes_used: Dictionary = {}
	for h: Vector2i in homes:
		lanes_used[h.y] = true
	assert_int(lanes_used.size()).is_equal(2)
	var xs: Array[int] = []
	var lanes: Array[int] = []
	for h: Vector2i in homes:
		xs.append(h.x)
		lanes.append(h.y)
	var solved: Array[int] = Formation.solve_lanes(xs, ws, [1.0, 1.0, 1.0, 1.0], lanes, 100, 400)
	assert_array(Formation.conflict_pairs(solved, ws, lanes)).is_empty()
	# packed two deep, the pack is shorter than one file
	var span: int = 0
	for x: int in solved:
		span = maxi(span, x - 100)
	assert_int(span).is_less(4 * 16)
