extends GdUnitTestSuite
## Hand-calculated checks of GDD 2.2 derived stats, add-then-mul order,
## threshold passives (GDD 2.3) and effect collection.

var db: GameDb


func before() -> void:
	db = GameDb.load_dir("res://data")


## blade_guard Lv 10: str 25, agi 15, vit 20, int 5, dex 5, luk 5.
## Weapon atk 50 +2, body armor def 20 mdef 4 +1.
func _guard() -> Character:
	var ch: Character = Character.create(db)
	ch.level = 10
	assert_str(ch.promote(db, "blade_guard")).is_empty()
	ch.allocated["str"] = 20
	ch.allocated["agi"] = 10
	ch.allocated["vit"] = 15
	ch.equipment["weapon"] = {"atk": 50.0, "matk": 0.0, "refine": 2}
	ch.equipment["body"] = {"def": 20.0, "mdef": 4.0, "refine": 1}
	return ch


func _stats(ch: Character, ctx: Dictionary = {}) -> Dictionary:
	var r: Dictionary = Stats.compute(ch, db, ctx)
	return r["stats"]


func test_derived_formulas_match_hand_calculation() -> void:
	var s: Dictionary = _stats(_guard())
	# (100 + 20*12 + 10*20) * 1.4
	assert_float(s["maxHp"]).is_equal_approx(756.0, 0.0001)
	# (30 + 5*6 + 10*4) * 0.7
	assert_float(s["maxMp"]).is_equal_approx(70.0, 0.0001)
	# 50 * (1 + 2*0.04) + 25*2 + 5*0.5
	assert_float(s["atk"]).is_equal_approx(106.5, 0.0001)
	# 0 + 5*3 + 5*0.3
	assert_float(s["matk"]).is_equal_approx(16.5, 0.0001)
	# 20 * (1 + 1*0.03) + 20*1
	assert_float(s["def"]).is_equal_approx(40.6, 0.0001)
	# 4 + 5*0.5
	assert_float(s["mdef"]).is_equal_approx(6.5, 0.0001)
	# 1.0 * (1 + 15*0.01)
	assert_float(s["aps"]).is_equal_approx(1.15, 0.0001)
	# 80 + 5 + 10 / 50 + 15 + 10
	assert_float(s["hit"]).is_equal_approx(95.0, 0.0001)
	assert_float(s["flee"]).is_equal_approx(75.0, 0.0001)
	# 5*0.003 + 5*0.001
	assert_float(s["critChance"]).is_equal_approx(0.02, 0.0001)
	assert_float(s["critDmg"]).is_equal_approx(1.5, 0.0001)
	# 1 + 5*0.05
	assert_float(s["mpRegen"]).is_equal_approx(1.25, 0.0001)
	assert_float(s["damageBonus"]).is_equal_approx(0.0, 0.0001)


func test_add_applies_before_mul() -> void:
	var ch: Character = _guard()
	ch.equipment["head"] = {"def": 0.0, "effects": [
		{"kind": "stat", "stat": "maxHp", "op": "mul", "value": 0.1},
		{"kind": "stat", "stat": "maxHp", "op": "add", "value": 44},
	], "cards": ["mochi_strawberry_card"]}  # maxHp mul 0.08, luk add 2
	var r: Dictionary = Stats.compute(ch, db)
	var s: Dictionary = r["stats"]
	# (756 + 44) * (1 + 0.1 + 0.08) = 944, not 756 * 1.18 + 44 = 936.08
	assert_float(s["maxHp"]).is_equal_approx(944.0, 0.0001)
	var attrs: Dictionary = r["attributes"]
	assert_int(attrs["luk"]).is_equal(7)


func test_attribute_add_then_mul_then_floor() -> void:
	var ch: Character = _guard()
	ch.equipment["ring"] = {"effects": [
		{"kind": "stat", "stat": "str", "op": "add", "value": 5},
		{"kind": "stat", "stat": "str", "op": "mul", "value": 0.1},
	]}
	var r: Dictionary = Stats.compute(ch, db)
	var attrs: Dictionary = r["attributes"]
	# floor((25 + 5) * 1.1) = 33
	assert_int(attrs["str"]).is_equal(33)
	var s: Dictionary = r["stats"]
	# 54 + 33*2 + 2.5
	assert_float(s["atk"]).is_equal_approx(122.5, 0.0001)


func test_passive_skill_scales_with_level() -> void:
	var ch: Character = _guard()
	ch.skills["sword_mastery"] = 3  # atk mul 0.02 + 0.02 * 2
	var s: Dictionary = _stats(ch)
	assert_float(s["atk"]).is_equal_approx(106.5 * 1.06, 0.0001)


