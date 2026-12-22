class_name Combat
extends RefCounted
## Headless battle simulation (GDD 5). step() advances one tick (cfg.tickRate
## per second). All randomness goes through `rng`; same seed + same inputs give
## the same result. Render code reads `party` / `monsters` and drains `events`.
##
## Event dictionaries: {"type", "t" (seconds), ...}; types: hit, miss, crit,
## kill, struck, tick, skill_cast, reaction, status, heal, death, revive, wave,
## boss, wipe, stuck, level_up, loot_roll.

## Undrained events beyond this are dropped oldest-first.
const MAX_EVENTS: int = 4096

var db: GameDb
var cfg: Dictionary
var rng: Rng
var map_id: String = ""
var map: Dictionary = {}

var tick: int = 0
var time: float = 0.0
var party: Array[Combatant] = []
var monsters: Array[Combatant] = []
var events: Array[Dictionary] = []
var record_events: bool = true
## GDD 5.5: after a wipe go back to the previous map. The sim turns this off
## to keep measuring one map.
var retreat_on_wipe: bool = true
## Party-side summons (e.g. crown_of_mochi). Monsters never target them.
var allies: Array[Combatant] = []
## Drop rolls (GDD 9.2); shares `rng`. Drops queue in `drops` when keep_drops.
var loot: Loot
var drops: Array[Dictionary] = []
var keep_drops: bool = true
## When set, dropped soul cards are added (and registered) here.
var card_book: CardBook
## Level-ups auto-allocate, auto-learn and promote to plan_class.
var auto_build: bool = true

var wave_index: int = 0
var progress: int = 0
var wave_delay: float = 0.0
var boss_uid: int = -1
var boss_started: float = 0.0
var mvp_next_at: float = -1.0
var last_stuck_reason: String = ""
## x of the party's front line (largest party x).
var front_x: float = 0.0

var totals: Dictionary = {}
var _uid: int = 0
var _tick_rate: int = 10
var _dt: float = 0.1
## {"at", "kind": "hit"|"zone", ...}
var _scheduled: Array[Dictionary] = []
## [time, element, amount] of damage the party took.
var _taken_log: Array[Array] = []
var _variants: Dictionary[String, Array] = {}


func _init(p_db: GameDb, seed_value: int, p_map_id: String, members: Array[Character],
		plans: Array[String] = []) -> void:
	db = p_db
	cfg = db.get_config("combat")
	rng = Rng.new(seed_value)
	loot = Loot.new(db, rng)
	_tick_rate = _i(cfg["tickRate"])
	_dt = 1.0 / float(_tick_rate)
	totals = {
		"kills": 0, "killsByTier": {}, "xp": 0, "gold": 0, "deaths": 0, "wipes": 0,
		"stuck": {}, "reactions": {}, "lootRolls": 0, "extraLootRolls": 0,
		"bossKills": 0, "mvpKills": 0, "bossKillSeconds": [], "damageDealt": 0.0,
		"levelUps": 0, "summonKills": 0, "damageTaken": 0.0,
		"drops": {}, "cards": 0, "runes": 0, "materials": 0, "legendaries": [],
		"firstLegendarySec": -1.0, "firstCardSec": -1.0,
	}
	for id: String in db.ids("monster"):
		var v: Dictionary = db.get_monster(id).get("variantOf", {})
		for base_id: Variant in v.get("monsterIds", []):
			if not _variants.has(str(base_id)):
				_variants[str(base_id)] = []
			_variants[str(base_id)].append(id)
	for i: int in members.size():
		var c: Combatant = Combatant.new()
		c.uid = _next_uid()
		c.side = Combatant.PARTY
		c.character = members[i]
		c.plan_class = plans[i] if i < plans.size() else ""
		party.append(c)
		refresh_member(c, true)
	_place_party()
	set_map(p_map_id)


func _next_uid() -> int:
	_uid += 1
	return _uid


func set_map(id: String) -> void:
	map_id = id
	map = db.get_map(id)
	monsters.clear()
	allies.clear()
	_scheduled.clear()
	progress = 0
	wave_delay = 0.0
	boss_uid = -1
	mvp_next_at = -1.0
	if map.has("mvpId"):
		mvp_next_at = time + _mvp_delay()


func _mvp_delay() -> float:
	var m: Dictionary = cfg["mvp"]
	return rng.float_range(_f(m["respawnMinMinutes"]),
			_f(m["respawnMaxMinutes"])) * 60.0


## Re-reads a party member's Character (after level-up, gear or buff change).
func refresh_member(c: Combatant, full: bool = false) -> void:
	var ch: Character = c.character
	ch.buffs = c.buffs
	var old_frac: float = c.hp_frac() if not full else 1.0
	var r: Dictionary = Stats.compute(ch, db, {"hpFrac": old_frac})
	c.stats = r["stats"]
	c.economy = r["economy"]
	c.effects = r["effects"]
	c.level = ch.level
	var cls: Dictionary = db.get_class_def(ch.class_id)
	c.record_id = ch.class_id
	c.row = cls.get("row", "front")
	c.damage_type = cls.get("damageType", "physical")
	c.ranged = c.row == "back"
	c.has_conditional = false
	for entry: Dictionary in c.effects.stats:
		var e: Dictionary = entry["effect"]
		if e.has("when"):
			c.has_conditional = true
	c.skill_bar = ch.skill_bar(db, _i(cfg["autoCast"]["maxSkills"]))
	if full:
		c.hp = c.max_hp()
		c.mp = c.max_mp()
		c.last_full_hp_time = time
	else:
		c.hp = minf(c.hp, c.max_hp())
		c.mp = minf(c.mp, c.max_mp())


func _place_party() -> void:
	var xs: Array = cfg["field"]["partyX"]
	var order: Array[Combatant] = []
	for c: Combatant in party:
		if c.row == "front":
			order.append(c)
	for c: Combatant in party:
		if c.row != "front":
			order.append(c)
	front_x = -INF
	for i: int in order.size():
		order[i].x = _f(xs[mini(i, xs.size() - 1)])
		front_x = maxf(front_x, order[i].x)


func drain_events() -> Array[Dictionary]:
	var out: Array[Dictionary] = events
	events = []
	return out


func _emit(type: String, data: Dictionary = {}) -> void:
	if not record_events:
		return
	data["type"] = type
	data["t"] = time
	events.append(data)
	if events.size() > MAX_EVENTS:
		events = events.slice(events.size() - MAX_EVENTS)


# ================================================================ main loop


func step() -> void:
	tick += 1
	time = float(tick) * _dt
	_update_timers()
	if tick % _tick_rate == 0:
		_per_second()
	_run_scheduled()
	_spawn_logic()
	_move_monsters()
	for c: Combatant in party:
		_act(c)
	for a: Combatant in allies:
		_act(a)
	for m: Combatant in monsters:
		_act(m)
	_cleanup()
	_check_boss_timeout()
	_check_wipe()


