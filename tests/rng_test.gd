extends GdUnitTestSuite


func _sequence(rng: Rng, n: int) -> Array[float]:
	var out: Array[float] = []
	for i: int in n:
		out.append(rng.next_float())
	return out


func test_same_seed_same_sequence() -> void:
	var a: Rng = Rng.new(42)
	var b: Rng = Rng.new(42)
	assert_array(_sequence(a, 100)).is_equal(_sequence(b, 100))
	var ints_a: Array[int] = []
	var ints_b: Array[int] = []
	for i: int in 100:
		ints_a.append(a.int_range(1, 6))
		ints_b.append(b.int_range(1, 6))
	assert_array(ints_a).is_equal(ints_b)


func test_different_seed_different_sequence() -> void:
	assert_array(_sequence(Rng.new(1), 10)).is_not_equal(_sequence(Rng.new(2), 10))


func test_state_round_trip_continues_identically() -> void:
	var a: Rng = Rng.new(7)
	_sequence(a, 37)
	var saved: int = a.get_state()
	var expected: Array[float] = _sequence(a, 50)
	var b: Rng = Rng.new(999)
	b.set_state(saved)
	assert_array(_sequence(b, 50)).is_equal(expected)


func test_int_range_inclusive_bounds() -> void:
	var rng: Rng = Rng.new(3)
	var seen: Dictionary[int, bool] = {}
	for i: int in 2000:
		var v: int = rng.int_range(1, 4)
		assert_bool(v >= 1 and v <= 4).is_true()
		seen[v] = true
	assert_int(seen.size()).is_equal(4)


func test_chance_edges() -> void:
	var rng: Rng = Rng.new(5)
	for i: int in 100:
		assert_bool(rng.chance(0.0)).is_false()
		assert_bool(rng.chance(1.0)).is_true()


func test_pick_and_empty() -> void:
	var rng: Rng = Rng.new(11)
	assert_that(rng.pick([])).is_null()
	assert_that(rng.pick(["only"])).is_equal("only")


func test_weighted_distribution_within_one_percent() -> void:
	var rng: Rng = Rng.new(2024)
	var items: Array = [
		{"id": "a", "weight": 1.0},
		{"id": "b", "weight": 2.0},
		{"id": "zero", "weight": 0.0},
		{"id": "c", "weight": 3.0},
		{"id": "d", "weight": 4.0},
	]
	var counts: Dictionary[String, int] = {"a": 0, "b": 0, "zero": 0, "c": 0, "d": 0}
	var n: int = 100000
	for i: int in n:
		var id: String = rng.weighted(items)["id"]
		counts[id] += 1
	assert_int(counts["zero"]).is_equal(0)
	var expected: Dictionary[String, float] = {"a": 0.1, "b": 0.2, "c": 0.3, "d": 0.4}
	for k: String in expected:
		var observed: float = float(counts[k]) / n
		# Error measured in percentage points (absolute), see DECISIONS.md.
		assert_float(absf(observed - expected[k])).is_less(0.01)


func test_weighted_all_zero_returns_empty() -> void:
	var rng: Rng = Rng.new(1)
	assert_dict(rng.weighted([{"weight": 0}, {"weight": -1}])).is_empty()
	assert_int(rng.weighted_index([])).is_equal(-1)
