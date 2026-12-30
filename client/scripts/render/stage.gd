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
## its forbidden chapter), with conduction arcs between shocked members on a "conduct"
## reaction. Only
## the event timing comes from the server; swings, hit sparks, shots and damage numbers are
## pure decoration (random jitter is allowed in render/ only, CLAUDE.md 5).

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
## Monster slot width and the overhang a sprite may have past it (texels, before px scale):
## the creature tiles are up to 32 wide (+ a tier ring), so a slot holds one without overlap.
const SLOT_W: int = 34
const SLOT_OVERHANG: int = 2
## Distance between party members (texels): the side-view heroes are 16 wide plus a weapon.
const MEMBER_GAP: int = 22
## Idle ticks a skill cue mark / label stays (about 1 s at IDLE_ANIM_FPS).
const TICK_FX_TICKS: int = 3
## A summon stands this far ahead of the front member (texels); the first monster slot
## starts 38 texels ahead.
const SUMMON_DX: int = 18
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
}
## The codex's page count shown with its page-turn cue stops here (monsters.json maxStacks of
## its codex_pages buff; display only: the server decides every number).
const CODEX_MAX_PAGES: int = 6
## The lights-out cue: idle ticks the strip stays dark (about 2 s). The monsters it brings
## (the event's summonId / count / durationMs, the server's numbers) glow above the dark.
const BLACKOUT_TICKS: int = 6
const BLACKOUT_COLOR: Color = Color(0.02, 0.03, 0.08, 0.6)

var art: ArtLibrary
var data: ClientData
var queue: ScriptQueue = ScriptQueue.new()
var paused: bool = false
## Ground strip the actors stand on (local coordinates).
var lane: Rect2 = Rect2(0, 0, 640, 96)
var px: float = 2.0

var _party: Array[AnimatedSprite2D] = []
## Class ids last given to set_party (a promotion is detected against them).
var _party_ids: Array[String] = []
## Alive monsters: {"id", "node", "slot", "span", "born"} (slots slot .. slot + span - 1),
## plus "life" (ms) for a cue's summons that stay longer than STALE_MS.
var _monsters: Array[Dictionary] = []
## Party summons on the field: {"id", "node", "member", "until", "serial"} (until: local ms).
var _summons: Array[Dictionary] = []
var _summon_serial: int = 0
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
var _boss_bar: ColorRect = null
var _boss_fill: ColorRect = null
var _banner: Label = null
var _pending_result: String = ""
## Last idle tick of a lure shock on the party (conduct reactions arc between members then).
var _shock_until_tick: int = -1
## The lights-out overlay while it is up.
var _blackout: ColorRect = null
## Pages the codex turned since its last burn this fight (the page-turn cue's count).
var _codex_pages: int = 0


func setup(library: ArtLibrary, client_data: ClientData) -> void:
	art = library
	data = client_data


func configure(area: Rect2, pixel_scale: float) -> void:
	lane = area
	px = pixel_scale
	_layout_party()


func set_party(class_ids: Array[String]) -> void:
	for m: AnimatedSprite2D in _party:
		m.queue_free()
	_party.clear()
	for i: int in range(_summons.size() - 1, -1, -1):
		_unsummon(i)
	for id: String in class_ids:
		var s: AnimatedSprite2D = _make_actor("class/%s" % id, FpsGovernor.IDLE_ANIM_FPS)
		add_child(s)
		_party.append(s)
	_layout_party()
	# a member whose class moved one step down the tree into an advanced class (M20
	# promotion) gets a one-shot celebration on the next idle tick
	if data != null:
		var up: Array[int] = []
		for i: int in mini(class_ids.size(), _party_ids.size()):
			if promoted(_party_ids[i], class_ids[i], data):
				up.append(i)
		if not up.is_empty():
			_on_tick.append(_promote_cue.bind(up, class_ids.duplicate()))
	_party_ids = class_ids.duplicate()