func run_seconds(seconds: float) -> void:
	var n: int = roundi(seconds * _tick_rate)
	for i: int in n:
		step()


func _update_timers() -> void:
	for c: Combatant in _all_units():
		if not c.alive:
			continue
		c.next_action = maxf(0.0, c.next_action - _dt)
		c.disabled_for = maxf(0.0, c.disabled_for - _dt)
		for sid: String in c.cooldowns:
			c.cooldowns[sid] = maxf(0.0, c.cooldowns[sid] - _dt)
		for key: String in c.trigger_cd:
			c.trigger_cd[key] = maxf(0.0, c.trigger_cd[key] - _dt)
		var expired: Array[String] = []
		for sid: String in c.statuses:
			var st: Dictionary = c.statuses[sid]
			var rem: float = st["remaining"]
			st["remaining"] = rem - _dt
			if rem - _dt <= 0.0:
				expired.append(sid)
		for sid: String in expired:
			c.statuses.erase(sid)
		if not c.buffs.is_empty():
			var changed: bool = false
			for i: int in range(c.buffs.size() - 1, -1, -1):
				var b: Dictionary = c.buffs[i]
				var left: float = b["remainingSec"]
				b["remainingSec"] = left - _dt
				if left - _dt <= 0.0:
					c.buffs.remove_at(i)
					changed = true
			if changed:
				_refresh_stats(c)
	for c: Combatant in party:
		if not c.alive and c.revive_at >= 0.0 and time >= c.revive_at:
			_revive(c)
	for m: Combatant in monsters:
		if m.alive and m.expire_at >= 0.0 and time >= m.expire_at:
			m.alive = false
	for a: Combatant in allies:
		if a.alive and a.expire_at >= 0.0 and time >= a.expire_at:
			a.alive = false


func _per_second() -> void:
	_emit("tick", {"second": tick / _tick_rate})
	var st: Dictionary = cfg["statuses"]
	for c: Combatant in _all_units():
		if not c.alive:
			continue
		if c.has_status("burn"):
			var b: Dictionary = c.statuses["burn"]
			var pct: float = _f(st["burn"]["dpsPct"])
			var power: float = b["power"]
			_dot(c, power * pct, "fire")
		if c.alive and c.has_status("poison"):
			var p: Dictionary = c.statuses["poison"]
			var pct2: float = _f(st["poison"]["dpsPctPerStack"])
			var power2: float = p["power"]
			var stacks: int = p["stacks"]
			_dot(c, power2 * pct2 * stacks, "poison")
		if not c.alive:
			continue
		if c.side == Combatant.PARTY:
			c.mp = minf(c.max_mp(), c.mp + c.stat("mpRegen"))
			if monsters.is_empty():
				var rest: Dictionary = cfg["wave"]
				_heal(c, c.max_hp() * _f(rest["restHpPctPerSec"]), false)
				c.mp = minf(c.max_mp(), c.mp + c.max_mp() * _f(rest["restMpPctPerSec"]))
			if c.stat("hpRegenPct") > 0.0:
				_heal(c, c.max_hp() * c.stat("hpRegenPct"), false)
			if c.has_conditional:
				var now_state: bool = _conditional_state(c)
				if now_state != c.low_hp_state:
					c.low_hp_state = now_state
					_refresh_stats(c)
		_fire(c, "tick", {"target": _nearest_enemy(c, INF)})
	var window: float = _f(cfg["death"]["resistWindowSec"])
	while not _taken_log.is_empty() and time - _f(_taken_log[0][0]) > window:
		_taken_log.pop_front()


## Whether any hpBelow-conditional stat effect currently applies.
func _conditional_state(c: Combatant) -> bool:
	for entry: Dictionary in c.effects.stats:
		var e: Dictionary = entry["effect"]
		var w: Variant = e.get("when")
		if w is Dictionary:
			var wd: Dictionary = w
			if wd.has("hpBelow") and c.hp_frac() < _f(wd["hpBelow"]):
				return true
	return false


func _refresh_stats(c: Combatant) -> void:
	if c.side == Combatant.PARTY:
		refresh_member(c)
	else:
		var r: Dictionary = MonsterStats.compute(c.record, cfg, c.tier, c.buffs)
		c.stats = r["stats"]
		c.hp = minf(c.hp, c.max_hp())


func _all_units() -> Array[Combatant]:
	var out: Array[Combatant] = []
	out.append_array(party)
	out.append_array(allies)
	out.append_array(monsters)
	return out


func _cleanup() -> void:
	for i: int in range(monsters.size() - 1, -1, -1):
		if not monsters[i].alive:
			monsters.remove_at(i)
	for i: int in range(allies.size() - 1, -1, -1):
		if not allies[i].alive:
			allies.remove_at(i)


# ================================================================ waves


func _spawn_logic() -> void:
	if not monsters.is_empty():
		return
	if wave_delay > 0.0:
		wave_delay -= _dt
		return
	wave_delay = _f(cfg["wave"]["nextWaveDelaySec"])
	wave_index += 1
	var spawn_x: float = _f(cfg["field"]["spawnX"])
	if map.has("mvpId") and mvp_next_at >= 0.0 and time >= mvp_next_at:
		mvp_next_at = -1.0
		var mvp: Combatant = _spawn(str(map["mvpId"]), spawn_x, "")
		boss_uid = mvp.uid
		boss_started = time
		_emit("boss", {"uid": mvp.uid, "id": mvp.record_id, "tier": "mvp"})
		return
	var need: int = _i(map.get("progressToBoss", 0))
	if need > 0 and progress >= need:
		progress = 0
		if map.has("bossId"):
			var boss: Combatant = _spawn(str(map["bossId"]), spawn_x, "")
			boss_uid = boss.uid
			boss_started = time
			_emit("boss", {"uid": boss.uid, "id": boss.record_id, "tier": "boss"})
			return
	var wc: Dictionary = cfg["wave"]
	var jitter: int = _i(wc["sizeJitter"])
	var size: int = clampi(roundi(_f(map.get("density", 3)))
			+ rng.int_range(-jitter, jitter),
			_i(wc["minSize"]), _i(wc["maxSize"]))
	var normals: Array[Dictionary] = []
	var elites: Array[Dictionary] = []
	for s: Variant in map.get("spawns", []):
		var sd: Dictionary = s
		var rec: Dictionary = db.get_monster(str(sd["monsterId"]))
		if rec.get("tier") == "elite":
			elites.append(sd)
		else:
			normals.append(sd)
	var spacing: float = _f(cfg["field"]["spawnSpacing"])
	var start: int = 0
	if rng.chance(_f(map.get("eliteRate", 0.0))):
		if not elites.is_empty():
			_spawn(str(rng.weighted(elites)["monsterId"]), spawn_x, "")
		elif not normals.is_empty():
			_spawn(str(rng.weighted(normals)["monsterId"]), spawn_x, "elite")
		start = 1
	for i: int in range(start, size):
		if normals.is_empty():
			break
		var id: String = rng.weighted(normals)["monsterId"]
		if _variants.has(id):
			for vid: Variant in _variants[id]:
				var v: Dictionary = db.get_monster(str(vid))["variantOf"]
				if rng.chance(_f(v.get("chance", 0.0)) * (1.0 + _party_economy("variantFind"))):
					id = str(vid)
					break
		_spawn(id, spawn_x + spacing * float(i), "")
	_emit("wave", {"index": wave_index, "size": monsters.size()})


