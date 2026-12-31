class_name Stage
extends Node2D
## Plays settle event scripts (GDD 11.3): monsters walk in on "spawn", the party strikes
## and the monster dies on "kill", rarity-colored beams on "drop", a gold glow on "card",
## reaction names, level-ups and knock-downs, skill cues on "cast" (heal / poison / curse /
## bind, from the skill's display `fx`), party summons on "summon" (the artificer's
## turret stands ahead of the party for the server's durationMs and shoots on kills) and
## monster ability cues on "ability" (an MVP diving under the sand behind a shield for the
## server's durationMs, a sand wave over the party, dizzy stars of a stun; the abyssal
## angler's lantern shocking the party, its deep tide, and the lights going out while paper
## lantern jellies glow in the dark; the nameless codex turning pages with a page count,
## burning them on a fire hit, erasing the party's names and letting bookmark moths out of
## its forbidden chapter; the frost giant king's stomps counting the party's frost stacks up
## to the freeze, its blizzard, the rimebone thralls rising from the bones and its glacial
## wrath encasing the party in ice), with conduction arcs between shocked members on a "conduct" reaction.
##
## M23 formation (docs/plans/combat-formation.md): every unit stands in a loose formation
## (Formation: role anchors from the class rows, id-hash jitter, depth lanes drawn y-sorted,
## a solver that never lets two boxes overlap) and moves on its own plan (ActorMotion: its
## own target, curve, speed and start offset). "hit" cues walk a melee attacker to
## edge-to-edge contact so its strike frame lands at the hit's time, or fire a projectile
## that lands then; "charge" curves a monster round the front row to a back-row member
## (or into the front-row member who intercepts it), "peel" pulls it back. Motion is
## sampled on a fixed BURST-rate step (12 Hz, whole texels) only while something moves;
## at rest nothing runs per frame. Only the event timing comes from the server; swings,
## paths, hit sparks, shots and damage numbers are pure decoration (random jitter is
## allowed in render/ only, CLAUDE.md 5).

## A soul card dropped and its flip plays now (the strip flashes gold: main.gd).
signal card_shown(monster_id: String)

const REACTION_NAMES: Dictionary = {
	"steam_burst": "蒸氣爆發",
	"shatter": "碎冰",
	"toxic_ignite": "毒焰引爆",
	"conduct": "傳導",
	"purify": "淨化",
	"gale": "疾風",
}
const RARITY_RANK: Dictionary = {
	"common": 0, "magic": 1, "rare": 2, "epic": 3, "legendary": 4, "mythic": 5, "ancient": 6,
}
## A monster that never gets its kill event leaves after this long.
const STALE_MS: int = 12000
## A banner (MVP title / result) stays this long, then fades out.
const BANNER_MS: int = 5000
const BANNER_FADE_MS: int = 800
## The MVP result banner appears this long after the script's last event.
const MVP_END_DELAY_MS: int = 400
const SCRIPT_WINDOW_MS: int = 30000
## Idle ticks a skill cue mark / label stays (about 1 s at IDLE_ANIM_FPS).
const TICK_FX_TICKS: int = 3
## Cue colors of the skill name over the caster, per skill `fx`.
const FX_COLORS: Dictionary = {
	"heal": Color("8ff0a0"), "poison": Color("b8ee7a"), "curse": Color("d8a8ff"), "bind": Color("c8d0e0"),
}
## Reaction name colours other than the default sky blue: the conduct spark is yellow, so it
## stays readable over a blue figure (the abyssal angler).
const REACTION_COLORS: Dictionary = {"conduct": Color("ffe866")}
## Monster ability cues (event "ability", the trigger's display fx): [label, color].
const ABILITY_CUES: Dictionary = {
	"burrow": ["潛沙", Color("f0cf6a")],
	"sand_wave": ["沙浪", Color("eeb078")],
	"quake": ["震地", Color("ffe066")],
	"lure": ["提燈誘光", Color("ffd166")],
	"abyss_tide": ["深海潮湧", Color("8ec6e0")],
	"lights_out": ["熄燈", Color("ece4ff")],
	"page_turn": ["翻頁", Color("f6e7b0")],
	"burn_pages": ["焚頁", Color("ff9a4a")],
	"erase_name": ["抹名", Color("c8b6ff")],
	"forbidden_chapter": ["禁章", Color("ef6b7b")],
	"frost_stomp": ["霜踏", Color("bde0fe")],
	"blizzard": ["暴風雪", Color("e0fbfc")],
	"bone_rise": ["骨塚甦醒", Color("e9ecef")],
	"glacial_wrath": ["冰河之怒", Color("74c0fc")],
}
## The codex's page count shown with its page-turn cue stops here (monsters.json maxStacks of
## its codex_pages buff; display only: the server decides every number).
const CODEX_MAX_PAGES: int = 6
## The frost stacks that freeze a member (combat.json statuses.freeze.freezeAtStacks): the
## stomp cue shows the event's `stacks` (the server's count) out of this; display only.
const FROST_TOLL: int = 3
## The lights-out cue: idle ticks the strip stays dark (about 2 s). The monsters it brings
## (the event's summonId / count / durationMs, the server's numbers) glow above the dark.
const BLACKOUT_TICKS: int = 6
const BLACKOUT_COLOR: Color = Color(0.02, 0.03, 0.08, 0.6)
## Boss hp bar: height (px) and top margin; cue labels start below it.
const BOSS_BAR_Y: int = 4
const BOSS_BAR_H: int = 8

# ---- M23 motion timing (ms; presentation only)
## Hit / kill / charge cues are planned this long before they land (a walk needs the time).
const LOOKAHEAD_MS: int = 1400
## Fixed motion step: the BURST frame rate.
const STEP_MS: int = 83
## The governor stays at BURST while something moves within this long.
const BURST_AHEAD_MS: int = 170
## Melee: the lunge (strike) takes LUNGE_MS and ends at the hit; the attacker arrives
## PAUSE_MS before it, recoils for RECOIL_MS, then stays engaged HOLD_MS before walking home.
const LUNGE_MS: int = 170
const PAUSE_MS: int = 120
const RECOIL_MS: int = 120
const HOLD_MS: int = 2000
## A unit whose next blow is due within ENGAGE_MS stays where it stands instead of walking
## home and back (fewer steps, fewer redraws; the blow walks it from there).
const ENGAGE_MS: int = 6000
## A pack monster this close (texels) to a member's engagement closes in on its flank.
const FLANK_REACH: int = 32
## Solver weight of a monster already standing in the pack (newcomers move round it).
const STAY_WEIGHT: float = 20.0
## Farming shows up to ON_STAGE monsters: queued spawns this close are brought on early.
const ON_STAGE: int = 3
const PRESPAWN_MS: int = 15000
## At most this many monsters stand on the field ahead of their own spawn cue (look-ahead
## cap; ON_STAGE = no cap beyond ON_STAGE itself). A CPU knob, see DECISIONS 2026-12-31.
const PRESPAWN_EXTRA: int = ON_STAGE
## Damage numbers / "MISS" / reaction names: life and rise (texels); a hit spark's life.
const FLOAT_MS: int = 800
const FLOAT_RISE: float = 7.0
const SPARK_MS: int = 250
## A charger and its back-row target hold this long after it arrives (unless peeled).
const DIVE_HOLD_MS: int = 2200
## The back-row member steps this far away from a charger (spec 2 KITE).
const KITE_DX: int = 7
## Projectile speed (texels / s) and flight-time bounds.
const SHOT_SPEED: float = 320.0
const SHOT_MIN_MS: int = 100
const SHOT_MAX_MS: int = 450
## A monster steps out to strike the front member only from this close (texels).
const MONSTER_REACH: int = 60
## A monster walks in from this far right of its home (texels).
const ENTRY_DX: int = 18
## Index of the strike frame in an "attack" animation.
const STRIKE_FRAME: int = 1
## Party walk speeds by row, monster speeds by shape (texels / s, ±10% from the hash).
const PARTY_SPEED: Dictionary = {"front": 52.0, "back": 44.0}
const SHAPE_SPEED: Dictionary = {"quad": 62.0, "flyer": 58.0, "biped": 46.0, "blob": 34.0, "plant": 32.0, "object": 30.0}
## A monster wider than this (or a boss / MVP) stands still at its home (spec 5).
const WIDE_BODY: int = 34
## Idle pacing offsets over a 12-tick cycle (spec 2).
const PACE_STEPS: Array[int] = [0, 0, 0, 1, 1, 0, 0, 0, 0, -1, -1, 0]

var art: ArtLibrary
var data: ClientData
var queue: ScriptQueue = ScriptQueue.new()
var paused: bool = false
## Ground strip the actors stand on (local coordinates).
var lane: Rect2 = Rect2(0, 0, 640, 96)
var px: float = 2.0
## Tests: when >= 0, the stage's clock (ms) instead of Time.get_ticks_msec().
var clock_ms: int = -1

## Every actor sprite lives here, drawn y-sorted (a lower lane stands in front); cue marks,
## labels and shots are the stage's own children, drawn over the actors.
var _actors: Node2D = null
var _party: Array[AnimatedSprite2D] = []
var _party_motion: Array[ActorMotion] = []
## Class ids last given to set_party (a promotion is detected against them).
var _party_ids: Array[String] = []
## Last attack style seen per member ("melee" / "ranged" / "cast").
var _styles: Dictionary = {}
## Alive monsters: {"id", "key" (script uid key or ""), "node", "motion", "born"}, plus
## "life" (ms) for a cue's summons that stay longer than STALE_MS, "burrowed", "dive"
## (the member it charged).
var _monsters: Array[Dictionary] = []
## Killed monsters fading where they fell: {"motion", "until"} (still in everyone's way).
var _corpses: Array[Dictionary] = []
## Party summons on the field: {"id", "node", "motion", "member", "until", "serial"}.
var _summons: Array[Dictionary] = []
var _summon_serial: int = 0
## Shots in flight: {"node", "from", "to", "t0", "t1"} (px, ms).
var _shots: Array[Dictionary] = []
## Decoration due at a time: {"at", "call"} (hit sparks, numbers, "MISS").
var _fx_at: Array[Dictionary] = []
## Short-lived decoration (damage numbers, "MISS", sparks) sampled on frames that are
## drawn anyway (the motion step, the shared idle tick), never a tween of its own (a
## running tween holds BURST): {"node", "born", "life", "y0", "rise", "fade"}.
var _decor: Array[Dictionary] = []
## Fades of decoration (spawn / death / drop beam / card): tweens that run at whatever
## rate the strip runs (smooth when something moves, the calm rate otherwise) but never
## hold BURST on their own (Stage.has_hard_tween).
var _soft_tweens: Array[Tween] = []
## Every unit on the field (party, summons, monsters), rebuilt when the roster changes.
var _units_cache: Array[ActorMotion] = []
var _units_dirty: bool = true
## A kill happened: the next idle tick brings the next queued spawns on (_prespawn).
var _prespawn_due: bool = false
## The look-ahead's cache: the queue revision it scanned and the first unplanned cue's time.
var _plan_rev: int = -1
## ScriptQueue.drops last seen (a dropped backlog cancels the plans made for it).
var _drops_seen: int = 0
## When the motion step last ran (ms; 0 = not since it woke).
var _last_step_ms: int = 0
var _plan_check_at: int = 0
## Left bound of the monster pack (texels): just past the party's front edge.
var _pack_lo: int = 0
## Whether the motion step runs (something moves, or will soon) and its next time.
var _moving: bool = false
var _next_step_ms: int = 0
## Skill cue marks and labels, stepped on the shared idle clock (no tween, so they never
## raise the frame rate and never ask for a redraw of their own): {"node", "left", "dy"}.
var _tick_fx: Array[Dictionary] = []
## Cue work waiting for the next idle tick (cast cues, summons, summons leaving).
var _on_tick: Array[Callable] = []
var _last_death_pos: Dictionary = {}
var _swing: int = 0
## Last shared idle-clock tick the idle frames were set for.
var _idle_tick: int = -1
## MVP playback: settle scripts are skipped until this local time (ms).
var _exclusive_until: int = 0
var _mvp_id: String = ""
## The MVP script carries "hit" cues (then bossHp samples do not add swings of their own).
var _fight_hits: bool = false
var _boss_bar: ColorRect = null
var _boss_pct: float = 1.0
var _boss_fill: ColorRect = null
var _banner: Label = null
var _pending_result: String = ""
## Last idle tick of a lure shock on the party (conduct reactions arc between members then).
var _shock_until_tick: int = -1
## The lights-out overlay while it is up.
var _blackout: ColorRect = null
## Pages the codex turned since its last burn this fight (the page-turn cue's count).
var _codex_pages: int = 0
## The party's frost stacks as the king's last stomp cue counted them (FROST_TOLL = frozen).
var _frost_stacks: int = 0
## Ability cue label per line (a newer cue on the same line hides the older one).
var _cue_lines: Dictionary = {}


func _init() -> void:
	_actors = Node2D.new()
	_actors.name = "Actors"
	_actors.y_sort_enabled = true
	add_child(_actors)


func setup(library: ArtLibrary, client_data: ClientData) -> void:
	art = library
	data = client_data


func configure(area: Rect2, pixel_scale: float) -> void:
	lane = area
	px = pixel_scale
	for n: AnimatedSprite2D in actor_nodes():
		n.scale = Vector2(px, px)
	_relayout(true)


func set_party(class_ids: Array[String]) -> void:
	for m: AnimatedSprite2D in _party:
		m.queue_free()
	_party.clear()
	_party_motion.clear()
	_units_dirty = true
	_styles.clear()
	for i: int in range(_summons.size() - 1, -1, -1):
		_unsummon(i)
	var old_ids: Array[String] = _party_ids
	_party_ids = class_ids.duplicate()
	for i: int in class_ids.size():
		var id: String = class_ids[i]
		var s: AnimatedSprite2D = _make_actor("class/%s" % id, FpsGovernor.IDLE_ANIM_FPS)
		_actors.add_child(s)
		_party.append(s)
		var row: String = _row_of(id)
		var m: ActorMotion = _new_motion("m%d:%s" % [i, id], s, art.body_width("class/%s" % id))
		m.speed = Js.f(PARTY_SPEED, row, 46.0) * _speed_mul(m.key)
		_party_motion.append(m)
		_units_dirty = true
	_relayout(true)
	# a member whose class moved one step down the tree into an advanced class (M20
	# promotion) gets a one-shot celebration on the next idle tick
	if data != null:
		var up: Array[int] = []
		for i: int in mini(class_ids.size(), old_ids.size()):
			if promoted(old_ids[i], class_ids[i], data):
				up.append(i)
		if not up.is_empty():
			_on_tick.append(_promote_cue.bind(up, class_ids.duplicate()))


## Whether `to_id` is an advanced class directly below `from_id` (display data only).
static func promoted(from_id: String, to_id: String, names: ClientData) -> bool:
	if from_id.is_empty() or from_id == to_id:
		return false
	var cls: Dictionary = names.record("classes", to_id)
	return Js.s(cls, "tier") == "advanced" and Js.s(cls, "parentId") == from_id


