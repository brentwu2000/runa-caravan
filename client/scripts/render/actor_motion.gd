class_name ActorMotion
extends RefCounted
## M23 per-unit motion (docs/plans/combat-formation.md 2): every party member, summon and
## monster has its own plan of timed path segments (quadratic curves between integer texel
## points, its own speed and start offset) and timed animation marks. The plan is a pure
## function of time, so the stage samples it on its fixed 12 Hz step (FpsGovernor BURST)
## and tests can sample any instant. No clock and no random in here; `node` is only the
## sprite the stage draws it with.

## MOVE is a walk to an engagement (kept when a later cue is planned), RETURN a walk home
## and HOLD a wait (both given up for the next cue).
enum State { REST, MOVE, LUNGE, RECOIL, HURT, HOLD, CHARGE, KITE, SIDESTEP, DOWN, RETURN }


## One path segment from (x0, y0) to (x1, y1) over [t0, t1] ms; `c` lifts the curve's
## middle (texels, negative = further back); `behind` walks the passing lane in between.
class Seg:
	var t0: int
	var t1: int
	var x0: int
	var y0: int
	var l0: int
	var x1: int
	var y1: int
	var l1: int
	var c: int
	var behind: bool
	var st: State


## An animation to start at `at` ms ("attack", "hurt", "idle", "down").
class Mark:
	var at: int
	var anim: String


## Arc of a walk rerouted behind the line (texels of lift).
const BEHIND_CURVE: int = -4
## Longest a walk home waits for others before going round behind them (ms).
const WAIT_BUDGET_MS: int = 1000

var key: String = ""
var node: AnimatedSprite2D = null
## Box width (texels, Formation.box_w) and whether the solver may move it.
var w: int = 18
var pinned: bool = false
## Under the sand (spec 5 burrow): not in anyone's way.
var hidden: bool = false
## Walk speed (texels / s) and a start offset (0–80 ms) from the key's hash (spec 2).
var speed: float = 40.0
var delay_ms: int = 0
## Jitter of the visual y on the resting lanes (texels).
var dy: int = 0
## Lunge length of this unit (a wide boss lunges 1 texel, spec 5).
var lunge: int = Formation.LUNGE
var home_x: int = 0
var home_lane: int = 0
## No walk home before this time (knocked down, holding a charge target).
var locked_until: int = 0
## Sampled state (advance()): integer texel x, logical lane, visual y offset (texels).
var x: int = 0
var lane: int = 0
var y: int = 0
var state: State = State.REST
## Facing: +1 right, -1 left; `face_home` is the side it faces at rest (party right,
## monsters left). The stage mirrors the sprite while they differ.
var face: int = 1
var face_home: int = 1
## Idle pacing offset (texels, spec 2: a resting monster steps ±1 on the idle clock).
var pace: int = 0
## How long walks home have waited for others (give_way), reset on every arrival.
var waited_ms: int = 0
var wait_budget_ms: int = WAIT_BUDGET_MS

var _bx: int = 0
var _by: int = 0
var _bl: int = 0
var _segs: Array[Seg] = []
var _marks: Array[Mark] = []


static func lane_y(lane_i: int, jitter_dy: int) -> int:
	var l: int = clampi(lane_i, 0, Formation.LANE_DY.size() - 1)
	return Formation.LANE_DY[l] + (jitter_dy if l < Formation.PASS_LANE else 0)


## Puts the unit at (px_x, lane_i) now, with no plan.
func place(px_x: int, lane_i: int) -> void:
	_segs.clear()
	_bx = px_x
	_bl = lane_i
	_by = lane_y(lane_i, dy)
	x = _bx
	lane = _bl
	y = _by
	state = State.REST


## Position at time t as Vector3i(x, y, lane) (pure).
func pos_at(t: int) -> Vector3i:
	var cx: int = _bx
	var cy: int = _by
	var cl: int = _bl
	for s: Seg in _segs:
		if t < s.t0:
			break
		if t >= s.t1:
			cx = s.x1
			cy = s.y1
			cl = s.l1
			continue
		return _interp(s, t)
	return Vector3i(cx, cy, cl)


