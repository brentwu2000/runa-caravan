class_name M23Acceptance
extends M22Acceptance
## ROADMAP M23 acceptance run (`godot --path client -- --acceptance=m23`, dev server up): the
## M22 party (fresh guest, DEV-ONLY `dev:grant --level=60`, three class changes, ilvl 60
## commons) moves to skylibrary_1 (its fliers and clerks charge the back row) and settles
## until a script carries a "charge" cue; the script's presentation cues (uid on spawn /
## kill, kill.member, "hit") are checked, then the strip plays it with the panel closed:
## every 100 ms no two units' 2-D boxes overlap and every sprite stands on whole texels, a
## melee member leaves its home to engage, a charger dashes (past the front row unless a
## front member intercepts it), 3+ monsters stand on the field at once (queued spawns walk
## on early), 2+ party / monster pairs are in contact at once, and with the session's own
## settles held off the strip comes to rest after the last script.
## Writes client/reports/m23-acceptance.json and docs/screenshots/M23-strip-*.png, then
## quits (exit code 0 = every check passed). `--perf-map=<map id> [--perf-idle=<sec>]`: the
## M22 CPU comparison account (report m23-perf.json).

const DIVE_MAP: String = "skylibrary_1"
const MAX_SETTLES: int = 5
## Rest is due this long after the last cue (a charge's hold and the walk home).
const REST_MS: int = 6000
## Melee range of an engaged pair (texels edge to edge): contact gap + lunge + recoil.
const MELEE_REACH: int = Formation.CONTACT_GAP + Formation.LUNGE + 2
## How long the session's own 30 s settle loop is held off for the rest check.
const HOLD_SETTLES_SEC: float = 120.0

## Charges seen on every drawn frame (a dash lasts ~350 ms: 100 ms samples can miss it
## when frames are slow): a monster in CHARGE, and one standing past the front row.
var _track: Stage = null
var _charged: bool = false
var _passed: bool = false


func begin(m: Node) -> void:
	super.begin(m)
	report_name = "m23-perf.json" if not perf_map.is_empty() else "m23-acceptance.json"
	if shot_prefix == "M22-":
		shot_prefix = "M23-"