## Whether `to_id` is an advanced class directly below `from_id` (display data only).
static func promoted(from_id: String, to_id: String, names: ClientData) -> bool:
	if from_id.is_empty() or from_id == to_id:
		return false
	var cls: Dictionary = names.record("classes", to_id)
	return Js.s(cls, "tier") == "advanced" and Js.s(cls, "parentId") == from_id


## Queues the script of a SettleResponse body. Skipped while an MVP fight plays (the
## settlement's numbers are applied regardless; only its decoration is dropped).
func enqueue_settle(response: Dictionary) -> void:
	if Time.get_ticks_msec() < _exclusive_until:
		return
	var summary: Dictionary = Js.dict(response, "summary")
	var window_ms: int = mini(SCRIPT_WINDOW_MS, roundi(Js.f(summary, "dtSec") * 1000.0))
	queue.enqueue(Js.arr(response, "script"), window_ms, Time.get_ticks_msec())


## Plays an MVP attempt (POST /mvp/challenge or an auto-go myAttempt): clears the field,
## shows the boss hp bar from the script's bossHp samples and a result banner at the end.
## Killed / seconds / drops are the server's; the swings in between are decoration.
func play_mvp(attempt: Dictionary, title: String, result: String) -> void:
	var now: int = Time.get_ticks_msec()
	# an MVP fight always plays, also while the panel holds the strip: release the hold
	# here (not on the next frame's set_held(), whose pop_due would drop the spawn)
	process_mode = Node.PROCESS_MODE_INHERIT
	queue.clear()
	for i: int in range(_monsters.size() - 1, -1, -1):
		_despawn(i, false)
	_mvp_id = Js.s(attempt, "mvpId")
	_codex_pages = 0
	var script: Array = Js.arr(attempt, "script")
	var last: int = 0
	for e: Dictionary in Js.dicts(script):
		last = maxi(last, Js.i(e, "tMs"))
	var events: Array = []
	var has_spawn: bool = false
	for e: Dictionary in Js.dicts(script):
		has_spawn = has_spawn or Js.s(e, "kind") == "spawn"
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
	return Time.get_ticks_msec() < _exclusive_until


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
		queue.pop_due(Time.get_ticks_msec())


func _process(_delta: float) -> void:
	var now: int = Time.get_ticks_msec()
	if paused:
		return
	var tick: int = FpsGovernor.idle_tick(now)
	if tick != _idle_tick:
		_run_idle_tick(tick)
	for ev: Dictionary in queue.pop_due(now):
		play_event(ev)
	for i: int in range(_monsters.size() - 1, -1, -1):
		var mon: Dictionary = _monsters[i]
		if now - Js.i(mon, "born") > Js.i(mon, "life", STALE_MS) and not (Js.s(mon, "id") == _mvp_id and now < _exclusive_until):
			_despawn(i, false)


## One tick of the shared idle clock: queued cue work, cue marks, idle frames.
func _run_idle_tick(tick: int) -> void:
	_idle_tick = tick
	var due: Array[Callable] = _on_tick.duplicate()
	_on_tick.clear()
	for c: Callable in due:
		c.call()
	_step_tick_fx()
	_step_idle_all(tick)


## Tests: one idle tick now (with `paused` set, the real clock drives nothing).
func step_idle_tick() -> void:
	_run_idle_tick(_idle_tick + 1)