func _spawn(id: String, x: float, tier_override: String) -> Combatant:
	var rec: Dictionary = db.get_monster(id)
	var m: Combatant = Combatant.new()
	m.uid = _next_uid()
	m.side = Combatant.MONSTER
	m.record_id = id
	m.record = rec
	var r: Dictionary = MonsterStats.compute(rec, cfg, tier_override)
	m.stats = r["stats"]
	m.effects = r["effects"]
	m.economy = r["economy"]
	m.tier = r["tier"]
	m.level = rec.get("level", 1)
	m.race = rec.get("race", "")
	m.element = rec.get("element", "none")
	m.size = rec.get("size", "medium")
	m.ranged = rec.get("behavior") == "ranged"
	m.x = x
	m.hp = m.max_hp()
	m.last_full_hp_time = time
	m.next_action = 1.0 / maxf(0.1, m.stat("aps"))
	monsters.append(m)
	return m


## Sum of an economy stat over the party (goldFind, magicFind, ...).
func _party_economy(key: String) -> float:
	var total: float = 0.0
	for c: Combatant in party:
		total += c.economy.get(key, 0.0)
	return total


# ================================================================ movement / targeting


func _move_monsters() -> void:
	var speed: float = _f(cfg["field"]["monsterSpeed"])
	var slow: float = _f(cfg["statuses"]["freeze"]["slowPct"])
	for m: Combatant in monsters:
		if not m.alive or m.disabled_for > 0.0:
			continue
		if _monster_target(m) == null:
			continue
		var stop: float = front_x + _range(m)
		if m.x <= stop:
			continue
		var v: float = speed * (1.0 - slow if m.has_status("freeze") else 1.0)
		m.x = maxf(stop, m.x - v * _dt)


func _range(c: Combatant) -> float:
	var f: Dictionary = cfg["field"]
	if c.side == Combatant.MONSTER:
		return _f(f["monsterRangedRange"] if c.ranged else f["meleeRange"])
	return _f(f["rangedRange"] if c.ranged else f["meleeRange"])


## GDD 5.1: front row takes frontShare of monster threat, back row the rest.
func _monster_target(m: Combatant) -> Combatant:
	var cur: Combatant = _unit(m.target_uid)
	if cur != null and cur.alive:
		return cur
	var front: Array[Combatant] = []
	var back: Array[Combatant] = []
	for c: Combatant in party:
		if c.alive:
			(front if c.row == "front" else back).append(c)
	if front.is_empty() and back.is_empty():
		m.target_uid = -1
		return null
	var share: float = _f(cfg["threat"]["frontShare"])
	var weights: Array[float] = []
	var pool: Array[Combatant] = []
	for c: Combatant in front:
		pool.append(c)
		weights.append((share if not back.is_empty() else 1.0) / float(front.size())
				* maxf(0.0, 1.0 + c.stat("threat")))
	for c: Combatant in back:
		pool.append(c)
		weights.append((1.0 - share if not front.is_empty() else 1.0) / float(back.size())
				* maxf(0.0, 1.0 + c.stat("threat")))
	var pick: Combatant = pool[rng.weighted_index(weights)]
	m.target_uid = pick.uid
	return pick


func _unit(uid: int) -> Combatant:
	if uid < 0:
		return null
	for c: Combatant in party:
		if c.uid == uid:
			return c
	for m: Combatant in monsters:
		if m.uid == uid:
			return m
	for a: Combatant in allies:
		if a.uid == uid:
			return a
	return null


func _enemies(c: Combatant) -> Array[Combatant]:
	return monsters if c.side == Combatant.PARTY else party


func _allies(c: Combatant) -> Array[Combatant]:
	return party if c.side == Combatant.PARTY else monsters


## Where c measures its reach from. Monsters never pass the party's front line,
## so party melee reaches from the front line and monsters measure to it;
## ranged party members shoot from their own spot.
func _origin(c: Combatant) -> float:
	if c.side == Combatant.PARTY and c.ranged:
		return c.x
	return front_x


## Closest living enemy within `reach` of c (ties: list order).
func _nearest_enemy(c: Combatant, reach: float) -> Combatant:
	var best: Combatant = null
	var best_d: float = INF
	var o: float = _origin(c)
	for e: Combatant in _enemies(c):
		if not e.alive:
			continue
		var d: float = absf(e.x - o) if c.side == Combatant.PARTY else absf(c.x - front_x)
		if d <= reach and d < best_d:
			best = e
			best_d = d
	return best


func _enemies_near(c: Combatant, x: float, radius: float) -> Array[Combatant]:
	var out: Array[Combatant] = []
	for e: Combatant in _enemies(c):
		if e.alive and absf(e.x - x) <= radius:
			out.append(e)
	return out


# ================================================================ actions


func _act(c: Combatant) -> void:
	if not c.alive or c.disabled_for > 0.0 or c.next_action > 0.0:
		return
	var target: Combatant
	if c.side == Combatant.MONSTER:
		target = _monster_target(c)
		if target == null or c.x - front_x > _range(c) + 0.0001:
			return
	else:
		target = _nearest_enemy(c, _range(c))
		if target == null:
			return
		for sid: String in c.skill_bar:
			if _can_cast(c, sid, target):
				_cast(c, sid, target, 1.0, false, false)
				c.next_action = 1.0 / maxf(0.1, c.stat("aps"))
				return
	_deal(c, target, {"mult": 1.0, "basic": true})
	c.next_action = 1.0 / maxf(0.1, c.stat("aps"))


func _runes_of(c: Combatant, sid: String) -> Dictionary:
	var mods: Dictionary = {"multiplierScale": 1.0, "projectiles": 1, "aoeRadiusAdd": 0.0,
			"echoChance": 0.0, "leechPct": 0.0}
	var list: Array = c.effects.skill_runes.get(sid, [])
	for r: Variant in list:
		var rd: Dictionary = r
		var m: Dictionary = rd.get("mods", {})
		for k: Variant in m:
			match str(k):
				"multiplierScale":
					var a: float = mods["multiplierScale"]
					mods["multiplierScale"] = a * _f(m[k])
				"aoeRadiusAdd", "echoChance", "leechPct":
					var b: float = mods[k]
					mods[k] = b + _f(m[k])
				_:
					mods[k] = m[k]
	return mods


func _mp_cost(sk: Dictionary, lv: int) -> float:
	return EffectSet.value_at(sk.get("mpCost", 0.0), lv)