## Queues the script of a SettleResponse body. Skipped while an MVP fight plays (the
## settlement's numbers are applied regardless; only its decoration is dropped).
func enqueue_settle(response: Dictionary) -> void:
	if _now() < _exclusive_until:
		return
	var summary: Dictionary = Js.dict(response, "summary")
	var window_ms: int = mini(SCRIPT_WINDOW_MS, roundi(Js.f(summary, "dtSec") * 1000.0))
	queue.enqueue(Js.arr(response, "script"), window_ms, _now())


## Plays an MVP attempt (POST /mvp/challenge or an auto-go myAttempt): clears the field,
## shows the boss hp bar from the script's bossHp samples and a result banner at the end.
## Killed / seconds / drops are the server's; the swings in between are decoration.
func play_mvp(attempt: Dictionary, title: String, result: String) -> void:
	var now: int = _now()
	# an MVP fight always plays, also while the panel holds the strip: release the hold
	# here (not on the next frame's set_held(), whose pop_due would drop the spawn)
	process_mode = Node.PROCESS_MODE_INHERIT
	queue.clear()
	for i: int in range(_monsters.size() - 1, -1, -1):
		_despawn(i, false)
	_mvp_id = Js.s(attempt, "mvpId")
	_codex_pages = 0
	_frost_stacks = 0
	var script: Array = Js.arr(attempt, "script")
	var last: int = 0
	var has_spawn: bool = false
	_fight_hits = false
	for e: Dictionary in Js.dicts(script):
		last = maxi(last, Js.i(e, "tMs"))
		has_spawn = has_spawn or Js.s(e, "kind") == "spawn"
		_fight_hits = _fight_hits or Js.s(e, "kind") == "hit"
	var events: Array = []
	if not has_spawn:
		events.append({"tMs": 0, "kind": "spawn", "monsterId": _mvp_id})
	events.append_array(script)
	events.append({"tMs": last + MVP_END_DELAY_MS, "kind": "mvpEnd"})
	queue.enqueue(events, last + 3000, now)
	_exclusive_until = now + last + 3000
	_show_boss_bar(1.0)
	_show_banner(title, Color("ffd24a"))
	_pending_result = result


func is_playing_mvp() -> bool:
	return _now() < _exclusive_until


## Holds the strip still (no sprite frames, tweens or event playback) so nothing asks for
## a redraw: while the management panel is open the whole main loop can then idle
## instead of redrawing the large panel window for the strip's animation (CLAUDE.md 8).
## Never holds during MVP playback. On release, events that fell due meanwhile are
## dropped (presentation only: numbers come from the server, not from playback).
func set_held(on: bool) -> void:
	var hold: bool = on and not is_playing_mvp()
	if hold == (process_mode == Node.PROCESS_MODE_DISABLED):
		return
	process_mode = Node.PROCESS_MODE_DISABLED if hold else Node.PROCESS_MODE_INHERIT
	if not hold and not is_playing_mvp():
		queue.pop_due(_now())


func _now() -> int:
	return clock_ms if clock_ms >= 0 else Time.get_ticks_msec()


func _process(_delta: float) -> void:
	if paused:
		return
	advance(_now())


## One frame of playback at `now` (tests drive it with `clock_ms` and `paused`): the shared
## idle tick, cues planned ahead, due events, stale monsters, the motion step.
func advance(now: int) -> void:
	var tick: int = FpsGovernor.idle_tick(now)
	if tick != _idle_tick:
		_run_idle_tick(tick)
	# (the look-ahead scan runs only when something new may be due: a new script, or the
	# next unplanned cue entering the window; a cue that must wait is retried every frame)
	if queue.drops != _drops_seen:
		# a backlog the queue dropped: plans made for its cues are dropped too
		_drops_seen = queue.drops
		for m: ActorMotion in _units():
			if now >= m.locked_until:
				m.cut_at(now)
				m.clear_marks()
				_apply_anim(m, "idle", now)
		_wake()
	if queue.revision != _plan_rev or now + LOOKAHEAD_MS >= _plan_check_at:
		_plan_rev = queue.revision
		for ev: Dictionary in queue.peek_ahead(now, LOOKAHEAD_MS):
			_preview(ev, now)
		_plan_check_at = queue.next_unplanned_at()
	if queue.next_at() <= now:
		for ev: Dictionary in queue.pop_due(now):
			play_event(ev)
	for i: int in range(_monsters.size() - 1, -1, -1):
		var mon: Dictionary = _monsters[i]
		if now - Js.i(mon, "born") > Js.i(mon, "life", STALE_MS) and not (Js.s(mon, "id") == _mvp_id and now < _exclusive_until):
			_despawn(i, false)
	if _moving and now >= _next_step_ms:
		step_motion(now)


## One tick of the shared idle clock: queued cue work, cue marks, idle frames, pacing.
func _run_idle_tick(tick: int) -> void:
	_idle_tick = tick
	var due: Array[Callable] = _on_tick.duplicate()
	_on_tick.clear()
	for c: Callable in due:
		c.call()
	_step_tick_fx()
	_step_decor(_now())
	_prespawn(_now())
	_step_idle_all(tick)
	_pace(tick)


## Tests: one idle tick now (with `paused` set, the real clock drives nothing).
func step_idle_tick() -> void:
	_run_idle_tick(_idle_tick + 1)


## A queued cue about to land (within LOOKAHEAD_MS): hits, final blows, charges and peels
## are planned ahead on the absolute timeline. Marked "_planned" once done (a target that
## has not walked in yet is retried on the next frame).
func _preview(ev: Dictionary, now: int) -> void:
	var at: int = Js.i(ev, "at", now)
	var done: bool = false
	match Js.s(ev, "kind"):
		"hit":
			done = _plan_hit(ev, at, now, true)
		"kill":
			done = _plan_final_blow(ev, at, now, true)
		"charge":
			done = _plan_charge(ev, at, now, true)
		"peel":
			done = _plan_peel(ev, at, now, true)
		_:
			done = true
	if done:
		ev["_planned"] = true


func play_event(ev: Dictionary) -> void:
	var now: int = _now()
	var planned: bool = Js.b(ev, "_planned")
	match Js.s(ev, "kind"):
		"spawn":
			var mid: String = Js.s(ev, "monsterId")
			# (brought on early by _prespawn: already on the field)
			if not mid.is_empty() and not (Js.b(ev, "_spawned") and _find_mon(ev) >= 0):
				_spawn(mid, _uid_key(ev))
		"kill":
			_kill(ev, planned)
		"hit":
			if not planned:
				_plan_hit(ev, now, now, false)
		"charge":
			if not planned:
				_plan_charge(ev, now, now, false)
		"peel":
			if not planned:
				_plan_peel(ev, now, now, false)
		"drop":
			_beam(_death_key(ev), Js.s(ev, "rarity", "common"), Js.s(ev, "action", "keep"))
		"card":
			_card(_death_key(ev), Js.s(ev, "monsterId"))
		"reaction":
			var rid: String = Js.s(ev, "reaction")
			var rcolor: Color = REACTION_COLORS.get(rid, Color("7fe0ff"))
			_float_text(_focus_pos() + Vector2(0, -28 * px), str(REACTION_NAMES.get(rid, rid)), rcolor, 11)
			if rid == "conduct":
				_on_tick.append(_conduct_arcs)
		"levelUp":
			var m: AnimatedSprite2D = _member(Js.i(ev, "member"))
			if m != null:
				_float_text(m.position + Vector2(0, -30 * px), "升級！Lv %d" % Js.i(ev, "level"), Color("ffe066"), 11)
		"death":
			var i: int = Js.i(ev, "member")
			var dm: ActorMotion = _member_motion(i)
			if dm != null:
				dm.cut_at(now)
				dm.clear_marks()
				dm.locked_until = now + 2000
				dm.mark(now, "down")
				dm.mark(now + 2000, "idle")
				_wake()
		"bossHp":
			_show_boss_bar(Js.f(ev, "hpPct"))
			var boss: int = _find_mon(ev, Js.s(ev, "monsterId", _mvp_id))
			if boss >= 0 and not _fight_hits:
				_hit_boss(boss)
		"cast":
			_on_tick.append(_cast_cue.bind(Js.i(ev, "member"), Js.s(ev, "skillId")))
		"summon":
			_on_tick.append(_summon.bind(Js.i(ev, "member"), Js.s(ev, "summonId"), Js.i(ev, "durationMs")))
		"ability":
			_on_tick.append(_ability_cue.bind(Js.s(ev, "monsterId", _mvp_id), Js.s(ev, "fx"), Js.i(ev, "durationMs"), Js.s(ev, "summonId"), Js.i(ev, "count"), _uid_key(ev), Js.i(ev, "stacks")))
		"mvpEnd":
			_hide_boss_bar()
			_mvp_id = ""
			for i: int in range(_monsters.size() - 1, -1, -1):
				_despawn(i, false)
			_show_banner(_pending_result, Color("8fdc6a"))
		_:
			pass


# ------------------------------------------------------------------ actors

func _make_actor(sprite_id: String, fps: float) -> AnimatedSprite2D:
	var s: AnimatedSprite2D = AnimatedSprite2D.new()
	s.sprite_frames = art.sprite_frames(sprite_id, fps)
	var size: Vector2i = art.frame_size(sprite_id)
	s.centered = false
	# whole texels: an odd-width frame keeps its extra column on the right
	s.offset = Vector2(-floorf(size.x / 2.0), -size.y)
	s.scale = Vector2(px, px)
	s.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	_add_shadow(s, art.body_width(sprite_id))
	_play_idle(s)
	return s


## A soft ellipse under the feet (a still child: it never asks for a redraw of its own).
func _add_shadow(s: AnimatedSprite2D, frame_w: int) -> void:
	if not art.has("fx/shadow"):
		return
	var sh: Sprite2D = Sprite2D.new()
	sh.texture = art.texture("fx/shadow")
	sh.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	sh.show_behind_parent = true
	var tex_w: float = art.frame_size("fx/shadow").x
	# about two thirds of the figure, whole texels so the edge stays crisp
	var w: float = clampf(roundf(frame_w * 0.7), 10.0, 40.0)
	sh.scale = Vector2(w / tex_w, 1.0)
	sh.position = Vector2(0, -1)
	s.add_child(sh)


func _new_motion(key: String, node: AnimatedSprite2D, body_w: int) -> ActorMotion:
	var m: ActorMotion = ActorMotion.new()
	m.key = key
	m.node = node
	m.w = Formation.box_w(body_w)
	var j: Vector2i = Formation.jitter(key)
	m.dy = j.y
	m.delay_ms = (Formation.hash32(key) >> 9) % 81
	return m


## ±10% walk speed from the key's hash.
static func _speed_mul(key: String) -> float:
	return 0.9 + float((Formation.hash32(key) >> 13) % 21) / 100.0


func _row_of(class_id: String) -> String:
	if data == null:
		return "front"
	return Js.s(data.record("classes", class_id), "row", "front")


## A member's default attack style from its class (weapon types): melee for the front row,
## cast for staves, ranged for bows (a "hit" cue's own attack wins and is remembered).
func _style_of(member: int) -> String:
	if _styles.has(member):
		return str(_styles[member])
	if member < 0 or member >= _party_ids.size() or data == null:
		return "melee"
	var cls: Dictionary = data.record("classes", _party_ids[member])
	if Js.s(cls, "row", "front") == "front":
		return "melee"
	var weapons: Array[String] = Js.strings(Js.arr(cls, "weaponTypes"))
	return "cast" if weapons.has("staff") else "ranged"


## Lane bounds in texels: [lo, hi).
func _lo_t() -> int:
	return ceili(lane.position.x / px) + 1


func _hi_t() -> int:
	return floori(lane.end.x / px) - 1


## Ground line (texels): feet of lane 0.
func _ground_t() -> int:
	return floori(lane.end.y / px) - 1


## Party, summons and monsters with their motion (draw / step order).
func _units() -> Array[ActorMotion]:
	if not _units_dirty:
		return _units_cache
	_units_dirty = false
	_units_cache = []
	_units_cache.append_array(_party_motion)
	for sm: Dictionary in _summons:
		var m: ActorMotion = sm["motion"]
		_units_cache.append(m)
	for mon: Dictionary in _monsters:
		var mm: ActorMotion = mon["motion"]
		_units_cache.append(mm)
	return _units_cache


## Every actor sprite (tests, screenshots).
func actor_nodes() -> Array[AnimatedSprite2D]:
	var out: Array[AnimatedSprite2D] = []
	for c: Node in _actors.get_children():
		var s: AnimatedSprite2D = c as AnimatedSprite2D
		if s != null and not s.is_queued_for_deletion():
			out.append(s)
	return out


