class_name Schema
extends RefCounted
## Validates the shapes of data/*.json (GDD types) and cross-file references.
## Errors read "<file>: <json path>: <message>". Integer fields are converted
## from JSON floats to int in place (JSON.parse_string reads every number as float).

const ELEMENTS: Array[String] = [
	"none", "fire", "ice", "lightning", "water", "earth", "wind", "holy", "dark", "poison",
]
const RACES: Array[String] = [
	"beast", "plant", "insect", "undead", "demon", "humanoid", "construct", "spirit",
]
const SIZES: Array[String] = ["small", "medium", "large"]
const TIERS: Array[String] = ["normal", "elite", "boss", "mvp"]
## Elemental statuses (GDD 5.4) plus control / debuff statuses used by skills.
const STATUSES: Array[String] = [
	"burn", "freeze", "shock", "wet", "poison", "curse", "bind", "stun", "mark",
]
const ATTRIBUTES: Array[String] = ["str", "agi", "vit", "int", "dex", "luk"]
const BASE_STATS: Array[String] = [
	"maxHp", "maxMp", "atk", "matk", "def", "mdef", "aps", "hit", "flee",
	"critChance", "critDmg", "magicCrit", "mpRegen", "hpRegenPct", "damageBonus",
	"cooldownReduction", "lifesteal", "physicalLifesteal", "statusChance", "healTaken", "threat", "moveSpeed",
	# attribute-threshold passives (GDD 2.3)
	"basicDoubleChance", "apsOverflowFlee", "defIgnore",
	# legendary specials (GDD 9.4)
	"critVsLowHp", "echoChance", "reactionEcho",
]
const ECONOMY_STATS: Array[String] = ["goldFind", "magicFind", "cardFind", "xpGain", "variantFind"]
const TRIGGER_ON: Array[String] = [
	"hit", "crit", "kill", "struck", "tick", "skillCast", "death", "hpBelow", "enemyDeath",
]
const SLOTS: Array[String] = [
	"weapon", "offhand", "head", "body", "gloves", "boots", "belt", "amulet", "ring",
]
const WEAPON_TYPES: Array[String] = ["sword", "shield", "staff", "orb", "bow", "quiver"]
const CARD_SLOTS: Array[String] = [
	"weapon", "offhand", "armor", "head", "gloves", "boots", "accessory", "any",
]
const SKILL_TARGETS: Array[String] = ["single", "aoe", "chain", "self", "party", "line"]
const DAMAGE_TYPES: Array[String] = ["physical", "magic"]
const SKILL_KEYS: Array[String] = [
	"id", "name", "name_en", "classId", "kind", "maxLevel", "requires", "target", "element",
	"damageType", "multiplier", "hits", "chainTargets", "aoeRadius", "cooldownSec", "mpCost",
	"statusChance", "statusStacks", "effects", "runeSlots", "tags", "healThreshold", "description",
]

## file name -> record kind. Required files must exist; optional ones arrive later.
const REQUIRED_FILES: Dictionary[String, String] = {
	"regions.json": "region",
	"classes.json": "class",
	"skills.json": "skill",
	"runes.json": "rune",
	"monsters.json": "monster",
	"maps.json": "map",
	"cards.json": "card",
	"drop_tables.json": "drop_table",
	"attribute_passives.json": "attribute_passive",
}
## Single-object config files (not record arrays): file name -> config kind.
const CONFIG_FILES: Dictionary[String, String] = {
	"progression.json": "progression",
	"combat.json": "combat",
	"loot.json": "loot",
}
const RARITIES: Array[String] = [
	"common", "magic", "rare", "epic", "legendary", "mythic", "ancient",
]
const REACTION_IDS: Array[String] = [
	"steam_burst", "shatter", "toxic_ignite", "conduct", "purify", "gale",
]
## Keys a derived-stat formula in progression.json may use besides attributes.
const DERIVED_KEYS: Array[String] = ["base", "lv", "classMod", "cap"]
const CLASS_MODS: Array[String] = ["hpMod", "mpMod", "baseAps"]
const OPTIONAL_FILES: Dictionary[String, String] = {
	"items.json": "item",
	"affixes.json": "affix",
	"legendaries.json": "legendary",
}

var errors: Array[String] = []
var _file: String = ""


static func stat_keys() -> Array[String]:
	var out: Array[String] = []
	out.append_array(ATTRIBUTES)
	out.append_array(BASE_STATS)
	for e: String in ELEMENTS:
		if e != "none":
			out.append("res_" + e)
			out.append("dmg_" + e)
	return out


func _err(path: String, msg: String) -> void:
	errors.append("%s: %s: %s" % [_file, path, msg])


# ---------------------------------------------------------------- primitives


static func _is_num(v: Variant) -> bool:
	return v is float or v is int


func _check_keys(d: Dictionary, allowed: Array[String], path: String) -> void:
	for k: Variant in d.keys():
		if not (k is String) or not allowed.has(k):
			_err("%s.%s" % [path, str(k)], "unknown field")


func _has(d: Dictionary, key: String, path: String, required: bool) -> bool:
	if d.has(key):
		return true
	if required:
		_err("%s.%s" % [path, key], "missing required field")
	return false


func _str(d: Dictionary, key: String, path: String, required: bool = true) -> String:
	if not _has(d, key, path, required):
		return ""
	var v: Variant = d[key]
	if v is String and not (v as String).is_empty():
		return v
	_err("%s.%s" % [path, key], "expected non-empty string, got %s" % JSON.stringify(v))
	return ""


func _enum(d: Dictionary, key: String, values: Array[String], path: String,
		required: bool = true) -> String:
	if not _has(d, key, path, required):
		return ""
	var v: Variant = d[key]
	if v is String and values.has(v):
		return v
	_err("%s.%s" % [path, key], "expected one of %s, got %s" % [values, JSON.stringify(v)])
	return ""


func _num(d: Dictionary, key: String, path: String, required: bool = true,
		min_value: float = -INF, max_value: float = INF) -> float:
	if not _has(d, key, path, required):
		return 0.0
	var v: Variant = d[key]
	if not _is_num(v):
		_err("%s.%s" % [path, key], "expected number, got %s" % JSON.stringify(v))
		return 0.0
	var f: float = type_convert(v, TYPE_FLOAT)
	if f < min_value or f > max_value:
		_err("%s.%s" % [path, key], "%s out of range [%s, %s]" % [f, min_value, max_value])
	return f