func _can_cast(c: Combatant, sid: String, target: Combatant) -> bool:
	var sk: Dictionary = db.get_skill(sid)
	var lv: int = c.character.skill_level(sid)
	if lv <= 0 or c.cooldowns.get(sid, 0.0) > 0.0:
		return false
	if _runes_of(c, sid).has("triggerOn"):
		return false
	if c.mp < _mp_cost(sk, lv):
		return false
	if _is_heal_skill(sk):
		var th: float = _f(sk.get("healThreshold",
				cfg["autoCast"]["healThreshold"]))
		for a: Combatant in party:
			if a.alive and a.hp_frac() < th:
				return true
		return false
	return target != null


func _is_heal_skill(sk: Dictionary) -> bool:
	for e: Variant in sk.get("effects", []):
		var ed: Dictionary = e
		var a: Dictionary = ed.get("action", {})
		if a.get("do") == "heal":
			return true
	return false


func _cast(c: Combatant, sid: String, target: Combatant, scale: float, echo: bool,
		free: bool) -> void:
	var sk: Dictionary = db.get_skill(sid)
	var lv: int = c.character.skill_level(sid)
	var mods: Dictionary = _runes_of(c, sid)
	if not free:
		c.mp -= _mp_cost(sk, lv)
		var cap: float = _f(cfg["autoCast"]["cooldownReductionCap"])
		var cdr: float = clampf(c.stat("cooldownReduction"), 0.0, cap)
		c.cooldowns[sid] = _f(sk.get("cooldownSec", 0.0)) * (1.0 - cdr)
	_emit("skill_cast", {"src": c.uid, "skill": sid, "dst": target.uid if target else -1})
	_fire(c, "skillCast", {"target": target, "skill": sid, "level": lv})
	if sk.has("multiplier") and target != null:
		var mult: float = EffectSet.value_at(sk["multiplier"], lv) * scale \
				* _f(mods["multiplierScale"])
		var element: String = mods.get("element", sk.get("element", "none"))
		var targets: Array[Combatant] = _skill_targets(c, sk, target, mods)
		var hits: int = _i(sk.get("hits", 1))
		var chance: float = _f(sk.get("statusChance", 0.0))
		var opts: Dictionary = {
			"mult": mult, "dtype": sk.get("damageType", c.damage_type), "element": element,
			"skill": sid, "level": lv, "statusChance": chance,
			"statusStacks": sk.get("statusStacks", 1), "leech": mods["leechPct"],
		}
		for t: Combatant in targets:
			for h: int in hits:
				if not t.alive:
					break
				_deal(c, t, opts.duplicate())
				if mods.has("delayedHit"):
					var dh: Dictionary = mods["delayedHit"]
					var o2: Dictionary = opts.duplicate()
					o2["mult"] = mult * _f(dh["multiplier"])
					o2["skill"] = ""
					_scheduled.append({"at": time + _f(dh["delaySec"]),
							"kind": "hit", "src": c.uid, "dst": t.uid, "opts": o2})
	if not echo and rng.chance(_f(mods["echoChance"]) + c.stat("echoChance")):
		var again: Combatant = target if target != null and target.alive \
				else _nearest_enemy(c, _range(c))
		if again != null or not sk.has("multiplier"):
			_cast(c, sid, again, scale, true, true)


func _skill_targets(c: Combatant, sk: Dictionary, target: Combatant,
		mods: Dictionary) -> Array[Combatant]:
	var out: Array[Combatant] = []
	match str(sk.get("target", "single")):
		"single":
			out.append(target)
			var n: int = _i(mods["projectiles"])
			if n > 1:
				var o: float = _origin(c)
				var others: Array[Combatant] = _enemies_near(c, o, _range(c))
				others.sort_custom(func(a: Combatant, b: Combatant) -> bool:
					return absf(a.x - o) < absf(b.x - o))
				for e: Combatant in others:
					if out.size() >= n:
						break
					if not out.has(e):
						out.append(e)
				while out.size() < n:
					out.append(target)
		"aoe":
			var r: float = _f(sk.get("aoeRadius", 1.0)) \
					+ _f(mods["aoeRadiusAdd"])
			out = _enemies_near(c, target.x, r)
		"chain":
			out.append(target)
			var radius: float = _f(cfg["field"]["chainRadius"])
			var count: int = _i(sk.get("chainTargets", 1))
			var last: Combatant = target
			while out.size() < count:
				var nxt: Combatant = null
				var best: float = INF
				for e: Combatant in _enemies_near(c, last.x, radius):
					var d: float = absf(e.x - last.x)
					if not out.has(e) and d < best:
						nxt = e
						best = d
				if nxt == null:
					break
				out.append(nxt)
				last = nxt
		"line":
			out = _enemies_near(c, _origin(c), _range(c))
	return out


func _run_scheduled() -> void:
	if _scheduled.is_empty():
		return
	var keep: Array[Dictionary] = []
	var due: Array[Dictionary] = []
	for s: Dictionary in _scheduled:
		var at: float = s["at"]
		if at <= time + 0.0001:
			due.append(s)
		else:
			keep.append(s)
	_scheduled = keep
	for s: Dictionary in due:
		var src: Combatant = _unit(_i(s["src"]))
		if src == null or not src.alive:
			continue
		if s["kind"] == "hit":
			var dst: Combatant = _unit(_i(s["dst"]))
			if dst != null and dst.alive:
				var o: Dictionary = s["opts"]
				_deal(src, dst, o)
		elif s["kind"] == "zone":
			var amount: float = s["amount"]
			var zx: float = s["x"]
			var zr: float = s["radius"]
			var kb: float = s["knockback"]
			for e: Combatant in _enemies_near(src, zx, zr):
				_apply_damage(src, e, amount, "wind", {"depth": 3})
				if e.side == Combatant.MONSTER:
					e.x += kb
			var left: int = s["left"]
			if left > 1:
				var nxt: Dictionary = s.duplicate()
				nxt["left"] = left - 1
				nxt["at"] = time + 1.0
				_scheduled.append(nxt)


# ================================================================ damage


func _power(c: Combatant, dtype: String) -> float:
	return c.stat("matk") if dtype == "magic" else c.stat("atk")