func play_event(ev: Dictionary) -> void:
	match Js.s(ev, "kind"):
		"spawn":
			_spawn(Js.s(ev, "monsterId"))
		"kill":
			_kill(Js.s(ev, "monsterId"))
		"drop":
			_beam(Js.s(ev, "monsterId"), Js.s(ev, "rarity", "common"), Js.s(ev, "action", "keep"))
		"card":
			_card(Js.s(ev, "monsterId"))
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
			var d: AnimatedSprite2D = _member(Js.i(ev, "member"))
			if d != null:
				_play_once(d, "down")
				get_tree().create_timer(2.0).timeout.connect(_play_idle.bind(d))
		"bossHp":
			_show_boss_bar(Js.f(ev, "hpPct"))
			var boss: int = _find(Js.s(ev, "monsterId", _mvp_id))
			if boss >= 0:
				_hit_boss(boss)
		"cast":
			_on_tick.append(_cast_cue.bind(Js.i(ev, "member"), Js.s(ev, "skillId")))
		"summon":
			_on_tick.append(_summon.bind(Js.i(ev, "member"), Js.s(ev, "summonId"), Js.i(ev, "durationMs")))
		"ability":
			_on_tick.append(_ability_cue.bind(Js.s(ev, "monsterId", _mvp_id), Js.s(ev, "fx"), Js.i(ev, "durationMs"), Js.s(ev, "summonId"), Js.i(ev, "count")))
		"mvpEnd":
			_hide_boss_bar()
			_mvp_id = ""
			for i: int in range(_monsters.size() - 1, -1, -1):
				_despawn(i, false)
			_show_banner(_pending_result, Color("8fdc6a"))


# ------------------------------------------------------------------ actors

func _make_actor(sprite_id: String, fps: float) -> AnimatedSprite2D:
	var s: AnimatedSprite2D = AnimatedSprite2D.new()
	s.sprite_frames = art.sprite_frames(sprite_id, fps)
	var size: Vector2i = art.frame_size(sprite_id)
	s.centered = false
	s.offset = Vector2(-size.x / 2.0, -size.y)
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


func _layout_party() -> void:
	var ground: float = lane.end.y - 2
	for i: int in _party.size():
		var m: AnimatedSprite2D = _party[i]
		m.scale = Vector2(px, px)
		# slot 0 is the front row (rightmost, closest to the monsters)
		m.position = Vector2(_party_front_x() - i * MEMBER_GAP * px, ground)
		m.position = m.position.round()
	for sm: Dictionary in _summons:
		var node: AnimatedSprite2D = sm["node"]
		var host: AnimatedSprite2D = _member(Js.i(sm, "member"))
		if is_instance_valid(node) and host != null:
			node.scale = Vector2(px, px)
			node.position = _summon_pos(host)


func _party_front_x() -> float:
	return lane.position.x + 14 * px + maxi(0, _party.size() - 1) * MEMBER_GAP * px


func _slot_x(slot: int) -> float:
	var first: float = _party_front_x() + 38 * px
	return first + slot * SLOT_W * px


func _max_slots() -> int:
	return clampi(int((lane.end.x - _party_front_x() - 40 * px) / (SLOT_W * px)), 1, 8)


func _spawn(monster_id: String, instant: bool = false) -> Dictionary:
	# a wide sprite (a boss) takes as many neighbouring slots as it needs, so it never
	# stands on top of the monsters beside it
	var span: int = slot_span(art.body_width("monster/%s" % monster_id))
	var slot: int = _free_slot(span)
	while slot < 0 and not _monsters.is_empty():
		_despawn(0, false)
		slot = _free_slot(span)
	slot = maxi(0, slot)
	var node: AnimatedSprite2D = _make_actor("monster/%s" % monster_id, FpsGovernor.IDLE_ANIM_FPS)
	var target: Vector2 = Vector2(_slot_x(slot) + (span - 1) * SLOT_W * 0.5 * px, lane.end.y - 2).round()
	add_child(node)
	if instant:
		# a cue's summon appears on an idle tick in place (no walk-in tween)
		node.position = target
	else:
		node.position = Vector2(minf(lane.end.x - 8, target.x + 40 * px), target.y).round()
		node.modulate = Color(1, 1, 1, 0)
		var tw: Tween = create_tween().set_parallel(true)
		tw.tween_property(node, "position", target, 0.5)
		tw.tween_property(node, "modulate:a", 1.0, 0.3)
	var mon: Dictionary = {"id": monster_id, "node": node, "slot": slot, "span": span, "born": Time.get_ticks_msec()}
	_monsters.append(mon)
	return mon


