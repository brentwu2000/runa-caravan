extends GdUnitTestSuite
## M3: damage formula, reactions (GDD 5.4), statuses, death / stuck reasons,
## runes, determinism and speed of the headless battle.

var db: GameDb
var cfg: Dictionary


func before() -> void:
	db = GameDb.load_dir("res://data")
	cfg = db.get_config("combat")


# ---------------------------------------------------------------- helpers


func _member(class_id: String, level: int) -> Character:
	var ch: Character = Character.create(db)
	ch.level = level
	ch.promote(db, class_id)
	ch.auto_allocate(db)
	ch.auto_learn_skills(db)
	return ch


## A combat with one arcanist; field cleared and everyone frozen in place.
func _arena(class_id: String = "arcanist") -> Combat:
	var members: Array[Character] = [_member(class_id, 20)]
	var c: Combat = Combat.new(db, 7, "wheatfield_1", members)
	c.monsters.clear()
	c.wave_delay = 1.0e9
	return c


func _dummy(c: Combat, x: float, id: String = "mochi_strawberry") -> Combatant:
	var m: Combatant = c._spawn(id, x, "")
	m.element = "none"
	m.disabled_for = 1.0e9
	m.stats["maxHp"] = 1.0e7
	m.hp = 1.0e7
	m.stats["mdef"] = 0.0
	m.stats["def"] = 0.0
	return m


func _hit(c: Combat, dst: Combatant, element: String) -> float:
	return c._deal(c.party[0], dst, {"mult": 1.0, "dtype": "magic", "element": element})


func _lost(m: Combatant) -> float:
	return m.max_hp() - m.hp


func _count(c: Combat, rid: String) -> int:
	var r: Dictionary = c.totals["reactions"]
	return r.get(rid, 0)


# ---------------------------------------------------------------- formula


func test_element_chart() -> void:
	assert_float(Damage.element_mod(cfg, "fire", "ice")).is_equal(1.5)
	assert_float(Damage.element_mod(cfg, "fire", "water")).is_equal(0.5)
	assert_float(Damage.element_mod(cfg, "fire", "fire")).is_equal(0.75)
	assert_float(Damage.element_mod(cfg, "fire", "wind")).is_equal(1.0)
	assert_float(Damage.element_mod(cfg, "holy", "holy")).is_equal(0.25)
	assert_float(Damage.element_mod(cfg, "poison", "poison")).is_equal(0.0)
	assert_float(Damage.element_mod(cfg, "none", "none")).is_equal(1.0)
	assert_float(Damage.element_mod(cfg, "holy", "dark", "undead")).is_equal(2.25)


func test_mitigation_and_hit_chance() -> void:
	assert_float(Damage.mitigation(cfg, 0.0)).is_equal(1.0)
	assert_float(Damage.mitigation(cfg, 500.0)).is_equal_approx(0.5, 0.0001)
	assert_float(Damage.hit_chance(cfg, 100.0, 100.0)).is_equal_approx(0.8, 0.0001)
	assert_float(Damage.hit_chance(cfg, 100.0, 110.0)).is_equal_approx(0.7, 0.0001)
	assert_float(Damage.hit_chance(cfg, 0.0, 500.0)).is_equal_approx(0.3, 0.0001)
	assert_float(Damage.hit_chance(cfg, 500.0, 0.0)).is_equal_approx(0.99, 0.0001)


func test_monster_formula_matches_gdd() -> void:
	var normal: Dictionary = MonsterStats.compute(db.get_monster("great_mochi"), cfg, "normal")
	var s: Dictionary = normal["stats"]
	# GDD 6.2: Lv 15 normal about 1,550 HP; atk round(6 + 33) = 39; def 23 (22.5)
	assert_float(s["maxHp"]).is_equal(1548.0)
	assert_float(s["atk"]).is_equal(39.0)
	assert_float(s["def"]).is_equal(23.0)
	assert_float(s["mdef"]).is_equal(15.0)
	assert_float(s["flee"]).is_equal(55.0)
	var mvp: Dictionary = MonsterStats.compute(db.get_monster("great_mochi"), cfg)
	var ms: Dictionary = mvp["stats"]
	# about 38,700 HP; atk 39 * 2.5
	assert_float(ms["maxHp"]).is_equal_approx(38700.0, 5.0)
	assert_float(ms["atk"]).is_equal(97.5)
	var beetle: Dictionary = MonsterStats.compute(db.get_monster("bark_beetle"), cfg)
	var bs: Dictionary = beetle["stats"]
	# def round(26 * 1.5) = 39, ability def +50%
	assert_float(bs["def"]).is_equal_approx(58.5, 0.0001)


