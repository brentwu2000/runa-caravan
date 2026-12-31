extends GdUnitTestSuite
## M23 motion (docs/plans/combat-formation.md 2, 3, 4, 7, 9): melee contact and strike
## timing against the hit's tMs, shots landing on time, chargers passing the front row on
## the passing lane, intercept / peel, whole-texel positions, rest within K idle ticks,
## unknown cues ignored.

const PARTY: Array[String] = ["blade_guard", "arcanist", "ranger"]
const T0: int = 50000
## Idle ticks after the last motion by which everything rests (spec 4: K = 2).
const K_TICKS: int = 2

var art: ArtLibrary
var names: ClientData
var stage: Stage
## Start of the last _play script (cues queued later keep its uids).
var _start: int = 0


func before() -> void:
	art = ArtLibrary.load_default()
	names = ClientData.load_default()


func before_test() -> void:
	stage = Stage.new()
	stage.setup(art, names)
	stage.paused = true
	stage.clock_ms = T0
	add_child(stage)
	stage.configure(Rect2(0, 0, 1100, 96), 2.0)
	stage.set_party(PARTY)


func after_test() -> void:
	stage.free()


func _run(until: int, each: Callable = Callable()) -> void:
	while stage.clock_ms < until:
		stage.clock_ms += Stage.STEP_MS
		stage.advance(stage.clock_ms)
		if each.is_valid():
			each.call(stage.clock_ms)


## Queues `events` (tMs from now) and returns the script start on the stage clock.
func _play(events: Array) -> int:
	_start = stage.queue.enqueue(events, 30000, stage.clock_ms)
	return _start


## Queues more cues of the last _play script (same uids) at stage time `t` + tMs.
func _at(events: Array, t: int) -> void:
	var shifted: Array = []
	for e: Dictionary in Js.dicts(events):
		var c: Dictionary = e.duplicate()
		c["tMs"] = Js.i(e, "tMs") + t - _start
		if c.has("endMs"):
			c["endMs"] = Js.i(e, "endMs") + t - _start
		shifted.append(c)
	stage.queue.clear()
	stage.queue.enqueue(shifted, 0, _start)


func _mon(uid: int) -> ActorMotion:
	for m: ActorMotion in stage.motions():
		if m.key.ends_with(":%d" % uid):
			return m
	return null


func test_melee_contact_and_strike_frame_at_hit_time() -> void:
	var hits: Array[int] = [1800, 2600, 4400]
	var events: Array = [{"tMs": 0, "kind": "spawn", "monsterId": "mochi_strawberry", "uid": 1}]
	for h: int in hits:
		events.append({"tMs": h, "kind": "hit", "member": 0, "uid": 1, "attack": "melee"})
	var start: int = _play(events)
	var guard: ActorMotion = stage.motions()[0]
	var attack_at: Array[int] = []
	var gaps: Array[int] = []
	_run(start + 5400, func(now: int) -> void:
		if guard.node.animation == &"attack" and (attack_at.is_empty() or now - attack_at[attack_at.size() - 1] > 400):
			attack_at.append(now)
		# edge-to-edge contact (0–1 texel) when each hit lands, read from the plans just
		# before it (pos_at is the plan's position at that instant)
		for h: int in hits:
			if now < start + h and now + Stage.STEP_MS >= start + h:
				var mon: ActorMotion = _mon(1)
				gaps.append(Formation.gap(guard.pos_at(start + h).x, guard.w, mon.pos_at(start + h).x, mon.w)))
	var strike: int = stage._strike_ms(guard.node)
	assert_int(attack_at.size()).is_equal(hits.size())
	assert_int(gaps.size()).is_equal(hits.size())
	for k: int in hits.size():
		# the strike frame shows within one BURST step of the hit
		assert_int(absi(attack_at[k] + strike - (start + hits[k]))).is_less_equal(Stage.STEP_MS + 1)
		assert_int(gaps[k]).is_between(0, 1)


