class_name Formation
extends RefCounted
## M23 combat formation (docs/plans/combat-formation.md 1, 3, 5): pure layout math in
## texels, no nodes, no clock, no random: role anchors, the deterministic id-hash jitter,
## the non-overlap solver and melee contact points. Presentation only (the server decides
## every outcome; these numbers only place sprites).
##
## Boxes are 2-D footprints: a unit standing at integer centre x with box width w covers
## [left, left + w) with left = x - (w >> 1) along x, and FOOT_DEPTH texels of depth at its
## lane's y (plus its ±1 jitter). Two boxes conflict when they overlap in both x and depth:
## on the same resting lane (0 / 1) units never share an x range; the two resting lanes
## are LANE_DY apart, more than a footprint plus both jitters, so a unit on lane 1 may
## stand at the same x as one on lane 0 (drawn behind it: y-sorted), side by side in depth
## (two attackers in contact with different monsters, monsters flanking). Lane 2 is only
## for passing: a charger curving round the front row, a walker going round a neighbour,
## adds fanning out of their summoner; it is drawn behind everyone and blocks no one.

## Depth lanes (texels of y offset; a lower lane stands further forward and draws on top).
const LANE_DY: Array[int] = [0, -6, -12]
const PASS_LANE: int = 2
## A footprint's depth (texels) and the largest depth jitter (jitter().y).
const FOOT_DEPTH: int = 2
const JITTER_DY: int = 1
## Number of resting lanes (0, 1).
const REST_LANES: int = 2
## Box width = body width + this (one texel of air on each side).
const BOX_PAD: int = 2
## Role anchors (texels right of the party origin): the back row behind, the front row
## ahead with a charger's width of room between them (spec 1 / 7.1: a monster that runs
## past the front row has somewhere to stand beside its back-row target, so it never
## stands inside anyone). A second front-row member stands further ahead.
const FRONT_X: int = 78
const BACK_X: int = 30
const BACK_STEP: int = 24
const FRONT_STEP: int = -20
## A summon stands this far ahead of its owner.
const SUMMON_DX: int = 10
## Monster pack: the first monster's box starts this far past the party's front edge
## (melee contact distance + 6, spec 1), monsters are spaced by body + MONSTER_GAP.
const PACK_GAP: int = 10
const MONSTER_GAP: int = 4
## Lane 1 of the pack starts this far right of lane 0 (a staggered pack, not columns).
const PACK_STAGGER: int = 10
## Melee: the attacker waits with this edge-to-edge gap, lunges LUNGE texels and lands
## with CONTACT_GAP (0–1 texel, spec 3.1).
const LUNGE: int = 3
const CONTACT_GAP: int = 1
## A wide boss stands this far into the pack area (centre-right, clear of the strip's
## centred MVP banner; spec 5).
const BOSS_AT: float = 0.68
## Solver weight of a unit that must not move (a turret, a wide boss).
const PINNED_WEIGHT: float = 1000.0


## FNV-1a (32 bit) of `key`: the seed of every deterministic jitter.
static func hash32(key: String) -> int:
	var h: int = 2166136261
	for b: int in key.to_utf8_buffer():
		h = ((h ^ b) * 16777619) & 0xFFFFFFFF
	return h


## Spec 1: dx in -3..3, dy in -1..1 texels from the unit key.
static func jitter(key: String) -> Vector2i:
	var h: int = hash32(key)
	return Vector2i((h % 7) - 3, ((h >> 3) % 3) - 1)


static func box_w(body_w: int) -> int:
	return maxi(1, body_w) + BOX_PAD


static func left_of(x: int, w: int) -> int:
	return x - (w >> 1)


static func right_of(x: int, w: int) -> int:
	return left_of(x, w) + w


## Centre x whose box starts at `left`.
static func center_from_left(left: int, w: int) -> int:
	return left + (w >> 1)


static func overlaps(ax: int, aw: int, bx: int, bw: int) -> bool:
	return left_of(ax, aw) < right_of(bx, bw) and left_of(bx, bw) < right_of(ax, aw)


## Whether footprints on resting lanes `a_lane` / `b_lane` can overlap in depth (their y
## ranges, jitter included): the same lane always, the other resting lane never.
static func depth_overlaps(a_lane: int, b_lane: int) -> bool:
	if a_lane >= PASS_LANE or b_lane >= PASS_LANE:
		return false
	return absi(LANE_DY[a_lane] - LANE_DY[b_lane]) < FOOT_DEPTH + 2 * JITTER_DY