func _run() -> void:
	await _wait(0.5)
	var opened: Variant = main.call("open_panel")
	panel = opened
	await _frames()
	var m: PanelModel = panel.model
	account = m.account_id
	check("new guest account (3 members, Lv 1)", m.party.size() == 3 and _min_level() == 1, account)
	var lv: Dictionary = dev_grant(["--level=60", "--backdate-hours=0.2"])
	var sr: ApiResponse = await settle_retry(0.2)
	check("dev:grant --level=60, then a settle", not lv.is_empty() and sr.is_ok() and _min_level() >= 60, "min Lv %d (%s)" % [_min_level(), sr.error_code])
	await _setup_party(m)
	if not perf_map.is_empty():
		await _perf_run()
		return
	var maps: MapsTab = panel.page("maps")
	panel.select_tab("maps")
	await maps.change_map(DIVE_MAP)
	check("change map to %s" % DIVE_MAP, panel.status_ok and m.map_id == DIVE_MAP, panel.status_text)

	# ---- settle until a script carries a charge (presentation cues on their own rng)
	var stage: Stage = main.get("_stage")
	var script: Array = []
	var tries: int = 0
	var r: ApiResponse = null
	while tries < MAX_SETTLES:
		tries += 1
		stage.queue.clear()
		dev_grant(["--backdate-hours=0.3"])
		r = await settle_retry(0.3)
		script = Js.arr(r.body(), "script")
		if _count(script, "charge") > 0 or not r.is_ok():
			break
		await _wait(11.0)
	var hits: int = _count(script, "hit")
	var with_uid: bool = true
	var styles: Dictionary = {}
	var kill_member: bool = true
	for e: Dictionary in Js.dicts(script):
		var kind: String = Js.s(e, "kind")
		if kind in ["spawn", "kill", "hit", "charge"] and not e.has("uid"):
			with_uid = false
		if kind == "kill" and not e.has("member"):
			kill_member = false
		if kind == "hit":
			styles[Js.s(e, "attack")] = true
	check("settle on %s: hit cues with uid / attack" % DIVE_MAP, r.is_ok() and hits > 0 and with_uid and not styles.is_empty(),
			"%s hits=%d styles=%s uid=%s" % [r.error_code, hits, ",".join(PackedStringArray(styles.keys())), str(with_uid)])
	check("kill cues name the last hitter (member)", kill_member and _count(script, "kill") > 0, "kills=%d" % _count(script, "kill"))
	var charges: int = _count(script, "charge")
	check("a charge cue within %d settles" % MAX_SETTLES, charges > 0, "charges=%d intercepted=%d peels=%d settles=%d" % [charges, _count_key(script, "charge", "intercepted"), _count(script, "peel"), tries])

	# ---- the strip plays it with the panel closed
	panel.queue_free()
	_track = stage
	get_tree().process_frame.connect(_track_charges)
	var samples: int = 0
	var overlaps: int = 0
	var off_grid: int = 0
	var engaged: bool = false
	var max_monsters: int = 0
	var max_contacts: int = 0
	var shot_engaged: bool = false
	var shot_dive: int = 0
	var first_overlap: String = ""
	# (the script, and while no two melee pairs or no 3-monster pack have been seen at once,
	# the next auto-settle scripts too: whether two blows overlap in time, and how close
	# together a window's kills fall, is the server's dice)
	var end_at: int = Time.get_ticks_msec() + 33000
	var extra_at: int = Time.get_ticks_msec() + 100000
	while (Time.get_ticks_msec() < end_at and (stage.queue.pending_count() > 0 or samples < 20)) \
			or ((max_contacts < 2 or max_monsters < 3) and Time.get_ticks_msec() < extra_at):
		await _wait(0.1)
		samples += 1
		var pairs: Array[String] = stage.overlap_pairs()
		if not pairs.is_empty():
			overlaps += 1
			if first_overlap.is_empty():
				first_overlap = ",".join(PackedStringArray(pairs))
				for u: ActorMotion in stage.motions():
					first_overlap += " | %s@%d(cx %d home %d w %d)/%d %s %s" % [u.key, u.x, u.cx(), u.home_x, u.w, u.lane, ActorMotion.State.keys()[u.state], u.describe(Time.get_ticks_msec())]
		for n: AnimatedSprite2D in stage.actor_nodes():
			if fmod(n.position.x, 2.0) != 0.0 or fmod(n.position.y, 2.0) != 0.0:
				off_grid += 1
		max_monsters = maxi(max_monsters, stage.monster_count())
		var units: Array[ActorMotion] = stage.motions()
		# party / monster pairs engaged in melee right now: one of them striking, recoiling
		# or holding, within lunge + recoil reach (MELEE_REACH) on the resting lanes
		var contacts: int = 0
		for i: int in mini(3, units.size()):
			for u: ActorMotion in units.slice(3):
				if u.hidden or units[i].lane >= Formation.PASS_LANE or u.lane >= Formation.PASS_LANE:
					continue
				if not (_engaging(units[i]) or _engaging(u)):
					continue
				var g: int = Formation.gap(units[i].x, units[i].w, u.x, u.w)
				if g >= 0 and g <= MELEE_REACH:
					contacts += 1
		max_contacts = maxi(max_contacts, contacts)
		var front_x: int = -1
		for i: int in 3:
			if i < units.size():
				front_x = maxi(front_x, units[i].x)
				if absi(units[i].x - units[i].home_x) >= 4:
					engaged = true
					if not shot_engaged and units[i].state == ActorMotion.State.HOLD:
						shot_engaged = true
						_strip_shot("strip-%s-live" % DIVE_MAP)
		if shot_dive == 0 and _passed:
			shot_dive = 1
			_strip_shot("strip-dive-live")
	check("strip: no two boxes overlap (%d samples, 100 ms)" % samples, overlaps == 0 and samples > 20, first_overlap)
	check("strip: every sprite on whole texels", off_grid == 0, "%d off-grid" % off_grid)
	check("strip: a member walked up to engage", engaged)
	get_tree().process_frame.disconnect(_track_charges)
	# (an intercepted charge is stopped beside the front member: behind it when there is
	# room, else in front of it; only a charge that is not intercepted must reach the back)
	var uninter: int = charges - _count_key(script, "charge", "intercepted")
	check("strip: a charger ran (past the front row unless intercepted)", charges == 0 or (_charged and (_passed or uninter == 0)),
			"charged=%s passed=%s not intercepted=%d" % [str(_charged), str(_passed), uninter])
	check("strip: a pack on the field (3+ monsters at once)", max_monsters >= 3, "monsters max %d" % max_monsters)
	var incoming: int = 0
	for e: Dictionary in Js.dicts(script):
		if Js.s(e, "kind") == "hit" and Js.b(e, "incoming") and Js.s(e, "attack", "melee") == "melee":
			incoming += 1
	check("strip: 2+ melee pairs engaged at once (2-D boxes)", max_contacts >= 2, "contacts max %d (incoming melee hits %d)" % [max_contacts, incoming])
	# rest is due within REST_MS of the last cue (a charge's hold, then the walk home, runs
	# past its cue). The session's 30 s settles feed a new 30 s script each time, often with
	# no gap, so the strip may never rest while they arrive: hold the loop off (one settle
	# in flight is waited for; its script, if any, plays first and the clock starts after it)
	while Session.machine.busy:
		await _frames(1)
	Session.machine.next_action_at = Session.machine.now() + HOLD_SETTLES_SEC
	var rested: bool = false
	var idle_since: int = -1
	var rest_end: int = Time.get_ticks_msec() + 95000
	var last_pending: String = ""
	while Time.get_ticks_msec() < rest_end:
		await _wait(0.1)
		if stage.queue.pending_count() > 0:
			idle_since = -1
			last_pending = ""
			for ev: Dictionary in stage.queue.pending_events():
				last_pending += "%s/%d@%d(t%d e%d) " % [Js.s(ev, "kind"), Js.i(ev, "uid", -1), Js.i(ev, "at") - Time.get_ticks_msec(), Js.i(ev, "tMs"), Js.i(ev, "endMs", -1)]
			continue
		if idle_since < 0:
			idle_since = Time.get_ticks_msec()
		if stage.at_rest() and not stage.is_moving():
			rested = true
			break
		if Time.get_ticks_msec() - idle_since > REST_MS:
			break
	var busy: Array[String] = []
	for u: ActorMotion in stage.motions():
		if u.has_plan() or u.x != u.home_x or u.lane != u.home_lane:
			busy.append("%s@%d/%d home %d/%d %s %s" % [u.key, u.x, u.lane, u.home_x, u.home_lane, ActorMotion.State.keys()[u.state], u.describe(Time.get_ticks_msec())])
	busy.append("queue rev %d pending %d end in %d ms" % [stage.queue.revision, stage.queue.pending_count(), stage.queue.end_ms() - Time.get_ticks_msec()])
	busy.append("idle for %d ms; last pending: %s" % [Time.get_ticks_msec() - idle_since, last_pending])
	busy.append("at_rest %s moving %s [%s]" % [str(stage.at_rest()), str(stage.is_moving()), stage.rest_blockers()])
	check("strip comes to rest within %d s of the last cue (motion step stopped)" % (REST_MS / 1000), rested, ", ".join(PackedStringArray(busy)))
	if not shot_engaged:
		_strip_shot("strip-%s-live" % DIVE_MAP)
	_finish()