func test_contact_gap_sampled_at_the_hit() -> void:
	var start: int = _play([{"tMs": 0, "kind": "spawn", "monsterId": "dandelion_hare", "uid": 1},
			{"tMs": 2700, "kind": "hit", "member": 0, "uid": 1, "attack": "melee"}])
	_run(start + 1500)
	var t: int = start + 2700
	var guard: ActorMotion = stage.motions()[0]
	var mon: ActorMotion = _mon(1)
	var at_hit: Array[int] = []
	_run(t - 1, func(_now: int) -> void: pass)
	at_hit.append(Formation.gap(guard.pos_at(t).x, guard.w, mon.pos_at(t).x, mon.w))
	assert_int(at_hit[0]).is_between(0, 1)
	# the walk stayed off the monster: never overlapping on a resting lane
	_run(t + 1500, func(_now: int) -> void:
		assert_array(stage.overlap_pairs()).is_empty())


func test_ranged_shot_lands_at_hit_time() -> void:
	var start: int = _play([{"tMs": 0, "kind": "spawn", "monsterId": "mochi_strawberry", "uid": 3},
			{"tMs": 1500, "kind": "hit", "member": 2, "uid": 3, "attack": "ranged"}])
	_run(start + 1000)
	assert_int(stage._shots.size()).is_equal(1)
	var shot: Dictionary = stage._shots[0]
	assert_int(Js.i(shot, "t1")).is_equal(start + 1500)
	var ranger: ActorMotion = stage.motions()[2]
	# the archer stays home
	_run(start + 2000)
	assert_int(ranger.x).is_equal(ranger.home_x)
	assert_int(stage._shots.size()).is_equal(0)


func test_positions_are_whole_texels_every_step() -> void:
	var start: int = _play([{"tMs": 0, "kind": "spawn", "monsterId": "bog_frog", "uid": 1},
			{"tMs": 100, "kind": "spawn", "monsterId": "glow_moth", "uid": 2},
			{"tMs": 1500, "kind": "hit", "member": 0, "uid": 1, "attack": "melee"},
			{"tMs": 1700, "kind": "hit", "member": 0, "uid": 2, "incoming": true, "attack": "melee"},
			{"tMs": 2100, "kind": "kill", "member": 1, "uid": 1, "monsterId": "bog_frog"}])
	_run(start + 4000, func(_now: int) -> void:
		for n: AnimatedSprite2D in stage.actor_nodes():
			assert_float(fmod(n.position.x, 2.0)).is_equal(0.0)
			assert_float(fmod(n.position.y, 2.0)).is_equal(0.0))


func test_settles_to_rest_within_k_idle_ticks() -> void:
	var start: int = _play([{"tMs": 0, "kind": "spawn", "monsterId": "mochi_strawberry", "uid": 1},
			{"tMs": 1200, "kind": "hit", "member": 0, "uid": 1, "attack": "melee"},
			{"tMs": 1700, "kind": "hit", "member": 1, "uid": 1, "attack": "cast"},
			{"tMs": 2300, "kind": "kill", "member": 0, "uid": 1, "monsterId": "mochi_strawberry"}])
	_run(start + 2400)
	var last_end: int = stage.clock_ms
	for m: ActorMotion in stage.motions():
		last_end = maxi(last_end, m.end_ms(stage.clock_ms))
	var bound: int = last_end + roundi(K_TICKS * 1000.0 / FpsGovernor.IDLE_ANIM_FPS)
	_run(bound)
	assert_bool(stage.at_rest()).is_true()
	assert_bool(stage.is_moving()).is_false()
	for m: ActorMotion in stage.motions():
		assert_int(m.x).is_equal(m.home_x)
		assert_bool(m.busy()).is_false()
	# and from the last event too: hold + walk home + offsets stay bounded
	assert_int(bound - (start + 2300)).is_less(Stage.RECOIL_MS + Stage.HOLD_MS + 900 + 80 + 700 + 200)


