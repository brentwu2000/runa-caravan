class_name MonsterStats
extends RefCounted
## Monster stats from GDD 6.2 (coefficients in data/combat.json "monster"):
##   hp   = round(coef * level^exp * tier.hp)
##   atk  = round(base + level * perLevel) * tier.atk
##   def  = round(level * defPerLevel)     mdef = round(level * mdefPerLevel)
##   flee = base + level * perLevel        hit  = base + level * perLevel
##   xp   = round(coef * level^exp * tier.xp)
##   gold = 3 * level * tier.gold (the ±20% roll happens at the kill)
## Stat abilities ("kind": "stat") then apply as (base + Σadd) × (1 + Σmul).


static func compute(rec: Dictionary, cfg: Dictionary, tier: String = "",
		extra: Array[Dictionary] = []) -> Dictionary:
	var mc: Dictionary = cfg["monster"]
	var t: String = tier if tier != "" else str(rec.get("tier", "normal"))
	var tiers: Dictionary = mc["tierMult"]
	var tm: Dictionary = tiers.get(t, tiers["normal"])
	var lv: float = type_convert(rec.get("level", 1), TYPE_FLOAT)
	var hp_c: Dictionary = mc["hp"]
	var atk_c: Dictionary = mc["atk"]
	var flee_c: Dictionary = mc["flee"]
	var hit_c: Dictionary = mc["hit"]
	var xp_c: Dictionary = mc["xp"]
	var gold_c: Dictionary = mc["gold"]
	var base: Dictionary[String, float] = {
		"maxHp": roundf(_f(hp_c, "coef") * pow(lv, _f(hp_c, "exponent")) * _f(tm, "hp")),
		"atk": roundf(_f(atk_c, "base") + lv * _f(atk_c, "perLevel")) * _f(tm, "atk"),
		"matk": 0.0,
		"def": roundf(lv * _f(mc, "defPerLevel")),
		"mdef": roundf(lv * _f(mc, "mdefPerLevel")),
		"flee": _f(flee_c, "base") + lv * _f(flee_c, "perLevel"),
		"hit": _f(hit_c, "base") + lv * _f(hit_c, "perLevel"),
		"aps": _f(mc, "aps"),
		"critChance": 0.0,
		"critDmg": 1.5,
		"xp": roundf(_f(xp_c, "coef") * pow(lv, _f(xp_c, "exponent")) * _f(tm, "xp")),
		"gold": _f(gold_c, "perLevel") * lv * _f(tm, "gold"),
	}
	var effects: EffectSet = EffectSet.new()
	effects.add_all(rec.get("abilities", []), 1, "monster:" + str(rec.get("id", "")))
	for b: Dictionary in extra:
		var e: Dictionary = b["effect"]
		var blv: int = b.get("level", 1)
		effects.add(e, blv, str(b.get("source", "")))
	var sums: Dictionary = effects.stat_sums()
	var adds: Dictionary = sums["add"]
	var muls: Dictionary = sums["mul"]
	var out: Dictionary[String, float] = {}
	for k: String in Schema.stat_keys():
		if not Schema.ATTRIBUTES.has(k):
			out[k] = 0.0
	for k: String in base:
		out[k] = base[k]
	for k: String in out.keys():
		var a: float = type_convert(adds.get(k, 0.0), TYPE_FLOAT)
		var m: float = type_convert(muls.get(k, 0.0), TYPE_FLOAT)
		out[k] = (out[k] + a) * (1.0 + m)
	return {"stats": out, "effects": effects, "economy": effects.economy_sums(), "tier": t}


static func _f(d: Dictionary, key: String) -> float:
	return type_convert(d.get(key, 0.0), TYPE_FLOAT)
