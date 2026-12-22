class_name Stats
extends RefCounted
## Derived stats (GDD 2.2) for one character.
##   attribute = floor((startingAttribute + allocated + Σadd) × (1 + Σmul))
##   stat      = (formula + Σadd) × (1 + Σmul), then capped
## formula = (base + Σ coef × attribute + coef_lv × level) × class[classMod],
## from progression.json "derived"; atk / matk add the weapon's value and def /
## mdef the armor's (refine-scaled). Stats without a formula start at 0.
## AGI threshold passive: flee += uncapped aps overflow × apsOverflowFlee.


## Returns {"stats": {key: float}, "attributes": {attr: int},
##          "economy": {key: float}, "passives": [threshold passive ids],
##          "effects": EffectSet}.
## ctx.hpFrac (0–1, default 1) enables conditional effects (when.hpBelow).
static func compute(ch: Character, db: GameDb, ctx: Dictionary = {}) -> Dictionary:
	var effects: EffectSet = Effects.collect_effects(ch, db)
	var prog: Dictionary = db.progression()
	var cls: Dictionary = db.get_class_def(ch.class_id)

	var pre: Dictionary = effects.stat_sums(ctx)
	var attrs: Dictionary[String, int] = {}
	for a: String in Schema.ATTRIBUTES:
		var base: float = float(ch.base_attribute(db, a))
		attrs[a] = floori(_combine(base, pre, a))
	var passives: Array[String] = Effects.add_attribute_passives(effects, attrs, db)

	var sums: Dictionary = effects.stat_sums(ctx)
	var derived: Dictionary = prog.get("derived", {})
	var gear: Dictionary = gear_base(ch, prog)
	var out: Dictionary[String, float] = {}
	var aps_raw: float = 0.0
	for key: String in Schema.stat_keys():
		if Schema.ATTRIBUTES.has(key):
			continue
		var base: float = gear.get(key, 0.0)
		var cap: float = INF
		if derived.has(key):
			var f: Dictionary = derived[key]
			base += formula_base(f, attrs, ch.level, cls)
			if f.has("cap"):
				cap = type_convert(f["cap"], TYPE_FLOAT)
		var value: float = _combine(base, sums, key)
		if key == "aps":
			aps_raw = value
		out[key] = minf(value, cap)
	if derived.has("aps"):
		var aps_f: Dictionary = derived["aps"]
		if aps_f.has("cap"):
			var aps_cap: float = type_convert(aps_f["cap"], TYPE_FLOAT)
			var overflow: float = maxf(0.0, aps_raw - aps_cap)
			var per: float = out.get("apsOverflowFlee", 0.0)
			var flee: float = out.get("flee", 0.0)
			out["flee"] = flee + overflow * per

	var attr_out: Dictionary = {}
	for a: String in attrs:
		attr_out[a] = attrs[a]
	return {
		"stats": out,
		"attributes": attr_out,
		"economy": effects.economy_sums(),
		"passives": passives,
		"effects": effects,
	}


## (base + Σadd) × (1 + Σmul) — every additive bonus before any multiplier.
static func _combine(base: float, sums: Dictionary, key: String) -> float:
	var adds: Dictionary = sums["add"]
	var muls: Dictionary = sums["mul"]
	var add: float = type_convert(adds.get(key, 0.0), TYPE_FLOAT)
	var mul: float = type_convert(muls.get(key, 0.0), TYPE_FLOAT)
	return (base + add) * (1.0 + mul)


static func formula_base(f: Dictionary, attrs: Dictionary, level: int, cls: Dictionary) -> float:
	var v: float = type_convert(f.get("base", 0.0), TYPE_FLOAT)
	v += type_convert(f.get("lv", 0.0), TYPE_FLOAT) * float(level)
	for a: String in Schema.ATTRIBUTES:
		if f.has(a):
			v += type_convert(f[a], TYPE_FLOAT) * type_convert(attrs.get(a, 0), TYPE_FLOAT)
	if f.has("classMod"):
		v *= type_convert(cls.get(f["classMod"], 1.0), TYPE_FLOAT)
	return v


## Every slot's atk / matk / def / mdef is summed; the weapon's atk / matk get
## × (1 + refine × weaponPerLevel), other slots' def × (1 + refine × armorPerLevel).
static func gear_base(ch: Character, prog: Dictionary) -> Dictionary[String, float]:
	var rf: Dictionary = prog.get("refine", {})
	var wpl: float = type_convert(rf.get("weaponPerLevel", 0.0), TYPE_FLOAT)
	var apl: float = type_convert(rf.get("armorPerLevel", 0.0), TYPE_FLOAT)
	var out: Dictionary[String, float] = {"atk": 0.0, "matk": 0.0, "def": 0.0, "mdef": 0.0}
	for slot: String in ch.equipment:
		var item: Dictionary = ch.equipment[slot]
		var refine: float = type_convert(item.get("refine", 0), TYPE_FLOAT)
		var wmul: float = 1.0 + refine * wpl if slot == "weapon" else 1.0
		var amul: float = 1.0 if slot == "weapon" else 1.0 + refine * apl
		out["atk"] += type_convert(item.get("atk", 0.0), TYPE_FLOAT) * wmul
		out["matk"] += type_convert(item.get("matk", 0.0), TYPE_FLOAT) * wmul
		out["def"] += type_convert(item.get("def", 0.0), TYPE_FLOAT) * amul
		out["mdef"] += type_convert(item.get("mdef", 0.0), TYPE_FLOAT)
	return out
