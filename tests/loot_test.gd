extends GdUnitTestSuite
## M4: rarity rolls, pity, legendary sources, items, refine, filter, compare,
## and legendary effects in combat.

var db: GameDb
var cfg: Dictionary


func before() -> void:
	db = GameDb.load_dir("res://data")
	cfg = db.get_config("loot")


func _rarities() -> Array[String]:
	var out: Array[String] = []
	for r: Variant in cfg["rarities"]:
		out.append(str((r as Dictionary)["id"]))
	return out


# ---------------------------------------------------------------- rarity


func test_rarity_distribution_one_million() -> void:
	var loot: Loot = Loot.new(db, Rng.new(2024))
	var w: Array[float] = loot.rarity_weights(1.0, 0.0)
	var total: float = 0.0
	for x: float in w:
		total += x
	var names: Array[String] = _rarities()
	var counts: Dictionary = {}
	var n: int = 1000000
	for i: int in n:
		var r: String = loot.roll_rarity(1.0, 0.0)
		counts[r] = _ii(counts.get(r, 0)) + 1
	for i: int in names.size():
		var expect: float = w[i] / total
		var got: float = _ff(counts.get(names[i], 0)) / _ff(n)
		if expect == 0.0:
			assert_float(got).is_equal(0.0)
			continue
		var rel: float = absf(got - expect) / expect
		# < 2% relative where the sample is large (>= 10k expected); the rare
		# tail (epic ~1.5k, legendary ~175 expected) gets a ~4 sigma bound.
		var bound: float = 0.02 if expect * n >= 10000.0 else 4.0 / sqrt(expect * n)
		assert_float(rel).override_failure_message("%s: %f vs %f" % [names[i], got, expect]) \
				.is_less(bound)


func test_magic_find_and_tier_scale_only_rare_and_up() -> void:
	var loot: Loot = Loot.new(db, Rng.new(1))
	var a: Array[float] = loot.rarity_weights(1.0, 0.0)
	var b: Array[float] = loot.rarity_weights(3.0, 1.0)
	assert_float(b[0]).is_equal(a[0])
	assert_float(b[1]).is_equal(a[1])
	assert_float(b[2]).is_equal_approx(a[2] * 6.0, 0.0001)
	assert_float(b[4]).is_equal_approx(a[4] * 6.0, 0.0001)
	assert_float(b[5]).is_equal(0.0)  # mythic disabled in MVP


# ---------------------------------------------------------------- legendary / pity


func test_legendary_candidates_follow_sources() -> void:
	var loot: Loot = Loot.new(db, Rng.new(1))
	assert_array(loot.legendary_candidates("wheatfield_1", "mochi_strawberry", "normal")) \
			.contains_exactly(["frost_bloom"])
	assert_array(loot.legendary_candidates("wheatfield_cellar", "great_mochi", "mvp")) \
			.contains_exactly_in_any_order(["crown_of_mochi", "frost_bloom"])
	assert_array(loot.legendary_candidates("mossgrove_hollow", "hollow_warden", "boss")) \
			.contains_exactly_in_any_order(["edge_of_the_cliff", "last_glance", "twin_sparks"])
	assert_array(loot.legendary_candidates("nowhere", "nobody", "normal")).is_empty()


func test_legendaries_only_from_their_sources() -> void:
	var loot: Loot = Loot.new(db, Rng.new(5))
	var cases: Array[Array] = [
		["wheatfield_1", "mochi_strawberry", "normal"],
		["wheatfield_3", "scarecrow_captain", "elite"],
		["mossgrove_2", "vine_snapper", "normal"],
		["mossgrove_hollow", "ancient_mossking", "mvp"],
	]
	for c: Array in cases:
		var allowed: Array[String] = loot.legendary_candidates(str(c[0]), str(c[1]), str(c[2]))
		for i: int in 200:
			var it: Dictionary = loot.make_item("legendary", 20, str(c[0]), str(c[1]), str(c[2]))
			assert_str(str(it["rarity"])).is_equal("legendary")
			assert_bool(allowed.has(str(it["legendaryId"]))).is_true()
	var none: Dictionary = loot.make_item("legendary", 20, "nowhere", "nobody", "normal")
	assert_str(str(none["rarity"])).is_equal("epic")


