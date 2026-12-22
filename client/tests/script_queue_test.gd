extends GdUnitTestSuite


func _script(times: Array[int]) -> Array:
	var out: Array = []
	for t: int in times:
		out.append({"tMs": t, "kind": "kill", "monsterId": "m"})
	return out


func test_events_fire_at_their_time() -> void:
	var q: ScriptQueue = ScriptQueue.new()
	q.enqueue(_script([500, 100, 300]), 1000, 10000)
	assert_array(q.pop_due(10099)).is_empty()
	var due: Array[Dictionary] = q.pop_due(10300)
	assert_int(due.size()).is_equal(2)
	assert_int(Js.i(due[0], "at")).is_equal(10100)
	assert_int(Js.i(due[1], "at")).is_equal(10300)
	assert_int(q.pending_count()).is_equal(1)


func test_next_script_starts_where_the_previous_ends() -> void:
	var q: ScriptQueue = ScriptQueue.new()
	var s1: int = q.enqueue(_script([0, 29000]), 30000, 0)
	# the next settle arrives 30.4 s later (network latency) while nothing is pending
	q.pop_due(29999)
	var s2: int = q.enqueue(_script([0]), 30000, 30400)
	assert_int(s1).is_equal(0)
	assert_int(s2).is_equal(30400)
	# arriving early: queued after the current one instead of cutting it
	var s3: int = q.enqueue(_script([10]), 30000, 40000)
	assert_int(s3).is_equal(60400)
	assert_int(q.end_ms()).is_equal(90400)


func test_backlog_is_dropped_when_too_far_behind() -> void:
	var q: ScriptQueue = ScriptQueue.new()
	q.enqueue(_script([0]), 30000, 0)
	q.enqueue(_script([0]), 30000, 0)
	var s: int = q.enqueue(_script([5]), 30000, 1000)
	assert_int(s).is_equal(1000)
	assert_int(q.pending_count()).is_equal(1)


func test_empty_script_still_reserves_its_window() -> void:
	var q: ScriptQueue = ScriptQueue.new()
	q.enqueue([], 5000, 100)
	assert_bool(q.is_idle(4000)).is_false()
	assert_bool(q.is_idle(5100)).is_true()
