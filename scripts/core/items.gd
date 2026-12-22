class_name Items
extends RefCounted
## Item instances (GDD 9): creation from a base, affix rolls, identify,
## reroll, sockets. An item is a Dictionary:
##   {"uid", "baseId", "name", "slot", "weaponType", "classIds", "rarity", "ilvl",
##    "atk", "matk", "def", "mdef", "affixes": [{"id", "value", "tier"}],
##    "legendaryId", "sockets", "cards", "refine", "identified", "accountBound",
##    "rerollLock", "effects"}
## "effects" is rebuilt from base implicit + affixes + legendary by build_effects;
## Stats / Effects read only atk / matk / def / mdef / refine / effects / cards.


static func rarity_index(cfg: Dictionary, rarity: String) -> int:
	var list: Array = cfg["rarities"]
	for i: int in list.size():
		var r: Dictionary = list[i]
		if r["id"] == rarity:
			return i
	return -1


static func rarity_def(cfg: Dictionary, rarity: String) -> Dictionary:
	var list: Array = cfg["rarities"]
	var i: int = rarity_index(cfg, rarity)
	return list[i] if i >= 0 else {}


## A fresh item of `rarity` on base `base_id`. legendary_id adds the fixed effect.
static func create(db: GameDb, rng: Rng, uid: int, base_id: String, rarity: String,
		ilvl: int, legendary_id: String = "") -> Dictionary:
	var cfg: Dictionary = db.get_config("loot")
	var base: Dictionary = db.get_item(base_id)
	var rd: Dictionary = rarity_def(cfg, rarity)
	var item: Dictionary = {
		"uid": uid, "baseId": base_id, "name": base.get("name", base_id),
		"slot": base.get("slot", ""), "weaponType": base.get("weaponType", ""),
		"classIds": (base.get("classIds", []) as Array).duplicate(), "rarity": rarity, "ilvl": ilvl,
		"atk": _f(base.get("atk", 0.0)), "matk": _f(base.get("matk", 0.0)),
		"def": _f(base.get("def", 0.0)), "mdef": _f(base.get("mdef", 0.0)),
		"affixes": [], "legendaryId": legendary_id,
		"sockets": _i(rd.get("sockets", 0)), "cards": [], "refine": 0,
		"identified": rd.get("identify", false) != true, "accountBound": false,
		"rerollLock": -1, "effects": [],
	}
	if legendary_id != "":
		item["name"] = db.get_legendary(legendary_id).get("name", item["name"])
	var span: Array = rd.get("affixes", [0, 0])
	var n: int = rng.int_range(_i(span[0]), _i(span[1]))
	var used: Array[String] = []
	var affixes: Array = item["affixes"]
	for i: int in n:
		var a: Dictionary = roll_affix(db, rng, str(item["slot"]), ilvl, used)
		if a.is_empty():
			break
		affixes.append(a)
		used.append(str(db.get_affix(str(a["id"]))["group"]))
	build_effects(db, item)
	return item


## Affix pool for a slot (slots "any" or listing the slot), minus used groups.
static func affix_pool(db: GameDb, slot: String, used_groups: Array[String]) -> Array[String]:
	var out: Array[String] = []
	for id: String in db.ids("affix"):
		var a: Dictionary = db.get_affix(id)
		if used_groups.has(str(a["group"])):
			continue
		var slots: Variant = a["slots"]
		if slots is String or (slots is Array and (slots as Array).has(slot)):
			out.append(id)
	return out


## One rolled affix: {"id", "value", "tier"}; tier = highest with minIlvl <= ilvl.
static func roll_affix(db: GameDb, rng: Rng, slot: String, ilvl: int,
		used_groups: Array[String]) -> Dictionary:
	var pool: Array[String] = affix_pool(db, slot, used_groups)
	if pool.is_empty():
		return {}
	var id: String = pool[rng.int_range(0, pool.size() - 1)]
	var tiers: Array = db.get_affix(id)["tiers"]
	var ti: int = 0
	for i: int in tiers.size():
		var t: Dictionary = tiers[i]
		if _i(t["minIlvl"]) <= ilvl:
			ti = i
	var tier: Dictionary = tiers[ti]
	return {"id": id, "value": roll_value(rng, _f(tier["min"]), _f(tier["max"])), "tier": ti}


## Uniform in [min, max]; whole numbers when max >= 2, else 3 decimals.
static func roll_value(rng: Rng, lo: float, hi: float) -> float:
	var v: float = rng.float_range(lo, hi)
	if hi >= 2.0:
		return float(roundi(v))
	return snappedf(v, 0.001)


static func build_effects(db: GameDb, item: Dictionary) -> void:
	var out: Array = []
	var base: Dictionary = db.get_item(str(item["baseId"]))
	for e: Variant in base.get("implicit", []):
		out.append((e as Dictionary).duplicate(true))
	for a: Variant in item["affixes"]:
		var ad: Dictionary = a
		var tmpl: Dictionary = db.get_affix(str(ad["id"])).get("effect", {})
		var e2: Dictionary = tmpl.duplicate(true)
		e2["value"] = ad["value"]
		out.append(e2)
	var lid: String = item.get("legendaryId", "")
	if lid != "":
		for e3: Variant in db.get_legendary(lid).get("effects", []):
			out.append((e3 as Dictionary).duplicate(true))
	item["effects"] = out


static func identify_cost(cfg: Dictionary, item: Dictionary) -> int:
	return roundi(_f(cfg["identifyGoldPerIlvl"]) * _f(item["ilvl"]))


static func identify(item: Dictionary) -> void:
	item["identified"] = true


## GDD 9.6 reroll: re-rolls affix `index`; the first reroll locks that index.
static func reroll(db: GameDb, rng: Rng, item: Dictionary, index: int) -> String:
	var affixes: Array = item["affixes"]
	if index < 0 or index >= affixes.size():
		return "bad_index"
	if not item.get("identified", true):
		return "unidentified"
	var lock: int = item.get("rerollLock", -1)
	if lock >= 0 and lock != index:
		return "locked_to_other"
	var used: Array[String] = []
	for i: int in affixes.size():
		if i != index:
			var ad: Dictionary = affixes[i]
			used.append(str(db.get_affix(str(ad["id"]))["group"]))
	var a: Dictionary = roll_affix(db, rng, str(item["slot"]), _i(item["ilvl"]), used)
	if a.is_empty():
		return "no_affix"
	affixes[index] = a
	item["rerollLock"] = index
	build_effects(db, item)
	return ""


## GDD 9.6 socket punch: epic or better, up to maxSockets.
static func add_socket(cfg: Dictionary, item: Dictionary) -> String:
	if rarity_index(cfg, str(item["rarity"])) < rarity_index(cfg, str(cfg["socketMinRarity"])):
		return "rarity_too_low"
	if _i(item["sockets"]) >= _i(cfg["maxSockets"]):
		return "max_sockets"
	item["sockets"] = _i(item["sockets"]) + 1
	return ""


## Whether a class can equip the item (no classIds = anyone).
static func usable_by(item: Dictionary, class_chain: Array[String]) -> bool:
	var ids: Array = item.get("classIds", [])
	if ids.is_empty():
		return true
	for c: String in class_chain:
		if ids.has(c):
			return true
	return false


static func _f(v: Variant) -> float:
	return type_convert(v, TYPE_FLOAT)


static func _i(v: Variant) -> int:
	return type_convert(v, TYPE_INT)