func test_pity_turns_next_epic_into_legendary() -> void:
	var loot: Loot = Loot.new(db, Rng.new(77))
	var elite: Dictionary = db.get_monster("scarecrow_captain")
	loot.pity = 2999  # the next kill makes it 3000
	var found: Dictionary = {}
	var kills: int = 0
	while found.is_empty() and kills < 100000:
		kills += 1
		for d: Dictionary in loot.roll_kill(elite, "elite", "wheatfield_3", 0.0, 0.0):
			if d["kind"] != "item":
				continue
			var it: Dictionary = d["item"]
			if Items.rarity_index(cfg, str(it["rarity"])) >= Items.rarity_index(cfg, "epic"):
				found = it
				break
	assert_str(str(found.get("rarity"))).is_equal("legendary")
	assert_int(loot.pity).is_equal(0)


func test_epic_stays_epic_below_pity() -> void:
	var loot: Loot = Loot.new(db, Rng.new(78))
	var elite: Dictionary = db.get_monster("scarecrow_captain")
	var epics: int = 0
	var legends: int = 0
	for k: int in 20000:
		loot.pity = 0
		for d: Dictionary in loot.roll_kill(elite, "elite", "wheatfield_3", 0.0, 0.0):
			if d["kind"] == "item":
				var r: String = (d["item"] as Dictionary)["rarity"]
				epics += 1 if r == "epic" else 0
				legends += 1 if r == "legendary" else 0
	assert_int(epics).is_greater(legends)


func test_mvp_drops_six_with_an_epic_or_better() -> void:
	var mvp: Dictionary = db.get_monster("great_mochi")
	for s: int in 30:
		var loot: Loot = Loot.new(db, Rng.new(s))
		var items: Array[Dictionary] = []
		for d: Dictionary in loot.roll_kill(mvp, "mvp", "wheatfield_cellar", 0.0, 0.0):
			if d["kind"] == "item":
				items.append(d["item"])
		assert_int(items.size()).is_equal(6)
		var best: int = 0
		for it: Dictionary in items:
			best = maxi(best, Items.rarity_index(cfg, str(it["rarity"])))
		assert_int(best).is_greater_equal(Items.rarity_index(cfg, "epic"))


# ---------------------------------------------------------------- items


func test_item_affixes_follow_rarity_and_tiers() -> void:
	var rng: Rng = Rng.new(9)
	for i: int in 300:
		var rarity: String = ["common", "magic", "rare", "epic"][i % 4]
		var it: Dictionary = Items.create(db, rng, i, "sword_20", rarity, 22)
		var rd: Dictionary = Items.rarity_def(cfg, rarity)
		var span: Array = rd["affixes"]
		var affixes: Array = it["affixes"]
		assert_int(affixes.size()).is_between(_ii(span[0]), _ii(span[1]))
		var groups: Array[String] = []
		for a: Variant in affixes:
			var ad: Dictionary = a
			var def: Dictionary = db.get_affix(str(ad["id"]))
			assert_bool(groups.has(str(def["group"]))).is_false()
			groups.append(str(def["group"]))
			var tier: Dictionary = (def["tiers"] as Array)[2]  # ilvl 22 -> tier minIlvl 20
			assert_int(_ii(ad["tier"])).is_equal(2)
			assert_float(_ff(ad["value"])).is_between(_ff(tier["min"]) - 0.5, _ff(tier["max"]) + 0.5)
		assert_bool(it["identified"]).is_equal(rarity != "epic")
		assert_int(it["sockets"]).is_equal(1 if rarity == "epic" else 0)
		var effects: Array = it["effects"]
		assert_int(effects.size()).is_equal(affixes.size())


func test_identify_reroll_and_socket() -> void:
	var rng: Rng = Rng.new(3)
	var it: Dictionary = Items.create(db, rng, 1, "body_24", "epic", 25)
	assert_int(Items.identify_cost(cfg, it)).is_equal(1250)
	assert_str(Items.reroll(db, rng, it, 0)).is_equal("unidentified")
	Items.identify(it)
	assert_str(Items.reroll(db, rng, it, 1)).is_empty()
	assert_str(Items.reroll(db, rng, it, 1)).is_empty()
	assert_str(Items.reroll(db, rng, it, 0)).is_equal("locked_to_other")
	assert_str(Items.add_socket(cfg, it)).is_empty()
	assert_str(Items.add_socket(cfg, it)).is_empty()
	assert_str(Items.add_socket(cfg, it)).is_equal("max_sockets")
	var rare: Dictionary = Items.create(db, rng, 2, "body_24", "rare", 25)
	assert_str(Items.add_socket(cfg, rare)).is_equal("rarity_too_low")