static func conflicts(ax: int, aw: int, a_lane: int, bx: int, bw: int, b_lane: int) -> bool:
	return depth_overlaps(a_lane, b_lane) and overlaps(ax, aw, bx, bw)


## Edge-to-edge gap between two boxes (negative = overlap).
static func gap(ax: int, aw: int, bx: int, bw: int) -> int:
	if ax <= bx:
		return left_of(bx, bw) - right_of(ax, aw)
	return left_of(ax, aw) - right_of(bx, bw)


## Centre x of an attacker (box `aw`) standing `g` texels from target box (tx, tw), on
## the target's left (side < 0) or right (side > 0).
static func contact_x(tx: int, tw: int, aw: int, side: int, g: int) -> int:
	if side < 0:
		return center_from_left(left_of(tx, tw) - g - aw, aw)
	return center_from_left(right_of(tx, tw) + g, aw)


## Party anchors: for each member (its class `row`, "front" / "back") the home
## Vector2i(x, lane) relative to the party origin, before the solver. Two front-row members
## stand side by side (staggered by their jitter), the back row behind them.
static func party_anchors(rows: Array[String], keys: Array[String]) -> Array[Vector2i]:
	var out: Array[Vector2i] = []
	var front: int = 0
	var back: int = 0
	for i: int in rows.size():
		var j: Vector2i = jitter(keys[i] if i < keys.size() else str(i))
		if rows[i] == "front":
			out.append(Vector2i(FRONT_X - front * FRONT_STEP + j.x, 0))
			front += 1
		else:
			out.append(Vector2i(BACK_X - back * BACK_STEP + j.x, 1))
			back += 1
	return out


## Desired monster homes Vector2i(x, lane) in spawn order: on each resting lane boxes from
## `anchor_left` spaced by width + gap (lane 1 staggered by PACK_STAGGER), each nudged by
## its jitter; a monster takes the lane that is less full (its hash breaks ties), so the
## pack stands two deep, side by side; `fixed` (per monster, -1 = choose) keeps the lane a
## monster already has (closing up never makes anyone cross the other lane). A wide boss (the first `pinned` one) stands
## centre-right of the pack area instead (BOSS_AT, spec 5); a second wide one queues with
## the rest.
static func pack_homes(widths: Array[int], keys: Array[String], pinned: Array[bool], anchor_left: int, hi: int, fixed: Array[int] = []) -> Array[Vector2i]:
	var out: Array[Vector2i] = []
	var cursor: Array[int] = [anchor_left, anchor_left + PACK_STAGGER]
	var boss_placed: bool = false
	for i: int in widths.size():
		var w: int = widths[i]
		var key: String = keys[i] if i < keys.size() else str(i)
		var j: Vector2i = jitter(key)
		if i < pinned.size() and pinned[i] and not boss_placed:
			boss_placed = true
			var span: int = maxi(0, hi - anchor_left)
			var cx: int = anchor_left + maxi(w, roundi(span * BOSS_AT))
			out.append(Vector2i(mini(cx, hi - (w - (w >> 1))), 0))
			continue
		var lane: int = (hash32(key) >> 5) % 2
		if i < fixed.size() and fixed[i] >= 0:
			lane = fixed[i]
		elif cursor[1 - lane] < cursor[lane]:
			lane = 1 - lane
		out.append(Vector2i(center_from_left(cursor[lane], w) + j.x, lane))
		cursor[lane] += w + MONSTER_GAP
	return out


## Whether boxes of these widths fit side by side in [lo, hi) on one lane.
static func fits(widths: Array[int], lo: int, hi: int) -> bool:
	var total: int = 0
	for w: int in widths:
		total += w
	return total <= hi - lo


## Whether boxes of these widths fit in [lo, hi) on the two resting lanes (each to the
## emptier lane, as pack_homes places them).
static func fits_lanes(widths: Array[int], lo: int, hi: int) -> bool:
	var used: Array[int] = [0, 0]
	for w: int in widths:
		var l: int = 0 if used[0] <= used[1] else 1
		used[l] += w
	return used[0] <= hi - lo and used[1] <= hi - lo