func test_physical_damage_matches_formula() -> void:
	var c: Combat = _arena("blade_guard")
	var src: Combatant = c.party[0]
	src.stats["hit"] = 1000.0
	src.stats["critChance"] = 0.0
	var m: Combatant = _dummy(c, 9.0)
	m.stats["def"] = 500.0
	var dealt: float = c._deal(src, m, {"mult": 2.0, "dtype": "physical", "element": "none"})
	var expected: float = src.stat("atk") * 2.0 * 0.5 * (1.0 + src.stat("damageBonus"))
	assert_float(dealt).is_between(expected * 0.95 - 0.001, expected * 1.05 + 0.001)


# ---------------------------------------------------------------- reactions


func test_steam_burst_burn_plus_ice() -> void:
	var c: Combat = _arena()
	var a: Combatant = _dummy(c, 10.0)
	var near: Combatant = _dummy(c, 11.5)
	var far: Combatant = _dummy(c, 13.0)
	c._apply_status(c.party[0], a, "burn", 1, -1.0, 0.0)
	var dealt: float = _hit(c, a, "ice")
	assert_int(_count(c, "steam_burst")).is_equal(1)
	assert_bool(a.has_status("burn")).is_false()
	assert_float(_lost(near)).is_equal_approx(dealt * 1.5, 0.01)
	assert_float(_lost(a)).is_equal_approx(dealt * 2.5, 0.01)
	assert_float(_lost(far)).is_equal(0.0)


func test_shatter_freeze_plus_lightning_forces_crit() -> void:
	var c: Combat = _arena()
	c.party[0].stats["critChance"] = 0.0
	c.party[0].stats["magicCrit"] = 0.0
	var a: Combatant = _dummy(c, 10.0)
	c._apply_status(c.party[0], a, "freeze", 1, -1.0, 0.0)
	c.drain_events()
	_hit(c, a, "lightning")
	assert_int(_count(c, "shatter")).is_equal(1)
	assert_bool(a.has_status("freeze")).is_false()
	var types: Array[String] = []
	for e: Dictionary in c.drain_events():
		types.append(e["type"])
	assert_array(types).contains(["crit", "reaction"])
	# without freeze: no reaction, no crit
	_hit(c, a, "lightning")
	assert_int(_count(c, "shatter")).is_equal(1)
	types.clear()
	for e: Dictionary in c.drain_events():
		types.append(e["type"])
	assert_array(types).not_contains(["crit"])


func test_toxic_ignite_poison_plus_fire() -> void:
	var c: Combat = _arena()
	var a: Combatant = _dummy(c, 10.0)
	c._apply_status(c.party[0], a, "poison", 5, -1.0, 0.0)
	var dealt: float = _hit(c, a, "fire")
	assert_int(_count(c, "toxic_ignite")).is_equal(1)
	assert_bool(a.has_status("poison")).is_false()
	# 5 stacks x 8% of this hit
	assert_float(_lost(a)).is_equal_approx(dealt * 1.4, 0.01)


func test_conduct_shock_plus_water_jumps_to_four() -> void:
	var c: Combat = _arena()
	var a: Combatant = _dummy(c, 10.0)
	var others: Array[Combatant] = []
	for i: int in 5:
		others.append(_dummy(c, 10.5 + 0.5 * i))
	c._apply_status(c.party[0], a, "shock", 1, -1.0, 0.0)
	var dealt: float = _hit(c, a, "water")
	assert_int(_count(c, "conduct")).is_equal(1)
	assert_bool(a.has_status("shock")).is_false()
	for i: int in 4:
		assert_float(_lost(others[i])).is_equal_approx(dealt * 0.5, 0.01)
	assert_float(_lost(others[4])).is_equal(0.0)


