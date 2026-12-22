class_name Damage
extends RefCounted
## Pure damage-formula pieces (GDD 5.2, 5.3). cfg is data/combat.json.


## Attack element vs defender element (GDD 5.3). Unlisted pairs are 1.0, the
## same element 0.75 (unless the chart lists it), "none" never resists. Holy
## gets an extra multiplier against the undead race.
static func element_mod(cfg: Dictionary, attack: String, defend: String, race: String = "") -> float:
	var dmg: Dictionary = cfg["damage"]
	var chart: Dictionary = cfg["elementChart"]
	var m: float = 1.0
	var row: Dictionary = chart.get(attack, {})
	if row.has(defend):
		m = _f(row[defend])
	elif attack == defend and attack != "none":
		m = _f(dmg["sameElement"])
	if attack == "holy" and race == "undead":
		m *= _f(dmg["undeadHoly"])
	return m


## 1 - def / (def + K): always in (0, 1].
static func mitigation(cfg: Dictionary, defense: float) -> float:
	var k: float = _f(cfg["damage"]["mitigationK"])
	var d: float = maxf(0.0, defense)
	return 1.0 - d / (d + k)


## clamp(base + (hit - flee) * perPoint, min, max) — physical attacks only.
static func hit_chance(cfg: Dictionary, hit: float, flee: float) -> float:
	var dmg: Dictionary = cfg["damage"]
	var base: float = _f(dmg["hitBase"])
	var per: float = _f(dmg["hitPerPoint"])
	var lo: float = _f(dmg["hitMin"])
	var hi: float = _f(dmg["hitMax"])
	return clampf(base + (hit - flee) * per, lo, hi)


## Sum of damageVs effects whose filter matches the target. Every filter key
## must match (a list value matches any of its entries).
static func damage_vs_bonus(effects: EffectSet, target: Dictionary) -> float:
	var total: float = 0.0
	for entry: Dictionary in effects.damage_vs:
		var e: Dictionary = entry["effect"]
		var f: Dictionary = e.get("filter", {})
		var ok: bool = true
		for key: Variant in f:
			if not _filter_match(f[key], target.get(key)):
				ok = false
				break
		if ok:
			var lv: int = entry["level"]
			total += EffectSet.value_at(e.get("value", 0.0), lv)
	return total


static func _filter_match(want: Variant, have: Variant) -> bool:
	if have is Array:
		var list: Array = have
		for h: Variant in list:
			if _filter_match(want, h):
				return true
		return false
	if want is Array:
		var opts: Array = want
		return opts.has(have)
	return want == have


static func _f(v: Variant) -> float:
	return type_convert(v, TYPE_FLOAT)


static func _i(v: Variant) -> int:
	return type_convert(v, TYPE_INT)