## Lays the formation out (spec 1): party homes from the class rows (a summon pinned ahead
## of its owner), solved alone so monsters never push the party; then the monster pack
## from the party's front edge, solved with the party (and fading corpses) fixed. `snap`
## puts every unit at its home at once (a new party, a resized strip); otherwise units
## walk to their new homes on their own (the motion step's walk home).
func _relayout(snap: bool) -> void:
	var lo: int = _lo_t()
	var hi: int = _hi_t()
	var origin: int = lo + 3
	var xs: Array[int] = []
	var ws: Array[int] = []
	var wts: Array[float] = []
	var lanes: Array[int] = []
	var units: Array[ActorMotion] = []
	var rows: Array[String] = []
	var keys: Array[String] = []
	for i: int in _party_motion.size():
		rows.append(_row_of(_party_ids[i]) if i < _party_ids.size() else "front")
		keys.append(_party_motion[i].key)
	var anchors: Array[Vector2i] = Formation.party_anchors(rows, keys)
	for i: int in _party_motion.size():
		units.append(_party_motion[i])
		xs.append(origin + anchors[i].x)
		ws.append(_party_motion[i].w)
		wts.append(1.0)
		lanes.append(anchors[i].y)
	var solved: Array[int] = Formation.solve_lanes(xs, ws, wts, lanes, lo, hi)
	var front_edge: int = origin
	for i: int in units.size():
		units[i].home_x = solved[i]
		units[i].home_lane = lanes[i]
		front_edge = maxi(front_edge, Formation.right_of(solved[i], ws[i]))
	# a summon takes the free spot nearest its owner's front (the room between the rows),
	# so the party never steps aside for it
	var taken_x: Array[int] = solved.duplicate()
	var taken_w: Array[int] = ws.duplicate()
	for sm: Dictionary in _summons:
		var m: ActorMotion = sm["motion"]
		var host: int = Js.i(sm, "member")
		var hx: int = _party_motion[host].home_x if host >= 0 and host < _party_motion.size() else front_edge
		var want: int = hx + (_party_motion[host].w >> 1 if host >= 0 and host < _party_motion.size() else 0) + Formation.SUMMON_DX
		var at: int = Formation.right_of(front_edge, 0) + (m.w >> 1) + 1
		for d: int in range(0, 120):
			var found: bool = false
			for cand: int in [want - d, want + d]:
				if Formation.left_of(cand, m.w) < lo or Formation.right_of(cand, m.w) > hi:
					continue
				var clear: bool = true
				for k: int in taken_x.size():
					if Formation.overlaps(cand, m.w, taken_x[k], taken_w[k]):
						clear = false
						break
				if clear:
					at = cand
					found = true
					break
			if found:
				break
		m.home_x = at
		m.home_lane = 0
		taken_x.append(at)
		taken_w.append(m.w)
		front_edge = maxi(front_edge, Formation.right_of(at, m.w))
	# the pack: right of the party's front edge (the party never moves for a monster; a
	# fading body is waited for by whoever walks into it: see _blocked), a wide boss pinned
	_pack_lo = front_edge + 1
	xs.clear()
	ws.clear()
	wts.clear()
	lanes.clear()
	units.clear()
	var m_units: Array[ActorMotion] = []
	var m_w: Array[int] = []
	var m_keys: Array[String] = []
	var m_pin: Array[bool] = []
	var m_lane: Array[int] = []
	var m_mon: Array[Dictionary] = []
	for mon: Dictionary in _monsters:
		var mm: ActorMotion = mon["motion"]
		if mm.hidden:
			continue
		m_units.append(mm)
		m_w.append(mm.w)
		m_keys.append(mm.key)
		m_pin.append(mm.pinned)
		m_lane.append(Js.i(mon, "lane", -1))
		m_mon.append(mon)
	var placed: Array[bool] = []
	for k: int in m_mon.size():
		placed.append(m_mon[k].has("lane") and not snap)
	var homes: Array[Vector2i] = Formation.pack_homes(m_w, m_keys, m_pin, front_edge + Formation.PACK_GAP, hi, m_lane)
	# monsters already in the pack keep their spots (no closing up after a kill: every
	# step is a redraw); a newcomer takes the first free spot from the front of its lane
	var lane_x: Array[Array] = [[], []]
	var lane_w: Array[Array] = [[], []]
	for k: int in m_mon.size():
		if placed[k] and not m_pin[k]:
			homes[k] = Vector2i(m_units[k].home_x, homes[k].y)
		if (placed[k] or m_pin[k]) and homes[k].y < Formation.PASS_LANE:
			lane_x[homes[k].y].append(homes[k].x)
			lane_w[homes[k].y].append(m_w[k])
	for k: int in m_mon.size():
		if placed[k] or m_pin[k] or homes[k].y >= Formation.PASS_LANE:
			continue
		var l: int = homes[k].y
		var x: int = _first_gap(front_edge + Formation.PACK_GAP + (Formation.PACK_STAGGER if l == 1 else 0), hi, m_w[k], lane_x[l], lane_w[l])
		homes[k] = Vector2i(x + Formation.jitter(m_keys[k]).x, l)
		lane_x[l].append(homes[k].x)
		lane_w[l].append(m_w[k])
	for k: int in m_mon.size():
		m_mon[k]["lane"] = homes[k].y
	var first_m: int = 0
	for k: int in m_units.size():
		var mu: ActorMotion = m_units[k]
		units.append(mu)
		# a monster waiting off its home for a planned move (a charge, a blow) keeps the
		# spot it stands on: the others' homes are laid out round it
		var parked: bool = mu.committed_until(_now()) > _now() and not mu.moving_within(_now(), 0) and mu.lane < Formation.PASS_LANE
		xs.append(mu.x if parked else homes[k].x)
		ws.append(m_w[k])
		wts.append(Formation.PINNED_WEIGHT if m_pin[k] or parked else (STAY_WEIGHT if placed[k] else 1.0))
		if parked:
			homes[k] = Vector2i(homes[k].x, mu.lane)
			m_mon[k]["lane"] = mu.lane
		lanes.append(homes[k].y)
	var all: Array[int] = Formation.solve_lanes(xs, ws, wts, lanes, _pack_lo, hi)
	for k: int in m_units.size():
		m_units[k].home_x = all[first_m + k]
		m_units[k].home_lane = lanes[first_m + k]
	if snap:
		for m: ActorMotion in _units():
			m.place(m.home_x, m.home_lane)
			m.pace = 0
			_put(m)
	_wake()


## Centre x of the first spot from `from` (box left edge) where a box `w` wide (plus
## MONSTER_GAP of air) clears every box (xs / ws) on the lane, within `hi`.
func _first_gap(from: int, hi: int, w: int, xs: Array, ws: Array) -> int:
	var left: int = from
	var moved: bool = true
	while moved and left + w <= hi:
		moved = false
		for i: int in xs.size():
			var ox: int = xs[i]
			var ow: int = ws[i]
			var ol: int = Formation.left_of(ox, ow)
			if left < ol + ow + Formation.MONSTER_GAP and ol < left + w + Formation.MONSTER_GAP:
				left = ol + ow + Formation.MONSTER_GAP
				moved = true
	return Formation.center_from_left(mini(left, hi - w), w)


## Whether one more monster box `w` wide fits in the pack area beside the others (on the
## two resting lanes; a burrowed monster keeps its room: it comes back up).
func _room_for(w: int) -> bool:
	var widths: Array[int] = []
	for mon: Dictionary in _monsters:
		var m: ActorMotion = mon["motion"]
		widths.append(m.w)
	widths.append(w)
	return Formation.fits_lanes(widths, _pack_lo, _hi_t())


## Despawns the oldest monster that is not the MVP of the fight; false when none.
func _evict_one() -> bool:
	for i: int in _monsters.size():
		if Js.s(_monsters[i], "id") != _mvp_id:
			_despawn(i, false)
			return true
	return false


## The script-unique key of an event's monster ("" without a uid): uids restart in every
## script, so the key holds the script's start on the local clock.
func _uid_key(ev: Dictionary) -> String:
	if not ev.has("uid"):
		return ""
	var start: int = Js.i(ev, "at", Js.i(ev, "tMs")) - Js.i(ev, "tMs")
	return "%d:%d" % [start, Js.i(ev, "uid")]


## Index of the event's monster: by uid key, else the first with its monsterId; -1.
func _find_mon(ev: Dictionary, fallback_id: String = "") -> int:
	var key: String = _uid_key(ev)
	if not key.is_empty():
		for i: int in _monsters.size():
			if Js.s(_monsters[i], "key") == key:
				return i
	var mid: String = Js.s(ev, "monsterId", fallback_id)
	if mid.is_empty():
		return -1
	if key.is_empty():
		return _find(mid)
	# a uid not on the field matches only a monster that came without one (or the MVP)
	for i: int in _monsters.size():
		var mon: Dictionary = _monsters[i]
		if Js.s(mon, "id") == mid and (Js.s(mon, "key").is_empty() or mid == _mvp_id):
			return i
	return -1


func _find(monster_id: String) -> int:
	for i: int in _monsters.size():
		if Js.s(_monsters[i], "id") == monster_id:
			return i
	return -1


## A monster walks in (its own arc from just right of its home, its own start offset), or
## with `from` (a summoner's spot) fans out from there; `instant` without `from` appears at
## its home. Returns {} when even an emptied lane has no room for it (never overlaps).
func _spawn(monster_id: String, key: String = "", instant: bool = false, from: Vector2i = Vector2i(-1, -1)) -> Dictionary:
	var sprite_id: String = "monster/%s" % monster_id
	var w: int = Formation.box_w(art.body_width(sprite_id))
	if not key.is_empty():
		# a script's uid seen again (a monster left over from an earlier window)
		for i: int in range(_monsters.size() - 1, -1, -1):
			if Js.s(_monsters[i], "key") == key:
				_despawn(i, false)
	while not _room_for(w) and _evict_one():
		pass
	if not _room_for(w):
		return {}
	var now: int = _now()
	var node: AnimatedSprite2D = _make_actor(sprite_id, FpsGovernor.IDLE_ANIM_FPS)
	_actors.add_child(node)
	var mkey: String = key if not key.is_empty() else "%s#%d#%d" % [monster_id, now, _monsters.size()]
	var m: ActorMotion = _new_motion(mkey, node, art.body_width(sprite_id))
	var rec: Dictionary = data.record("monsters", monster_id) if data != null else {}
	var tier: String = Js.s(rec, "tier")
	m.pinned = tier == "mvp" or tier == "boss" or art.body_width(sprite_id) > WIDE_BODY
	m.lunge = 1 if m.pinned else Formation.LUNGE
	m.face = -1
	m.face_home = -1
	m.speed = Js.f(SHAPE_SPEED, Js.s(rec, "shape"), 44.0) * _speed_mul(mkey)
	var mon: Dictionary = {"id": monster_id, "key": key, "node": node, "motion": m, "born": now}
	_monsters.append(mon)
	_units_dirty = true
	_relayout(false)
	if monster_id == _mvp_id and _boss_bar != null and _boss_bar.visible:
		_show_boss_bar(_boss_pct)
	if from.x >= 0:
		# out of the summoner on the passing lane, then each on its own arc to its home
		m.place(from.x, Formation.PASS_LANE)
		var t0s: int = now + m.delay_ms
		m.add(t0s, t0s + m.walk_ms(m.home_x - from.x, 300, 900), m.home_x, m.home_lane, _curve(mkey) - 2, true, ActorMotion.State.RETURN)
	elif instant or (m.pinned and _free_at(m.home_x, m.w, m.home_lane, [m], false)):
		m.place(m.home_x, m.home_lane)
		if not instant:
			node.modulate = Color(1, 1, 1, 0)
			_soft_tween().tween_property(node, "modulate:a", 1.0, 0.3)
	else:
		# from ENTRY_DX past its home on the right, on its home lane (homes on a lane never
		# overlap, so neither do starts), further right if someone stands there; its own
		# arc, speed and start offset
		var start_x: int = m.home_x + ENTRY_DX
		for step: int in 24:
			if _clear_now(start_x, m.w, m.home_lane, m):
				break
			start_x += 4
		m.place(start_x, m.home_lane)
		var t0: int = now + m.delay_ms
		m.add(t0, t0 + m.walk_ms(start_x - m.home_x, 300, 900), m.home_x, m.home_lane, _curve(mkey), false, ActorMotion.State.RETURN)
		node.modulate = Color(1, 1, 1, 0)
		_soft_tween().tween_property(node, "modulate:a", 1.0, 0.3)
	_put(m)
	_wake()
	return mon


## The curve of a unit's walks (texels of y lift at the middle, -2..2 from its hash).
static func _curve(key: String) -> int:
	return ((Formation.hash32(key) >> 17) % 5) - 2


func _kill(ev: Dictionary, planned: bool) -> void:
	var idx: int = _find_mon(ev)
	if idx < 0:
		var mid: String = Js.s(ev, "monsterId")
		if mid.is_empty() or _spawn(mid, _uid_key(ev), true).is_empty():
			return
		idx = _monsters.size() - 1
	var mon: Dictionary = _monsters[idx]
	var node: AnimatedSprite2D = mon["node"]
	var monster_id: String = Js.s(mon, "id")
	if not planned:
		# not seen ahead (a late or hand-made event): the killer swings now, in place
		var who: int = Js.i(ev, "member", _swing % maxi(1, _party.size()))
		_swing += 1
		var attacker: ActorMotion = _member_motion(who)
		if attacker != null:
			var now: int = _now()
			attacker.mark(now, "attack")
			attacker.mark(now + _anim_ms(attacker.node, "attack"), "idle")
			_wake()
	var hit_pos: Vector2 = node.position + Vector2(0, -art.frame_size("monster/%s" % monster_id).y * px * 0.5)
	if not planned:
		_spark(hit_pos)
	var level: int = Js.i(data.record("monsters", monster_id), "level", 1) if data != null else 1
	# decorative number only: the kill itself was decided by the server
	var shown: int = maxi(1, level) * randi_range(9, 15)
	_float_text(hit_pos + Vector2(randf_range(-6, 6), -8), str(shown), Color.WHITE, 12)
	_play_once(node, "hurt")
	_last_death_pos[monster_id] = node.position
	var key: String = Js.s(mon, "key")
	if not key.is_empty():
		_last_death_pos[key] = node.position
	_turret_shots(hit_pos)
	_despawn(idx, true)


func _despawn(idx: int, killed: bool) -> void:
	var mon: Dictionary = _monsters[idx]
	_monsters.remove_at(idx)
	_units_dirty = true
	var node: AnimatedSprite2D = mon["node"]
	var mm: ActorMotion = mon["motion"]
	_release_dive(mon)
	var tw: Tween = _soft_tween()
	if killed:
		_prespawn_due = true
		# hurt flash, then a squash into the ground while it fades (decoration only); the
		# body stays in everyone's way until it is gone, then the pack closes up
		mm.cut_at(_now())
		_corpses.append({"motion": mm, "until": _now() + 450})
		tw.tween_interval(0.12)
		tw.tween_property(node, "scale", Vector2(px * 1.25, px * 0.55), 0.3).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_IN)
		tw.parallel().tween_property(node, "modulate", Color(1, 0.55, 0.5, 0), 0.3)
	else:
		tw.tween_property(node, "modulate:a", 0.0, 0.4)
	tw.tween_callback(node.queue_free)
	_relayout(false)


## A charger leaves (killed, despawned, peeled): its back-row target may walk home.
func _release_dive(mon: Dictionary) -> void:
	if not mon.has("dive"):
		return
	var tm: ActorMotion = _member_motion(Js.i(mon, "dive"))
	mon.erase("dive")
	if tm != null:
		var now: int = _now()
		tm.locked_until = now
		tm.cut_at(tm.committed_until(now))
		_wake()


func _member(i: int) -> AnimatedSprite2D:
	if i < 0 or i >= _party.size():
		return null
	return _party[i]


func _member_motion(i: int) -> ActorMotion:
	if i < 0 or i >= _party_motion.size():
		return null
	return _party_motion[i]


## Idle loops do not run on their own: every actor's idle frame is set from one shared
## clock (FpsGovernor.idle_tick, in _process), so an idle strip redraws exactly once per
## tick, on the same frame as the HUD's countdown and the guide pulse, however many actors
## stand on it and whenever they arrived.
func _play_idle(s: AnimatedSprite2D) -> void:
	if not is_instance_valid(s):
		return
	s.play("idle")
	s.speed_scale = 0.0
	_step_idle(s, FpsGovernor.idle_tick(_now()))


## A one-shot animation (attack, hurt, down) plays at its own speed.
func _play_once(s: AnimatedSprite2D, anim: String) -> void:
	if not is_instance_valid(s) or not s.sprite_frames.has_animation(anim):
		return
	s.speed_scale = 1.0
	s.play(anim)


func _step_idle(s: AnimatedSprite2D, tick: int) -> void:
	if s.animation != &"idle":
		return
	var n: int = s.sprite_frames.get_frame_count("idle")
	if n > 1:
		s.frame = tick % n