## Resolves one hit (GDD 5.2) including reactions (5.4) and status. opts:
## mult, dtype, element, basic, skill, level, statusChance, statusStacks,
## leech, depth. Returns damage dealt (0 on miss).
func _deal(src: Combatant, dst: Combatant, opts: Dictionary) -> float:
	if not dst.alive:
		return 0.0
	var dcfg: Dictionary = cfg["damage"]
	var dtype: String = opts.get("dtype", src.damage_type)
	var element: String = opts.get("element",
			src.element if src.side == Combatant.MONSTER else "none")
	var depth: int = opts.get("depth", 0)
	if dtype == "physical":
		var hc: float = Damage.hit_chance(cfg, src.stat("hit"), dst.stat("flee"))
		if not rng.chance(hc):
			_emit("miss", {"src": src.uid, "dst": dst.uid})
			return 0.0
	var reaction: String = ""
	if depth == 0 and element != "none":
		reaction = _reaction_for(dst, element)
	var mult: float = _f(opts.get("mult", 1.0))
	var raw: float = _power(src, dtype) * mult
	var mods: float = Damage.element_mod(cfg, element, dst.element, dst.race)
	var view: Dictionary = dst.filter_view()
	view["damageType"] = dtype
	mods *= 1.0 + Damage.damage_vs_bonus(src.effects, view)
	mods *= 1.0 + src.stat("damageBonus")
	if element != "none":
		mods *= 1.0 + src.stat("dmg_" + element)
		mods *= maxf(0.0, 1.0 - dst.stat("res_" + element))
	mods *= _taken_mult(dst)
	var defense: float = dst.stat("mdef") if dtype == "magic" else dst.stat("def")
	defense *= 1.0 - clampf(src.stat("defIgnore"), 0.0, 1.0)
	var mitig: float = Damage.mitigation(cfg, defense)
	var crit_chance: float = src.stat("critChance")
	if dtype == "magic":
		crit_chance += src.stat("magicCrit")
	var low: float = src.stat("critVsLowHp")
	var crit: bool = reaction == "shatter" or (low > 0.0 and dst.hp_frac() < low) \
			or rng.chance(crit_chance)
	var dmg: float = raw * mods * mitig
	if crit:
		dmg *= maxf(1.0, src.stat("critDmg"))
	if opts.get("basic", false) and rng.chance(src.stat("basicDoubleChance")):
		dmg *= 2.0
	dmg *= rng.float_range(_f(dcfg["varianceMin"]),
			_f(dcfg["varianceMax"]))
	var dealt: float = _apply_damage(src, dst, dmg, element, opts)
	_emit("crit" if crit else "hit", {"src": src.uid, "dst": dst.uid, "amount": dealt,
			"element": element, "skill": opts.get("skill", "")})
	if depth == 0:
		var ctx: Dictionary = {"target": dst, "element": element, "amount": dealt,
				"skill": opts.get("skill", ""), "level": opts.get("level", 1)}
		_fire(src, "hit", ctx)
		if crit:
			_fire(src, "crit", ctx)
	var steal: float = src.stat("lifesteal") + _f(opts.get("leech", 0.0))
	if dtype == "physical":
		steal += src.stat("physicalLifesteal")
	if steal > 0.0 and src.alive:
		_heal(src, dealt * steal, false)
	if reaction != "":
		_react(src, dst, reaction, dealt)
	if depth == 0 and dst.alive and element != "none":
		var chance: float = _f(opts.get("statusChance", 0.0))
		if src.side == Combatant.PARTY:
			if chance > 0.0:
				chance += src.stat("statusChance")
		elif opts.get("basic", false):
			chance = _f(dcfg["monsterBasicStatusChance"])
		var from_el: Dictionary = cfg["statuses"]["fromElement"]
		if from_el.has(element) and rng.chance(chance):
			_apply_status(src, dst, str(from_el[element]),
					_i(opts.get("statusStacks", 1)), -1.0, 0.0, dtype)
	return dealt


## Lowers hp (shield first), records damage taken, fires struck / hpBelow /
## death / kill. Returns the amount applied.
func _apply_damage(src: Combatant, dst: Combatant, amount: float, element: String,
		opts: Dictionary) -> float:
	if not dst.alive or amount <= 0.0:
		return 0.0
	var a: float = amount
	if dst.shield > 0.0:
		var absorbed: float = minf(dst.shield, a)
		dst.shield -= absorbed
		a -= absorbed
	if dst.hp >= dst.max_hp() - 0.0001:
		dst.last_full_hp_time = time
	dst.hp -= a
	if src != null and src.side == Combatant.PARTY:
		totals["damageDealt"] = _f(totals["damageDealt"]) + amount
	if dst.side == Combatant.PARTY and not dst.is_summon:
		_taken_log.append([time, element, amount])
		totals["damageTaken"] = _f(totals["damageTaken"]) + amount
	var depth: int = opts.get("depth", 0)
	if depth == 0 and dst.alive:
		_emit("struck", {"src": src.uid if src else -1, "dst": dst.uid, "amount": amount})
		_fire(dst, "struck", {"target": src, "element": element, "amount": amount})
		if dst.side == Combatant.PARTY and src != null:
			_trigger_runes(dst, src)
	if dst.hp > 0.0:
		_check_hp_below(dst)
		return amount
	_die(dst, src)
	return amount


func _dot(c: Combatant, amount: float, element: String) -> void:
	var m: float = Damage.element_mod(cfg, element, c.element, c.race) * _taken_mult(c)
	_apply_damage(null, c, amount * m, element, {"depth": 3})


## Damage-taken multiplier from shock and mark.
func _taken_mult(dst: Combatant) -> float:
	var taken: float = 1.0
	if dst.has_status("shock"):
		taken += _f(cfg["statuses"]["shock"]["damageTakenPct"])
	if dst.has_status("mark"):
		var mk: Dictionary = dst.statuses["mark"]
		taken += _f(mk["value"])
	return taken


func _heal(c: Combatant, amount: float, show: bool = true) -> void:
	if not c.alive or amount <= 0.0:
		return
	var mult: float = 1.0 + c.stat("healTaken")
	if c.has_status("curse"):
		mult += _f(cfg["statuses"]["curse"]["healTakenPct"])
	var before: float = c.hp
	c.hp = minf(c.max_hp(), c.hp + amount * maxf(0.0, mult))
	if c.hp >= c.max_hp() - 0.0001:
		c.last_full_hp_time = time
	if show and c.hp > before:
		_emit("heal", {"dst": c.uid, "amount": c.hp - before})


func _die(dst: Combatant, killer: Combatant) -> void:
	dst.alive = false
	dst.hp = 0.0
	dst.shield = 0.0
	_emit("death", {"uid": dst.uid, "id": dst.record_id})
	# statuses stay readable for death / kill triggers (e.g. frost_bloom)
	_fire(dst, "death", {"target": killer})
	if killer != null and killer.alive:
		_emit("kill", {"src": killer.uid, "dst": dst.uid})
		_fire(killer, "kill", {"target": dst})
	if dst.side == Combatant.MONSTER:
		for p: Combatant in party:
			if p.alive:
				_fire(p, "enemyDeath", {"target": dst})
	dst.statuses.clear()
	if dst.side == Combatant.PARTY and dst.is_summon:
		return
	if dst.side == Combatant.PARTY:
		totals["deaths"] = _i(totals["deaths"]) + 1
		dst.revive_at = time + _f(cfg["death"]["reviveSec"])
		var window: float = _f(cfg["death"]["burstWindowSec"])
		dst.burst_death = time - dst.last_full_hp_time <= window
		return
	_on_monster_killed(dst)