func _int(d: Dictionary, key: String, path: String, required: bool = true,
		min_value: int = -2147483648, max_value: int = 2147483647) -> int:
	if not _has(d, key, path, required):
		return 0
	var v: Variant = d[key]
	if not _is_num(v):
		_err("%s.%s" % [path, key], "expected integer, got %s" % JSON.stringify(v))
		return 0
	var f: float = type_convert(v, TYPE_FLOAT)
	if f != floorf(f):
		_err("%s.%s" % [path, key], "expected integer, got %s" % f)
		return 0
	var i: int = int(f)
	d[key] = i
	if i < min_value or i > max_value:
		_err("%s.%s" % [path, key], "%d out of range [%d, %d]" % [i, min_value, max_value])
	return i


func _bool(d: Dictionary, key: String, path: String, required: bool = true) -> bool:
	if not _has(d, key, path, required):
		return false
	var v: Variant = d[key]
	if v is bool:
		return v
	_err("%s.%s" % [path, key], "expected bool, got %s" % JSON.stringify(v))
	return false


func _arr(d: Dictionary, key: String, path: String, required: bool = true) -> Array:
	if not _has(d, key, path, required):
		return []
	var v: Variant = d[key]
	if v is Array:
		return v
	_err("%s.%s" % [path, key], "expected array, got %s" % JSON.stringify(v))
	return []


func _obj(d: Dictionary, key: String, path: String, required: bool = true) -> Dictionary:
	if not _has(d, key, path, required):
		return {}
	var v: Variant = d[key]
	if v is Dictionary:
		return v
	_err("%s.%s" % [path, key], "expected object, got %s" % JSON.stringify(v))
	return {}


## Array of strings, each optionally restricted to `values`.
func _str_list(d: Dictionary, key: String, path: String, required: bool = true,
		values: Array[String] = []) -> Array[String]:
	var out: Array[String] = []
	var arr: Array = _arr(d, key, path, required)
	for i: int in arr.size():
		var v: Variant = arr[i]
		var p: String = "%s.%s[%d]" % [path, key, i]
		if not (v is String):
			_err(p, "expected string, got %s" % JSON.stringify(v))
		elif not values.is_empty() and not values.has(v):
			_err(p, "expected one of %s, got \"%s\"" % [values, v])
		else:
			out.append(v)
	return out


## A string or an array of strings, every value in `values` (damageVs filters).
func _one_or_many(d: Dictionary, key: String, values: Array[String], path: String) -> void:
	if not d.has(key):
		return
	if d[key] is String:
		_enum(d, key, values, path)
	else:
		_str_list(d, key, path, true, values)


## Scaling = { base, perLevel }; resolved as base + perLevel * (level - 1).
func _scaling(d: Dictionary, key: String, path: String, required: bool = true) -> void:
	var s: Dictionary = _obj(d, key, path, required)
	if s.is_empty():
		return
	var p: String = "%s.%s" % [path, key]
	_check_keys(s, ["base", "perLevel"], p)
	_num(s, "base", p)
	_num(s, "perLevel", p, false)


## A plain number or a Scaling object.
func _num_or_scaling(d: Dictionary, key: String, path: String, required: bool = true) -> void:
	if not _has(d, key, path, required):
		return
	if _is_num(d[key]):
		_num(d, key, path)
	else:
		_scaling(d, key, path)


## Array of 2 integers [lo, hi] with lo <= hi.
func _int_pair(d: Dictionary, key: String, path: String, required: bool = true) -> void:
	var arr: Array = _arr(d, key, path, required)
	if not d.has(key):
		return
	if arr.size() != 2:
		_err("%s.%s" % [path, key], "expected [min, max]")
		return
	var tmp: Dictionary = {"lo": arr[0], "hi": arr[1]}
	var lo: int = _int(tmp, "lo", "%s.%s" % [path, key])
	var hi: int = _int(tmp, "hi", "%s.%s" % [path, key])
	if lo > hi:
		_err("%s.%s" % [path, key], "min %d > max %d" % [lo, hi])
	d[key] = [lo, hi]


func _records(d: Dictionary, key: String, path: String, required: bool,
		fn: Callable) -> void:
	var arr: Array = _arr(d, key, path, required)
	for i: int in arr.size():
		var p: String = "%s.%s[%d]" % [path, key, i]
		if arr[i] is Dictionary:
			fn.call(arr[i], p)
		else:
			_err(p, "expected object")


# ---------------------------------------------------------------- effect DSL (GDD 8)


func effect(e: Dictionary, path: String) -> void:
	var kind: String = _enum(e, "kind",
			["stat", "damageVs", "trigger", "modifySkill", "economy"], path)
	match kind:
		"stat":
			_check_keys(e, ["kind", "stat", "op", "value", "when"], path)
			_enum(e, "stat", stat_keys(), path)
			_enum(e, "op", ["add", "mul"], path)
			_num_or_scaling(e, "value", path)
			var sw: Dictionary = _obj(e, "when", path, false)
			if not sw.is_empty():
				_check_keys(sw, ["hpBelow"], path + ".when")
				_num(sw, "hpBelow", path + ".when", true, 0.0, 1.0)
		"damageVs":
			_check_keys(e, ["kind", "filter", "value"], path)
			var f: Dictionary = _obj(e, "filter", path)
			var fp: String = path + ".filter"
			_check_keys(f, ["race", "element", "size", "tier", "status", "damageType"], fp)
			_one_or_many(f, "damageType", DAMAGE_TYPES, fp)
			if f.is_empty():
				_err(fp, "filter needs at least one condition")
			_one_or_many(f, "race", RACES, fp)
			_one_or_many(f, "element", ELEMENTS, fp)
			_one_or_many(f, "size", SIZES, fp)
			_one_or_many(f, "tier", TIERS, fp)
			_one_or_many(f, "status", STATUSES, fp)
			_num_or_scaling(e, "value", path)
		"trigger":
			_check_keys(e, ["kind", "on", "chance", "cooldownSec", "everyN", "threshold",
					"when", "action"], path)
			var on: String = _enum(e, "on", TRIGGER_ON, path)
			_num_or_scaling(e, "chance", path)
			_num(e, "cooldownSec", path, false, 0.0)
			_int(e, "everyN", path, false, 1)
			_num(e, "threshold", path, on == "hpBelow", 0.0, 1.0)
			var w: Dictionary = _obj(e, "when", path, false)
			if not w.is_empty():
				var wp: String = path + ".when"
				_check_keys(w, ["attackElement", "targetStatus", "attackKind"], wp)
				_enum(w, "attackKind", ["basic", "skill"], wp, false)
				_enum(w, "attackElement", ELEMENTS, wp, false)
				_enum(w, "targetStatus", STATUSES, wp, false)
			var a: Dictionary = _obj(e, "action", path)
			if not a.is_empty():
				action(a, path + ".action")
		"modifySkill":
			_check_keys(e, ["kind", "skillId", "tag", "patch"], path)
			_str(e, "skillId", path, false)
			_str(e, "tag", path, false)
			var patch: Dictionary = _obj(e, "patch", path)
			_check_keys(patch, SKILL_KEYS, path + ".patch")
		"economy":
			_check_keys(e, ["kind", "stat", "value"], path)
			_enum(e, "stat", ECONOMY_STATS, path)
			_num_or_scaling(e, "value", path)


