class_name Refine
extends RefCounted
## GDD 9.5 refining. cfg = data/loot.json. attempt() returns
## {"error", "success", "from", "to", "guardUsed", "cost": {"ore", "gold"}}.
## Success % for target level t is successPct[t - 1] + smith bonus (capped).
## Failure: below keepOnFailFrom cannot fail; from downgradeFrom the item
## drops one level unless a guard stone is used; otherwise it stays.


static func success_pct(cfg: Dictionary, target: int, smith_level: int = 0) -> float:
	var rf: Dictionary = cfg["refine"]
	var table: Array = rf["successPct"]
	var base: float = _f(table[clampi(target - 1, 0, table.size() - 1)])
	var bonus: float = minf(float(smith_level) * _f(rf["smithBonusPerLevel"]),
			_f(rf["smithBonusMax"]))
	return minf(100.0, base + bonus)


## Ore = target level; gold = goldBase × target² × (ilvl / 10 + 1).
static func cost(cfg: Dictionary, item: Dictionary, target: int) -> Dictionary:
	var rf: Dictionary = cfg["refine"]
	var ilvl: float = _f(item.get("ilvl", 1))
	var gold: int = roundi(_f(rf["goldBase"]) * float(target * target)
			* (ilvl / 10.0 + 1.0))
	return {"ore": target, "gold": gold}


static func attempt(cfg: Dictionary, rng: Rng, item: Dictionary, guard: bool = false,
		smith_level: int = 0) -> Dictionary:
	var rf: Dictionary = cfg["refine"]
	var cur: int = _i(item.get("refine", 0))
	var target: int = cur + 1
	var out: Dictionary = {"error": "", "success": false, "from": cur, "to": cur,
			"guardUsed": false, "cost": {}}
	if target > _i(rf["maxLevel"]):
		out["error"] = "max_level"
		return out
	out["cost"] = cost(cfg, item, target)
	if rng.chance(success_pct(cfg, target, smith_level) / 100.0):
		item["refine"] = target
		out["success"] = true
		out["to"] = target
		if target >= _i(rf["accountBoundFrom"]):
			item["accountBound"] = true
		return out
	if target >= _i(rf["downgradeFrom"]):
		if guard:
			out["guardUsed"] = true
		else:
			item["refine"] = cur - 1
			out["to"] = cur - 1
	return out


static func _f(v: Variant) -> float:
	return type_convert(v, TYPE_FLOAT)


static func _i(v: Variant) -> int:
	return type_convert(v, TYPE_INT)