func _step_idle_all(tick: int) -> void:
	for n: AnimatedSprite2D in actor_nodes():
		_step_idle(n, tick)


## Spec 2: a resting monster steps ±1 texel around its home on the idle clock (its own
## phase from its hash), only where that keeps clear of its neighbours. Costs no extra
## redraw: the idle frames change on the same tick.
func _pace(tick: int) -> void:
	for mon: Dictionary in _monsters:
		var m: ActorMotion = mon["motion"]
		if m.pinned or m.hidden or m.busy() or m.x != m.home_x:
			continue
		var phase: int = (tick + (Formation.hash32(m.key) >> 7)) % 12
		var want: int = PACE_STEPS[phase]
		if want == m.pace:
			continue
		# (stepping back to the home spot is checked too: a neighbour may have paced into it)
		if not _free_at(m.x + want, m.w, m.lane, [m], false):
			continue
		m.pace = want
		_put(m)


## Milliseconds from the start of `anim` to its strike frame / its end.
func _strike_ms(s: AnimatedSprite2D) -> int:
	if s == null or not s.sprite_frames.has_animation("attack"):
		return 0
	var n: int = s.sprite_frames.get_frame_count("attack")
	return roundi(mini(STRIKE_FRAME, n - 1) * 1000.0 / maxf(1.0, s.sprite_frames.get_animation_speed("attack")))


func _anim_ms(s: AnimatedSprite2D, anim: String) -> int:
	if s == null or not s.sprite_frames.has_animation(anim):
		return 0
	return roundi(s.sprite_frames.get_frame_count(anim) * 1000.0 / maxf(1.0, s.sprite_frames.get_animation_speed(anim)))


# ------------------------------------------------------------------ motion

## Starts the motion step (something will move).
func _wake() -> void:
	if not _moving:
		_moving = true
		_next_step_ms = 0
		_last_step_ms = 0


## Whether anything moves now or within BURST_AHEAD_MS (FpsGovernor: BURST while true; a
## unit holding still, a cue planned further ahead, a one-shot animation (it plays at its
## own speed) or decoration (numbers, sparks: sampled on frames drawn anyway) costs no
## BURST frames).
func is_moving() -> bool:
	if not _moving:
		return false
	var now: int = _now()
	for sh: Dictionary in _shots:
		if Js.i(sh, "t0") - now < BURST_AHEAD_MS:
			return true
	for m: ActorMotion in _units():
		if m.moving_within(now, BURST_AHEAD_MS):
			return true
		if not m.has_plan() and not m.hidden and now >= m.locked_until and (m.x != m.home_x or m.lane != m.home_lane):
			return true
	return false


## One fixed motion step at `now` (12 Hz while anything moves; tests call it directly):
## samples every plan, starts due animations, sends idle units home, flies shots, runs
## due decoration, and stops itself when everything rests.
func step_motion(now: int) -> void:
	# (the time since the last step: at the calm frame rate a step can be two apart, and a
	# walker giving way must go back to where it last stood)
	var dt: int = clampi(now - _last_step_ms, STEP_MS, 4 * STEP_MS) if _last_step_ms > 0 else STEP_MS
	_last_step_ms = now
	_next_step_ms = now + STEP_MS
	var any: bool = false
	var moved: Array[ActorMotion] = []
	var moved_from: Array[Vector3i] = []
	for i: int in range(_corpses.size() - 1, -1, -1):
		if now >= Js.i(_corpses[i], "until"):
			_corpses.remove_at(i)
			_relayout(false)
	any = not _corpses.is_empty()
	for m: ActorMotion in _units():
		var was: Vector3i = Vector3i(m.x, m.y, m.lane)
		var was_walking: bool = m.state == ActorMotion.State.RETURN
		var changed: bool = m.advance(now) or m.lane != was.z
		if was_walking and m.state == ActorMotion.State.REST and (changed or m.lane != was.z) and _blocked(m, true):
			# it arrived inside someone (still standing there): back to its last step, and
			# it waits like any walker
			m.undo_arrival(now, Vector3i(was.x, was.y, was.z), dt)
			m.advance(now)
			changed = m.x != was.x or m.y != was.y or m.lane != was.z
		if (changed or m.lane != was.z) and m.state == ActorMotion.State.MOVE and _blocked(m, m.lane != was.z) and m.reroute_behind(now, now - dt):
			# a timed approach about to step into someone goes round behind instead (it keeps
			# its arrival time, so the blow still lands on its cue)
			m.advance(now)
			changed = m.x != was.x or m.y != was.y or m.lane != was.z
		if (changed or m.lane != was.z) and m.state == ActorMotion.State.RETURN and _blocked(m, m.lane != was.z):
			# spec 1 / 2: a walker never steps into someone: it waits a step, and when it has
			# waited long enough it goes round behind the line (the passing lane)
			var dest: Vector2i = m.end_pos()
			if not m.give_way(now, dt):
				if _clear_now(dest.x, m.w, dest.y, m):
					m.cut_at(now)
					m.add(now, now + m.walk_ms(dest.x - m.x, 150, 900), dest.x, dest.y, -3, true, ActorMotion.State.RETURN)
					m.waited_ms = 0
					m.wait_budget_ms = 0
				else:
					# its spot is still taken by someone standing there: keep waiting (the
					# holder is on its way, or the next layout moves one of them)
					m.waited_ms = 0
					m.wait_budget_ms = ActorMotion.WAIT_BUDGET_MS
					m.give_way(now, dt)
			m.advance(now)
			changed = m.x != was.x or m.y != was.y or m.lane != was.z
		for anim: String in m.pop_marks(now):
			_apply_anim(m, anim, now)
		if m.state == ActorMotion.State.HOLD and m.committed_until(now) <= now and not _free_at(m.x, m.w, m.lane, [m]):
			# an engaged unit standing where someone is heading gives the spot up
			m.cut_at(now)
		if not m.has_plan() and not m.hidden and now >= m.locked_until and (m.x != m.home_x or m.lane != m.home_lane):
			var next: int = _next_blow_ms(m, now)
			if next - now <= ENGAGE_MS and _free_at(m.x, m.w, m.lane, [m]):
				m.hold(now, maxi(next, now + STEP_MS))
			else:
				_plan_home(m, now)
				changed = true
				m.advance(now)
		if changed:
			m.pace = 0
			_put(m)
			moved.append(m)
			moved_from.append(was)
		any = any or m.busy() or now < m.locked_until
	# the last word: a unit that stepped into someone this step (other than a strike, which
	# keeps its beat and ends edge to edge) goes back to where it stood and waits a step
	for k: int in moved.size():
		var mv: ActorMotion = moved[k]
		var back: Vector3i = moved_from[k]
		# (only a step that made an overlap: one already inside someone may walk out)
		if not _overlapping(mv) or not _clear_now(back.x + mv.pace, mv.w, back.z, mv):
			continue
		if mv.state == ActorMotion.State.LUNGE:
			# a strike keeps its beat but stops short where it stood (two lunging at each
			# other meet edge to edge, not inside each other)
			mv.x = back.x
			mv.y = back.y
			mv.lane = back.z
			_put(mv)
			continue
		if mv.has_plan():
			mv.waited_ms = 0
			mv.give_way(now, dt)
		else:
			mv.undo_arrival(now, back, dt)
		mv.advance(now)
		if _overlapping(mv):
			continue
		_put(mv)
	_revert_new_overlaps(moved, moved_from)
	for i: int in range(_shots.size() - 1, -1, -1):
		var sh: Dictionary = _shots[i]
		var node: Sprite2D = sh["node"]
		var t0: int = Js.i(sh, "t0")
		var t1: int = Js.i(sh, "t1")
		if now >= t1 or not is_instance_valid(node):
			if is_instance_valid(node):
				node.queue_free()
			_shots.remove_at(i)
			continue
		if now < t0:
			continue
		var from: Vector2 = sh["from"]
		var to: Vector2 = sh["to"]
		var u: float = float(now - t0) / float(maxi(1, t1 - t0))
		node.visible = true
		node.position = (from.lerp(to, u) / px).round() * px
	any = any or not _shots.is_empty()
	for i: int in range(_fx_at.size() - 1, -1, -1):
		var fx: Dictionary = _fx_at[i]
		if Js.i(fx, "at") <= now:
			_fx_at.remove_at(i)
			var c: Callable = fx["call"]
			if c.is_valid():
				c.call()
	any = any or not _fx_at.is_empty()
	_step_decor(now)
	_moving = any


## Brings the next queued spawns (within PRESPAWN_MS) onto the field ahead of their cue,
## up to ON_STAGE monsters: they walk in on their own and wait in the pack, so farming
## shows a pack rather than one monster at a time. Presentation only: each still dies at
## its own kill cue, and the field only shows what the script will spawn. Runs on the idle
## tick right after a kill (their walk-in shares the frames the death and the close-up draw
## anyway) or on an empty field; nothing during an MVP fight.
func _prespawn(now: int) -> void:
	if not _mvp_id.is_empty() or is_playing_mvp():
		return
	if not _prespawn_due and not _monsters.is_empty():
		return
	_prespawn_due = false
	var n: int = 0
	var early: int = 0
	for mon: Dictionary in _monsters:
		var m: ActorMotion = mon["motion"]
		if not m.hidden:
			n += 1
			if now < Js.i(mon, "cue_at"):
				early += 1
	if n >= ON_STAGE or early >= PRESPAWN_EXTRA:
		return
	for ev: Dictionary in queue.pending_events():
		var at: int = Js.i(ev, "at")
		if at - now > PRESPAWN_MS or n >= ON_STAGE or early >= PRESPAWN_EXTRA:
			break
		if Js.s(ev, "kind") != "spawn" or ev.has("_spawned") or not ev.has("uid"):
			continue
		var mid: String = Js.s(ev, "monsterId")
		if mid.is_empty() or not art.has("monster/" + mid):
			continue
		ev["_spawned"] = true
		if _find_mon(ev) >= 0:
			continue
		if not _room_for(Formation.box_w(art.body_width("monster/" + mid))):
			break
		var mon: Dictionary = _spawn(mid, _uid_key(ev))
		if mon.is_empty():
			break
		mon["life"] = STALE_MS + maxi(0, at - now)
		mon["cue_at"] = at
		n += 1
		early += 1


## When unit `m` next strikes in melee (a queued hit / kill it deals: a melee member's own,
## a monster's incoming), or ScriptQueue.NEVER_MS. Only the next ENGAGE_MS of the queue is read.
func _next_blow_ms(m: ActorMotion, now: int) -> int:
	var member: int = _party_motion.find(m)
	if member >= 0 and _style_of(member) != "melee":
		return ScriptQueue.NEVER_MS
	if member < 0 and not _near_party(m):
		# (a monster stays out only within reach of the party: one waiting out of place in
		# the pack would stand in everyone's way)
		return ScriptQueue.NEVER_MS
	for ev: Dictionary in queue.pending_events():
		var at: int = Js.i(ev, "at")
		if at - now > ENGAGE_MS:
			break
		var kind: String = Js.s(ev, "kind")
		if kind != "hit" and kind != "kill":
			continue
		var incoming: bool = Js.b(ev, "incoming")
		if member >= 0:
			if not incoming and Js.i(ev, "member", -1) == member:
				return at
		elif incoming and kind == "hit" and _uid_key(ev) == m.key:
			return at
	return ScriptQueue.NEVER_MS


## A tween for decoration that may run at the calm rate (see _soft_tweens).
func _soft_tween() -> Tween:
	if _soft_tweens.size() > 32:
		_soft_tweens = _soft_tweens.filter(func(x: Tween) -> bool: return x.is_valid())
	var t: Tween = create_tween()
	_soft_tweens.append(t)
	return t


## Whether any of the running tweens `running` (SceneTree.get_processed_tweens) is not a
## soft decoration fade: FpsGovernor BURST.
func has_hard_tween(running: Array[Tween]) -> bool:
	if running.size() > _soft_tweens.size():
		return true
	for i: int in range(_soft_tweens.size() - 1, -1, -1):
		if not _soft_tweens[i].is_valid():
			_soft_tweens.remove_at(i)
	for t: Tween in running:
		if not _soft_tweens.has(t):
			return true
	return false


## Whether unit `m` stands within MONSTER_REACH of a party member's box.
func _near_party(m: ActorMotion) -> bool:
	for pm: ActorMotion in _party_motion:
		if absi(Formation.gap(m.x, m.w, pm.x, pm.w)) <= MONSTER_REACH / 4:
			return true
	return false


## Samples the short-lived decoration at `now` (whole texels; frees what has run out).
func _step_decor(now: int) -> void:
	for i: int in range(_decor.size() - 1, -1, -1):
		var d: Dictionary = _decor[i]
		var node: CanvasItem = d["node"]
		var u: float = float(now - Js.i(d, "born")) / float(maxi(1, Js.i(d, "life")))
		if u >= 1.0 or not is_instance_valid(node):
			if is_instance_valid(node):
				node.queue_free()
			_decor.remove_at(i)
			continue
		var y: float = Js.f(d, "y0") - roundf(Js.f(d, "rise") * u) * px
		var fade: float = Js.f(d, "fade")
		var a: float = 1.0 if u < fade else snappedf(1.0 - (u - fade) / (1.0 - fade), 0.25)
		var n2: Node2D = node as Node2D
		if n2 != null and n2.position.y != y:
			n2.position.y = y
		var c: Control = node as Control
		if c != null and c.position.y != y:
			c.position.y = y
		if node.modulate.a != a:
			node.modulate.a = a


## Adds decoration `node` (already placed at its start, y0) living `life_ms`: it rises
## `rise` texels and fades out after `fade` of its life.
func _add_decor(node: CanvasItem, y0: float, life_ms: int, rise: float, fade: float) -> void:
	_decor.append({"node": node, "born": _now(), "life": life_ms, "y0": y0, "rise": rise, "fade": fade})


## Whether unit `m` overlaps anyone where they stand now.
func _overlapping(m: ActorMotion) -> bool:
	return not m.hidden and not _clear_now(m.cx(), m.w, m.lane, m)


## Whether a box (x, w) on `lane_i` is clear of where every other unit stands now (no
## bounds: an entry may start past the strip's edge).
func _clear_now(x: int, w: int, lane_i: int, me: ActorMotion) -> bool:
	for u: ActorMotion in _units():
		if u != me and not u.hidden and Formation.conflicts(x, w, lane_i, u.cx(), u.w, u.lane):
			return false
	return true


## Backstop of a step: units that moved this step (`moved`, from `moved_from`) and now
## stand inside someone they were clear of before the step go back where they stood, for
## this frame (their plans stand; two that stepped into each other both go back, which
## one alone could not). Repeats until nothing changes: at worst the step is undone.
func _revert_new_overlaps(moved: Array[ActorMotion], moved_from: Array[Vector3i]) -> void:
	var before: Dictionary = {}
	for k: int in moved.size():
		before[moved[k]] = moved_from[k]
	var again: bool = not moved.is_empty()
	while again:
		again = false
		for k: int in moved.size():
			var mv: ActorMotion = moved[k]
			var back: Vector3i = moved_from[k]
			if mv.hidden or (mv.x == back.x and mv.y == back.y and mv.lane == back.z):
				continue
			if not _overlapping(mv) or not _clear_before(mv, back, before):
				continue
			mv.x = back.x
			mv.y = back.y
			mv.lane = back.z
			_put(mv)
			again = true