func test_purify_curse_plus_holy() -> void:
	var c: Combat = _arena()
	var a: Combatant = _dummy(c, 10.0)
	c._apply_status(c.party[0], a, "curse", 1, -1.0, 0.0)
	var dealt: float = _hit(c, a, "holy")
	assert_int(_count(c, "purify")).is_equal(1)
	assert_bool(a.has_status("curse")).is_false()
	assert_float(_lost(a)).is_equal_approx(dealt * 2.0, 0.01)


func test_gale_bind_plus_wind_pulses_and_knocks_back() -> void:
	var c: Combat = _arena()
	c.party[0].disabled_for = 1.0e9
	var a: Combatant = _dummy(c, 10.0)
	c._apply_status(c.party[0], a, "bind", 1, -1.0, 0.0)
	var dealt: float = _hit(c, a, "wind")
	assert_int(_count(c, "gale")).is_equal(1)
	assert_bool(a.has_status("bind")).is_false()
	var after_hit: float = _lost(a)
	c.run_seconds(3.05)
	# 3 pulses of 30% each, each pushing 1 unit (still inside radius 2 after 1st)
	var pulses: int = roundi((_lost(a) - after_hit) / (dealt * 0.3))
	assert_int(pulses).is_between(2, 3)
	assert_float(a.x).is_greater(10.0)


func test_no_reaction_without_matching_status() -> void:
	var c: Combat = _arena()
	var a: Combatant = _dummy(c, 10.0)
	c._apply_status(c.party[0], a, "wet", 1, -1.0, 0.0)
	_hit(c, a, "fire")
	var r: Dictionary = c.totals["reactions"]
	assert_bool(r.is_empty()).is_true()
	assert_bool(a.has_status("wet")).is_true()


# ---------------------------------------------------------------- statuses


func test_freeze_three_stacks_freezes() -> void:
	var c: Combat = _arena()
	var a: Combatant = _dummy(c, 10.0)
	a.disabled_for = 0.0
	c._apply_status(c.party[0], a, "freeze", 2, -1.0, 0.0)
	assert_float(a.disabled_for).is_equal(0.0)
	c._apply_status(c.party[0], a, "freeze", 1, -1.0, 0.0)
	assert_float(a.disabled_for).is_equal(1.0)
	assert_int(a.statuses["freeze"]["stacks"]).is_equal(0)


func test_poison_caps_at_twenty_and_ticks() -> void:
	var c: Combat = _arena()
	c.party[0].disabled_for = 1.0e9
	var a: Combatant = _dummy(c, 10.0)
	c._apply_status(c.party[0], a, "poison", 25, -1.0, 0.0, "magic")
	assert_int(a.statuses["poison"]["stacks"]).is_equal(20)
	c.run_seconds(1.0)
	# 20 stacks x 2% of matk per second
	assert_float(_lost(a)).is_equal_approx(c.party[0].stat("matk") * 0.4, 0.01)


func test_status_expires_after_duration() -> void:
	var c: Combat = _arena()
	c.party[0].disabled_for = 1.0e9
	var a: Combatant = _dummy(c, 10.0)
	c._apply_status(c.party[0], a, "wet", 1, -1.0, 0.0)
	c.run_seconds(3.9)
	assert_bool(a.has_status("wet")).is_true()
	c.run_seconds(0.2)
	assert_bool(a.has_status("wet")).is_false()


# ---------------------------------------------------------------- death / stuck


func test_member_revives_after_ten_seconds() -> void:
	var members: Array[Character] = [_member("blade_guard", 20), _member("ranger", 20)]
	var c: Combat = Combat.new(db, 3, "wheatfield_1", members)
	c.monsters.clear()
	c.wave_delay = 1.0e9
	var m: Combatant = _dummy(c, 9.0)
	c._apply_damage(m, c.party[1], 1.0e6, "none", {})
	assert_bool(c.party[1].alive).is_false()
	assert_int(c.totals["deaths"]).is_equal(1)
	c.run_seconds(9.9)
	assert_bool(c.party[1].alive).is_false()
	c.run_seconds(0.2)
	assert_bool(c.party[1].alive).is_true()
	assert_float(c.party[1].hp).is_equal(c.party[1].max_hp())