func _interp(s: Seg, t: int) -> Vector3i:
	var u: float = clampf(float(t - s.t0) / float(maxi(1, s.t1 - s.t0)), 0.0, 1.0)
	var xf: float = lerpf(float(s.x0), float(s.x1), u)
	var ym: float = (s.y0 + s.y1) * 0.5 + s.c
	var yf: float = (1.0 - u) * (1.0 - u) * s.y0 + 2.0 * u * (1.0 - u) * ym + u * u * s.y1
	var l: int = s.l0 if u < 0.5 else s.l1
	# (a walk round behind is on the passing lane from its first instant: it blocks no
	# one where it sets off)
	if s.behind and u < 1.0:
		l = Formation.PASS_LANE
	return Vector3i(roundi(xf), roundi(yf), l)


## The state at time t (REST when no segment covers it).
func state_at(t: int) -> State:
	for s: Seg in _segs:
		if t < s.t0:
			return State.REST
		if t < s.t1:
			return s.st
	return State.REST


## Samples the plan at `now` into x / lane / y / state and drops finished segments.
## Returns true when the drawn position changed.
func advance(now: int) -> bool:
	var p: Vector3i = pos_at(now)
	state = state_at(now)
	while not _segs.is_empty() and _segs[0].t1 <= now:
		var s: Seg = _segs.pop_front()
		_bx = s.x1
		_by = s.y1
		_bl = s.l1
	var changed: bool = p.x != x or p.y != y
	if _segs.is_empty():
		waited_ms = 0
		wait_budget_ms = WAIT_BUDGET_MS
	x = p.x
	y = p.y
	lane = p.z
	return changed


## Where the plan ends (its claim on the field): Vector2i(x, lane).
func end_pos() -> Vector2i:
	if _segs.is_empty():
		return Vector2i(_bx, _bl)
	var s: Seg = _segs[_segs.size() - 1]
	return Vector2i(s.x1, s.l1)


## When the plan's last segment ends (`now` when idle).
func end_ms(now: int) -> int:
	if _segs.is_empty():
		return now
	return maxi(now, _segs[_segs.size() - 1].t1)


func has_plan() -> bool:
	return not _segs.is_empty()


## Anything left to do (a segment or an animation mark).
func busy() -> bool:
	return not _segs.is_empty() or not _marks.is_empty()


## Whether the drawn position can change within [now, now + within_ms] (the governor's
## BURST test: a unit holding still costs no redraw).
func moving_within(now: int, within_ms: int) -> bool:
	for s: Seg in _segs:
		if s.t1 <= now:
			continue
		if s.t0 > now + within_ms:
			return false
		if s.x0 != s.x1 or s.y0 != s.y1 or s.c != 0:
			return true
	return false


## Earliest mark time (or -1).
func next_mark_ms() -> int:
	return _marks[0].at if not _marks.is_empty() else -1


## End of the plan's committed part (walks to an engagement, lunges, charges, hurt steps):
## a new cue is planned from here, so it never cuts a strike already on its way.
func committed_until(now: int) -> int:
	var t: int = now
	for s: Seg in _segs:
		if s.st != State.HOLD and s.st != State.RETURN:
			t = maxi(t, s.t1)
	return t


## Holds the plan back by `ms` from `now` on (a walker giving way to someone in front of
## it): every segment still to come starts that much later; one under way is stretched so
## the unit stands where it stood `ms` ago. Returns false once `wait_budget` is spent
## (then it walks on: a pair blocking each other must not wait forever).
func give_way(now: int, ms: int) -> bool:
	if waited_ms >= wait_budget_ms:
		return false
	waited_ms += ms
	for s: Seg in _segs:
		if s.t1 <= now:
			continue
		if s.t0 < now:
			# stretch the segment under way: its position at now becomes the one at now - ms
			s.t0 += ms
		else:
			s.t0 += ms
		s.t1 += ms
	for m: Mark in _marks:
		if m.at > now and m.anim == "idle":
			m.at += ms
	return true


## A walk that just arrived into someone steps back: the unit stands at `from` (its last
## step) again with a walk of `ms` to where it arrived, so it can give way like any
## walker; later segments start `ms` later.
func undo_arrival(now: int, from: Vector3i, ms: int) -> void:
	var s: Seg = Seg.new()
	s.t0 = now
	s.t1 = now + ms
	s.x0 = from.x
	s.y0 = from.y
	s.l0 = from.z
	s.x1 = _bx
	s.y1 = _by
	s.l1 = _bl
	s.st = State.RETURN
	for o: Seg in _segs:
		o.t0 += ms
		o.t1 += ms
	_segs.push_front(s)
	_bx = from.x
	_by = from.y
	_bl = from.z