func action(a: Dictionary, path: String) -> void:
	var what: String = _enum(a, "do", ["damage", "applyStatus", "heal", "summon", "buff",
			"extraLootRoll", "shield", "removeBuff"], path)
	match what:
		"damage":
			_check_keys(a, ["do", "element", "multiplier", "target", "radius", "damageType"], path)
			_enum(a, "element", ELEMENTS, path)
			_num_or_scaling(a, "multiplier", path)
			var t: String = _enum(a, "target", ["self_target", "aoe"], path)
			_num(a, "radius", path, t == "aoe", 0.0)
			_enum(a, "damageType", DAMAGE_TYPES, path, false)
		"applyStatus":
			_check_keys(a, ["do", "status", "stacks", "durationSec", "value", "target",
					"radius"], path)
			_enum(a, "status", STATUSES, path)
			_int(a, "stacks", path, false, 1)
			_num(a, "durationSec", path, false, 0.0)
			_num_or_scaling(a, "value", path, false)
			var t: String = _enum(a, "target", ["self_target", "self", "aoe", "all"], path, false)
			_num(a, "radius", path, t == "aoe", 0.0)
		"heal":
			_check_keys(a, ["do", "percentMaxHp", "target"], path)
			_num_or_scaling(a, "percentMaxHp", path)
			_enum(a, "target", ["self", "party"], path)
		"summon":
			_check_keys(a, ["do", "summonId", "durationSec", "count"], path)
			_str(a, "summonId", path)
			_num(a, "durationSec", path, true, 0.0)
			_int(a, "count", path, false, 1)
		"buff":
			_check_keys(a, ["do", "effect", "durationSec", "target", "id", "maxStacks"], path)
			_str(a, "id", path, a.has("maxStacks"))
			_int(a, "maxStacks", path, false, 1)
			var inner: Dictionary = _obj(a, "effect", path)
			if not inner.is_empty():
				effect(inner, path + ".effect")
			_num(a, "durationSec", path, true, 0.0)
			_enum(a, "target", ["self", "party"], path)
		"extraLootRoll":
			_check_keys(a, ["do"], path)
		"removeBuff":
			_check_keys(a, ["do", "id"], path)
			_str(a, "id", path)
		"shield":
			_check_keys(a, ["do", "scale", "multiplier", "durationSec", "target"], path)
			_enum(a, "scale", ["atk", "matk", "maxHp"], path)
			_num_or_scaling(a, "multiplier", path)
			_num(a, "durationSec", path, false, 0.0)
			_enum(a, "target", ["self", "party"], path, false)


func _effects(d: Dictionary, key: String, path: String, required: bool = false) -> void:
	_records(d, key, path, required, effect)


# ---------------------------------------------------------------- record kinds


func region(d: Dictionary, path: String) -> void:
	_check_keys(d, ["id", "name", "name_en", "order", "town", "town_en", "levelRange",
			"theme", "mvp", "cardPage"], path)
	_str(d, "id", path)
	_str(d, "name", path)
	_str(d, "name_en", path)
	_int(d, "order", path, true, 0)
	_str(d, "town", path)
	_str(d, "town_en", path, false)
	_int_pair(d, "levelRange", path)
	_str(d, "theme", path)
	_bool(d, "mvp", path)
	if d.has("cardPage"):
		var pg: Variant = d["cardPage"]
		if not pg is Dictionary:
			_err(path + ".cardPage", "must be an object")
		else:
			var page: Dictionary = pg
			_check_keys(page, ["cards", "bonus"], path + ".cardPage")
			_str_list(page, "cards", path + ".cardPage")
			_effects(page, "bonus", path + ".cardPage")


func class_def(d: Dictionary, path: String) -> void:
	_check_keys(d, ["id", "name", "name_en", "enabled", "tier", "parentId", "unlockLevel",
			"hpMod", "mpMod", "baseAps", "primaryStats", "damageType", "row",
			"autoAllocate", "weaponTypes", "offhandTypes", "role"], path)
	_str(d, "id", path)
	_str(d, "name", path)
	_str(d, "name_en", path)
	_bool(d, "enabled", path)
	_enum(d, "tier", ["starter", "base", "advanced", "awakened", "hidden"], path)
	_str(d, "parentId", path, false)
	_int(d, "unlockLevel", path, true, 1, 100)
	_num(d, "hpMod", path, true, 0.1)
	_num(d, "mpMod", path, true, 0.1)
	_num(d, "baseAps", path, true, 0.1, 5.0)
	_str_list(d, "primaryStats", path, true, ATTRIBUTES)
	_enum(d, "damageType", DAMAGE_TYPES, path)
	_enum(d, "row", ["front", "back"], path)
	var alloc: Dictionary = _obj(d, "autoAllocate", path)
	var ap: String = path + ".autoAllocate"
	_check_keys(alloc, ATTRIBUTES, ap)
	var total: float = 0.0
	for k: String in ATTRIBUTES:
		total += _num(alloc, k, ap, false, 0.0)
	if not alloc.is_empty() and absf(total - 1.0) > 0.001:
		_err(ap, "ratios must sum to 1.0, got %s" % total)
	_str_list(d, "weaponTypes", path, true, WEAPON_TYPES)
	_str_list(d, "offhandTypes", path, false, WEAPON_TYPES)
	_str(d, "role", path, false)