func test_legendary_item_carries_special_effect() -> void:
	var loot: Loot = Loot.new(db, Rng.new(4))
	var it: Dictionary = loot.make_item("legendary", 15, "wheatfield_cellar", "great_mochi", "mvp")
	var lid: String = it["legendaryId"]
	assert_str(str(it["baseId"])).is_equal(str(db.get_legendary(lid)["baseId"]))
	var effects: Array = it["effects"]
	var special: Array = db.get_legendary(lid)["effects"]
	var implicit: Array = db.get_item(str(it["baseId"])).get("implicit", [])
	assert_int(effects.size()).is_equal((it["affixes"] as Array).size() + special.size()
			+ implicit.size())


# ---------------------------------------------------------------- refine


func test_refine_success_rates_100k_each() -> void:
	var rng: Rng = Rng.new(99)
	var table: Array = cfg["refine"]["successPct"]
	for target: int in range(1, 11):
		var ok: int = 0
		var n: int = 100000
		var it: Dictionary = {"refine": target - 1, "ilvl": 10}
		for i: int in n:
			it["refine"] = target - 1
			if Refine.attempt(cfg, rng, it, true)["success"]:
				ok += 1
		var expect: float = _ff(table[target - 1]) / 100.0
		assert_float(absf(_ff(ok) / n - expect)).override_failure_message(
				"+%d: %f vs %f" % [target, _ff(ok) / n, expect]).is_less(0.01)


func test_refine_failure_rules() -> void:
	var rng: Rng = Rng.new(5)
	# +5..+9 failures keep the level
	for i: int in 200:
		var it: Dictionary = {"refine": 6, "ilvl": 10}
		var r: Dictionary = Refine.attempt(cfg, rng, it)
		assert_int(it["refine"]).is_equal(7 if r["success"] else 6)
	# +10 failure drops one level, a guard stone prevents it
	var dropped: int = 0
	var guarded: int = 0
	for i: int in 400:
		var a: Dictionary = {"refine": 9, "ilvl": 10}
		var ra: Dictionary = Refine.attempt(cfg, rng, a)
		if not ra["success"]:
			assert_int(a["refine"]).is_equal(8)
			dropped += 1
		var b: Dictionary = {"refine": 9, "ilvl": 10}
		var rb: Dictionary = Refine.attempt(cfg, rng, b, true)
		if not rb["success"]:
			assert_int(b["refine"]).is_equal(9)
			assert_bool(rb["guardUsed"]).is_true()
			guarded += 1
	assert_int(dropped).is_greater(0)
	assert_int(guarded).is_greater(0)
	var top: Dictionary = {"refine": 10, "ilvl": 10}
	assert_str(str(Refine.attempt(cfg, rng, top)["error"])).is_equal("max_level")


func test_refine_cost_bonus_and_account_bound() -> void:
	# 200 * 7^2 * (20/10 + 1)
	assert_int(_ii(Refine.cost(cfg, {"ilvl": 20}, 7)["gold"])).is_equal(29400)
	assert_int(_ii(Refine.cost(cfg, {"ilvl": 20}, 7)["ore"])).is_equal(7)
	assert_float(Refine.success_pct(cfg, 10, 3)).is_equal(43.0)
	assert_float(Refine.success_pct(cfg, 10, 9)).is_equal(45.0)
	var rng: Rng = Rng.new(1)
	var it: Dictionary = {"refine": 5, "ilvl": 10, "accountBound": false}
	while _ii(it["refine"]) < 7:
		Refine.attempt(cfg, rng, it)
	assert_bool(it["accountBound"]).is_true()


# ---------------------------------------------------------------- filter / inventory


func test_default_filter_salvages_rare_and_below_without_sockets() -> void:
	var rng: Rng = Rng.new(2)
	var inv: Inventory = Inventory.new(cfg)
	var rare: Dictionary = Items.create(db, rng, 1, "ring_15", "rare", 20)
	var epic: Dictionary = Items.create(db, rng, 2, "ring_15", "epic", 20)
	var socketed: Dictionary = Items.create(db, rng, 3, "ring_15", "magic", 20)
	socketed["sockets"] = 1
	assert_str(str(inv.add(rare)["action"])).is_equal("salvage")
	assert_str(str(inv.add(epic)["action"])).is_equal("keep")
	assert_str(str(inv.add(socketed)["action"])).is_equal("keep")
	assert_int(inv.items.size()).is_equal(2)
	assert_int(inv.ore).is_equal(2)