func _on_monster_killed(m: Combatant) -> void:
	if m.is_summon:
		totals["summonKills"] = _i(totals.get("summonKills", 0)) + 1
		if cfg["summonRewards"] != true:
			return
	totals["kills"] = _i(totals["kills"]) + 1
	var by_tier: Dictionary = totals["killsByTier"]
	by_tier[m.tier] = _i(by_tier.get(m.tier, 0)) + 1
	if m.uid == boss_uid:
		boss_uid = -1
		var secs: Array = totals["bossKillSeconds"]
		secs.append(snappedf(time - boss_started, 0.1))
		if m.tier == "mvp":
			totals["mvpKills"] = _i(totals["mvpKills"]) + 1
			mvp_next_at = time + _mvp_delay()
		else:
			totals["bossKills"] = _i(totals["bossKills"]) + 1
	elif not m.is_summon and (m.tier == "normal" or m.tier == "elite"):
		progress += 1
	totals["lootRolls"] = _i(totals["lootRolls"]) + 1
	_emit("loot_roll", {"uid": m.uid, "id": m.record_id, "tier": m.tier})
	var xp_gain: float = m.stat("xp")
	var gold_find: float = m.economy.get("goldFind", 0.0)
	for c: Combatant in party:
		gold_find += c.economy.get("goldFind", 0.0)
	var gc: Dictionary = cfg["monster"]["gold"]
	var gold: int = roundi(m.stat("gold") * rng.float_range(
			_f(gc["varianceMin"]), _f(gc["varianceMax"]))
			* (1.0 + gold_find))
	totals["gold"] = _i(totals["gold"]) + gold
	_roll_loot(m)
	for c: Combatant in party:
		var amount: int = roundi(xp_gain * (1.0 + _f(c.economy.get("xpGain", 0.0))))
		totals["xp"] = _i(totals["xp"]) + amount
		_grant_xp(c, amount)


func _roll_loot(m: Combatant) -> void:
	var got: Array[Dictionary] = loot.roll_kill(m.record, m.tier, map_id,
			_party_economy("magicFind"), _party_economy("cardFind"))
	_record_drops(got)
	if not got.is_empty():
		_emit("drops", {"uid": m.uid, "count": got.size()})


func _record_drops(got: Array[Dictionary]) -> void:
	var by_rarity: Dictionary = totals["drops"]
	for d: Dictionary in got:
		match str(d["kind"]):
			"item":
				var it: Dictionary = d["item"]
				var r: String = it["rarity"]
				by_rarity[r] = _i(by_rarity.get(r, 0)) + 1
				if r == "legendary":
					var legs: Array = totals["legendaries"]
					legs.append(it["legendaryId"])
					if _f(totals["firstLegendarySec"]) < 0.0:
						totals["firstLegendarySec"] = time
			"card":
				totals["cards"] = _i(totals["cards"]) + 1
				if card_book != null and card_book.add(str(d["id"])):
					totals["newCards"] = _i(totals.get("newCards", 0)) + 1
					_apply_book_bonus()
				if _f(totals["firstCardSec"]) < 0.0:
					totals["firstCardSec"] = time
			"rune":
				totals["runes"] = _i(totals["runes"]) + 1
			"material":
				totals["materials"] = _i(totals["materials"]) + _i(d.get("count", 1))
		if keep_drops:
			drops.append(d)
	var cap: int = _i(db.get_config("loot")["maxDropsQueued"])
	if drops.size() > cap:
		drops = drops.slice(drops.size() - cap)


## Re-applies completed card-book pages to every party member.
func _apply_book_bonus() -> void:
	var bonus: Array[Dictionary] = card_book.bonus_effects(db)
	for c: Combatant in party:
		if c.character != null and c.character.bonus_effects.size() != bonus.size():
			c.character.bonus_effects = bonus
			refresh_member(c)


func drain_drops() -> Array[Dictionary]:
	var out: Array[Dictionary] = drops
	drops = []
	return out


func _grant_xp(c: Combatant, amount: int) -> void:
	var ch: Character = c.character
	var gained: int = ch.add_xp(db, amount)
	if gained <= 0:
		return
	totals["levelUps"] = _i(totals["levelUps"]) + gained
	if auto_build:
		if c.plan_class != "" and ch.can_promote(db, c.plan_class) == "":
			ch.promote(db, c.plan_class)
		ch.auto_allocate(db)
		ch.auto_learn_skills(db)
	var row_before: String = c.row
	refresh_member(c)
	if c.row != row_before:
		_place_party()
	_emit("level_up", {"uid": c.uid, "level": ch.level, "class": ch.class_id})


func _revive(c: Combatant) -> void:
	c.alive = true
	c.burst_death = false
	c.hp_below_fired.clear()
	c.revive_at = -1.0
	c.hp = c.max_hp()
	c.last_full_hp_time = time
	c.statuses.clear()
	c.disabled_for = 0.0
	c.next_action = 0.0
	_emit("revive", {"uid": c.uid})


# ================================================================ statuses / reactions


## Applies a status. duration < 0 uses the default (cfg.statuses.durationSec).
func _apply_status(src: Combatant, dst: Combatant, sid: String, stacks: int,
		duration: float, value: float, dtype: String = "") -> void:
	if not dst.alive:
		return
	var st: Dictionary = cfg["statuses"]
	var dur: float = duration if duration > 0.0 else _f(st["durationSec"])
	var cur: Dictionary = dst.statuses.get(sid, {"stacks": 0, "remaining": 0.0,
			"power": 0.0, "value": 0.0})
	cur["remaining"] = maxf(_f(cur["remaining"]), dur)
	cur["value"] = maxf(_f(cur["value"]), value)
	if src != null:
		cur["power"] = maxf(_f(cur["power"]),
				_power(src, dtype if dtype != "" else src.damage_type))
	var n: int = _i(cur["stacks"]) + maxi(1, stacks)
	match sid:
		"poison":
			n = mini(n, _i(st["poison"]["maxStacks"]))
		"freeze":
			var fz: Dictionary = st["freeze"]
			if n >= _i(fz["freezeAtStacks"]):
				n = 0
				dst.disabled_for = maxf(dst.disabled_for,
						_f(fz["freezeSec"]))
		"bind":
			var root: float = duration if duration > 0.0 \
					else _f(st["bind"]["rootSec"])
			dst.disabled_for = maxf(dst.disabled_for, root)
		"stun":
			dst.disabled_for = maxf(dst.disabled_for, dur)
	cur["stacks"] = n
	dst.statuses[sid] = cur
	_emit("status", {"dst": dst.uid, "status": sid, "stacks": n})


## The reaction an incoming element would trigger on dst, or "".
func _reaction_for(dst: Combatant, element: String) -> String:
	var re: Dictionary = cfg["reactions"]
	for rid: String in Schema.REACTION_IDS:
		var r: Dictionary = re[rid]
		if r["element"] == element and dst.has_status(str(r["status"])):
			return rid
	return ""