func skill(d: Dictionary, path: String) -> void:
	_check_keys(d, SKILL_KEYS, path)
	_str(d, "id", path)
	_str(d, "name", path)
	_str(d, "name_en", path)
	_str(d, "classId", path)
	var kind: String = _enum(d, "kind", ["active", "passive"], path)
	_int(d, "maxLevel", path, true, 1, 20)
	_records(d, "requires", path, false, func(r: Dictionary, p: String) -> void:
		_check_keys(r, ["skillId", "level"], p)
		_str(r, "skillId", p)
		_int(r, "level", p, true, 1))
	var active: bool = kind == "active"
	var target: String = _enum(d, "target", SKILL_TARGETS, path, active)
	_enum(d, "element", ELEMENTS, path, false)
	_enum(d, "damageType", DAMAGE_TYPES, path, d.has("multiplier"))
	_scaling(d, "multiplier", path, false)
	_int(d, "hits", path, false, 1)
	_int(d, "chainTargets", path, target == "chain", 1)
	_num(d, "aoeRadius", path, target == "aoe", 0.0)
	_num(d, "cooldownSec", path, active, 0.0)
	_scaling(d, "mpCost", path, active)
	_num(d, "statusChance", path, false, 0.0, 1.0)
	_int(d, "statusStacks", path, false, 1)
	_effects(d, "effects", path)
	_int(d, "runeSlots", path, false, 0, 4)
	_str_list(d, "tags", path, false)
	_num(d, "healThreshold", path, false, 0.0, 1.0)
	_str(d, "description", path, false)
	if not active:
		for k: String in ["target", "multiplier", "cooldownSec", "mpCost", "runeSlots"]:
			if d.has(k):
				_err("%s.%s" % [path, k], "not allowed on a passive skill")


func rune(d: Dictionary, path: String) -> void:
	_check_keys(d, ["id", "name", "name_en", "text", "appliesTo", "exclusiveWith", "mods"],
			path)
	_str(d, "id", path)
	_str(d, "name", path)
	_str(d, "name_en", path)
	_str(d, "text", path)
	_str_list(d, "appliesTo", path, false, SKILL_TARGETS)
	_str_list(d, "exclusiveWith", path, false)
	var m: Dictionary = _obj(d, "mods", path)
	var mp: String = path + ".mods"
	_check_keys(m, ["projectiles", "multiplierScale", "delayedHit", "element", "triggerOn",
			"aoeRadiusAdd", "echoChance", "leechPct"], mp)
	if m.is_empty():
		_err(mp, "rune needs at least one mod")
	_int(m, "projectiles", mp, false, 1)
	_num(m, "multiplierScale", mp, false, 0.0)
	var dh: Dictionary = _obj(m, "delayedHit", mp, false)
	if not dh.is_empty():
		_check_keys(dh, ["delaySec", "multiplier"], mp + ".delayedHit")
		_num(dh, "delaySec", mp + ".delayedHit", true, 0.0)
		_num(dh, "multiplier", mp + ".delayedHit", true, 0.0)
	_enum(m, "element", ELEMENTS, mp, false)
	var t: Dictionary = _obj(m, "triggerOn", mp, false)
	if not t.is_empty():
		_check_keys(t, ["on", "chance"], mp + ".triggerOn")
		_enum(t, "on", TRIGGER_ON, mp + ".triggerOn")
		_num(t, "chance", mp + ".triggerOn", true, 0.0, 1.0)
	_num(m, "aoeRadiusAdd", mp, false)
	_num(m, "echoChance", mp, false, 0.0, 1.0)
	_num(m, "leechPct", mp, false, 0.0, 1.0)


func monster(d: Dictionary, path: String) -> void:
	_check_keys(d, ["id", "name", "name_en", "tier", "level", "race", "element", "size",
			"behavior", "abilities", "shape", "palette", "artNote", "dropTableId", "cardId",
			"variantOf", "shell"], path)
	_str(d, "id", path)
	_str(d, "name", path)
	_str(d, "name_en", path)
	_enum(d, "tier", TIERS, path)
	_int(d, "level", path, true, 1, 200)
	_enum(d, "race", RACES, path)
	_enum(d, "element", ELEMENTS, path)
	_enum(d, "size", SIZES, path)
	_enum(d, "behavior", ["passive", "aggressive", "ranged", "summoner"], path)
	_effects(d, "abilities", path)
	_enum(d, "shape", ["blob", "quad", "biped", "flyer", "plant", "object"], path)
	var palette: Array[String] = _str_list(d, "palette", path)
	if d.has("palette"):
		if palette.size() != 3:
			_err(path + ".palette", "expected 3 colors")
		for c: String in palette:
			if not c.is_valid_html_color() or not c.begins_with("#"):
				_err(path + ".palette", "invalid color \"%s\" (use #rrggbb)" % c)
	_str(d, "artNote", path)
	_str(d, "dropTableId", path)
	_str(d, "cardId", path)
	var v: Dictionary = _obj(d, "variantOf", path, false)
	if not v.is_empty():
		_check_keys(v, ["monsterIds", "chance"], path + ".variantOf")
		_str_list(v, "monsterIds", path + ".variantOf")
		_num(v, "chance", path + ".variantOf", true, 0.0, 1.0)
	_bool(d, "shell", path, false)


func map_def(d: Dictionary, path: String) -> void:
	_check_keys(d, ["id", "name", "name_en", "regionId", "levelRange", "density",
			"eliteRate", "elementBias", "spawns", "bossId", "mvpId", "progressToBoss",
			"unlockAfter", "background"], path)
	_str(d, "id", path)
	_str(d, "name", path)
	_str(d, "name_en", path)
	_str(d, "regionId", path)
	_int_pair(d, "levelRange", path)
	_num(d, "density", path, true, 1.0, 10.0)
	_num(d, "eliteRate", path, true, 0.0, 1.0)
	_str_list(d, "elementBias", path, true, ELEMENTS)
	_records(d, "spawns", path, true, func(s: Dictionary, p: String) -> void:
		_check_keys(s, ["monsterId", "weight"], p)
		_str(s, "monsterId", p)
		_num(s, "weight", p, true, 0.0))
	if d.get("spawns") is Array and _as_list(d["spawns"]).is_empty():
		_err(path + ".spawns", "map needs at least one spawn")
	_str(d, "bossId", path, false)
	_str(d, "mvpId", path, false)
	_int(d, "progressToBoss", path, true, 1)
	_str(d, "unlockAfter", path, false)
	_str(d, "background", path)