## solve() run on each resting lane on its own (units on the other lane never conflict);
## lane-2 units keep their x. Returns the centre x of each box.
static func solve_lanes(xs: Array[int], ws: Array[int], weights: Array[float], lanes: Array[int], lo: int, hi: int) -> Array[int]:
	var out: Array[int] = xs.duplicate()
	for l: int in REST_LANES:
		var idx: Array[int] = []
		var lx: Array[int] = []
		var lw: Array[int] = []
		var lwt: Array[float] = []
		for i: int in xs.size():
			if (lanes[i] if i < lanes.size() else 0) == l:
				idx.append(i)
				lx.append(xs[i])
				lw.append(ws[i])
				lwt.append(weights[i] if i < weights.size() else 1.0)
		if idx.is_empty():
			continue
		var solved: Array[int] = solve(lx, lw, lwt, lo, hi)
		for k: int in idx.size():
			out[idx[k]] = solved[k]
	return out


## The separation solver (spec 1 "Separation.solve"): moves each box as little as possible
## (weighted least squares, pinned boxes barely move) so no two boxes overlap and all stay
## inside [lo, hi), keeping the order of the desired positions. Exact (pool adjacent
## violators), then whole texels and one sweep each way, so the result never overlaps when
## the boxes fit. Returns the centre x of each box.
static func solve(xs: Array[int], ws: Array[int], weights: Array[float], lo: int, hi: int) -> Array[int]:
	var n: int = xs.size()
	var order: Array[int] = []
	for i: int in n:
		order.append(i)
	order.sort_custom(func(a: int, b: int) -> bool: return xs[a] < xs[b] or (xs[a] == xs[b] and a < b))
	# blocks of consecutive boxes (in order) that touch: [first, last, start, weight, wsum]
	var b_first: Array[int] = []
	var b_last: Array[int] = []
	var b_start: Array[float] = []
	var b_w: Array[float] = []
	var b_num: Array[float] = []
	var b_width: Array[int] = []
	for k: int in n:
		var i: int = order[k]
		var wt: float = weights[i] if i < weights.size() else 1.0
		b_first.append(k)
		b_last.append(k)
		b_w.append(wt)
		b_num.append(wt * float(left_of(xs[i], ws[i])))
		b_width.append(ws[i])
		b_start.append(float(left_of(xs[i], ws[i])))
		while b_first.size() >= 2:
			var top: int = b_first.size() - 1
			if b_start[top - 1] + b_width[top - 1] <= b_start[top]:
				break
			# merge top into top - 1: each member's desired start minus its offset
			var off: int = b_width[top - 1]
			b_num[top - 1] += b_num[top] - b_w[top] * off
			b_w[top - 1] += b_w[top]
			b_width[top - 1] += b_width[top]
			b_last[top - 1] = b_last[top]
			b_start[top - 1] = b_num[top - 1] / b_w[top - 1]
			b_first.pop_back()
			b_last.pop_back()
			b_start.pop_back()
			b_w.pop_back()
			b_num.pop_back()
			b_width.pop_back()
	var lefts: Array[int] = []
	lefts.resize(n)
	for b: int in b_first.size():
		var cur: int = roundi(b_start[b])
		for k: int in range(b_first[b], b_last[b] + 1):
			lefts[k] = cur
			cur += ws[order[k]]
	# whole texels: sweep right (no overlap, not before lo), then left (not past hi)
	for k: int in n:
		var floor_x: int = lo if k == 0 else lefts[k - 1] + ws[order[k - 1]]
		lefts[k] = maxi(lefts[k], floor_x)
	for k: int in range(n - 1, -1, -1):
		var ceil_x: int = hi - ws[order[k]] if k == n - 1 else lefts[k + 1] - ws[order[k]]
		lefts[k] = mini(lefts[k], ceil_x)
	var out: Array[int] = []
	out.resize(n)
	for k: int in n:
		var i: int = order[k]
		out[i] = center_from_left(lefts[k], ws[i])
	return out


## Index pairs of conflicting boxes (tests, acceptance checks): xs / ws / lanes per unit.
static func conflict_pairs(xs: Array[int], ws: Array[int], lanes: Array[int]) -> Array[Vector2i]:
	var out: Array[Vector2i] = []
	for i: int in xs.size():
		for j: int in range(i + 1, xs.size()):
			if conflicts(xs[i], ws[i], lanes[i], xs[j], ws[j], lanes[j]):
				out.append(Vector2i(i, j))
	return out
