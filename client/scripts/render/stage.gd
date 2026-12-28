class_name Stage
extends Node2D
## Plays settle event scripts (GDD 11.3): monsters walk in on "spawn", the party strikes
## and the monster dies on "kill", rarity-colored beams on "drop", a gold glow on "card",
## reaction names, level-ups and knock-downs. Only kill / drop / card timing comes from
## the server; swings, hit sparks and damage numbers are pure decoration (random jitter
## is allowed in render/ only, CLAUDE.md 5).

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

var art: ArtLibrary
var data: ClientData
var queue: ScriptQueue = ScriptQueue.new()
var paused: bool = false
## Ground strip the actors stand on (local coordinates).
var lane: Rect2 = Rect2(0, 0, 640, 96)
var px: float = 2.0

var _party: Array[AnimatedSprite2D] = []
## Alive monsters: {"id", "node", "slot", "span", "born"} (slots slot .. slot + span - 1).
var _monsters: Array[Dictionary] = []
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
	for id: String in class_ids:
		var s: AnimatedSprite2D = _make_actor("class/%s" % id, FpsGovernor.IDLE_ANIM_FPS)
		add_child(s)
		_party.append(s)
	_layout_party()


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
		_idle_tick = tick
		_step_idle_all(tick)
	for ev: Dictionary in queue.pop_due(now):
		play_event(ev)
	for i: int in range(_monsters.size() - 1, -1, -1):
		var mon: Dictionary = _monsters[i]
		if now - Js.i(mon, "born") > STALE_MS and not (Js.s(mon, "id") == _mvp_id and now < _exclusive_until):
			_despawn(i, false)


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
			_float_text(_focus_pos() + Vector2(0, -28 * px), str(REACTION_NAMES.get(rid, rid)), Color("7fe0ff"), 11)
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


func _party_front_x() -> float:
	return lane.position.x + 14 * px + maxi(0, _party.size() - 1) * MEMBER_GAP * px


func _slot_x(slot: int) -> float:
	var first: float = _party_front_x() + 38 * px
	return first + slot * SLOT_W * px


func _max_slots() -> int:
	return clampi(int((lane.end.x - _party_front_x() - 40 * px) / (SLOT_W * px)), 1, 8)


func _spawn(monster_id: String) -> Dictionary:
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
	node.position = Vector2(minf(lane.end.x - 8, target.x + 40 * px), target.y).round()
	node.modulate = Color(1, 1, 1, 0)
	add_child(node)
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