func card(d: Dictionary, path: String) -> void:
	_check_keys(d, ["id", "monsterId", "name", "name_en", "slot", "effects"], path)
	var id: String = _str(d, "id", path)
	var monster_id: String = _str(d, "monsterId", path)
	if not id.is_empty() and id != monster_id + "_card":
		_err(path + ".id", "card id must be \"<monsterId>_card\"")
	_str(d, "name", path)
	_str(d, "name_en", path)
	_enum(d, "slot", CARD_SLOTS, path)
	_effects(d, "effects", path, true)


func drop_table(d: Dictionary, path: String) -> void:
	_check_keys(d, ["id", "equipChance", "equipCount", "rareWeightMult", "guaranteeMinRarity",
			"runeChance", "materialChance", "cardChance"], path)
	_str(d, "id", path)
	_num(d, "equipChance", path, true, 0.0, 1.0)
	_int_pair(d, "equipCount", path)
	_num(d, "rareWeightMult", path, true, 0.0)
	_enum(d, "guaranteeMinRarity", ["common", "magic", "rare", "epic", "legendary"], path,
			false)
	_num(d, "runeChance", path, true, 0.0, 1.0)
	_num(d, "materialChance", path, true, 0.0, 1.0)
	_num(d, "cardChance", path, true, 0.0, 1.0)


func item_base(d: Dictionary, path: String) -> void:
	_check_keys(d, ["id", "name", "name_en", "slot", "weaponType", "minIlvl", "atk", "matk",
			"def", "mdef", "aps", "classIds", "implicit"], path)
	_str(d, "id", path)
	_str(d, "name", path)
	_str(d, "name_en", path)
	var slot: String = _enum(d, "slot", SLOTS, path)
	_enum(d, "weaponType", WEAPON_TYPES, path, slot == "weapon")
	_int(d, "minIlvl", path, true, 1)
	for k: String in ["atk", "matk", "def", "mdef", "aps"]:
		_num(d, k, path, false, 0.0)
	_str_list(d, "classIds", path, false)
	_effects(d, "implicit", path)


func affix(d: Dictionary, path: String) -> void:
	_check_keys(d, ["id", "slots", "group", "tiers", "effect", "text"], path)
	_str(d, "id", path)
	if d.get("slots") is String:
		_enum(d, "slots", ["any"], path)
	else:
		_str_list(d, "slots", path, true, SLOTS)
	_str(d, "group", path)
	_records(d, "tiers", path, true, func(t: Dictionary, p: String) -> void:
		_check_keys(t, ["minIlvl", "min", "max"], p)
		_int(t, "minIlvl", p, true, 1)
		if _num(t, "min", p) > _num(t, "max", p):
			_err(p, "min > max"))
	var e: Dictionary = _obj(d, "effect", path)
	if not e.is_empty():
		effect(e, path + ".effect")
	_str(d, "text", path)


func legendary(d: Dictionary, path: String) -> void:
	_check_keys(d, ["id", "name", "name_en", "slot", "weaponType", "baseId", "effects",
			"sources", "text"], path)
	_str(d, "id", path)
	_str(d, "name", path)
	_str(d, "name_en", path)
	var slot: String = _enum(d, "slot", SLOTS, path)
	_enum(d, "weaponType", WEAPON_TYPES, path, slot == "weapon")
	_str(d, "baseId", path)
	_effects(d, "effects", path, true)
	var s: Dictionary = _obj(d, "sources", path)
	var sp: String = path + ".sources"
	_check_keys(s, ["maps", "regions", "monsters", "tiers"], sp)
	if s.is_empty():
		_err(sp, "legendary needs at least one source")
	_str_list(s, "maps", sp, false)
	_str_list(s, "regions", sp, false)
	_str_list(s, "monsters", sp, false)
	_str_list(s, "tiers", sp, false, TIERS)
	_str(d, "text", path)


## GDD 2.3: one passive per attribute threshold (50 / 100 / 150).
func attribute_passive(d: Dictionary, path: String) -> void:
	_check_keys(d, ["id", "name", "name_en", "attribute", "threshold", "description",
			"effects"], path)
	_str(d, "id", path)
	_str(d, "name", path)
	_str(d, "name_en", path)
	_enum(d, "attribute", ATTRIBUTES, path)
	_int(d, "threshold", path, true, 1)
	_str(d, "description", path, false)
	_effects(d, "effects", path, true)
	var effs: Array = _as_list(d.get("effects"))
	for i: int in effs.size():
		var e: Dictionary = _as_dict(effs[i])
		if e.get("kind") == "stat" and ATTRIBUTES.has(e.get("stat")):
			_err("%s.effects[%d].stat" % [path, i],
					"threshold passives may not change attributes (thresholds read them)")


func progression(d: Dictionary, path: String) -> void:
	_check_keys(d, ["levelCap", "startingAttribute", "attributePointsPerLevel", "xpCurve",
			"skillPointStartLevel", "skillPointsPerLevel", "starterClassId", "refine",
			"derived"], path)
	_int(d, "levelCap", path, true, 1)
	_int(d, "startingAttribute", path, true, 0)
	_int(d, "attributePointsPerLevel", path, true, 0)
	var xc: Dictionary = _obj(d, "xpCurve", path)
	_check_keys(xc, ["base", "exponent"], path + ".xpCurve")
	_num(xc, "base", path + ".xpCurve", true, 0.0)
	_num(xc, "exponent", path + ".xpCurve", true, 0.0)
	_int(d, "skillPointStartLevel", path, true, 1)
	_int(d, "skillPointsPerLevel", path, true, 0)
	_str(d, "starterClassId", path)
	var rf: Dictionary = _obj(d, "refine", path)
	_check_keys(rf, ["weaponPerLevel", "armorPerLevel"], path + ".refine")
	_num(rf, "weaponPerLevel", path + ".refine", true, 0.0)
	_num(rf, "armorPerLevel", path + ".refine", true, 0.0)
	var dv: Dictionary = _obj(d, "derived", path)
	var keys: Array[String] = stat_keys()
	var coef_keys: Array[String] = []
	coef_keys.append_array(ATTRIBUTES)
	coef_keys.append_array(DERIVED_KEYS)
	for stat: Variant in dv:
		var sp: String = "%s.derived.%s" % [path, str(stat)]
		if not keys.has(stat) or ATTRIBUTES.has(stat):
			_err(sp, "not a derived stat key")
			continue
		if not (dv[stat] is Dictionary):
			_err(sp, "expected object")
			continue
		var f: Dictionary = dv[stat]
		_check_keys(f, coef_keys, sp)
		for k: Variant in f:
			if k == "classMod":
				_enum(f, "classMod", CLASS_MODS, sp)
			elif k == "cap":
				_num(f, "cap", sp, true, 0.0)
			else:
				_num(f, str(k), sp)