## Whether unit `m` at `back` was clear of everyone where they stood before this step
## (`before`: start positions of the units that moved).
func _clear_before(m: ActorMotion, back: Vector3i, before: Dictionary) -> bool:
	for u: ActorMotion in _units():
		if u == m or u.hidden:
			continue
		var p: Vector3i = before[u] if before.has(u) else Vector3i(u.x, u.y, u.lane)
		if Formation.conflicts(back.x + m.pace, m.w, back.z, p.x + u.pace, u.w, p.z):
			return false
	return true


## Whether a box (x, w) on `lane_i` stays clear of every other unit's planned position
## (sampled every 40 ms) from `t0` to `t1`: a strike planned against a target that will
## itself lunge back.
func _clear_over(x: int, w: int, lane_i: int, me: ActorMotion, t0: int, t1: int) -> bool:
	for u: ActorMotion in _units():
		if u == me or u.hidden or not u.has_plan():
			continue
		var t: int = t0
		while true:
			var p: Vector3i = u.pos_at(mini(t, t1))
			if Formation.conflicts(x, w, lane_i, p.x, u.w, p.z):
				return false
			if t >= t1:
				break
			t += 40
	return true


## Whether unit `m` stands inside another unit right now (a fading body is walked over:
## nobody plans to stand on one, see _free_at).
func _blocked(m: ActorMotion, entered_lane: bool = false) -> bool:
	for u: ActorMotion in _units():
		if u == m or u.hidden:
			continue
		if Formation.conflicts(m.x, m.w, m.lane, u.cx(), u.w, u.lane):
			# only the one walking into the other gives way (not both): the one heading at
			# it, or the one that just stepped onto its lane
			var toward: bool = entered_lane or (u.x - m.x) * (m.end_pos().x - m.x) > 0 or u.x == m.x
			if toward:
				return true
	return false


## Draws a unit at its sampled texel position (whole texels: px multiples).
func _put(m: ActorMotion) -> void:
	if not is_instance_valid(m.node):
		return
	var p: Vector2 = Vector2((m.x + m.pace) * px, (_ground_t() + m.y) * px)
	if m.node.position != p:
		m.node.position = p
	var flip: bool = m.face != m.face_home
	if m.node.flip_h != flip:
		m.node.flip_h = flip


func _apply_anim(m: ActorMotion, anim: String, now: int) -> void:
	var node: AnimatedSprite2D = m.node
	if not is_instance_valid(node):
		return
	if anim == "idle":
		if node.animation == &"down" and now < m.locked_until:
			return
		_play_idle(node)
	elif node.animation == &"down" and now < m.locked_until and anim != "down":
		return
	else:
		_play_once(node, anim)


## A unit away from its home walks back on its own arc (spec 2: its own start offset and
## speed, through the passing lane when someone stands in the way).
func _plan_home(m: ActorMotion, now: int) -> void:
	var t0: int = now + m.delay_ms
	m.face = m.face_home
	var dist: int = m.home_x - m.x
	var dur: int = m.walk_ms(dist, 150, 900)
	var behind: bool = _crosses(m, m.x, m.home_x, [])
	var curve: int = _curve(m.key) - (3 if behind else 0)
	if dist == 0:
		curve = 0
		dur = 150
	m.add(t0, t0 + dur, m.home_x, m.home_lane, curve, behind, ActorMotion.State.RETURN)


## Whether a walk of `m` from x `a` to `b` sweeps through a unit on a resting lane (other
## than `ignore`): then it takes the passing lane behind them.
func _crosses(m: ActorMotion, a: int, b: int, ignore: Array[ActorMotion]) -> bool:
	if a == b:
		return false
	var lo_x: int = Formation.left_of(mini(a, b), m.w) + 1
	var hi_x: int = Formation.right_of(maxi(a, b), m.w) - 1
	for u: ActorMotion in _units():
		if u == m or u.hidden or ignore.has(u):
			continue
		var c: Vector2i = u.end_pos()
		if c.y >= Formation.PASS_LANE:
			continue
		if Formation.left_of(c.x, u.w) < hi_x and Formation.right_of(c.x, u.w) > lo_x:
			# in the way: ahead along the walk and not where it ends (its target's side)
			if (c.x - a) * (b - a) > 0 and not Formation.overlaps(c.x, u.w, b, m.w):
				return true
	return false


## Whether a box (x, w) on `lane_i` is clear of every unit's claim (the end of its plan;
## `current` uses where units stand now) and inside the lane, ignoring `ignore`.
func _free_at(x: int, w: int, lane_i: int, ignore: Array[ActorMotion], use_claims: bool = true) -> bool:
	if Formation.left_of(x, w) < _lo_t() or Formation.right_of(x, w) > _hi_t():
		return false
	for u: ActorMotion in _units():
		if u.hidden or ignore.has(u):
			continue
		var c: Vector2i = u.end_pos() if use_claims else Vector2i(u.cx(), u.lane)
		if Formation.conflicts(x, w, lane_i, c.x, u.w, c.y):
			return false
	for co: Dictionary in _corpses:
		var cm: ActorMotion = co["motion"]
		if Formation.conflicts(x, w, lane_i, cm.x, cm.w, cm.lane):
			return false
	return true


## Plans a "hit" cue landing at `t`: a melee attacker walks to contact and lunges, a
## ranged / cast attacker fires a shot that lands at `t`, a member's turret shoots
## (summonId), the target flinches. An add first seen in a hit appears beside the boss
## when the cue falls due. Returns false (retry later) when previewing a cue whose
## monster has not walked in yet.
func _plan_hit(ev: Dictionary, t: int, now: int, preview: bool) -> bool:
	var idx: int = _find_mon(ev)
	if idx < 0:
		if preview:
			return false
		var mid: String = Js.s(ev, "monsterId")
		if mid.is_empty() or not art.has("monster/" + mid):
			return true
		if _spawn(mid, _uid_key(ev), true, _summoner_spot()).is_empty():
			return true
		idx = _monsters.size() - 1
	var mon: Dictionary = _monsters[idx]
	if Js.b(mon, "burrowed"):
		return true
	var mm: ActorMotion = mon["motion"]
	var member: int = Js.i(ev, "member", -1)
	var pm: ActorMotion = _member_motion(member)
	var result: String = Js.s(ev, "result")
	var incoming: bool = Js.b(ev, "incoming")
	if not Js.s(ev, "summonId").is_empty() and not incoming:
		for sm: Dictionary in _summons:
			if Js.i(sm, "member") == member:
				var tm: ActorMotion = sm["motion"]
				_plan_shot(tm, mm, t, now, "ranged", result)
				return true
		return true
	if pm == null:
		return true
	if incoming:
		var mstyle: String = Js.s(ev, "attack", "melee")
		if mstyle == "melee":
			# a monster walks up to the front member only from close by (a long walk out and
			# back for one blow costs more redraws than it shows); others swing in place
			var near: bool = absi(mm.end_pos().x - pm.end_pos().x) <= MONSTER_REACH
			_plan_melee(mm, pm, t, now, result, Js.i(mon, "dive", -1) == member or (_front_most(pm) and near))
		else:
			_plan_shot(mm, pm, t, now, mstyle, result)
		return true
	var style: String = Js.s(ev, "attack", _style_of(member))
	if ev.has("attack"):
		_styles[member] = style
	if style == "melee":
		_plan_melee(pm, mm, t, now, result, true)
	else:
		_plan_shot(pm, mm, t, now, style, result)
	return true


## The killing blow of a "kill" cue (its `member`, else the next member in turn) planned
## like a hit at the kill's time.
func _plan_final_blow(ev: Dictionary, t: int, now: int, preview: bool) -> bool:
	var idx: int = _find_mon(ev)
	if idx < 0:
		return not preview
	var who: int = Js.i(ev, "member", -1)
	if who < 0:
		who = _swing % maxi(1, _party.size())
		_swing += 1
	var pm: ActorMotion = _member_motion(who)
	if pm == null:
		return true
	var mm: ActorMotion = _monsters[idx]["motion"]
	var style: String = _style_of(who)
	if style == "melee":
		_plan_melee(pm, mm, t, now, "kill", true)
	else:
		_plan_shot(pm, mm, t, now, style, "kill")
	return true


## Whether member motion `pm` is the party unit nearest the monsters (nobody of the party
## between it and the pack): a monster may walk up to it.
func _front_most(pm: ActorMotion) -> bool:
	var px_end: int = pm.end_pos().x
	for u: ActorMotion in _party_motion:
		if u != pm and u.end_pos().x > px_end:
			return false
	for sm: Dictionary in _summons:
		var m: ActorMotion = sm["motion"]
		if m.end_pos().x > px_end:
			return false
	return true


## Spec 3.1 / 3.5: attacker `a` strikes target `b` at `t`. It walks (its own speed, curve
## and start offset; through the passing lane if someone stands between) to a free spot
## LUNGE + CONTACT_GAP from the target's box, on the target's lane or a neighbouring one,
## then lunges so the strike frame and edge-to-edge contact (CONTACT_GAP) land at `t`,
## recoils and stays engaged HOLD_MS. A unit that cannot or may not reach (a wide boss,
## a monster with party members in between) swings where it stands.
func _plan_melee(a: ActorMotion, b: ActorMotion, t: int, now: int, result: String, may_walk: bool) -> void:
	var t_from: int = a.committed_until(now)
	# a walk home under way finishes first when it ends in time for the blow
	var walked: int = a.walk_end(now)
	if walked <= t - LUNGE_MS - PAUSE_MS:
		t_from = maxi(t_from, walked)
	a.cut_at(t_from)
	var from: Vector2i = a.end_pos()
	var tp: Vector3i = b.pos_at(t)
	var side: int = -1 if from.x < tp.x or (from.x == tp.x and _party_motion.has(a)) else 1
	a.face = -side
	_put(a)
	var spot: Vector3i = Vector3i(from.x, from.y, 0)
	var hit_x: int = from.x
	if not a.pinned and may_walk:
		spot = _contact_spot(a, b, tp, side)
		hit_x = spot.x + (-side) * a.lunge if spot.z == 1 else spot.x
	else:
		hit_x = from.x - side * a.lunge
		var me: Array[ActorMotion] = [a, b]
		if not _free_at(hit_x, a.w, from.y, me):
			hit_x = from.x
	var lunge_t0: int = t - LUNGE_MS
	# both sides may lunge at each other: the strike stops short of wherever anyone else
	# will stand (their own lunge included) while it is out
	var rest_x: int = spot.x if spot.z == 1 else from.x
	while hit_x != rest_x and not _clear_over(hit_x, a.w, spot.y, a, lunge_t0, t + RECOIL_MS):
		hit_x += signi(rest_x - hit_x)
	var dist: int = spot.x - from.x
	if dist != 0 or spot.y != from.y:
		var wm: int = a.walk_ms(dist, 150, 1400)
		var arrive: int = lunge_t0 - PAUSE_MS
		var start: int = arrive - wm - a.delay_ms
		if start < t_from:
			start = t_from
			arrive = clampi(start + wm, start + 1, maxi(start + 1, lunge_t0))
		var behind: bool = _crosses(a, from.x, spot.x, [b])
		a.add(start, arrive, spot.x, spot.y, _curve(a.key) - (3 if behind else 0), behind, ActorMotion.State.MOVE)
	a.add(maxi(lunge_t0, a.end_ms(t_from)), t, hit_x, spot.y, 0, false, ActorMotion.State.LUNGE)
	var back_x: int = hit_x + side * mini(2, absi(hit_x - spot.x))
	if back_x != hit_x and (not _free_at(back_x, a.w, spot.y, [a]) or not _clear_over(back_x, a.w, spot.y, a, t, t + RECOIL_MS + HOLD_MS)):
		back_x = hit_x
	a.add(t, t + RECOIL_MS, back_x, spot.y, 0, false, ActorMotion.State.RECOIL)
	a.hold(t + RECOIL_MS, t + RECOIL_MS + HOLD_MS)
	var strike: int = _strike_ms(a.node)
	a.mark(t - strike, "attack")
	a.mark(t - strike + _anim_ms(a.node, "attack"), "idle")
	_land(b, t, side, result)
	if _party_motion.has(a) and may_walk and spot.z == 1:
		_flank(a, Vector2i(spot.x, spot.y), b, t, now)
	_wake()


## Spec 1 "monsters flank": when a member engages monster `b` at `spot`, one waiting
## monster of the pack on the other resting lane closes in beside the member (edge to
## edge, facing it) by `t` and keeps that spot as its place in the pack (once per engaged
## monster, one flanker at a time): the member is in
## melee with two at once, side by side in depth. Decoration only (no blow is shown).
func _flank(a: ActorMotion, spot: Vector2i, b: ActorMotion, t: int, now: int) -> void:
	var other: int = 1 - spot.y
	# (once per engaged monster, and one flanker out at a time: every step is a redraw)
	var bi: int = -1
	for i: int in _monsters.size():
		if _monsters[i]["motion"] == b:
			bi = i
		elif Js.b(_monsters[i], "flanking"):
			var fm: ActorMotion = _monsters[i]["motion"]
			if fm.has_plan():
				return
	if bi < 0 or Js.b(_monsters[bi], "flanked"):
		return
	_monsters[bi]["flanked"] = true
	for mon: Dictionary in _monsters:
		var c: ActorMotion = mon["motion"]
		if c == b or c.hidden or c.pinned or c.has_plan() or c.lane != other or c.x != c.home_x:
			continue
		if absi(c.home_x - spot.x) > FLANK_REACH or Js.i(mon, "dive", -1) >= 0:
			continue
		var side: int = 1 if c.x >= spot.x else -1
		var fx: int = Formation.contact_x(spot.x, a.w, c.w, side, Formation.CONTACT_GAP + 1)
		if not _free_at(fx, c.w, other, [c]):
			return
		var arrive: int = maxi(now + 200, t - PAUSE_MS)
		var start: int = maxi(now, arrive - c.walk_ms(fx - c.x, 150, 900) - c.delay_ms)
		c.face = -side
		c.add(start, arrive, fx, other, 0, false, ActorMotion.State.MOVE)
		# the flank is its new spot in the pack (no walk back: every step is a redraw)
		c.home_x = fx
		c.home_lane = other
		mon["lane"] = other
		mon["flanking"] = true
		return