func test_charge_curves_round_the_front_row_to_the_back_row() -> void:
	var start: int = _play([{"tMs": 0, "kind": "spawn", "monsterId": "fennec_bandit", "uid": 5}])
	_run(start + 1500)
	var guard: ActorMotion = stage.motions()[0]
	var arcanist: ActorMotion = stage.motions()[1]
	var home_a: int = arcanist.home_x
	var t: int = stage.clock_ms + 200
	_at([{"tMs": 0, "kind": "charge", "uid": 5, "member": 1, "endMs": 900}], t)
	var diver: ActorMotion = null
	_run(t + 900, func(_now: int) -> void:
		diver = _mon(5)
		# never inside the front row's box on a resting lane next to it
		assert_bool(Formation.conflicts(diver.cx(), diver.w, diver.lane, guard.cx(), guard.w, guard.lane)).is_false())
	diver = _mon(5)
	assert_int(diver.x).is_less(guard.x)
	# beside its target, the target stepped away
	assert_int(Formation.gap(diver.x, diver.w, arcanist.x, arcanist.w)).is_between(0, 1)
	assert_int(arcanist.x).is_less(home_a)
	assert_array(stage.overlap_pairs()).is_empty()


func test_intercept_stops_the_charger_at_the_front_row() -> void:
	var start: int = _play([{"tMs": 0, "kind": "spawn", "monsterId": "fennec_bandit", "uid": 5}])
	_run(start + 1500)
	var guard: ActorMotion = stage.motions()[0]
	var gx: int = guard.home_x
	var t: int = stage.clock_ms + 200
	_at([{"tMs": 0, "kind": "charge", "uid": 5, "member": 2, "endMs": 800, "intercepted": 0}], t)
	_run(t + 800)
	var diver: ActorMotion = _mon(5)
	# the guard stepped back across the charger's path and stopped it between the rows
	assert_int(guard.x).is_less(gx)
	assert_int(diver.x).is_less(guard.x)
	assert_int(Formation.gap(guard.x, guard.w, diver.x, diver.w)).is_between(0, 1)
	assert_bool(guard.node.flip_h).is_true()
	assert_array(stage.overlap_pairs()).is_empty()
	_run(t + 5000)
	assert_array(stage.overlap_pairs()).is_empty()
	assert_bool(stage.at_rest()).is_true()


func test_peel_pulls_the_charger_back_and_the_back_row_returns() -> void:
	var start: int = _play([{"tMs": 0, "kind": "spawn", "monsterId": "fennec_bandit", "uid": 5}])
	_run(start + 1500)
	var guard: ActorMotion = stage.motions()[0]
	var ranger: ActorMotion = stage.motions()[2]
	var t: int = stage.clock_ms + 200
	_at([{"tMs": 0, "kind": "charge", "uid": 5, "member": 2, "endMs": 800},
			{"tMs": 1400, "kind": "peel", "uid": 5, "member": 0}], t)
	_run(t + 1000)
	var diver: ActorMotion = _mon(5)
	assert_int(diver.x).is_less(guard.x)
	_run(t + 1400 + 1500)
	assert_int(diver.x).is_greater(guard.x)
	_run(t + 8000)
	assert_int(ranger.x).is_equal(ranger.home_x)
	assert_array(stage.overlap_pairs()).is_empty()


## A kill leaves no overlap; the pack stays put (no closing up: every step is a redraw)
## and the next newcomer takes the freed front spot on its lane.
func test_kill_keeps_the_pack_and_a_newcomer_fills_the_front() -> void:
	var events: Array = []
	for u: int in 6:
		events.append({"tMs": u * 50, "kind": "spawn", "monsterId": "straw_chick" if u % 2 == 0 else "mochi_matcha", "uid": u + 1})
	var start: int = _play(events)
	_run(start + 2000)
	var before_x: int = _mon(4).x
	_at([{"tMs": 0, "kind": "kill", "uid": 2, "monsterId": "mochi_matcha", "member": 2}], stage.clock_ms + 100)
	_run(stage.clock_ms + 4000, func(_now: int) -> void:
		assert_array(stage.overlap_pairs()).is_empty())
	assert_int(stage.monster_count()).is_equal(5)
	assert_int(_mon(4).x).is_equal(before_x)
	var front: int = 1 << 30
	for m: ActorMotion in stage.motions().slice(3):
		front = mini(front, m.home_x)
	_at([{"tMs": 0, "kind": "spawn", "monsterId": "straw_chick", "uid": 9}], stage.clock_ms + 100)
	_run(stage.clock_ms + 3000, func(_now: int) -> void:
		assert_array(stage.overlap_pairs()).is_empty())
	assert_int(_mon(9).home_x).is_less(front + 40)