## GDD 5.4: consumes the status and applies the reaction's effect.
## Reaction damage is a share of this hit's damage, already mitigated.
func _react(src: Combatant, dst: Combatant, rid: String, dealt: float) -> void:
	var r: Dictionary = cfg["reactions"][rid]
	var status: String = r["status"]
	var stacks: int = 0
	if dst.has_status(status):
		stacks = dst.statuses[status]["stacks"]
	dst.statuses.erase(status)
	var times: int = 2 if rng.chance(src.stat("reactionEcho")) else 1
	for n: int in times:
		var reacts: Dictionary = totals["reactions"]
		reacts[rid] = _i(reacts.get(rid, 0)) + 1
		_emit("reaction", {"id": rid, "src": src.uid, "dst": dst.uid, "echo": n > 0})
		_reaction_effect(src, dst, rid, dealt, stacks)


func _reaction_effect(src: Combatant, dst: Combatant, rid: String, dealt: float,
		stacks: int) -> void:
	var r: Dictionary = cfg["reactions"][rid]
	var no_chain: Dictionary = {"depth": 1}
	match rid:
		"steam_burst":
			var amount: float = dealt * _f(r["multiplier"])
			for e: Combatant in _enemies_near(src, dst.x, _f(r["radius"])):
				_apply_damage(src, e, amount, "fire", no_chain)
		"shatter":
			pass  # forced crit, handled in _deal
		"toxic_ignite":
			var per: float = _f(r["perStack"])
			_apply_damage(src, dst, dealt * per * maxi(1, stacks), "poison", no_chain)
		"conduct":
			var share: float = _f(r["share"])
			var radius: float = _f(cfg["field"]["conductRadius"])
			var others: Array[Combatant] = _enemies_near(src, dst.x, radius)
			others.erase(dst)
			others.sort_custom(func(a: Combatant, b: Combatant) -> bool:
				return absf(a.x - dst.x) < absf(b.x - dst.x))
			var n: int = _i(r["targets"])
			for i: int in mini(n, others.size()):
				_apply_damage(src, others[i], dealt * share, "lightning", no_chain)
		"purify":
			_apply_damage(src, dst, dealt * _f(r["multiplier"]), "holy",
					no_chain)
		"gale":
			var ticks: int = roundi(_f(r["durationSec"]))
			_scheduled.append({"at": time + 1.0, "kind": "zone", "src": src.uid, "x": dst.x,
					"radius": _f(r["radius"]),
					"amount": dealt * _f(r["multiplier"]),
					"knockback": _f(r["knockback"]), "left": ticks})


# ================================================================ triggers


## Fires owner's trigger effects for event `on`. ctx: target, element, skill,
## level, amount. Skill-own effects fire only for that skill's cast / hits.
func _fire(owner: Combatant, on: String, ctx: Dictionary) -> void:
	var depth: int = ctx.get("depth", 0)
	if depth > 2:
		return
	for entry: Dictionary in owner.effects.triggers:
		var te: Dictionary = entry["effect"]
		_try_trigger(owner, te, _i(entry["level"]), str(entry["source"]), on, ctx)
	var sid: String = ctx.get("skill", "")
	if sid != "" and (on == "skillCast" or on == "hit"):
		var sk: Dictionary = db.get_skill(sid)
		var lv: int = ctx.get("level", 1)
		for e: Variant in sk.get("effects", []):
			var ed: Dictionary = e
			if ed.get("kind") == "trigger":
				_try_trigger(owner, ed, lv, "skill:" + sid, on, ctx)


func _try_trigger(owner: Combatant, e: Dictionary, level: int, source: String, on: String,
		ctx: Dictionary) -> void:
	if e.get("on") != on or on == "hpBelow":
		return
	var act: Dictionary = e.get("action", {})
	var key: String = "%s|%s|%d" % [source, on, e.hash()]
	var w: Dictionary = e.get("when", {})
	if w.has("attackKind"):
		var is_skill: bool = str(ctx.get("skill", "")) != ""
		if is_skill != (w["attackKind"] == "skill"):
			return
	if w.has("attackElement") and ctx.get("element", "") != w["attackElement"]:
		return
	var tgt: Variant = ctx.get("target")
	if w.has("targetStatus"):
		if not (tgt is Combatant):
			return
		var tc: Combatant = tgt
		if not tc.has_status(str(w["targetStatus"])):
			return
	if owner.trigger_cd.get(key, 0.0) > 0.0:
		return
	if e.has("everyN"):
		var n: int = owner.trigger_count.get(key, 0) + 1
		owner.trigger_count[key] = n
		if n % _i(e["everyN"]) != 0:
			return
	if not rng.chance(EffectSet.value_at(e.get("chance", 1.0), level)):
		return
	if e.has("cooldownSec"):
		owner.trigger_cd[key] = _f(e["cooldownSec"])
	_do_action(owner, act, level, ctx)


func _check_hp_below(c: Combatant) -> void:
	for entry: Dictionary in c.effects.triggers:
		var e: Dictionary = entry["effect"]
		if e.get("on") != "hpBelow":
			continue
		var key: String = "%s|%s" % [entry["source"], str(e.get("threshold"))]
		var th: float = _f(e.get("threshold", 0.0))
		if c.hp_below_fired.get(key, false):
			if c.hp_frac() >= th:
				c.hp_below_fired.erase(key)
			continue
		if c.hp_frac() < th:
			c.hp_below_fired[key] = true
			var lv: int = entry["level"]
			if rng.chance(EffectSet.value_at(e.get("chance", 1.0), lv)):
				var ca: Dictionary = e.get("action", {})
				_do_action(c, ca, lv, {"target": null})


func _trigger_runes(c: Combatant, attacker: Combatant) -> void:
	if not c.alive or c.character == null:
		return
	for sid: String in c.effects.skill_runes:
		var mods: Dictionary = _runes_of(c, sid)
		if not mods.has("triggerOn"):
			continue
		var t: Dictionary = mods["triggerOn"]
		if t.get("on") != "struck":
			continue
		var sk: Dictionary = db.get_skill(sid)
		var lv: int = c.character.skill_level(sid)
		if lv <= 0 or c.cooldowns.get(sid, 0.0) > 0.0 or c.mp < _mp_cost(sk, lv):
			continue
		if rng.chance(_f(t.get("chance", 0.0))):
			var tgt: Combatant = attacker if attacker.alive else _nearest_enemy(c, _range(c))
			if tgt != null:
				_cast(c, sid, tgt, 1.0, false, false)