## When a walk home (RETURN) under way at `now` ends (now when none): a new plan may wait
## for it rather than leave the unit standing half way (on someone else's spot).
func walk_end(now: int) -> int:
	for s: Seg in _segs:
		if s.t0 <= now and now < s.t1 and s.st == State.RETURN:
			return s.t1
	return now


## The segment under way at `now` goes round behind (the passing lane, its arc lifted to
## BEHIND_CURVE) from where the unit stood at `since` (its last step), keeping its end and
## its arrival time (a timed approach still lands on its beat). False when none / already.
func reroute_behind(now: int, since: int) -> bool:
	for s: Seg in _segs:
		if s.t0 <= now and now < s.t1:
			if s.behind:
				return false
			var p: Vector3i = _interp(s, since)
			s.t0 = mini(since, s.t0)
			s.x0 = p.x
			s.y0 = p.y
			s.l0 = p.z
			s.c = mini(s.c, BEHIND_CURVE)
			s.behind = true
			return true
	return false


## Truncates the plan at time t: segments after t are dropped, one spanning t ends there.
func cut_at(t: int) -> void:
	var keep: Array[Seg] = []
	for s: Seg in _segs:
		if s.t1 <= t:
			keep.append(s)
		elif s.t0 < t:
			var p: Vector3i = _interp(s, t)
			s.t1 = t
			s.x1 = p.x
			s.y1 = p.y
			s.l1 = p.z
			s.c = 0
			keep.append(s)
	_segs = keep


## Appends a segment from the plan's end to (to_x, to_lane) over [t0, t1] (t0 no earlier
## than the plan's end).
func add(t0: int, t1: int, to_x: int, to_lane: int, curve: int = 0, behind: bool = false, st: State = State.MOVE) -> void:
	var s: Seg = Seg.new()
	var from: Vector3i = Vector3i(_bx, _by, _bl)
	var start: int = t0
	if not _segs.is_empty():
		var last: Seg = _segs[_segs.size() - 1]
		from = Vector3i(last.x1, last.y1, last.l1)
		start = maxi(t0, last.t1)
	s.t0 = start
	s.t1 = maxi(start + 1, t1)
	s.x0 = from.x
	s.y0 = from.y
	s.l0 = from.z
	s.x1 = to_x
	s.l1 = to_lane
	s.y1 = lane_y(to_lane, dy)
	s.c = curve
	s.behind = behind
	s.st = st
	_segs.append(s)


## Stays where the plan ends until t1 (a hold: no redraw).
func hold(t0: int, t1: int, st: State = State.HOLD) -> void:
	var p: Vector2i = end_pos()
	var start: int = maxi(t0, _segs[_segs.size() - 1].t1) if not _segs.is_empty() else t0
	if t1 > start:
		add(start, t1, p.x, p.y, 0, false, st)


## Walk time (ms) over `dist` texels at this unit's speed, clamped.
func walk_ms(dist: int, lo: int = 120, hi: int = 1400) -> int:
	return clampi(roundi(absi(dist) * 1000.0 / maxf(1.0, speed)), lo, hi)


func mark(at: int, anim: String) -> void:
	var m: Mark = Mark.new()
	m.at = at
	m.anim = anim
	var i: int = _marks.size()
	while i > 0 and _marks[i - 1].at > at:
		i -= 1
	_marks.insert(i, m)


## Animation marks due at `now`, in order (the last one wins on screen).
func pop_marks(now: int) -> Array[String]:
	var out: Array[String] = []
	while not _marks.is_empty() and _marks[0].at <= now:
		var m: Mark = _marks.pop_front()
		out.append(m.anim)
	return out


func clear_marks() -> void:
	_marks.clear()


## Box of this unit right now (x including the idle pace).
func cx() -> int:
	return x + pace


## The plan as text (acceptance diagnostics).
func describe(now: int) -> String:
	var parts: Array[String] = []
	for s: Seg in _segs:
		parts.append("%s %d..%d x%d>%d l%d>%d%s" % [State.keys()[s.st], s.t0 - now, s.t1 - now, s.x0, s.x1, s.l0, s.l1, " behind" if s.behind else ""])
	return "[%s] waited %d/%d" % [", ".join(PackedStringArray(parts)), waited_ms, wait_budget_ms]