## Slots a sprite `frame_w` texels wide needs (one slot is SLOT_W texels; sprites may
## overhang a slot by SLOT_OVERHANG on each side).
static func slot_span(frame_w: int) -> int:
	return maxi(1, ceili((frame_w - SLOT_OVERHANG) / float(SLOT_W)))


## First slot of a free run of `span` slots, or -1 when the lane has none.
func _free_slot(span: int) -> int:
	var used: Dictionary = {}
	for mon: Dictionary in _monsters:
		for k: int in maxi(1, Js.i(mon, "span", 1)):
			used[Js.i(mon, "slot") + k] = true
	for first: int in range(0, _max_slots() - span + 1):
		var ok: bool = true
		for k: int in span:
			if used.has(first + k):
				ok = false
				break
		if ok:
			return first
	return -1


func _find(monster_id: String) -> int:
	for i: int in _monsters.size():
		if Js.s(_monsters[i], "id") == monster_id:
			return i
	return -1


func _kill(monster_id: String) -> void:
	var idx: int = _find(monster_id)
	if idx < 0:
		_spawn(monster_id)
		idx = _monsters.size() - 1
	var mon: Dictionary = _monsters[idx]
	var node: AnimatedSprite2D = mon["node"]
	var attacker: AnimatedSprite2D = _member(_swing % maxi(1, _party.size()))
	_swing += 1
	if attacker != null:
		_play_once(attacker, "attack")
		get_tree().create_timer(0.3).timeout.connect(_play_idle.bind(attacker))
	var hit_pos: Vector2 = node.position + Vector2(0, -art.frame_size("monster/%s" % monster_id).y * px * 0.5)
	_spark(hit_pos)
	var level: int = Js.i(data.record("monsters", monster_id), "level", 1) if data != null else 1
	# decorative number only: the kill itself was decided by the server
	var shown: int = maxi(1, level) * randi_range(9, 15)
	_float_text(hit_pos + Vector2(randf_range(-6, 6), -8), str(shown), Color.WHITE, 12)
	_play_once(node, "hurt")
	_last_death_pos[monster_id] = node.position
	_turret_shots(hit_pos)
	_despawn(idx, true)


func _despawn(idx: int, killed: bool) -> void:
	var mon: Dictionary = _monsters[idx]
	_monsters.remove_at(idx)
	var node: AnimatedSprite2D = mon["node"]
	var tw: Tween = create_tween()
	if killed:
		# hurt flash, then a squash into the ground while it fades (decoration only)
		tw.tween_interval(0.12)
		tw.tween_property(node, "scale", Vector2(px * 1.25, px * 0.55), 0.3).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_IN)
		tw.parallel().tween_property(node, "modulate", Color(1, 0.55, 0.5, 0), 0.3)
	else:
		tw.tween_property(node, "modulate:a", 0.0, 0.4)
	tw.tween_callback(node.queue_free)


func _member(i: int) -> AnimatedSprite2D:
	if i < 0 or i >= _party.size():
		return null
	return _party[i]


## Idle loops do not run on their own: every actor's idle frame is set from one shared
## clock (FpsGovernor.idle_tick, in _process), so an idle strip redraws exactly once per
## tick, on the same frame as the HUD's countdown and the guide pulse, however many actors
## stand on it and whenever they arrived.
func _play_idle(s: AnimatedSprite2D) -> void:
	if not is_instance_valid(s):
		return
	s.play("idle")
	s.speed_scale = 0.0
	_step_idle(s, FpsGovernor.idle_tick(Time.get_ticks_msec()))


## A one-shot animation (attack, hurt, down) plays at its own speed.
func _play_once(s: AnimatedSprite2D, anim: String) -> void:
	s.speed_scale = 1.0
	s.play(anim)


func _step_idle(s: AnimatedSprite2D, tick: int) -> void:
	if s.animation != &"idle":
		return
	var n: int = s.sprite_frames.get_frame_count("idle")
	if n > 1:
		s.frame = tick % n


