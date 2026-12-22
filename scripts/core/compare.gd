class_name Compare
extends RefCounted
## One-click gear compare (GDD 9.6): copies the party, runs the same seeded
## fight for `seconds` with current gear and with the new item, and reports
## DPS (party damage dealt / s) and damage taken change in percent.


static func quick(db: GameDb, members: Array[Character], index: int, item: Dictionary,
		slot: String, map_id: String, seed_value: int, seconds: float = 30.0) -> Dictionary:
	var before: Dictionary = _run(db, _copy(members), map_id, seed_value, seconds)
	var after_party: Array[Character] = _copy(members)
	after_party[index].equipment[slot] = item.duplicate(true)
	var after: Dictionary = _run(db, after_party, map_id, seed_value, seconds)
	return {
		"dpsBefore": before["dps"], "dpsAfter": after["dps"],
		"dpsChangePct": _pct(before["dps"], after["dps"]),
		"takenBefore": before["taken"], "takenAfter": after["taken"],
		"takenChangePct": _pct(before["taken"], after["taken"]),
	}


static func _copy(members: Array[Character]) -> Array[Character]:
	var out: Array[Character] = []
	for m: Character in members:
		out.append(m.clone())
	return out


static func _run(db: GameDb, party: Array[Character], map_id: String, seed_value: int,
		seconds: float) -> Dictionary:
	var c: Combat = Combat.new(db, seed_value, map_id, party)
	c.record_events = false
	c.retreat_on_wipe = false
	c.auto_build = false
	c.keep_drops = false
	c.run_seconds(seconds)
	var dealt: float = type_convert(c.totals["damageDealt"], TYPE_FLOAT)
	var taken: float = type_convert(c.totals["damageTaken"], TYPE_FLOAT)
	return {"dps": dealt / seconds, "taken": taken / seconds}


static func _pct(a: Variant, b: Variant) -> float:
	var x: float = type_convert(a, TYPE_FLOAT)
	var y: float = type_convert(b, TYPE_FLOAT)
	if x <= 0.0:
		return 0.0 if y <= 0.0 else 100.0
	return (y - x) / x * 100.0