func test_wipe_burst_death_reason_and_retreat() -> void:
	var members: Array[Character] = [_member("blade_guard", 20)]
	var c: Combat = Combat.new(db, 3, "wheatfield_2", members)
	var m: Combatant = c._spawn("mochi_strawberry", 9.0, "")
	c._apply_damage(m, c.party[0], 1.0e6, "none", {})
	c.step()
	assert_str(c.last_stuck_reason).is_equal("burst_death")
	assert_str(c.map_id).is_equal("wheatfield_1")
	assert_bool(c.party[0].alive).is_true()


func test_wipe_resist_gap_reason() -> void:
	var members: Array[Character] = [_member("blade_guard", 20)]
	var c: Combat = Combat.new(db, 3, "wheatfield_1", members)
	c.retreat_on_wipe = false
	var m: Combatant = c._spawn("mochi_strawberry", 9.0, "")
	var p: Combatant = c.party[0]
	c.run_seconds(3.0)
	var chunk: float = p.max_hp() * 0.3
	for i: int in 3:
		c._apply_damage(m, p, chunk, "earth", {})
		c.run_seconds(1.0)
	c._apply_damage(m, p, 1.0e6, "earth", {})
	c.step()
	assert_str(c.last_stuck_reason).is_equal("resist_gap")
	assert_str(c.map_id).is_equal("wheatfield_1")


func test_boss_timeout_is_low_damage() -> void:
	var members: Array[Character] = [_member("blade_guard", 10)]
	var c: Combat = Combat.new(db, 3, "wheatfield_3", members)
	c.retreat_on_wipe = false
	c.monsters.clear()
	var boss: Combatant = c._spawn("windmill_keeper", 30.0, "")
	boss.disabled_for = 1.0e9
	boss.stats["maxHp"] = 1.0e9
	boss.hp = 1.0e9
	c.boss_uid = boss.uid
	c.boss_started = c.time
	c.run_seconds(121.0)
	assert_str(c.last_stuck_reason).is_equal("low_damage")
	var stuck: Dictionary = c.totals["stuck"]
	assert_int(stuck.get("low_damage", 0)).is_equal(1)


# ---------------------------------------------------------------- skills / runes / triggers


func test_split_rune_hits_three_targets() -> void:
	var c: Combat = _arena()
	var p: Combatant = c.party[0]
	p.character.learn_skill(db, "ice_spike")
	assert_str(p.character.set_runes(db, "ice_spike", ["split"] as Array[String])).is_empty()
	c.refresh_member(p)
	var ms: Array[Combatant] = [_dummy(c, 10.0), _dummy(c, 11.0), _dummy(c, 12.0), _dummy(c, 13.0)]
	c._cast(p, "ice_spike", ms[0], 1.0, false, true)
	var hit: int = 0
	for m: Combatant in ms:
		if _lost(m) > 0.0:
			hit += 1
	assert_int(hit).is_equal(3)


func test_trigger_rune_disables_auto_cast() -> void:
	var c: Combat = _arena()
	var p: Combatant = c.party[0]
	p.character.set_runes(db, "fireball", ["trigger"] as Array[String])
	c.refresh_member(p)
	var m: Combatant = _dummy(c, 10.0)
	assert_bool(c._can_cast(p, "fireball", m)).is_false()
	assert_bool(c._can_cast(p, "ice_spike", m)).is_true()


func test_skill_costs_mp_and_starts_cooldown() -> void:
	var c: Combat = _arena()
	var p: Combatant = c.party[0]
	var m: Combatant = _dummy(c, 10.0)
	var mp: float = p.mp
	var lv: int = p.character.skill_level("fireball")
	c._cast(p, "fireball", m, 1.0, false, false)
	assert_float(p.mp).is_equal_approx(mp - (12.0 + float(lv - 1)), 0.0001)
	assert_float(p.cooldowns["fireball"]).is_greater(0.0)
	assert_bool(c._can_cast(p, "fireball", m)).is_false()