func test_custom_rules_first_match_and_full_bag() -> void:
	var rng: Rng = Rng.new(2)
	var inv: Inventory = Inventory.new(cfg)
	inv.rules = [
		{"when": {"slot": "ring", "classId": "arcanist"}, "action": "sell"},
		{"when": {"minRarity": "magic"}, "action": "keep"},
		{"when": {}, "action": "salvage"},
	]
	var ring: Dictionary = Items.create(db, rng, 1, "ring_15", "rare", 20)
	assert_str(str(inv.add(ring)["action"])).is_equal("sell")
	assert_int(inv.gold).is_equal(160)
	var common: Dictionary = Items.create(db, rng, 2, "body_12", "common", 12)
	assert_str(str(inv.add(common)["action"])).is_equal("salvage")
	inv.capacity = 2
	inv.add(Items.create(db, rng, 3, "body_12", "magic", 12))
	inv.add(Items.create(db, rng, 4, "body_12", "rare", 12))
	var res: Dictionary = inv.add(Items.create(db, rng, 5, "body_12", "epic", 12))
	assert_str(str(res["action"])).is_equal("keep")
	assert_str(str((res["removed"] as Dictionary)["rarity"])).is_equal("magic")
	assert_int(inv.items.size()).is_equal(2)


# ---------------------------------------------------------------- compare / combat


func _member(class_id: String, level: int) -> Character:
	var ch: Character = Character.create(db)
	ch.level = level
	ch.promote(db, class_id)
	ch.auto_allocate(db)
	ch.auto_learn_skills(db)
	return ch


func test_quick_compare_better_weapon_raises_dps() -> void:
	var party: Array[Character] = [_member("blade_guard", 12), _member("ranger", 12)]
	var rng: Rng = Rng.new(1)
	party[0].equipment["weapon"] = Items.create(db, rng, 1, "sword_1", "common", 12)
	var better: Dictionary = Items.create(db, rng, 2, "sword_30", "common", 30)
	var r: Dictionary = Compare.quick(db, party, 0, better, "weapon", "wheatfield_2", 42)
	assert_float(_ff(r["dpsChangePct"])).is_greater(0.0)
	var again: Dictionary = Compare.quick(db, party, 0, better, "weapon", "wheatfield_2", 42)
	assert_str(JSON.stringify(again)).is_equal(JSON.stringify(r))
	# originals untouched
	assert_str(str(party[0].equipment["weapon"]["baseId"])).is_equal("sword_1")


func _combat_with(item_effects: Array, class_id: String = "ranger") -> Combat:
	var ch: Character = _member(class_id, 20)
	ch.equipment["amulet"] = {"effects": item_effects}
	var members: Array[Character] = [ch]
	var c: Combat = Combat.new(db, 3, "wheatfield_1", members)
	c.monsters.clear()
	c.wave_delay = 1.0e9
	return c


func _dummy(c: Combat, x: float) -> Combatant:
	var m: Combatant = c._spawn("mochi_strawberry", x, "")
	m.disabled_for = 1.0e9
	m.element = "none"
	m.stats["maxHp"] = 1.0e7
	m.hp = 1.0e7
	return m


func _legend(id: String) -> Array:
	return (db.get_legendary(id)["effects"] as Array).duplicate(true)


func test_frost_bloom_explodes_frozen_kills() -> void:
	var c: Combat = _combat_with(_legend("frost_bloom"), "arcanist")
	var a: Combatant = _dummy(c, 10.0)
	var b: Combatant = _dummy(c, 11.0)
	a.hp = 1.0
	c._apply_status(c.party[0], a, "freeze", 1, -1.0, 0.0)
	var other: Combatant = _dummy(c, 30.0)
	c._apply_damage(other, a, 10.0, "none", {})  # not the wearer's kill
	assert_bool(a.alive).is_false()
	assert_float(b.max_hp() - b.hp).is_greater(0.0)


func test_windmill_heart_stacks_and_clears() -> void:
	var c: Combat = _combat_with(_legend("windmill_heart"))
	var p: Combatant = c.party[0]
	p.disabled_for = 1.0e9
	var base: float = p.stat("aps")
	c.run_seconds(12.0)
	assert_float(p.stat("aps")).is_greater(base * 1.14)
	assert_float(p.stat("aps")).is_less(base * 1.16 + 0.0001)
	var m: Combatant = _dummy(c, 30.0)
	c._apply_damage(m, p, 1.0, "none", {})
	assert_float(p.stat("aps")).is_equal_approx(base, 0.0001)