## data/combat.json: battle constants (GDD 5, 6.2). Every leaf must be a number
## unless listed; nested objects are checked for their known keys.
func combat(d: Dictionary, path: String) -> void:
	_check_keys(d, ["tickRate", "field", "wave", "threat", "damage", "elementChart",
			"statuses", "reactions", "death", "mvp", "summonRewards", "monster", "autoCast"], path)
	_int(d, "tickRate", path, true, 1, 60)
	_bool(d, "summonRewards", path)
	var groups: Dictionary = {
		"field": ["length", "partyX", "spawnX", "spawnSpacing", "monsterSpeed", "meleeRange",
				"rangedRange", "monsterRangedRange", "chainRadius", "conductRadius"],
		"wave": ["minSize", "maxSize", "sizeJitter", "nextWaveDelaySec", "restHpPctPerSec",
				"restMpPctPerSec"],
		"threat": ["frontShare"],
		"damage": ["varianceMin", "varianceMax", "mitigationK", "hitBase", "hitPerPoint",
				"hitMin", "hitMax", "sameElement", "undeadHoly", "monsterBasicStatusChance"],
		"death": ["reviveSec", "bossTimeoutSec", "burstWindowSec", "resistGapShare",
				"resistWindowSec"],
		"mvp": ["respawnMinMinutes", "respawnMaxMinutes"],
		"autoCast": ["maxSkills", "healThreshold", "cooldownReductionCap"],
	}
	for g: String in groups:
		var o: Dictionary = _obj(d, g, path)
		var keys: Array[String] = []
		var names: Array = groups[g]
		keys.assign(names)
		_check_keys(o, keys, path + "." + g)
		for k: String in keys:
			if k == "partyX":
				var xs: Array = _arr(o, k, path + "." + g)
				for x: Variant in xs:
					if not _is_num(x):
						_err(path + ".field.partyX", "expected numbers")
			else:
				_num(o, k, path + "." + g)
	var chart: Dictionary = _obj(d, "elementChart", path)
	for atk: Variant in chart:
		var cp: String = "%s.elementChart.%s" % [path, str(atk)]
		if not ELEMENTS.has(atk) or not (chart[atk] is Dictionary):
			_err(cp, "expected an element mapping to {element: multiplier}")
			continue
		var row: Dictionary = chart[atk]
		_check_keys(row, ELEMENTS, cp)
		for k: String in ELEMENTS:
			_num(row, k, cp, false, 0.0)
	var st: Dictionary = _obj(d, "statuses", path)
	var sp: String = path + ".statuses"
	var st_keys: Array[String] = ["durationSec", "fromElement"]
	st_keys.append_array(STATUSES)
	_check_keys(st, st_keys, sp)
	_num(st, "durationSec", sp, true, 0.0)
	var fe: Dictionary = _obj(st, "fromElement", sp)
	_check_keys(fe, ELEMENTS, sp + ".fromElement")
	for k: String in ELEMENTS:
		_enum(fe, k, STATUSES, sp + ".fromElement", false)
	for k: String in STATUSES:
		var so: Dictionary = _obj(st, k, sp, false)
		for sk: Variant in so:
			_num(so, str(sk), "%s.%s" % [sp, k])
	var re: Dictionary = _obj(d, "reactions", path)
	var rp: String = path + ".reactions"
	_check_keys(re, REACTION_IDS, rp)
	for rid: String in REACTION_IDS:
		var r: Dictionary = _obj(re, rid, rp)
		var p2: String = rp + "." + rid
		_enum(r, "status", STATUSES, p2)
		_enum(r, "element", ELEMENTS, p2)
		for k: Variant in r:
			if k == "forceCrit":
				_bool(r, "forceCrit", p2)
			elif k != "status" and k != "element":
				_num(r, str(k), p2)
	var mo: Dictionary = _obj(d, "monster", path)
	var mp: String = path + ".monster"
	_check_keys(mo, ["hp", "atk", "defPerLevel", "mdefPerLevel", "flee", "hit", "aps", "xp",
			"gold", "tierMult"], mp)
	for k: String in ["hp", "atk", "flee", "hit", "xp", "gold"]:
		var o: Dictionary = _obj(mo, k, mp)
		for sk: Variant in o:
			_num(o, str(sk), mp + "." + k)
	for k: String in ["defPerLevel", "mdefPerLevel", "aps"]:
		_num(mo, k, mp, true, 0.0)
	var tm: Dictionary = _obj(mo, "tierMult", mp)
	_check_keys(tm, TIERS, mp + ".tierMult")
	for t: String in TIERS:
		var o: Dictionary = _obj(tm, t, mp + ".tierMult")
		var tp: String = mp + ".tierMult." + t
		_check_keys(o, ["hp", "atk", "xp", "gold"], tp)
		for k: String in ["hp", "atk", "xp", "gold"]:
			_num(o, k, tp, true, 0.0)