func test_war_cry_buffs_party_atk() -> void:
	var c: Combat = _arena("blade_guard")
	var p: Combatant = c.party[0]
	var before: float = p.stat("atk")
	var m: Combatant = _dummy(c, 9.0)
	c._cast(p, "war_cry", m, 1.0, false, true)
	var lv: int = p.character.skill_level("war_cry")
	var sm: int = p.character.skill_level("sword_mastery")
	var m0: float = 0.02 * sm if sm > 0 else 0.0
	var buff: float = 0.2 + 0.02 * (lv - 1)
	# atk = base * (1 + Σmul): the buff adds to the multiplier sum
	assert_float(p.stat("atk")).is_equal_approx(before / (1.0 + m0) * (1.0 + m0 + buff), 0.01)
	p.disabled_for = 1.0e9  # no auto re-cast while waiting for expiry
	c.run_seconds(8.1)
	assert_float(p.stat("atk")).is_equal_approx(before, 0.01)


func test_hp_below_summon_ability() -> void:
	var members: Array[Character] = [_member("blade_guard", 20)]
	var c: Combat = Combat.new(db, 3, "wheatfield_cellar", members)
	c.monsters.clear()
	c.wave_delay = 1.0e9
	var boss: Combatant = c._spawn("great_mochi", 30.0, "")
	c._apply_damage(c.party[0], boss, boss.max_hp() * 0.6, "none", {"depth": 1})
	assert_int(c.monsters.size()).is_equal(9)
	c._apply_damage(c.party[0], boss, 1.0, "none", {"depth": 1})
	assert_int(c.monsters.size()).is_equal(9)


func test_events_queue_drains() -> void:
	var members: Array[Character] = [_member("blade_guard", 10)]
	var c: Combat = Combat.new(db, 5, "wheatfield_1", members)
	c.run_seconds(20.0)
	var ev: Array[Dictionary] = c.drain_events()
	assert_bool(ev.size() > 0).is_true()
	assert_int(c.drain_events().size()).is_equal(0)
	var types: Dictionary = {}
	for e: Dictionary in ev:
		types[e["type"]] = true
	assert_bool(types.has("wave")).is_true()
	assert_bool(types.has("hit") or types.has("crit")).is_true()


func test_wave_size_within_bounds() -> void:
	var members: Array[Character] = [_member("blade_guard", 10)]
	var c: Combat = Combat.new(db, 9, "wheatfield_1", members)
	c.step()
	assert_int(c.monsters.size()).is_between(3, 6)


# ---------------------------------------------------------------- determinism / speed


func _presets() -> Dictionary:
	return JSON.parse_string(FileAccess.get_file_as_string("res://tools/sim_gear.json"))


func test_same_seed_same_output() -> void:
	var opts: Dictionary = {"party": ["blade_guard", "arcanist", "ranger"],
			"map": "wheatfield_cellar", "hours": 0.25, "seed": 11, "level": 14, "gear": "blue"}
	var a: Dictionary = SimRunner.run(db, opts, _presets())
	var b: Dictionary = SimRunner.run(db, opts, _presets())
	assert_str(JSON.stringify(a)).is_equal(JSON.stringify(b))
	opts["seed"] = 12
	var d: Dictionary = SimRunner.run(db, opts, _presets())
	assert_str(JSON.stringify(a)).is_not_equal(JSON.stringify(d))


func test_one_hour_under_ten_seconds_with_sane_output() -> void:
	var started: int = Time.get_ticks_msec()
	var r: Dictionary = SimRunner.run(db, {"party": ["blade_guard", "arcanist", "ranger"],
			"map": "wheatfield_1", "hours": 1.0, "seed": 42, "level": 1, "gear": "white"},
			_presets())
	var secs: float = (Time.get_ticks_msec() - started) / 1000.0
	assert_float(secs).is_less(10.0)
	var tot: Dictionary = r["totals"]
	assert_int(tot["kills"]).is_greater(0)
	var ph: Dictionary = r["perHour"]
	for k: Variant in ph:
		var v: float = ph[k]
		assert_bool(is_finite(v)).is_true()