func test_mvp_with_adds_and_turret_never_overlaps() -> void:
	stage._summon(2, "gear_turret", 60000)
	stage.play_mvp({"mvpId": "nameless_codex", "script": [{"tMs": 0, "kind": "spawn", "monsterId": "nameless_codex", "uid": 1},
			{"tMs": 1500, "kind": "hit", "member": 0, "uid": 1, "attack": "melee"},
			{"tMs": 1600, "kind": "hit", "member": 1, "uid": 1, "attack": "cast", "result": "crit"},
			{"tMs": 1700, "kind": "hit", "member": 2, "uid": 1, "attack": "ranged", "result": "miss"},
			{"tMs": 2200, "kind": "hit", "member": 0, "uid": 7, "monsterId": "bookmark_moth", "incoming": true, "attack": "melee"},
			{"tMs": 2400, "kind": "hit", "member": 0, "uid": 8, "monsterId": "bookmark_moth", "attack": "melee"}]}, "MVP", "")
	var t0: int = stage.clock_ms
	_run(t0 + 2700, func(now: int) -> void:
		if now > t0 + 400:
			assert_array(stage.overlap_pairs()).is_empty())
	assert_int(stage.monster_count()).is_equal(3)
	assert_array(stage.overlap_pairs()).is_empty()
	var boss: ActorMotion = _mon(1)
	assert_bool(boss.pinned).is_true()


func test_unknown_cues_are_ignored() -> void:
	var start: int = _play([{"tMs": 0, "kind": "spawn", "monsterId": "mochi_strawberry", "uid": 1},
			{"tMs": 300, "kind": "telekinesis", "uid": 1, "member": 0},
			{"tMs": 400, "kind": "hit", "member": 9, "uid": 1, "attack": "melee"},
			{"tMs": 500, "kind": "hit", "member": 0, "uid": 77, "attack": "melee"},
			{"tMs": 600, "kind": "charge", "uid": 1, "member": 7, "endMs": 900},
			{"tMs": 700, "kind": "peel", "uid": 99, "member": 0}])
	_run(start + 5000)
	stage.play_event({"kind": "zzz"})
	assert_int(stage.monster_count()).is_equal(1)
	assert_array(stage.overlap_pairs()).is_empty()
	assert_bool(stage.at_rest()).is_true()


## Farming (one spawn → kill after another in the script): the next spawns walk on early,
## so 3+ monsters stand on the field side by side; each leaves at its own kill; no overlap.
func test_settle_playback_shows_a_pack() -> void:
	_pack_case(["straw_chick", "mochi_matcha", "dandelion_hare", "mochi_strawberry", "straw_chick", "mochi_matcha"])


func test_settle_playback_shows_a_pack_of_wide_fliers() -> void:
	_pack_case(["bookmark_moth", "origami_crane", "inkdrop_tadpole", "quill_hedgehog", "abacus_clerk", "origami_crane", "bookmark_moth"])


func _pack_case(ids: Array[String]) -> void:
	var events: Array = []
	for u: int in ids.size():
		var t0: int = u * 3000
		events.append({"tMs": t0, "kind": "spawn", "monsterId": ids[u], "uid": u + 1})
		events.append({"tMs": t0 + 1800, "kind": "hit", "member": 0, "uid": u + 1, "attack": "melee"})
		events.append({"tMs": t0 + 2600, "kind": "kill", "uid": u + 1, "monsterId": ids[u], "member": 0})
	var start: int = _play(events)
	var most: Array[int] = [0]
	var overlaps: Array[int] = [0]
	var gone_on_time: Array[bool] = [true]
	_run(start + ids.size() * 3000 + 3000, func(now: int) -> void:
		most[0] = maxi(most[0], stage.monster_count())
		if not stage.overlap_pairs().is_empty():
			overlaps[0] += 1
		# a monster is gone (or fading) once its kill cue has played
		for u: int in ids.size():
			if now > start + u * 3000 + 2600 + Stage.STEP_MS and _mon(u + 1) != null and stage.motions().has(_mon(u + 1)):
				gone_on_time[0] = false)
	assert_int(most[0]).is_greater_equal(3)
	assert_int(most[0]).is_less_equal(Stage.ON_STAGE)
	assert_int(overlaps[0]).is_equal(0)
	assert_bool(gone_on_time[0]).is_true()