## data/loot.json: rarity table, pity, identify, sockets, refine, filter.
func loot(d: Dictionary, path: String) -> void:
	_check_keys(d, ["rarities", "boostFromRarity", "legendaryPity", "baseIlvlWindow",
			"identifyGoldPerIlvl", "maxSockets", "socketMinRarity", "materialId", "refine",
			"rerollCost", "socketCost", "inventorySize", "defaultFilter", "maxDropsQueued",
			"salvageOre", "sellGoldPerIlvl", "cards"], path)
	var cc: Dictionary = _obj(d, "cards", path)
	_check_keys(cc, ["fuseCount", "goldMultiplier", "slotMap"], path + ".cards")
	_int(cc, "fuseCount", path + ".cards", true, 2)
	_num(cc, "goldMultiplier", path + ".cards", true, 1.0)
	var sm: Dictionary = _obj(cc, "slotMap", path + ".cards")
	for cs: String in CARD_SLOTS:
		if not sm.has(cs):
			_err(path + ".cards.slotMap", "missing card slot " + cs)
	for k2: Variant in sm:
		for s: Variant in _arr(sm, str(k2), path + ".cards.slotMap"):
			if not SLOTS.has(str(s)):
				_err(path + ".cards.slotMap." + str(k2), "unknown equipment slot " + str(s))
	for k: String in ["salvageOre", "sellGoldPerIlvl"]:
		var arr: Array = _arr(d, k, path)
		if arr.size() != RARITIES.size():
			_err(path + "." + k, "needs one number per rarity")
	var seen: Array[String] = []
	_records(d, "rarities", path, true, func(r: Dictionary, p: String) -> void:
		_check_keys(r, ["id", "weight", "affixes", "sockets", "identify", "enabled"], p)
		var id: String = _enum(r, "id", RARITIES, p)
		seen.append(id)
		_num(r, "weight", p, true, 0.0)
		_int_pair(r, "affixes", p)
		_int(r, "sockets", p, true, 0, 3)
		_bool(r, "identify", p)
		_bool(r, "enabled", p))
	if seen != RARITIES:
		_err(path + ".rarities", "must list %s in order" % str(RARITIES))
	_enum(d, "boostFromRarity", RARITIES, path)
	_int(d, "legendaryPity", path, true, 1)
	_int(d, "baseIlvlWindow", path, true, 0)
	_num(d, "identifyGoldPerIlvl", path, true, 0.0)
	_int(d, "maxSockets", path, true, 0, 3)
	_enum(d, "socketMinRarity", RARITIES, path)
	_str(d, "materialId", path)
	_int(d, "inventorySize", path, true, 1)
	_int(d, "maxDropsQueued", path, true, 1)
	var rf: Dictionary = _obj(d, "refine", path)
	var rp: String = path + ".refine"
	_check_keys(rf, ["maxLevel", "successPct", "keepOnFailFrom", "downgradeFrom",
			"smithBonusPerLevel", "smithBonusMax", "goldBase", "accountBoundFrom"], rp)
	var max_lv: int = _int(rf, "maxLevel", rp, true, 1, 15)
	var pct: Array = _arr(rf, "successPct", rp)
	if pct.size() < max_lv:
		_err(rp + ".successPct", "needs at least maxLevel entries")
	for v: Variant in pct:
		if not _is_num(v) or float(str(v)) < 0.0 or float(str(v)) > 100.0:
			_err(rp + ".successPct", "entries must be 0..100")
	for k: String in ["keepOnFailFrom", "downgradeFrom", "accountBoundFrom"]:
		_int(rf, k, rp, true, 1)
	for k: String in ["smithBonusPerLevel", "smithBonusMax", "goldBase"]:
		_num(rf, k, rp, true, 0.0)
	for k: String in ["rerollCost", "socketCost"]:
		var c: Dictionary = _obj(d, k, path)
		for ck: Variant in c:
			_int(c, str(ck), path + "." + k, true, 0)
	_records(d, "defaultFilter", path, true, filter_rule)


## Pickup filter rule (GDD 9.7): {"when": {...}, "action": keep|salvage|sell}.
func filter_rule(r: Dictionary, p: String) -> void:
	_check_keys(r, ["when", "action"], p)
	_enum(r, "action", ["keep", "salvage", "sell"], p)
	var w: Dictionary = _obj(r, "when", p)
	var wp: String = p + ".when"
	_check_keys(w, ["rarity", "minRarity", "maxRarity", "slot", "classId", "minSockets",
			"maxSockets", "affix"], wp)
	_one_or_many(w, "rarity", RARITIES, wp)
	_enum(w, "minRarity", RARITIES, wp, false)
	_enum(w, "maxRarity", RARITIES, wp, false)
	_one_or_many(w, "slot", SLOTS, wp)
	_str(w, "classId", wp, false)
	_int(w, "minSockets", wp, false, 0)
	_int(w, "maxSockets", wp, false, 0)
	_str(w, "affix", wp, false)


## Validates a single-object config file. Returns the config (empty on bad root).
func validate_config(file_name: String, kind: String, root: Variant) -> Dictionary:
	_file = file_name
	if not (root is Dictionary):
		_err("$", "root must be an object")
		return {}
	var d: Dictionary = root
	match kind:
		"progression": progression(d, "$")
		"combat": combat(d, "$")
		"loot": loot(d, "$")
		_: _err("$", "unknown config kind '%s'" % kind)
	return d


func validate_record(kind: String, d: Dictionary, path: String) -> void:
	match kind:
		"region": region(d, path)
		"class": class_def(d, path)
		"skill": skill(d, path)
		"rune": rune(d, path)
		"monster": monster(d, path)
		"map": map_def(d, path)
		"card": card(d, path)
		"drop_table": drop_table(d, path)
		"item": item_base(d, path)
		"affix": affix(d, path)
		"legendary": legendary(d, path)
		"attribute_passive": attribute_passive(d, path)
		_: _err(path, "unknown record kind '%s'" % kind)


## Validates one file's parsed root (an array of records). Returns id -> record.
func validate_file(file_name: String, kind: String, root: Variant) -> Dictionary:
	_file = file_name
	var by_id: Dictionary = {}
	if not (root is Array):
		_err("$", "root must be an array of records")
		return by_id
	var arr: Array = root
	for i: int in arr.size():
		var path: String = "[%d]" % i
		if not (arr[i] is Dictionary):
			_err(path, "expected object")
			continue
		var rec: Dictionary = arr[i]
		validate_record(kind, rec, path)
		var id_v: Variant = rec.get("id")
		if id_v is String:
			if by_id.has(id_v):
				_err(path + ".id", "duplicate id \"%s\"" % id_v)
			else:
				by_id[id_v] = rec
	return by_id


# ---------------------------------------------------------------- references