func _step_idle_all(tick: int) -> void:
	for m: AnimatedSprite2D in _party:
		_step_idle(m, tick)
	for sm: Dictionary in _summons:
		var t: AnimatedSprite2D = sm["node"]
		if is_instance_valid(t):
			_step_idle(t, tick)
	for mon: Dictionary in _monsters:
		var node: AnimatedSprite2D = mon["node"]
		if is_instance_valid(node):
			_step_idle(node, tick)


func _focus_pos() -> Vector2:
	if not _monsters.is_empty():
		var node: AnimatedSprite2D = _monsters[0]["node"]
		return node.position
	return Vector2(_slot_x(0), lane.end.y - 2)


func _death_pos(monster_id: String) -> Vector2:
	if _last_death_pos.has(monster_id):
		var p: Vector2 = _last_death_pos[monster_id]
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
	l.position = Vector2(_party_front_x() + (reach + 4.0) * px, lane.end.y - 2 * px - (tallest - 4) * px).round()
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


## A short outlined label for TICK_FX_TICKS idle ticks (skill and summon names).
func _tick_label(pos: Vector2, text: String, color: Color) -> void:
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
	_tick_fx.append({"node": l, "left": TICK_FX_TICKS, "dy": -2.0 * px})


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
## brings the bookmark moths. Unknown fx or a monster not on the field show nothing.
func _ability_cue(monster_id: String, fx: String, duration_ms: int, summon_id: String = "", count: int = 0) -> void:
	var idx: int = _find(monster_id)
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
	if fx == "lights_out":
		# the dark first, so the cue's name and the jellies stay bright above it
		_lights_out(summon_id, count, duration_ms)
	# the angler's tide can land on the same tick as its lure, the codex's erase / chapter on
	# the same tick as a page turn or a burn: their names go one line lower
	var row: float = 14.0 if fx in ["abyss_tide", "erase_name", "forbidden_chapter"] else 0.0
	_tick_label(Vector2(node.position.x - half_w - 24, node.position.y - h * 0.45 + row), text, color)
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
			_summon_in_place(summon_id, count, duration_ms)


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
## monsters `summon_id` the server named appear in free monster slots (in place, no tween),
## glowing above the dark, for its `life_ms` (then they leave like a stale monster, or on
## their kill events). An id without art, or no id, brings none. A second lights-out while
## it is dark does not stack.
func _lights_out(summon_id: String, count: int, life_ms: int) -> void:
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
	_summon_in_place(summon_id, count, life_ms)


## The `count` monsters `summon_id` a cue names appear in free monster slots in place (no
## tween) for `life_ms` (then they leave like a stale monster, or on their kill events). An
## id without art, or no id, brings none.
func _summon_in_place(summon_id: String, count: int, life_ms: int) -> void:
	if summon_id.is_empty() or not art.has("monster/" + summon_id):
		return
	var span: int = slot_span(art.body_width("monster/" + summon_id))
	for _k: int in maxi(0, count):
		if _free_slot(span) < 0:
			break
		var mon: Dictionary = _spawn(summon_id, true)
		mon["life"] = maxi(STALE_MS, life_ms)


## Pages the codex's page-turn cue has counted this fight (tests, screenshots).
func codex_pages() -> int:
	return _codex_pages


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
	var ticks: int = maxi(1, roundi(duration_ms * FpsGovernor.IDLE_ANIM_FPS / 1000.0))
	var back: Callable = func() -> void:
		mon["burrowed"] = false
		if is_instance_valid(node):
			node.visible = true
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


## A summon stands just ahead of the front member (a ranged helper between the party and
## the first monster slot), so it never covers a party member.
func _summon_pos(host: AnimatedSprite2D) -> Vector2:
	return Vector2(_party_front_x() + SUMMON_DX * px, host.position.y).round()