func test_crown_of_mochi_summons_an_ally() -> void:
	var fx: Array = _legend("crown_of_mochi")
	(fx[0] as Dictionary)["chance"] = 1.0
	var c: Combat = _combat_with(fx)
	var a: Combatant = _dummy(c, 9.0)
	c._apply_damage(c.party[0], a, 1.0e8, "none", {})
	assert_int(c.allies.size()).is_equal(1)
	assert_int(c.allies[0].side).is_equal(Combatant.PARTY)
	c.run_seconds(10.5)
	assert_int(c.allies.size()).is_equal(0)


func test_last_glance_crits_low_hp_targets() -> void:
	var c: Combat = _combat_with(_legend("last_glance"))
	var p: Combatant = c.party[0]
	p.stats["critChance"] = 0.0
	p.stats["hit"] = 1000.0
	var a: Combatant = _dummy(c, 10.0)
	a.hp = a.max_hp() * 0.1
	c.drain_events()
	c._deal(p, a, {"mult": 1.0, "dtype": "physical", "element": "none"})
	var types: Array[String] = []
	for e: Dictionary in c.drain_events():
		types.append(str(e["type"]))
	assert_array(types).contains(["crit"])


func test_twin_sparks_doubles_reactions() -> void:
	var c: Combat = _combat_with(_legend("twin_sparks"), "arcanist")
	var a: Combatant = _dummy(c, 10.0)
	c._apply_status(c.party[0], a, "curse", 1, -1.0, 0.0)
	var dealt: float = c._deal(c.party[0], a, {"mult": 1.0, "dtype": "magic", "element": "holy"})
	var r: Dictionary = c.totals["reactions"]
	assert_int(_ii(r["purify"])).is_equal(2)
	assert_float(a.max_hp() - a.hp).is_equal_approx(dealt * 3.0, 0.01)


func test_millennium_staff_needs_magic_and_bind() -> void:
	var view: Dictionary = {"race": "plant", "element": "none", "size": "small",
			"tier": "normal", "status": ["bind"], "damageType": "magic"}
	var es: EffectSet = EffectSet.new()
	es.add_all(_legend("millennium_ring_staff"), 1, "t")
	assert_float(Damage.damage_vs_bonus(es, view)).is_equal_approx(0.4, 0.0001)
	view["damageType"] = "physical"
	assert_float(Damage.damage_vs_bonus(es, view)).is_equal(0.0)
	view["damageType"] = "magic"
	view["status"] = []
	assert_float(Damage.damage_vs_bonus(es, view)).is_equal(0.0)


func test_combat_drops_are_counted_and_queued() -> void:
	var members: Array[Character] = [_member("blade_guard", 10)]
	var c: Combat = Combat.new(db, 8, "wheatfield_1", members)
	c.run_seconds(300.0)
	var queued: Array[Dictionary] = c.drain_drops()
	var counted: int = 0
	var by: Dictionary = c.totals["drops"]
	for k: Variant in by:
		counted += _ii(by[k])
	var items: int = 0
	for d: Dictionary in queued:
		items += 1 if d["kind"] == "item" else 0
	assert_int(counted).is_greater(0)
	assert_int(items).is_equal(counted)
	assert_int(c.drain_drops().size()).is_equal(0)


func _ii(v: Variant) -> int:
	return type_convert(v, TYPE_INT)


func _ff(v: Variant) -> float:
	return type_convert(v, TYPE_FLOAT)


func test_extra_loot_roll_is_one_item() -> void:
	var loot: Loot = Loot.new(db, Rng.new(6))
	var before: int = loot.pity
	var d: Dictionary = loot.roll_extra(db.get_monster("great_mochi"), "wheatfield_cellar", 0.0)
	assert_str(str(d["kind"])).is_equal("item")
	assert_int(loot.pity).is_equal(before)


func test_legendary_ilvl_at_least_base_level() -> void:
	var loot: Loot = Loot.new(db, Rng.new(6))
	for i: int in 50:
		var it: Dictionary = loot.make_item("legendary", 12, "wheatfield_3", "scarecrow_captain", "elite")
		var base: Dictionary = db.get_item(str(it["baseId"]))
		assert_int(_ii(it["ilvl"])).is_greater_equal(_ii(base["minIlvl"]))