func test_delay_convert_spread_leech_runes() -> void:
	var c: Combat = _arena()
	var p: Combatant = c.party[0]
	p.disabled_for = 1.0e9
	var ch: Character = p.character
	assert_str(ch.set_runes(db, "ice_spike", ["delay", "convert_fire"] as Array[String])).is_empty()
	assert_str(ch.set_runes(db, "fireball", ["spread", "leech"] as Array[String])).is_empty()
	c.refresh_member(p)
	var a: Combatant = _dummy(c, 10.0)
	var b: Combatant = _dummy(c, 11.8)  # outside fireball radius 1, inside 1 + 1
	c.drain_events()
	c._cast(p, "ice_spike", a, 1.0, false, true)
	var first: float = _lost(a)
	var elements: Array[String] = []
	for e: Dictionary in c.drain_events():
		if e["type"] == "hit" or e["type"] == "crit":
			elements.append(e["element"])
	assert_array(elements).contains_exactly(["fire"])
	c.run_seconds(2.05)
	assert_float(_lost(a)).is_greater(first)  # delayed second hit
	p.hp = p.max_hp() * 0.5
	var hp_before: float = p.hp
	c._cast(p, "fireball", a, 1.0, false, true)
	assert_float(_lost(b)).is_greater(0.0)
	assert_float(p.hp).is_greater(hp_before)


func test_echo_rune_recasts_without_cost() -> void:
	var c: Combat = _arena()
	var p: Combatant = c.party[0]
	p.character.set_runes(db, "ice_spike", ["echo"] as Array[String])
	c.refresh_member(p)
	var a: Combatant = _dummy(c, 10.0)
	var casts: int = 0
	for i: int in 200:
		c.drain_events()
		p.mp = p.max_mp()
		c._cast(p, "ice_spike", a, 1.0, false, false)
		for e: Dictionary in c.drain_events():
			if e["type"] == "skill_cast":
				casts += 1
	# 15% echo chance: about 230 casts for 200 primaries
	assert_int(casts).is_between(210, 260)


func test_trigger_rune_casts_when_struck() -> void:
	var c: Combat = _arena()
	var p: Combatant = c.party[0]
	p.character.set_runes(db, "fireball", ["trigger"] as Array[String])
	c.refresh_member(p)
	var m: Combatant = _dummy(c, 9.0)
	var casts: int = 0
	for i: int in 100:
		c.drain_events()
		p.mp = p.max_mp()
		p.cooldowns["fireball"] = 0.0
		p.hp = p.max_hp()
		c._apply_damage(m, p, 1.0, "none", {})
		for e: Dictionary in c.drain_events():
			if e["type"] == "skill_cast" and e["skill"] == "fireball":
				casts += 1
	assert_int(casts).is_between(8, 35)


func test_burst_flag_cleared_after_revive() -> void:
	var members: Array[Character] = [_member("blade_guard", 20)]
	var c: Combat = Combat.new(db, 3, "wheatfield_1", members)
	c.retreat_on_wipe = false
	c.monsters.clear()
	c.wave_delay = 1.0e9
	var m: Combatant = _dummy(c, 30.0)
	var p: Combatant = c.party[0]
	c._apply_damage(m, p, 1.0e7, "none", {})
	assert_bool(p.burst_death).is_true()
	c.run_seconds(10.5)
	assert_bool(p.alive).is_true()
	assert_bool(p.burst_death).is_false()


func test_summon_kills_do_not_advance_progress() -> void:
	var members: Array[Character] = [_member("blade_guard", 20)]
	var c: Combat = Combat.new(db, 3, "wheatfield_cellar", members)
	c.monsters.clear()
	c.wave_delay = 1.0e9
	var s: Combatant = c._spawn("mini_mochi", 9.0, "")
	s.is_summon = true
	c._apply_damage(c.party[0], s, 1.0e7, "none", {"depth": 1})
	assert_int(c.progress).is_equal(0)
	assert_int(c.totals["kills"]).is_equal(0)
	assert_int(c.totals["summonKills"]).is_equal(1)