func test_threshold_passive_counts_equipment_bonus() -> void:
	var ch: Character = _guard()
	ch.level = 100
	ch.allocated["str"] = 90  # str 95
	var r: Dictionary = Stats.compute(ch, db)
	var passives: Array = r["passives"]
	assert_bool(passives.has("str_100")).is_false()
	ch.equipment["ring"] = {"effects": [{"kind": "stat", "stat": "str", "op": "add", "value": 5}]}
	r = Stats.compute(ch, db)
	passives = r["passives"]
	assert_bool(passives.has("str_100")).is_true()
	var s: Dictionary = r["stats"]
	assert_float(s["basicDoubleChance"]).is_equal_approx(0.15, 0.0001)


func test_aps_cap_and_agi_overflow_to_flee() -> void:
	var ch: Character = Character.create(db)
	ch.level = 100
	ch.class_id = "ranger"
	ch.allocated["agi"] = 495  # agi 500
	var s: Dictionary = _stats(ch)
	# raw aps 1.2 * (1 + 500*0.01) = 7.2 -> capped 5
	assert_float(s["aps"]).is_equal_approx(5.0, 0.0001)
	# 50 + 500 + 100, plus (7.2 - 5) / 0.1 = 22 from agi_100
	assert_float(s["flee"]).is_equal_approx(672.0, 0.0001)


func test_crit_chance_capped() -> void:
	var ch: Character = Character.create(db)
	ch.level = 100
	ch.allocated["luk"] = 295  # luk 300 -> 0.9 + 0.005
	var s: Dictionary = _stats(ch)
	assert_float(s["critChance"]).is_equal_approx(0.75, 0.0001)


func test_conditional_effect_follows_hp_fraction() -> void:
	var ch: Character = Character.create(db)
	ch.level = 100
	ch.allocated["vit"] = 95  # vit 100 -> vit_100
	assert_float(_stats(ch, {"hpFrac": 0.2})["hpRegenPct"]).is_equal_approx(0.03, 0.0001)
	assert_float(_stats(ch, {"hpFrac": 0.5})["hpRegenPct"]).is_equal_approx(0.0, 0.0001)
	assert_float(_stats(ch)["hpRegenPct"]).is_equal_approx(0.0, 0.0001)


func test_collect_effects_groups_sources() -> void:
	var ch: Character = _guard()
	ch.skills["counter_stance"] = 2
	ch.skills["heavy_slash"] = 1
	ch.equipment["head"] = {"cards": ["mochi_strawberry_card"], "effects": [
		{"kind": "economy", "stat": "goldFind", "value": 0.2},
	]}
	ch.buffs.append({"effect": {"kind": "stat", "stat": "atk", "op": "mul", "value": 0.2},
			"level": 1, "source": "war_cry", "remainingSec": 5.0})
	assert_str(ch.set_runes(db, "heavy_slash", ["split"] as Array[String])).is_empty()
	var e: EffectSet = Effects.collect_effects(ch, db)
	assert_int(e.triggers.size()).is_equal(1)  # counter_stance; active skills excluded
	assert_int(e.stats.size()).is_equal(3)  # card x2 + buff
	assert_int(e.economy.size()).is_equal(1)
	assert_bool(e.skill_runes.has("heavy_slash")).is_true()
	var sources: Array[String] = []
	for entry: Dictionary in e.stats:
		sources.append(entry["source"])
	assert_array(sources).contains(["card:mochi_strawberry_card", "buff:war_cry"])


func test_value_at_scaling() -> void:
	assert_float(EffectSet.value_at(0.5, 7)).is_equal_approx(0.5, 0.0001)
	assert_float(EffectSet.value_at({"base": 0.02, "perLevel": 0.02}, 1)).is_equal_approx(0.02, 0.0001)
	assert_float(EffectSet.value_at({"base": 0.02, "perLevel": 0.02}, 10)).is_equal_approx(0.2, 0.0001)


func test_bonus_terms_and_matk_refine() -> void:
	var ch: Character = Character.create(db)
	ch.level = 10
	ch.promote(db, "arcanist")
	ch.equipment["weapon"] = {"atk": 0.0, "matk": 100.0, "refine": 5, "effects": [
		{"kind": "stat", "stat": "aps", "op": "mul", "value": 0.2},
		{"kind": "stat", "stat": "critChance", "op": "add", "value": 0.05},
		{"kind": "stat", "stat": "critDmg", "op": "add", "value": 0.3},
	]}
	var s: Dictionary = _stats(ch)
	# 0.7 * (1 + 5*0.01) * (1 + 0.2)
	assert_float(s["aps"]).is_equal_approx(0.882, 0.0001)
	# 5*0.003 + 5*0.001 + 0.05
	assert_float(s["critChance"]).is_equal_approx(0.07, 0.0001)
	assert_float(s["critDmg"]).is_equal_approx(1.8, 0.0001)
	# 100 * (1 + 5*0.04) + 5*3 + 5*0.3
	assert_float(s["matk"]).is_equal_approx(136.5, 0.0001)
