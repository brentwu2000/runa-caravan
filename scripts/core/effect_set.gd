class_name EffectSet
extends RefCounted
## All effects acting on one character, flattened from every source and grouped
## by DSL kind (GDD 8). Each entry is {"effect": Dictionary, "level": int,
## "source": String}; Scaling values resolve against "level" (see value_at).

var stats: Array[Dictionary] = []
var damage_vs: Array[Dictionary] = []
var triggers: Array[Dictionary] = []
var modify_skill: Array[Dictionary] = []
var economy: Array[Dictionary] = []
## skill id -> Array of rune records slotted into that skill.
var skill_runes: Dictionary[String, Array] = {}


## A number, or Scaling {base, perLevel}: base + perLevel * (level - 1).
static func value_at(v: Variant, level: int) -> float:
	if v is Dictionary:
		var d: Dictionary = v
		var base: float = type_convert(d.get("base", 0.0), TYPE_FLOAT)
		var per: float = type_convert(d.get("perLevel", 0.0), TYPE_FLOAT)
		return base + per * float(level - 1)
	return type_convert(v, TYPE_FLOAT)


func add(effect: Dictionary, level: int, source: String) -> void:
	var entry: Dictionary = {"effect": effect, "level": level, "source": source}
	match effect.get("kind"):
		"stat": stats.append(entry)
		"damageVs": damage_vs.append(entry)
		"trigger": triggers.append(entry)
		"modifySkill": modify_skill.append(entry)
		"economy": economy.append(entry)


func add_all(effects: Variant, level: int, source: String) -> void:
	if not (effects is Array):
		return
	var arr: Array = effects
	for e: Variant in arr:
		if e is Dictionary:
			var ed: Dictionary = e
			add(ed, level, source)


## Sums stat effects: {"add": {stat: float}, "mul": {stat: float}}.
## ctx.hpFrac (default 1.0) decides conditional effects with when.hpBelow.
func stat_sums(ctx: Dictionary = {}) -> Dictionary:
	var hp_frac: float = type_convert(ctx.get("hpFrac", 1.0), TYPE_FLOAT)
	var adds: Dictionary[String, float] = {}
	var muls: Dictionary[String, float] = {}
	for entry: Dictionary in stats:
		var e: Dictionary = entry["effect"]
		var cond: Variant = e.get("when")
		if cond is Dictionary:
			var c: Dictionary = cond
			if c.has("hpBelow") and not (hp_frac < type_convert(c["hpBelow"], TYPE_FLOAT)):
				continue
		var stat: String = e["stat"]
		var lv: int = entry["level"]
		var v: float = value_at(e.get("value", 0.0), lv)
		if e.get("op") == "mul":
			muls[stat] = muls.get(stat, 0.0) + v
		else:
			adds[stat] = adds.get(stat, 0.0) + v
	return {"add": adds, "mul": muls}


## Economy totals, e.g. {"goldFind": 0.2}.
func economy_sums() -> Dictionary[String, float]:
	var out: Dictionary[String, float] = {}
	for entry: Dictionary in economy:
		var e: Dictionary = entry["effect"]
		var stat: String = e["stat"]
		var lv: int = entry["level"]
		out[stat] = out.get(stat, 0.0) + value_at(e.get("value", 0.0), lv)
	return out