## 2-D contact: the guard strikes one monster while another monster strikes the guard from
## the other lane, both in contact at once.
func test_two_contacts_at_once() -> void:
	var start: int = _play([{"tMs": 0, "kind": "spawn", "monsterId": "mochi_strawberry", "uid": 1},
			{"tMs": 0, "kind": "spawn", "monsterId": "dandelion_hare", "uid": 2},
			{"tMs": 0, "kind": "spawn", "monsterId": "straw_chick", "uid": 3},
			{"tMs": 2600, "kind": "hit", "member": 0, "uid": 1, "attack": "melee"},
			{"tMs": 2600, "kind": "hit", "member": 0, "uid": 2, "incoming": true, "attack": "melee"}])
	var guard: ActorMotion = stage.motions()[0]
	var t: int = start + 2600
	_run(t - Stage.STEP_MS)
	var g1: int = Formation.gap(guard.pos_at(t).x, guard.w, _mon(1).pos_at(t).x, _mon(1).w)
	var g2: int = Formation.gap(guard.pos_at(t).x, guard.w, _mon(2).pos_at(t).x, _mon(2).w)
	assert_int(g1).is_between(0, 1)
	assert_int(g2).is_between(0, 1)
	_run(t + 400, func(_now: int) -> void:
		assert_array(stage.overlap_pairs()).is_empty())


## Both sides lunge at each other (the target strikes back at, or just around, the same
## moment): neither strike ends inside the other.
func test_mutual_lunge_never_overlaps() -> void:
	for dt: int in [0, -150, 150, 300]:
		if dt != 0:
			after_test()
			before_test()
		var start: int = _play([{"tMs": 0, "kind": "spawn", "monsterId": "mochi_strawberry", "uid": 1},
				{"tMs": 2600, "kind": "hit", "member": 0, "uid": 1, "attack": "melee"},
				{"tMs": 2600 + dt, "kind": "hit", "member": 0, "uid": 1, "incoming": true, "attack": "melee"},
				{"tMs": 4200, "kind": "hit", "member": 0, "uid": 1, "incoming": true, "attack": "melee"},
				{"tMs": 4200 + dt, "kind": "hit", "member": 0, "uid": 1, "attack": "melee"}])
		_run(start + 7000, func(_now: int) -> void:
			assert_array(stage.overlap_pairs()).override_failure_message("dt %d" % dt).is_empty())


## A crowded exchange (one guard against three monsters striking back at it, blows every
## 0.5–1.4 s, the answer up to 240 ms either side): no two boxes ever overlap (both sides
## lunging, lane changes and walkers stepping into each other all end edge to edge).
func test_crowded_mutual_melee_never_overlaps() -> void:
	var ids: Array[String] = ["bookmark_moth", "origami_crane", "inkdrop_tadpole", "quill_hedgehog", "abacus_clerk"]
	for seed: int in 60:
		if seed > 0:
			after_test()
			before_test()
		var ev: Array = []
		for u: int in 3:
			ev.append({"tMs": 0, "kind": "spawn", "monsterId": ids[(seed + u) % ids.size()], "uid": u + 1})
		var t: int = 2400
		for k: int in 14:
			var h: int = Formation.hash32("%d/%d" % [seed, k])
			var uid: int = 1 + h % 3
			ev.append({"tMs": t, "kind": "hit", "member": 0, "uid": uid, "attack": "melee"})
			ev.append({"tMs": t + ((h >> 8) % 9 - 4) * 60, "kind": "hit", "member": 0, "uid": uid, "incoming": true, "attack": "melee"})
			t += 500 + (h >> 12) % 900
		var start: int = _play(ev)
		_run(start + t + 3000, func(_now: int) -> void:
			assert_array(stage.overlap_pairs()).override_failure_message("seed %d" % seed).is_empty())