func _track_charges() -> void:
	var units: Array[ActorMotion] = _track.motions()
	var front_x: int = -1
	for i: int in mini(3, units.size()):
		front_x = maxi(front_x, units[i].x)
	for u: ActorMotion in units.slice(3):
		if u.hidden:
			continue
		if u.state == ActorMotion.State.CHARGE:
			_charged = true
		if (u.state == ActorMotion.State.CHARGE or u.face_home < 0) and u.x < front_x:
			_passed = true


func _count(script: Array, kind: String) -> int:
	var n: int = 0
	for e: Dictionary in Js.dicts(script):
		if Js.s(e, "kind") == kind:
			n += 1
	return n


func _count_key(script: Array, kind: String, key: String) -> int:
	var n: int = 0
	for e: Dictionary in Js.dicts(script):
		if Js.s(e, "kind") == kind and e.has(key):
			n += 1
	return n


## The strip as a PNG over the strip's backdrop colour.
func _strip_shot(name: String) -> void:
	var strip: Image = main.get_viewport().get_texture().get_image()
	strip.convert(Image.FORMAT_RGBA8)
	var out: Image = Image.create(strip.get_width(), strip.get_height(), false, Image.FORMAT_RGBA8)
	out.fill(Color("3b4a5c"))
	out.blend_rect(strip, Rect2i(Vector2i.ZERO, strip.get_size()), Vector2i.ZERO)
	out.save_png(_shot(name))
	print("capture: %s" % _shot(name))


static func _engaging(m: ActorMotion) -> bool:
	return m.state == ActorMotion.State.LUNGE or m.state == ActorMotion.State.RECOIL or m.state == ActorMotion.State.HOLD