## tables: kind -> (id -> record). Reports every dangling id with its referrer.
func check_references(tables: Dictionary) -> void:
	var monsters: Dictionary = tables.get("monster", {})
	var maps: Dictionary = tables.get("map", {})
	var regions: Dictionary = tables.get("region", {})
	var classes: Dictionary = tables.get("class", {})
	var skills: Dictionary = tables.get("skill", {})
	var cards: Dictionary = tables.get("card", {})
	var runes: Dictionary = tables.get("rune", {})
	var drops: Dictionary = tables.get("drop_table", {})

	_file = "regions.json"
	for rid: Variant in regions:
		var rg: Dictionary = regions[rid]
		var pg: Dictionary = rg.get("cardPage", {})
		for c: Variant in pg.get("cards", []):
			_ref(cards, c, "card", "%s.cardPage.cards" % rid, "region")

	_file = "maps.json"
	for id: String in maps:
		var m: Dictionary = maps[id]
		var who: String = "(map '%s')" % id
		_ref(regions, m.get("regionId"), "region", "%s.regionId" % id, who)
		var spawns: Array = _as_list(m.get("spawns"))
		for i: int in spawns.size():
			var s: Dictionary = _as_dict(spawns[i])
			_ref(monsters, s.get("monsterId"), "monster", "%s.spawns[%d].monsterId" % [id, i], who)
		for pair: Array in [["bossId", "boss"], ["mvpId", "mvp"]]:
			var key: String = pair[0]
			if m.has(key):
				var ok: bool = _ref(monsters, m[key], "monster", "%s.%s" % [id, key], who)
				if ok:
					var target: Dictionary = monsters[m[key]]
					if target.get("tier") != pair[1]:
						_err("%s.%s" % [id, key], "monster '%s' is not tier %s %s"
								% [m[key], pair[1], who])
		if m.has("unlockAfter"):
			_ref(maps, m["unlockAfter"], "map", "%s.unlockAfter" % id, who)

	_file = "monsters.json"
	for id: String in monsters:
		var mo: Dictionary = monsters[id]
		var who: String = "(monster '%s')" % id
		_ref(cards, mo.get("cardId"), "card", "%s.cardId" % id, who)
		_ref(drops, mo.get("dropTableId"), "drop table", "%s.dropTableId" % id, who)
		var abilities: Array = _as_list(mo.get("abilities"))
		for i: int in abilities.size():
			var act: Dictionary = _as_dict(_as_dict(abilities[i]).get("action"))
			if act.get("do") == "summon":
				_ref(monsters, act.get("summonId"), "monster",
						"%s.abilities[%d].action.summonId" % [id, i], who)
		var variant: Dictionary = _as_dict(mo.get("variantOf"))
		for other: Variant in _as_list(variant.get("monsterIds")):
			_ref(monsters, other, "monster", "%s.variantOf.monsterIds" % id, who)

	_file = "cards.json"
	for id: String in cards:
		var c: Dictionary = cards[id]
		_ref(monsters, c.get("monsterId"), "monster", "%s.monsterId" % id, "(card '%s')" % id)

	_file = "skills.json"
	for id: String in skills:
		var sk: Dictionary = skills[id]
		var who: String = "(skill '%s')" % id
		_ref(classes, sk.get("classId"), "class", "%s.classId" % id, who)
		var reqs: Array = _as_list(sk.get("requires"))
		for i: int in reqs.size():
			var r: Dictionary = _as_dict(reqs[i])
			_ref(skills, r.get("skillId"), "skill", "%s.requires[%d].skillId" % [id, i], who)

	_file = "classes.json"
	for id: String in classes:
		var cl: Dictionary = classes[id]
		if cl.has("parentId"):
			_ref(classes, cl["parentId"], "class", "%s.parentId" % id, "(class '%s')" % id)

	_file = "runes.json"
	for id: String in runes:
		var ru: Dictionary = runes[id]
		for other: Variant in _as_list(ru.get("exclusiveWith")):
			_ref(runes, other, "rune", "%s.exclusiveWith" % id, "(rune '%s')" % id)

	var passives: Dictionary = tables.get("attribute_passive", {})
	_file = "attribute_passives.json"
	var seen: Dictionary = {}
	for id: String in passives:
		var ap: Dictionary = passives[id]
		var slot: String = "%s@%s" % [str(ap.get("attribute")), str(ap.get("threshold"))]
		if seen.has(slot):
			_err(id, "same attribute and threshold as '%s'" % seen[slot])
		else:
			seen[slot] = id

	var items: Dictionary = tables.get("item", {})
	_file = "items.json"
	for id: String in items:
		for cid: Variant in _as_list(_as_dict(items[id]).get("classIds")):
			_ref(classes, cid, "class", "%s.classIds" % id, "(item '%s')" % id)

	var legendaries: Dictionary = tables.get("legendary", {})
	_file = "legendaries.json"
	for id: String in legendaries:
		var lg: Dictionary = legendaries[id]
		var src: Dictionary = _as_dict(lg.get("sources"))
		var who: String = "(legendary '%s')" % id
		if _ref(items, lg.get("baseId"), "item", "%s.baseId" % id, who):
			var base: Dictionary = items[lg["baseId"]]
			if base.get("slot") != lg.get("slot") or base.get("weaponType") != lg.get("weaponType"):
				_err("%s.baseId" % id, "base '%s' has a different slot / weaponType %s"
						% [lg["baseId"], who])
		var effs: Array = _as_list(lg.get("effects"))
		for i: int in effs.size():
			var act: Dictionary = _as_dict(_as_dict(effs[i]).get("action"))
			if act.get("do") == "summon":
				_ref(monsters, act.get("summonId"), "monster",
						"%s.effects[%d].action.summonId" % [id, i], who)
		for x: Variant in _as_list(src.get("maps")):
			_ref(maps, x, "map", "%s.sources.maps" % id, who)
		for x: Variant in _as_list(src.get("regions")):
			_ref(regions, x, "region", "%s.sources.regions" % id, who)
		for x: Variant in _as_list(src.get("monsters")):
			_ref(monsters, x, "monster", "%s.sources.monsters" % id, who)


## configs: kind -> config object. Checks ids that configs point at.
func check_config_references(configs: Dictionary, tables: Dictionary) -> void:
	var prog: Dictionary = _as_dict(configs.get("progression"))
	_file = "progression.json"
	if prog.has("starterClassId"):
		var classes: Dictionary = tables.get("class", {})
		if _ref(classes, prog["starterClassId"], "class", "starterClassId", "(progression)"):
			var c: Dictionary = classes[prog["starterClassId"]]
			if c.get("tier") != "starter":
				_err("starterClassId", "class '%s' is not tier starter" % prog["starterClassId"])


## Shape errors are already reported by the record validators; reference checks
## treat malformed values as empty so they never crash and skip later checks.
static func _as_dict(v: Variant) -> Dictionary:
	if v is Dictionary:
		return v
	return {}


static func _as_list(v: Variant) -> Array:
	if v is Array:
		return v
	return []


func _ref(table: Dictionary, id: Variant, what: String, path: String, who: String) -> bool:
	if id is String and table.has(id):
		return true
	_err(path, "unknown %s '%s' %s" % [what, str(id), who])
	return false