## A party summon (event "summon", run on an idle tick) stands ahead of the party and
## leaves after `duration_ms` (the server's number), on an idle tick too; a new one from the
## same owner replaces the old. No tween: it only changes on frames that redraw anyway.
func _summon(member: int, summon_id: String, duration_ms: int) -> void:
	var host: AnimatedSprite2D = _member(member)
	var sprite_id: String = "summon/%s" % summon_id
	if host == null or not art.has(sprite_id):
		return
	for i: int in range(_summons.size() - 1, -1, -1):
		if Js.i(_summons[i], "member") == member:
			_unsummon(i)
	var node: AnimatedSprite2D = _make_actor(sprite_id, FpsGovernor.IDLE_ANIM_FPS)
	node.position = _summon_pos(host)
	add_child(node)
	# drawn first: the party and the monsters stand in front of it where they meet
	move_child(node, 0)
	var title: String = data.name_of("summons", summon_id) if data != null else summon_id
	_tick_label(node.position + Vector2(0, -20 * px), title, Color("f0cf6a"))
	var until: int = Time.get_ticks_msec() + maxi(0, duration_ms)
	_summon_serial += 1
	_summons.append({"id": summon_id, "node": node, "member": member, "until": until, "serial": _summon_serial})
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
	var node: AnimatedSprite2D = sm["node"]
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
	var attacker: AnimatedSprite2D = _member(_swing % maxi(1, _party.size()))
	_swing += 1
	if attacker != null:
		_play_once(attacker, "attack")
		get_tree().create_timer(0.3).timeout.connect(_play_idle.bind(attacker))
	_spark(node.position + Vector2(randf_range(-8, 8), -art.frame_size("monster/%s" % _mvp_id).y * px * 0.5))
	_monsters[idx]["born"] = Time.get_ticks_msec()


func _show_boss_bar(pct: float) -> void:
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
	_boss_bar.size = Vector2(w + 4, 8)
	_boss_bar.position = Vector2(_slot_x(0) - w * 0.5, lane.position.y + 4).round()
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
	var tw: Tween = create_tween()
	tw.tween_property(s, "modulate:a", 0.0, 0.25)
	tw.tween_callback(s.queue_free)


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
	var tw: Tween = create_tween()
	tw.tween_property(b, "modulate:a", alpha, 0.15)
	# the beam stands still while it holds: a timer, not a tween interval (FpsGovernor)
	tw.tween_callback(func() -> void: get_tree().create_timer(hold, false).timeout.connect(_fade_out.bind(b, 0.4)))


## Fades a still effect out and frees it (no-op when it is already gone).
func _fade_out(node: CanvasItem, seconds: float) -> void:
	if not is_instance_valid(node) or not is_inside_tree():
		return
	var tw: Tween = create_tween()
	tw.tween_property(node, "modulate:a", 0.0, seconds)
	tw.tween_callback(node.queue_free)


func _card(monster_id: String) -> void:
	var pos: Vector2 = _death_pos(monster_id) + Vector2(0, -12 * px)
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
	var flip: Tween = create_tween()
	flip.tween_property(icon, "scale:x", px, 0.15)
	flip.tween_property(icon, "scale:x", 0.0, 0.15)
	flip.tween_callback(func() -> void: icon.texture = face)
	flip.tween_property(icon, "scale:x", px, 0.15)
	card_shown.emit(monster_id)
	var tw: Tween = create_tween()
	tw.tween_property(g, "modulate:a", 0.9, 0.2)
	for _k: int in 3:
		tw.tween_property(g, "scale", Vector2(px * 1.4, px * 1.4), 0.35)
		tw.tween_property(g, "scale", Vector2(px, px), 0.35)
	tw.tween_property(g, "modulate:a", 0.0, 0.5)
	tw.tween_callback(g.queue_free)
	var tw2: Tween = create_tween()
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
	var tw: Tween = create_tween().set_parallel(true)
	# short and snappy: every running tween keeps the strip at its burst frame rate
	tw.tween_property(l, "position:y", l.position.y - 14, 0.7)
	tw.tween_property(l, "modulate:a", 0.0, 0.5).set_delay(0.3)
	tw.chain().tween_callback(l.queue_free)
