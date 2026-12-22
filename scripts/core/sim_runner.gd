class_name SimRunner
extends RefCounted
## Headless balance run (CLAUDE.md §3 sim). Pure logic so tests can call it;
## tools/sim.gd parses arguments, writes JSON and prints the table.
##
## opts: {"party": Array[String] class ids, "map": String, "hours": float,
##        "seed": int, "level": int, "gear": String}
## presets: tools/sim_gear.json (gear tier -> item numbers scaled by level).


static func build_member(db: GameDb, class_id: String, level: int, preset: Dictionary) -> Character:
	var ch: Character = Character.create(db)
	ch.level = level
	if ch.can_promote(db, class_id) == "":
		ch.promote(db, class_id)
	ch.auto_allocate(db)
	ch.auto_learn_skills(db)
	equip(db, ch, preset)
	return ch


## Gear that follows the character's level: one weapon (atk or matk by the
## class's damage type) and the preset's armor slots; preset effects go on the
## weapon.
static func equip(db: GameDb, ch: Character, preset: Dictionary) -> void:
	ch.equipment.clear()
	if preset.is_empty():
		return
	var lv: float = float(ch.level)
	var power: float = _f(preset.get("weaponBase", 0.0)) + _f(preset.get("weaponPerLevel", 0.0)) * lv
	var magic: bool = db.get_class_def(ch.class_id).get("damageType") == "magic"
	ch.equipment["weapon"] = {
		"atk": 0.0 if magic else power, "matk": power if magic else 0.0, "refine": 0,
		"effects": preset.get("effects", []),
	}
	for slot: Variant in preset.get("armorSlots", []):
		ch.equipment[str(slot)] = {
			"def": _f(preset.get("armorDefPerLevel", 0.0)) * lv,
			"mdef": _f(preset.get("armorMdefPerLevel", 0.0)) * lv, "refine": 0,
		}


static func run(db: GameDb, opts: Dictionary, presets: Dictionary) -> Dictionary:
	var party_ids: Array = opts.get("party", [])
	var level: int = _i(opts.get("level", 1))
	var hours: float = _f(opts.get("hours", 1.0))
	var seed_value: int = _i(opts.get("seed", 1))
	var gear: String = opts.get("gear", "white")
	var preset: Dictionary = presets.get(gear, {})
	var members: Array[Character] = []
	var plans: Array[String] = []
	for id: Variant in party_ids:
		members.append(build_member(db, str(id), level, preset))
		plans.append(str(id))
	var combat: Combat = Combat.new(db, seed_value, str(opts.get("map", "")), members, plans)
	combat.record_events = false
	combat.retreat_on_wipe = false
	combat.keep_drops = false
	combat.card_book = CardBook.new()
	var tick_rate: int = _i(db.get_config("combat")["tickRate"])
	var total_ticks: int = roundi(hours * 3600.0 * tick_rate)
	var hourly: Array[Dictionary] = []
	var last: Dictionary = combat.totals.duplicate(true)
	var levels: Array[int] = []
	for c: Combatant in combat.party:
		levels.append(c.character.level)
	for t: int in range(1, total_ticks + 1):
		combat.step()
		if t % (60 * tick_rate) == 0:
			for i: int in combat.party.size():
				var c: Combatant = combat.party[i]
				if c.character.level != levels[i]:
					levels[i] = c.character.level
					equip(db, c.character, preset)
					combat.refresh_member(c)
		if t % (3600 * tick_rate) == 0 or t == total_ticks:
			hourly.append(_delta(combat.totals, last))
			last = combat.totals.duplicate(true)
	var end_levels: Array[int] = []
	var classes: Array[String] = []
	for c: Combatant in combat.party:
		end_levels.append(c.character.level)
		classes.append(c.character.class_id)
	var tot: Dictionary = combat.totals.duplicate(true)
	return {
		"seed": seed_value, "map": opts.get("map", ""), "party": party_ids, "hours": hours,
		"startLevel": level, "gear": gear, "endLevels": end_levels, "endClasses": classes,
		"totals": tot,
		"perHour": {
			"kills": _f(tot["kills"]) / hours, "xp": _f(tot["xp"]) / hours,
			"gold": _f(tot["gold"]) / hours, "deaths": _f(tot["deaths"]) / hours,
			"wipes": _f(tot["wipes"]) / hours,
		},
		"hourly": hourly,
		"drops": {"byRarity": tot["drops"], "cards": tot["cards"], "runes": tot["runes"],
				"materials": tot["materials"], "legendaries": tot["legendaries"],
				"firstLegendarySec": tot["firstLegendarySec"],
				"firstCardSec": tot["firstCardSec"],
				"uniqueCards": combat.card_book.registered.size()},
	}


static func _delta(now: Dictionary, before: Dictionary) -> Dictionary:
	var out: Dictionary = {}
	for k: String in ["kills", "xp", "gold", "deaths", "wipes", "lootRolls", "cards"]:
		out[k] = _i(now[k]) - _i(before[k])
	return out


static func _f(v: Variant) -> float:
	return type_convert(v, TYPE_FLOAT)


static func _i(v: Variant) -> int:
	return type_convert(v, TYPE_INT)