## Where melee attacker `a` waits before its lunge at target `b` (at `tp` when the hit
## lands), as Vector3i(x, lane, reached): the first free spot LUNGE + CONTACT_GAP from the
## target's box on its lane or the other resting lane; else the nearest free spot further
## back on the same side (reached = 0: it swings short; spec 3.1 "the next one waits
## beside": nobody stands inside anybody, so a wide boss is met by one melee at a time).
func _contact_spot(a: ActorMotion, b: ActorMotion, tp: Vector3i, side: int) -> Vector3i:
	var first: int = tp.z if tp.z < Formation.PASS_LANE else 0
	var lanes: Array[int] = [first, 1 - first]
	var ignore: Array[ActorMotion] = [a, b]
	for l: int in lanes:
		var pre: int = Formation.contact_x(tp.x, b.w, a.w, side, Formation.CONTACT_GAP + a.lunge)
		var hit: int = Formation.contact_x(tp.x, b.w, a.w, side, Formation.CONTACT_GAP)
		if _free_at(pre, a.w, l, ignore) and _free_at(hit, a.w, l, ignore):
			return Vector3i(pre, l, 1)
	var base: int = Formation.contact_x(tp.x, b.w, a.w, side, Formation.CONTACT_GAP + a.lunge)
	for step: int in range(1, 24):
		for l: int in [first, 1 - first]:
			var x: int = base + side * step * 2
			if _free_at(x, a.w, l, ignore):
				return Vector3i(x, l, 0)
	var home: Vector2i = a.end_pos()
	return Vector3i(home.x, home.y, 0)


## Spec 3.2: a ranged / cast attacker stays put, its strike frame plays as the shot leaves
## and the shot lands on the target's middle at `t`.
func _plan_shot(a: ActorMotion, b: ActorMotion, t: int, now: int, style: String, result: String) -> void:
	var ap: Vector3i = a.pos_at(t)
	var bp: Vector3i = b.pos_at(t)
	var side: int = 1 if bp.x >= ap.x else -1
	var flight: int = clampi(roundi(absi(bp.x - ap.x) * 1000.0 / SHOT_SPEED), SHOT_MIN_MS, SHOT_MAX_MS)
	var release: int = maxi(now, t - flight)
	var strike: int = _strike_ms(a.node)
	a.mark(maxi(now, release - strike), "attack")
	a.mark(maxi(now, release - strike) + _anim_ms(a.node, "attack"), "idle")
	var ah: float = _height(a) * 0.55
	var bh: float = _height(b) * 0.5
	var from: Vector2 = Vector2((ap.x + side * (a.w >> 1)) * px, (_ground_t() + ap.y - ah) * px)
	var to: Vector2 = Vector2((bp.x - side * (b.w >> 2)) * px, (_ground_t() + bp.y - bh) * px)
	if art.has("icon/fx_bolt"):
		var s: Sprite2D = Sprite2D.new()
		s.texture = art.texture("icon/fx_bolt")
		s.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
		s.scale = Vector2(px * 0.5, px * 0.5)
		s.flip_h = side < 0
		if style == "cast":
			s.modulate = Color("c8a8ff")
		s.position = from.round()
		s.visible = false
		add_child(s)
		_shots.append({"node": s, "from": from, "to": to, "t0": release, "t1": maxi(release + 1, t)})
	_land(b, t, side, result)
	_wake()


## Frame height of a unit's sprite (texels).
func _height(m: ActorMotion) -> float:
	if not is_instance_valid(m.node):
		return 16.0
	var tex: Texture2D = m.node.sprite_frames.get_frame_texture(&"idle", 0) if m.node.sprite_frames.has_animation(&"idle") else null
	return float(tex.get_height()) if tex != null else 16.0


## The target of a strike at `t` (attacker on `side` of it): "MISS" on a miss; otherwise
## its hurt frame, a 1-texel flinch away when it stands free, a spark and on a crit a
## number (spec 3.3).
func _land(b: ActorMotion, t: int, side: int, result: String) -> void:
	if result == "miss":
		_fx_at.append({"at": t, "call": _float_at.bind(b, "MISS", Color("c8d0e0"), 10)})
		return
	b.mark(t, "hurt")
	b.mark(t + maxi(120, _anim_ms(b.node, "hurt")), "idle")
	var p: Vector3i = b.pos_at(t)
	# (the 1-texel flinch only on crits and killing blows: every step is a redraw)
	if (result == "crit" or result == "kill") and not b.pinned and b.end_ms(t) <= t and _free_at(p.x - side, b.w, p.z, [b]):
		b.add(t, t + 100, p.x - side, p.z, 0, false, ActorMotion.State.HURT)
		b.add(t + 220, t + 340, p.x, p.z, 0, false, ActorMotion.State.HURT)
	if result == "crit" or result == "kill":
		# (a spark only on the big blows: the hurt frame shows every hit, and every spark is a
		# tween that holds the BURST frame rate)
		_fx_at.append({"at": t, "call": _spark_on.bind(b)})
	if result == "crit":
		# (a shown number only: from the unit and time, no roll)
		var shown: int = 30 + Formation.hash32("%s@%d" % [b.key, t]) % 61
		_fx_at.append({"at": t, "call": _float_at.bind(b, str(shown), Color("ffd24a"), 12)})


func _spark_on(b: ActorMotion) -> void:
	if is_instance_valid(b.node):
		_spark(b.node.position + Vector2(0, -_height(b) * px * 0.5))


func _float_at(b: ActorMotion, text: String, color: Color, size: int) -> void:
	if is_instance_valid(b.node):
		_float_text(b.node.position + Vector2(0, -_height(b) * px * 0.7), text, color, size)


## Spec 7.1: monster `uid` charges from tMs to endMs at back-row `member`: it curves round
## the front row on the passing lane (a wider arc) to a free spot beside its target, who
## steps KITE_DX away first; with `intercepted`, that front-row member steps across into
## the path and strikes, and the charger stops against it.
func _plan_charge(ev: Dictionary, t0: int, now: int, preview: bool) -> bool:
	var idx: int = _find_mon(ev)
	if idx < 0:
		return not preview
	var mon: Dictionary = _monsters[idx]
	var d: ActorMotion = mon["motion"]
	var tm: ActorMotion = _member_motion(Js.i(ev, "member", -1))
	if tm == null or d.hidden:
		return true
	var t1: int = maxi(t0 + 250, t0 + Js.i(ev, "endMs", Js.i(ev, "tMs")) - Js.i(ev, "tMs"))
	var start: int = maxi(d.committed_until(now), t0)
	d.cut_at(start)
	var f: ActorMotion = _member_motion(Js.i(ev, "intercepted", -1)) if ev.has("intercepted") else null
	if f != null:
		var ff: int = f.committed_until(now)
		f.cut_at(ff)
		var fp: Vector2i = f.end_pos()
		# the charger runs behind the front row: the member steps back across its path and
		# stops it on the near side (the room between the rows), or meets it in front when
		# that side is taken
		var step_x: int = fp.x - 2
		var step_lane: int = 1
		var fs: int = -1
		var fme: Array[ActorMotion] = [f, d]
		if not _free_at(step_x, f.w, 1, fme):
			step_lane = fp.y if fp.y < Formation.PASS_LANE else 0
			if not _free_at(step_x, f.w, step_lane, fme):
				step_x = fp.x
		var stop: Vector2i = Vector2i(Formation.contact_x(step_x, f.w, d.w, -1, Formation.CONTACT_GAP), 1)
		var me: Array[ActorMotion] = [f, d]
		if not _free_at(stop.x, d.w, 1, me):
			stop.y = 0
			if not _free_at(stop.x, d.w, 0, me):
				step_x = fp.x + 2
				fs = 1
				stop = Vector2i(Formation.contact_x(step_x, f.w, d.w, 1, Formation.CONTACT_GAP), 1)
				for l: int in [1, 0]:
					if _free_at(stop.x, d.w, l, me):
						stop.y = l
						break
		f.add(maxi(ff, t1 - 320), t1 - 90, step_x, step_lane, -1, false, ActorMotion.State.SIDESTEP)
		f.hold(t1 - 90, t1 + HOLD_MS)
		f.face = fs
		d.face = -fs
		var strike: int = _strike_ms(f.node)
		f.mark(t1 - strike, "attack")
		f.mark(t1 - strike + _anim_ms(f.node, "attack"), "idle")
		d.add(start + d.delay_ms, t1, stop.x, stop.y, -4, true, ActorMotion.State.CHARGE)
		d.hold(t1, t1 + HOLD_MS)
		_land(d, t1, -fs, "")
		_fx_at.append({"at": t1, "call": _float_at.bind(f, "攔截", Color("9fe3ff"), 10)})
		_wake()
		return true
	var tf: int = tm.committed_until(now)
	tm.cut_at(tf)
	var tp: Vector2i = tm.end_pos()
	var kite_x: int = tp.x
	var both: Array[ActorMotion] = [tm, d]
	for k: int in range(KITE_DX, 1, -1):
		if _free_at(tp.x - k, tm.w, tp.y, both):
			kite_x = tp.x - k
			tm.add(maxi(tf, t1 - 520), t1 - 200, kite_x, tp.y, 0, false, ActorMotion.State.KITE)
			break
	tm.hold(t1 - 200, t1 + DIVE_HOLD_MS)
	tm.locked_until = t1 + DIVE_HOLD_MS
	var spot: Vector2i = Vector2i(Formation.contact_x(kite_x, tm.w, d.w, 1, Formation.CONTACT_GAP), Formation.PASS_LANE)
	for cand: Vector2i in [
			Vector2i(Formation.contact_x(kite_x, tm.w, d.w, 1, Formation.CONTACT_GAP), tp.y),
			Vector2i(Formation.contact_x(kite_x, tm.w, d.w, -1, Formation.CONTACT_GAP), tp.y),
			Vector2i(Formation.contact_x(kite_x, tm.w, d.w, 1, Formation.CONTACT_GAP), Formation.PASS_LANE),
			Vector2i(Formation.contact_x(kite_x, tm.w, d.w, -1, Formation.CONTACT_GAP), Formation.PASS_LANE)]:
		if _free_at(cand.x, d.w, cand.y, [d, tm]):
			spot = cand
			break
	d.face = -1 if spot.x > kite_x else 1
	d.add(start + d.delay_ms, t1, spot.x, spot.y, -4, true, ActorMotion.State.CHARGE)
	d.hold(t1, t1 + DIVE_HOLD_MS)
	d.locked_until = t1 + DIVE_HOLD_MS
	mon["dive"] = Js.i(ev, "member", -1)
	_wake()
	return true


## Spec 7.1 peel: front-row `member` strikes the charger `uid` at `t`; it flinches and is
## pulled back to that member's side (or its home), and its back-row target walks home.
func _plan_peel(ev: Dictionary, t: int, now: int, preview: bool) -> bool:
	var idx: int = _find_mon(ev)
	if idx < 0:
		return not preview
	var mon: Dictionary = _monsters[idx]
	var d: ActorMotion = mon["motion"]
	var f: ActorMotion = _member_motion(Js.i(ev, "member", -1))
	if f == null:
		return true
	var strike: int = _strike_ms(f.node)
	f.mark(t - strike, "attack")
	f.mark(t - strike + _anim_ms(f.node, "attack"), "idle")
	d.cut_at(maxi(t, now))
	d.locked_until = 0
	_land(d, t, -1, "")
	var fp: Vector2i = f.end_pos()
	var dest: Vector2i = Vector2i(d.home_x, d.home_lane)
	var near: int = Formation.contact_x(fp.x, f.w, d.w, 1, Formation.CONTACT_GAP + 1)
	for l: int in [0, 1]:
		if _free_at(near, d.w, l, [d]):
			dest = Vector2i(near, l)
			break
	var t2: int = t + 360
	d.add(t2, t2 + d.walk_ms(dest.x - d.pos_at(t2).x, 200, 1000), dest.x, dest.y, -4, true, ActorMotion.State.MOVE)
	d.hold(t2, t2 + HOLD_MS)
	if mon.has("dive"):
		var tm: ActorMotion = _member_motion(Js.i(mon, "dive"))
		mon.erase("dive")
		if tm != null:
			tm.locked_until = t2
			tm.cut_at(maxi(t2, tm.committed_until(now)))
	_fx_at.append({"at": t, "call": _float_at.bind(f, "引回", Color("9fe3ff"), 10)})
	_wake()
	return true


## Where adds first seen in a cue fan out from: the MVP (or the pack's front) as
## Vector2i(x, lane).
func _summoner_spot() -> Vector2i:
	var boss: int = _find(_mvp_id) if not _mvp_id.is_empty() else -1
	if boss >= 0:
		var bm: ActorMotion = _monsters[boss]["motion"]
		return Vector2i(bm.x, 1)
	return Vector2i(-1, -1)


## Box overlaps among the units standing now (tests, acceptance): pairs of keys.
func overlap_pairs() -> Array[String]:
	var out: Array[String] = []
	var units: Array[ActorMotion] = []
	for u: ActorMotion in _units():
		if not u.hidden:
			units.append(u)
	for i: int in units.size():
		for j: int in range(i + 1, units.size()):
			var a: ActorMotion = units[i]
			var b: ActorMotion = units[j]
			if Formation.conflicts(a.cx(), a.w, a.lane, b.cx(), b.w, b.lane):
				out.append("%s|%s" % [a.key, b.key])
	return out


## Motion of every unit on the field (tests, acceptance).
func motions() -> Array[ActorMotion]:
	return _units()


## Whether every unit rests at its home with nothing planned (tests).
func at_rest() -> bool:
	return not _moving


## What keeps the motion step running (acceptance diagnostics): "" when at rest.
func rest_blockers() -> String:
	if not _moving:
		return ""
	var now: int = _now()
	var out: PackedStringArray = PackedStringArray()
	if not _corpses.is_empty():
		out.append("corpses %d (last in %d ms)" % [_corpses.size(), Js.i(_corpses[-1], "until") - now])
	if not _shots.is_empty():
		out.append("shots %d" % _shots.size())
	if not _fx_at.is_empty():
		out.append("fx %d (next in %d ms)" % [_fx_at.size(), Js.i(_fx_at[0], "at") - now])
	for m: ActorMotion in _units():
		if m.busy() or now < m.locked_until:
			out.append("%s busy=%s locked %d ms" % [m.key, str(m.busy()), m.locked_until - now])
	return ", ".join(out) if not out.is_empty() else "moving flag only"


func _focus_pos() -> Vector2:
	if not _monsters.is_empty():
		var node: AnimatedSprite2D = _monsters[0]["node"]
		return node.position
	return Vector2(_pack_left() * px, _ground_t() * px)


## Left edge of the monster pack area (texels): past the party's front homes.
func _pack_left() -> int:
	var edge: int = _lo_t()
	for m: ActorMotion in _party_motion:
		edge = maxi(edge, Formation.right_of(m.home_x, m.w))
	return edge + Formation.PACK_GAP


func _death_key(ev: Dictionary) -> String:
	var key: String = _uid_key(ev)
	if not key.is_empty() and _last_death_pos.has(key):
		return key
	return Js.s(ev, "monsterId")


func _death_pos(monster_key: String) -> Vector2:
	if _last_death_pos.has(monster_key):
		var p: Vector2 = _last_death_pos[monster_key]
		return p
	return _focus_pos()