func _do_action(owner: Combatant, a: Dictionary, level: int, ctx: Dictionary) -> void:
	var tgt_v: Variant = ctx.get("target")
	var tgt: Combatant = tgt_v if tgt_v is Combatant else null
	var depth: int = _i(ctx.get("depth", 0)) + 1
	match str(a.get("do", "")):
		"damage":
			var opts: Dictionary = {
				"mult": EffectSet.value_at(a.get("multiplier", 1.0), level),
				"dtype": a.get("damageType", owner.damage_type),
				"element": a.get("element", "none"), "depth": depth,
			}
			if a.get("target") == "aoe":
				var cx: float = tgt.x if tgt != null else owner.x
				for e: Combatant in _enemies_near(owner, cx, _f(a.get("radius", 1.0))):
					_deal(owner, e, opts)
			elif tgt != null and tgt.alive and tgt.side != owner.side:
				_deal(owner, tgt, opts)
		"applyStatus":
			var sid: String = a["status"]
			var stacks: int = _i(a.get("stacks", 1))
			var dur: float = _f(a.get("durationSec", -1.0))
			var val: float = EffectSet.value_at(a.get("value", 0.0), level)
			var list: Array[Combatant] = []
			match str(a.get("target", "self_target")):
				"self":
					list.append(owner)
				"aoe":
					var cx2: float = tgt.x if tgt != null else owner.x
					list = _enemies_near(owner, cx2, _f(a.get("radius", 1.0)))
				"all":
					for e: Combatant in _enemies(owner):
						if e.alive:
							list.append(e)
				_:
					if tgt != null:
						list.append(tgt)
			for t: Combatant in list:
				_apply_status(owner, t, sid, stacks, dur, val)
		"heal":
			var pct: float = EffectSet.value_at(a.get("percentMaxHp", 0.0), level)
			if a.get("target") == "party":
				for al: Combatant in _allies(owner):
					_heal(al, al.max_hp() * pct)
			else:
				_heal(owner, owner.max_hp() * pct)
		"summon":
			if not db.has_record("monster", str(a["summonId"])):
				return
			var count: int = _i(a.get("count", 1))
			for i: int in count:
				var s: Combatant = _spawn(str(a["summonId"]), owner.x + 0.5 * float(i + 1), "")
				s.is_summon = true
				s.expire_at = time + _f(a.get("durationSec", 0.0))
				if owner.side == Combatant.PARTY:
					monsters.erase(s)
					s.side = Combatant.PARTY
					s.x = front_x
					s.next_action = 0.0
					allies.append(s)
		"buff":
			var who: Array[Combatant] = []
			if a.get("target") == "party":
				for al2: Combatant in _allies(owner):
					if al2.alive:
						who.append(al2)
			else:
				who.append(owner)
			var src_name: String = str(a.get("id", ctx.get("skill", "buff")))
			var max_stacks: int = _i(a.get("maxStacks", 1))
			for t2: Combatant in who:
				var stacks: int = 1
				for i: int in range(t2.buffs.size() - 1, -1, -1):
					if t2.buffs[i]["source"] == src_name:
						stacks = mini(_i(t2.buffs[i].get("stacks", 1)) + 1, max_stacks)
						t2.buffs.remove_at(i)
				var eff: Dictionary = (a["effect"] as Dictionary).duplicate(true)
				if stacks > 1:
					eff["value"] = EffectSet.value_at(eff.get("value", 0.0), level) * stacks
				t2.buffs.append({"effect": eff, "level": level, "source": src_name,
						"stacks": stacks, "remainingSec": _f(a.get("durationSec", 0.0))})
				_refresh_stats(t2)
		"removeBuff":
			var removed: bool = false
			for i: int in range(owner.buffs.size() - 1, -1, -1):
				if owner.buffs[i]["source"] == a["id"]:
					owner.buffs.remove_at(i)
					removed = true
			if removed:
				_refresh_stats(owner)
		"extraLootRoll":
			totals["extraLootRolls"] = _i(totals["extraLootRolls"]) + 1
			_emit("loot_roll", {"uid": tgt.uid if tgt else -1, "extra": true})
			if tgt != null and tgt.side == Combatant.MONSTER and not tgt.is_summon:
				_record_drops([loot.roll_extra(tgt.record, map_id, _party_economy("magicFind"))])
		"shield":
			var amount: float = owner.stat(str(a.get("scale", "maxHp"))) \
					* EffectSet.value_at(a.get("multiplier", 1.0), level)
			var targets: Array[Combatant] = []
			if a.get("target") == "party":
				targets = _allies(owner)
			else:
				targets.append(owner)
			for t3: Combatant in targets:
				if t3.alive:
					t3.shield = maxf(t3.shield, amount)



# ================================================================ boss timeout / wipe


func _check_boss_timeout() -> void:
	if boss_uid < 0:
		return
	var limit: float = _f(cfg["death"]["bossTimeoutSec"])
	if time - boss_started <= limit:
		return
	var boss: Combatant = _unit(boss_uid)
	var was_mvp: bool = boss != null and boss.tier == "mvp"
	_stuck("low_damage")
	if was_mvp and map.has("mvpId"):
		mvp_next_at = time + _mvp_delay()


func _check_wipe() -> void:
	for c: Combatant in party:
		if c.alive:
			return
	totals["wipes"] = _i(totals["wipes"]) + 1
	var reason: String = "low_damage"
	var burst: bool = false
	for c: Combatant in party:
		burst = burst or c.burst_death
	if burst:
		reason = "burst_death"
	else:
		var by_el: Dictionary = {}
		var total: float = 0.0
		for row: Array in _taken_log:
			var amt: float = row[2]
			by_el[row[1]] = _f(by_el.get(row[1], 0.0)) + amt
			total += amt
		var share: float = _f(cfg["death"]["resistGapShare"])
		for el: Variant in by_el:
			if el != "none" and total > 0.0 and _f(by_el[el]) / total >= share:
				reason = "resist_gap"
	_emit("wipe", {"reason": reason})
	_stuck(reason)


## Records a stuck reason, clears the field, heals the party and (if enabled)
## falls back to the previous map.
func _stuck(reason: String) -> void:
	last_stuck_reason = reason
	var stuck: Dictionary = totals["stuck"]
	stuck[reason] = _i(stuck.get(reason, 0)) + 1
	_emit("stuck", {"reason": reason, "map": map_id})
	_taken_log.clear()
	var keep_mvp: float = mvp_next_at
	if retreat_on_wipe and map.has("unlockAfter"):
		set_map(str(map["unlockAfter"]))
	else:
		monsters.clear()
		_scheduled.clear()
		progress = 0
		boss_uid = -1
		wave_delay = _f(cfg["wave"]["nextWaveDelaySec"])
		mvp_next_at = keep_mvp
		if map.has("mvpId") and mvp_next_at < 0.0:
			mvp_next_at = time + _mvp_delay()
	allies.clear()
	for c: Combatant in party:
		c.buffs.clear()
		_revive(c)
		refresh_member(c, true)


static func _f(v: Variant) -> float:
	return type_convert(v, TYPE_FLOAT)


static func _i(v: Variant) -> int:
	return type_convert(v, TYPE_INT)