# ------------------------------------------------------------------ skills and summons

## A skill cue (event "cast", run on an idle tick): the skill's name over the caster and
## its `fx` mark, on the whole party (heal) or on the front monster (poison / curse / bind).
## Skills without a display fx, or a debuff with no monster on the field, show nothing.
## Everything moves on the shared idle clock (CLAUDE.md 8: cues cost no extra redraws).
func _cast_cue(member: int, skill_id: String) -> void:
	var caster: AnimatedSprite2D = _member(member)
	if caster == null or data == null:
		return
	var sk: Dictionary = data.record("skills", skill_id)
	var fx: String = Js.s(sk, "fx")
	if fx.is_empty() or (fx != "heal" and _monsters.is_empty()):
		return
	var color: Color = FX_COLORS.get(fx, Color.WHITE)
	_tick_label(caster.position + Vector2(0, -26 * px), Js.s(sk, "name", skill_id), color)
	if fx == "heal":
		for m: AnimatedSprite2D in _party:
			_mark("icon/fx_heal", m.position + Vector2(0, -12 * px), -3.0 * px)
		return
	var mon: Dictionary = _monsters[0]
	var node: AnimatedSprite2D = mon["node"]
	var h: float = art.frame_size("monster/%s" % Js.s(mon, "id")).y * px
	match fx:
		"bind":
			_mark("icon/fx_bind", node.position + Vector2(0, -4 * px), 0.0)
		"curse":
			_mark("icon/fx_curse", node.position + Vector2(0, -h - 4 * px), 0.0)
		_:
			_mark("icon/fx_" + fx, node.position + Vector2(0, -h * 0.6), -2.0 * px)


## The promotion celebration (one-shot, on the shared idle clock): four gold sparkles rising
## around each promoted member and one gold "晉升！<class>" line in the gap ahead of the party
## (members stand 22 texels apart: one label per member would overlap, and above the heads
## the HUD's goal line covers it), for TICK_FX_TICKS ticks. No tweens, no particles: it costs
## the same redraws as a skill cue.
func _promote_cue(members: Array[int], class_ids: Array[String]) -> void:
	var shown: Array[String] = []
	for i: int in members:
		var m: AnimatedSprite2D = _member(i)
		if m == null or i >= class_ids.size():
			continue
		shown.append(data.name_of("classes", class_ids[i]))
		for off: Vector2 in [Vector2(-8, -6), Vector2(8, -10), Vector2(-5, -20), Vector2(6, -24)]:
			_mark("icon/fx_promote", m.position + off * px, -2.0 * px, TICK_FX_TICKS + 1, 0.5)
	if shown.is_empty():
		return
	var l: Label = Label.new()
	l.text = "晉升！" + "、".join(shown)
	l.add_theme_font_size_override("font_size", 11)
	l.add_theme_color_override("font_color", Color("ffd04a"))
	l.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.85))
	l.add_theme_constant_override("outline_size", 4)
	l.size = Vector2(320, 16)
	var tallest: int = 0
	var reach: float = 0.0
	for i: int in members:
		if i < class_ids.size():
			var fs: Vector2i = art.frame_size("class/" + class_ids[i])
			tallest = maxi(tallest, fs.y)
			reach = maxf(reach, fs.x * 0.5)
	# at head height, clear of the front member's weapon (its frame's right half); above the
	# heads the HUD's goal line covers it
	var front_px: float = lane.position.x
	for pm: AnimatedSprite2D in _party:
		front_px = maxf(front_px, pm.position.x)
	l.position = Vector2(front_px + (reach + 4.0) * px, lane.end.y - 2 * px - (tallest - 4) * px).round()
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(l)
	_tick_fx.append({"node": l, "left": TICK_FX_TICKS + 1, "dy": 0.0})


## A small pixel mark for `ticks` idle ticks (TICK_FX_TICKS by default), drifting `rise` px
## per tick; `done` runs when it is gone.
func _mark(sprite_id: String, pos: Vector2, rise: float, ticks: int = TICK_FX_TICKS, size: float = 0.75, done: Callable = Callable()) -> void:
	if not art.has(sprite_id):
		if done.is_valid():
			done.call()
		return
	var s: Sprite2D = Sprite2D.new()
	s.texture = art.texture(sprite_id)
	s.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	s.position = pos.round()
	s.scale = Vector2(px * size, px * size)
	add_child(s)
	var fx: Dictionary = {"node": s, "left": ticks, "dy": rise}
	if done.is_valid():
		fx["done"] = done
	_tick_fx.append(fx)


## A short outlined label for TICK_FX_TICKS idle ticks (skill and summon names), centred
## above `pos`, drifting `rise` px per tick (default 2 texels up).
func _tick_label(pos: Vector2, text: String, color: Color, rise: float = NAN) -> Label:
	var l: Label = Label.new()
	l.text = text
	l.add_theme_font_size_override("font_size", 10)
	l.add_theme_color_override("font_color", color)
	l.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.85))
	l.add_theme_constant_override("outline_size", 4)
	l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	l.size = Vector2(120, 16)
	l.position = (pos - Vector2(60, 16)).round()
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(l)
	_tick_fx.append({"node": l, "left": TICK_FX_TICKS, "dy": -2.0 * px if is_nan(rise) else rise})
	return l


## One idle tick of every cue: drift, fade on the last tick, then free.
func _step_tick_fx() -> void:
	for i: int in range(_tick_fx.size() - 1, -1, -1):
		var fx: Dictionary = _tick_fx[i]
		var node: CanvasItem = fx["node"]
		var left: int = Js.i(fx, "left") - 1
		if left < 0 or not is_instance_valid(node):
			if is_instance_valid(node):
				node.queue_free()
			_tick_fx.remove_at(i)
			var done: Callable = fx.get("done", Callable())
			if done.is_valid():
				done.call()
			continue
		fx["left"] = left
		var n2: Node2D = node as Node2D
		if n2 != null:
			n2.position.y += Js.f(fx, "dy")
		var c: Control = node as Control
		if c != null:
			c.position.y += Js.f(fx, "dy")
		if left == 0:
			node.modulate.a = 0.5


## A monster ability cue (event "ability", run on an idle tick): its name over the monster
## and the fx: "burrow" hides the monster under a sand mound with a shield shell for the
## server's durationMs, "sand_wave" sends sand crests over the party, "quake" puts dizzy
## stars over every member, "lure" flares the lantern and shocks the party for durationMs,
## "abyss_tide" sends sea crests over the party, "lights_out" darkens the strip and brings
## the paper lantern jellies; "page_turn" flips a page beside the codex and counts it,
## "burn_pages" sets the counted pages alight (nothing when none are counted), "erase_name"
## marks every member for durationMs, "forbidden_chapter" bursts pages out of the book and
## brings the bookmark moths; "frost_stomp" cracks frost at the king's feet and counts the
## party's frost stacks (the event's `stacks`), and at FROST_TOLL encases every member in ice
## for durationMs (the freeze), "blizzard" blows snow over the party, "bone_rise" raises the
## rimebone thralls it names from the bones, "glacial_wrath" flares an ice crown over the king
## and encases every member in ice for durationMs (the party is stunned).
## Unknown fx or a monster not on the field show nothing.
func _ability_cue(monster_id: String, fx: String, duration_ms: int, summon_id: String = "", count: int = 0, key: String = "", stacks: int = 0) -> void:
	var idx: int = -1
	for i: int in _monsters.size():
		if not key.is_empty() and Js.s(_monsters[i], "key") == key:
			idx = i
	if idx < 0:
		idx = _find(monster_id)
	if idx < 0 or not ABILITY_CUES.has(fx):
		return
	var mon: Dictionary = _monsters[idx]
	var node: AnimatedSprite2D = mon["node"]
	var cue: Array = ABILITY_CUES[fx]
	var h: float = art.frame_size("monster/%s" % monster_id).y * px
	var half_w: float = art.body_width("monster/%s" % monster_id) * px * 0.5
	# beside the figure (an MVP is nearly as tall as the strip; the space between it and
	# the party is free during its fight), clear of the boss bar and the banner
	var color: Color = cue[1]
	var text: String = str(cue[0])
	if fx == "burn_pages":
		# the trigger can fire on a book with no page turned: nothing burns then
		if _codex_pages <= 0:
			return
		_codex_pages = 0
	elif fx == "page_turn":
		_codex_pages = mini(_codex_pages + 1, CODEX_MAX_PAGES)
		text = "%s %d / %d" % [text, _codex_pages, CODEX_MAX_PAGES]
	elif fx == "frost_stomp":
		_frost_stacks = clampi(stacks, 0, FROST_TOLL)
		text = "冰封" if _frost_stacks >= FROST_TOLL else "%s %d / %d" % [text, _frost_stacks, FROST_TOLL]
	if fx == "lights_out":
		# the dark first, so the cue's name and the jellies stay bright above it
		_lights_out(summon_id, count, duration_ms, mon)
	# the angler's tide can land on the same tick as its lure, the codex's erase / chapter on
	# the same tick as a page turn or a burn: their names go one line lower
	# (M23: the names stand still, one per line, below the boss hp bar: a newer name on the
	# same line hides the older one, so page counts never pile up)
	var row: int = 1 if fx in ["abyss_tide", "erase_name", "forbidden_chapter", "blizzard", "bone_rise"] else 0
	# (top band: above the heads of a melee member standing at the boss, below the bar)
	var top: float = lane.position.y + BOSS_BAR_Y + BOSS_BAR_H + 2 + row * 14
	var label_y: float = top + 16
	var label_x: float = clampf(node.position.x - half_w - 24, lane.position.x + 60, lane.end.x - 60)
	var old_v: Variant = _cue_lines.get(row)
	if is_instance_valid(old_v):
		var old: Label = old_v
		old.visible = false
	_cue_lines[row] = _tick_label(Vector2(label_x, label_y), text, color, 0.0)
	match fx:
		"burrow":
			_burrow(mon, duration_ms)
		"sand_wave":
			for m: AnimatedSprite2D in _party:
				_mark("icon/fx_sand_wave", m.position + Vector2(6 * px, -4 * px), -1.0 * px)
		"quake":
			for m: AnimatedSprite2D in _party:
				_mark("icon/fx_stun", m.position + Vector2(0, -24 * px), 0.0)
		"lure":
			_lure(node, h, half_w, duration_ms)
		"abyss_tide":
			for m: AnimatedSprite2D in _party:
				_mark("icon/fx_tide", m.position + Vector2(6 * px, -4 * px), -1.0 * px)
		"page_turn":
			_mark("icon/fx_page", node.position + Vector2(-half_w * 0.7, -h * 0.6), -1.0 * px, TICK_FX_TICKS, 1.0)
		"burn_pages":
			_mark("icon/fx_burn", node.position + Vector2(0, -h * 0.5), -1.0 * px, TICK_FX_TICKS + 1, 1.2)
		"erase_name":
			var ticks: int = maxi(1, roundi(duration_ms * FpsGovernor.IDLE_ANIM_FPS / 1000.0))
			for m: AnimatedSprite2D in _party:
				_mark("icon/fx_erase", m.position + Vector2(5 * px, -22 * px), 0.0, ticks, 0.6)
		"forbidden_chapter":
			_mark("icon/fx_chapter", node.position + Vector2(-half_w * 0.5, -h * 0.7), -1.0 * px, TICK_FX_TICKS + 1, 1.2)
			_summon_in_place(summon_id, count, duration_ms, mon)
		"frost_stomp":
			_mark("icon/fx_stomp", node.position + Vector2(-half_w * 0.8, -6 * px), 0.0, TICK_FX_TICKS, 1.0)
			if _frost_stacks >= FROST_TOLL:
				var ticks: int = maxi(1, roundi(duration_ms * FpsGovernor.IDLE_ANIM_FPS / 1000.0))
				for m: AnimatedSprite2D in _party:
					_mark("icon/fx_frozen", m.position + Vector2(0, -10 * px), 0.0, ticks + 1, 1.0)
		"blizzard":
			for m: AnimatedSprite2D in _party:
				_mark("icon/fx_blizzard", m.position + Vector2(6 * px, -14 * px), 1.0 * px)
		"bone_rise":
			_mark("icon/fx_bone", node.position + Vector2(-half_w * 0.9, -8 * px), -1.0 * px, TICK_FX_TICKS + 1, 1.2)
			_summon_in_place(summon_id, count, duration_ms, mon)
		"glacial_wrath":
			_mark("icon/fx_wrath", node.position + Vector2(0, -h * 0.85), 0.0, TICK_FX_TICKS + 2, 1.2)
			var wrath_ticks: int = maxi(1, roundi(duration_ms * FpsGovernor.IDLE_ANIM_FPS / 1000.0))
			for m: AnimatedSprite2D in _party:
				_mark("icon/fx_frozen", m.position + Vector2(0, -10 * px), 0.0, wrath_ticks + 1, 1.0)


## The angler's lantern flares in front of its face and every member is shocked for the
## server's durationMs (a spark over each head, whole idle ticks).
func _lure(node: AnimatedSprite2D, h: float, half_w: float, duration_ms: int) -> void:
	_mark("icon/fx_lure", node.position + Vector2(-half_w * 0.6, -h * 0.75), 0.0, TICK_FX_TICKS + 1, 1.0)
	var ticks: int = maxi(1, roundi(duration_ms * FpsGovernor.IDLE_ANIM_FPS / 1000.0))
	_shock_until_tick = _idle_tick + ticks
	for m: AnimatedSprite2D in _party:
		_mark("icon/fx_shock", m.position + Vector2(5 * px, -22 * px), 0.0, ticks, 0.6)


## A conduct reaction (run on an idle tick): while the party is shocked by the lure, arcs
## jump between neighbouring members; otherwise between the two front monsters (the party
## conducting through a shocked pack). Nothing when there is no pair to join.
func _conduct_arcs() -> void:
	var pts: Array[Vector2] = []
	if _idle_tick <= _shock_until_tick and _party.size() >= 2:
		for m: AnimatedSprite2D in _party:
			pts.append(m.position + Vector2(0, -12 * px))
	elif _monsters.size() >= 2:
		for k: int in 2:
			var n: AnimatedSprite2D = _monsters[k]["node"]
			pts.append(n.position + Vector2(0, -10 * px))
	for i: int in range(1, pts.size()):
		_mark("icon/fx_arc", (pts[i - 1] + pts[i]) * 0.5, 0.0, TICK_FX_TICKS, 0.9)


## The lights go out: the strip darkens for BLACKOUT_TICKS idle ticks and the `count`
## monsters `summon_id` the server named fan out from the summoner on their own arcs (no tween),
## glowing above the dark, for its `life_ms` (then they leave like a stale monster, or on
## their kill events). An id without art, or no id, brings none. A second lights-out while
## it is dark does not stack.
func _lights_out(summon_id: String, count: int, life_ms: int, summoner: Dictionary = {}) -> void:
	if is_instance_valid(_blackout):
		return
	var dark: ColorRect = ColorRect.new()
	dark.color = BLACKOUT_COLOR
	dark.position = lane.position
	dark.size = lane.size
	dark.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(dark)
	_blackout = dark
	_tick_fx.append({"node": dark, "left": BLACKOUT_TICKS, "dy": 0.0})
	_summon_in_place(summon_id, count, life_ms, summoner)


## The `count` monsters `summon_id` a cue names fan out from the summoner (no
## tween) for `life_ms` (then they leave like a stale monster, or on their kill events). An
## id without art, or no id, brings none.
func _summon_in_place(summon_id: String, count: int, life_ms: int, summoner: Dictionary = {}) -> void:
	if summon_id.is_empty() or not art.has("monster/" + summon_id):
		return
	# M23: they fan out from the summoner on their own arcs (no tween; spec 5)
	var from: Vector2i = Vector2i(-1, -1)
	if summoner.has("motion"):
		var sm: ActorMotion = summoner["motion"]
		from = Vector2i(sm.x, 1)
	for _k: int in maxi(0, count):
		var mon: Dictionary = _spawn(summon_id, "", true, from)
		if mon.is_empty():
			break
		mon["life"] = maxi(STALE_MS, life_ms)
		if is_instance_valid(_blackout):
			# glowing above the dark
			var n: AnimatedSprite2D = mon["node"]
			n.z_index = 1


## Pages the codex's page-turn cue has counted this fight (tests, screenshots).
func codex_pages() -> int:
	return _codex_pages


## The party's frost stacks the king's stomp cue last showed (tests, screenshots).
func frost_stacks() -> int:
	return _frost_stacks


## Whether the lights-out overlay is up (tests, screenshots).
func is_dark() -> bool:
	return is_instance_valid(_blackout)


## The monster goes under the sand: hidden for `duration_ms` (whole idle ticks), a mound
## with a fin where it stood and the shield shell over it; it comes back on an idle tick.
func _burrow(mon: Dictionary, duration_ms: int) -> void:
	var node: AnimatedSprite2D = mon["node"]
	if Js.b(mon, "burrowed") or not is_instance_valid(node):
		return
	mon["burrowed"] = true
	node.visible = false
	var bm: ActorMotion = mon["motion"]
	bm.hidden = true
	var ticks: int = maxi(1, roundi(duration_ms * FpsGovernor.IDLE_ANIM_FPS / 1000.0))
	var back: Callable = func() -> void:
		mon["burrowed"] = false
		bm.hidden = false
		if is_instance_valid(node):
			node.visible = true
		# back up: whoever stands on its spot steps aside (never the boss itself)
		_relayout(false)
	_mark("icon/fx_burrow", node.position + Vector2(0, -8 * px), 0.0, ticks, 1.5, back)
	_mark("icon/fx_shield", node.position + Vector2(0, -16 * px), 0.0, ticks, 1.5)


## Monsters under the sand right now (tests, screenshots).
func burrowed_count() -> int:
	var n: int = 0
	for mon: Dictionary in _monsters:
		if Js.b(mon, "burrowed"):
			n += 1
	return n


## Cue marks on the field (tests).
func tick_fx_count() -> int:
	return _tick_fx.size()


## A party summon (event "summon", run on an idle tick) stands pinned just ahead of its
## owner (spec 1: the party steps aside for it) and leaves after `duration_ms` (the
## server's number), on an idle tick too; a new one from the same owner replaces the old.
## No tween: it only changes on frames that redraw anyway.
func _summon(member: int, summon_id: String, duration_ms: int) -> void:
	var host: AnimatedSprite2D = _member(member)
	var sprite_id: String = "summon/%s" % summon_id
	if host == null or not art.has(sprite_id):
		return
	for i: int in range(_summons.size() - 1, -1, -1):
		if Js.i(_summons[i], "member") == member:
			_unsummon(i)
	var node: AnimatedSprite2D = _make_actor(sprite_id, FpsGovernor.IDLE_ANIM_FPS)
	_actors.add_child(node)
	var m: ActorMotion = _new_motion("s%d:%s:%d" % [member, summon_id, _summon_serial + 1], node, art.body_width(sprite_id))
	m.pinned = true
	var until: int = _now() + maxi(0, duration_ms)
	_summon_serial += 1
	_summons.append({"id": summon_id, "node": node, "motion": m, "member": member, "until": until, "serial": _summon_serial})
	_units_dirty = true
	_relayout(false)
	m.place(m.home_x, m.home_lane)
	_put(m)
	var title: String = data.name_of("summons", summon_id) if data != null else summon_id
	_tick_label(node.position + Vector2(0, -20 * px), title, Color("f0cf6a"))
	# a still turret waits on a timer, not a tween (FpsGovernor); the timer names it by its
	# serial (a replaced turret may be freed before its timer fires)
	get_tree().create_timer(maxi(1, duration_ms) / 1000.0, false).timeout.connect(_expire_summon.bind(_summon_serial))


func _expire_summon(serial: int) -> void:
	_on_tick.append(func() -> void:
		for i: int in _summons.size():
			if Js.i(_summons[i], "serial") == serial:
				_unsummon(i)
				return)


## Removes summon `idx` (it fades over one idle tick).
func _unsummon(idx: int) -> void:
	var sm: Dictionary = _summons[idx]
	_summons.remove_at(idx)
	_units_dirty = true
	var node: AnimatedSprite2D = sm["node"]
	_relayout(false)
	if not is_instance_valid(node):
		return
	if not is_inside_tree():
		node.queue_free()
		return
	node.modulate.a = 0.5
	_tick_fx.append({"node": node, "left": 0, "dy": 0.0})


## Every turret on the field fires at a kill: recoil frames and a bolt to the hit point.
func _turret_shots(target: Vector2) -> void:
	for sm: Dictionary in _summons:
		var t: AnimatedSprite2D = sm["node"]
		if not is_instance_valid(t):
			continue
		_play_once(t, "attack")
		get_tree().create_timer(0.3).timeout.connect(_play_idle.bind(t))
		if not art.has("icon/fx_bolt"):
			continue
		var b: Sprite2D = Sprite2D.new()
		b.texture = art.texture("icon/fx_bolt")
		b.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
		b.scale = Vector2(px * 0.5, px * 0.5)
		b.position = (t.position + Vector2(8 * px, -10 * px)).round()
		add_child(b)
		var tw: Tween = create_tween()
		tw.tween_property(b, "position", target.round(), 0.12)
		tw.tween_callback(b.queue_free)


## Monsters on the field (tests, acceptance runs).
func monster_count() -> int:
	return _monsters.size()


## Party summons on the field (tests, screenshots).
func summon_count() -> int:
	return _summons.size()


# ------------------------------------------------------------------ MVP overlay

## A decorative swing at the boss between hp samples (the hp itself is the server's).
func _hit_boss(idx: int) -> void:
	var node: AnimatedSprite2D = _monsters[idx]["node"]
	var attacker: ActorMotion = _member_motion(_swing % maxi(1, _party.size()))
	_swing += 1
	var now: int = _now()
	if attacker != null:
		attacker.mark(now, "attack")
		attacker.mark(now + _anim_ms(attacker.node, "attack"), "idle")
		_wake()
	_spark(node.position + Vector2(randf_range(-8, 8), -art.frame_size("monster/%s" % _mvp_id).y * px * 0.5))
	_monsters[idx]["born"] = now


func _show_boss_bar(pct: float) -> void:
	_boss_pct = pct
	if _boss_bar == null:
		_boss_bar = ColorRect.new()
		_boss_bar.color = Color(0.05, 0.04, 0.08, 0.85)
		_boss_bar.mouse_filter = Control.MOUSE_FILTER_IGNORE
		# above the actors: an MVP grown to the 45 px cap reaches the top of the strip
		_boss_bar.z_index = 1
		add_child(_boss_bar)
		_boss_fill = ColorRect.new()
		_boss_fill.color = Color("e0504a")
		_boss_fill.mouse_filter = Control.MOUSE_FILTER_IGNORE
		_boss_bar.add_child(_boss_fill)
	var w: float = 120.0 * px * 0.5
	_boss_bar.size = Vector2(w + 4, BOSS_BAR_H)
	# over the boss (its home: the middle of the pack area before it walks in)
	var cx: float = (_pack_left() + _hi_t()) * 0.5 * px
	var boss: int = _find(_mvp_id) if not _mvp_id.is_empty() else -1
	if boss >= 0:
		var bm: ActorMotion = _monsters[boss]["motion"]
		cx = bm.home_x * px
	cx = clampf(cx, lane.position.x + w * 0.5 + 4, lane.end.x - w * 0.5 - 8)
	_boss_bar.position = Vector2(cx - w * 0.5, lane.position.y + BOSS_BAR_Y).round()
	_boss_fill.position = Vector2(2, 2)
	_boss_fill.size = Vector2(maxf(0.0, w * clampf(pct, 0.0, 1.0)), 4)
	_boss_bar.visible = true


func _hide_boss_bar() -> void:
	if _boss_bar != null:
		_boss_bar.visible = false


## A centered line over the field (MVP title, then the result).
func _show_banner(text: String, color: Color) -> void:
	if text.is_empty():
		return
	if _banner != null and is_instance_valid(_banner):
		_banner.queue_free()
	var l: Label = Label.new()
	l.text = text
	l.add_theme_font_size_override("font_size", 13)
	l.add_theme_color_override("font_color", color)
	l.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.9))
	l.add_theme_constant_override("outline_size", 4)
	l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	l.size = Vector2(lane.size.x * 0.6, 20)
	l.position = Vector2(lane.position.x + lane.size.x * 0.2, lane.position.y + 14).round()
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(l)
	_banner = l
	# a still banner waits on a timer, not a tween (a running tween keeps the frame rate
	# up: FpsGovernor); both run while the strip is held (panel open): a banner never
	# freezes on screen
	get_tree().create_timer(BANNER_MS / 1000.0).timeout.connect(func() -> void:
		if not is_instance_valid(l):
			return
		var tw: Tween = create_tween()
		tw.set_pause_mode(Tween.TWEEN_PAUSE_PROCESS)
		tw.tween_property(l, "modulate:a", 0.0, BANNER_FADE_MS / 1000.0)
		tw.tween_callback(l.queue_free))


# ------------------------------------------------------------------ effects

func _spark(pos: Vector2) -> void:
	var s: Sprite2D = Sprite2D.new()
	s.texture = art.texture("icon/hit")
	s.position = pos.round()
	s.scale = Vector2(px * 0.75, px * 0.75)
	add_child(s)
	_add_decor(s, s.position.y, SPARK_MS, 0.0, 0.5)


func _beam(monster_id: String, rarity: String, action: String) -> void:
	var pos: Vector2 = _death_pos(monster_id)
	var rank: int = Js.i(RARITY_RANK, rarity)
	var b: Sprite2D = Sprite2D.new()
	b.texture = art.texture("fx/beam_%s" % rarity)
	b.centered = false
	var tex_h: float = art.frame_size("fx/beam_%s" % rarity).y
	var height: float = minf(lane.size.y - 4, (0.35 + 0.11 * rank) * lane.size.y)
	# one beam texel is one sprite texel across (pixel grid); stretched only along its length
	var tex_w: int = art.frame_size("fx/beam_%s" % rarity).x
	b.scale = Vector2(px, height / tex_h)
	b.offset = Vector2(-floori(tex_w / 2.0), -tex_h)
	b.position = pos.round() + Vector2(randf_range(-4, 4), 0).round()
	var alpha: float = 1.0 if action == "keep" else 0.45
	b.modulate = Color(1, 1, 1, 0)
	add_child(b)
	var hold: float = 0.8 + 0.4 * rank
	var tw: Tween = _soft_tween()
	tw.tween_property(b, "modulate:a", alpha, 0.15)
	# the beam stands still while it holds: a timer, not a tween interval (FpsGovernor)
	tw.tween_callback(func() -> void: get_tree().create_timer(hold, false).timeout.connect(_fade_out.bind(b, 0.4)))


## Fades a still effect out and frees it (no-op when it is already gone).
func _fade_out(node: CanvasItem, seconds: float) -> void:
	if not is_instance_valid(node) or not is_inside_tree():
		return
	var tw: Tween = _soft_tween()
	tw.tween_property(node, "modulate:a", 0.0, seconds)
	tw.tween_callback(node.queue_free)


func _card(death_key: String, monster_id: String) -> void:
	var pos: Vector2 = _death_pos(death_key) + Vector2(0, -12 * px)
	var g: Sprite2D = Sprite2D.new()
	g.texture = art.texture("fx/card_glow")
	g.position = pos.round()
	g.scale = Vector2(px, px)
	g.modulate = Color(1, 1, 1, 0.0)
	add_child(g)
	var icon: Sprite2D = Sprite2D.new()
	icon.texture = art.texture("icon/card")
	icon.position = pos.round()
	# GDD 10: the card turns over (its back, then its face: gold for an MVP) before it floats up
	icon.scale = Vector2(0.0, px)
	add_child(icon)
	var mvp: bool = data != null and Js.s(data.record("monsters", monster_id), "tier") == "mvp"
	var face: Texture2D = art.texture("icon/card_face_mvp" if mvp else "icon/card_face")
	var flip: Tween = _soft_tween()
	flip.tween_property(icon, "scale:x", px, 0.15)
	flip.tween_property(icon, "scale:x", 0.0, 0.15)
	flip.tween_callback(func() -> void: icon.texture = face)
	flip.tween_property(icon, "scale:x", px, 0.15)
	card_shown.emit(monster_id)
	var tw: Tween = _soft_tween()
	tw.tween_property(g, "modulate:a", 0.9, 0.2)
	for _k: int in 3:
		tw.tween_property(g, "scale", Vector2(px * 1.4, px * 1.4), 0.35)
		tw.tween_property(g, "scale", Vector2(px, px), 0.35)
	tw.tween_property(g, "modulate:a", 0.0, 0.5)
	tw.tween_callback(g.queue_free)
	var tw2: Tween = _soft_tween()
	tw2.tween_interval(0.45)
	tw2.tween_property(icon, "position:y", icon.position.y - 10 * px, 2.4)
	tw2.parallel().tween_property(icon, "modulate:a", 0.0, 2.4).set_delay(1.2)
	tw2.tween_callback(icon.queue_free)
	_float_text(pos + Vector2(0, -12 * px), "魂卡！", Color("ffd24a"), 12)


func _float_text(pos: Vector2, text: String, color: Color, size: int) -> void:
	var l: Label = Label.new()
	l.text = text
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_color", color)
	l.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.85))
	l.add_theme_constant_override("outline_size", 4)
	l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	l.size = Vector2(120, size + 6)
	l.position = (pos - Vector2(60, size + 6)).round()
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(l)
	# rises FLOAT_RISE texels in whole texels, sampled on frames drawn anyway (no tween:
	# a running tween holds the BURST frame rate)
	_add_decor(l, l.position.y, FLOAT_MS, FLOAT_RISE, 0.45)
