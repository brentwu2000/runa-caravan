class_name Loot
extends RefCounted
## Drop rolls per kill (GDD 9.2, 10). Holds the legendary pity counter and the
## item uid sequence; uses the caller's Rng so combat stays reproducible.
## A drop is {"kind": "item"|"rune"|"material"|"card", "item"?, "id"?, "count"?}.

var db: GameDb
var cfg: Dictionary
var rng: Rng
var pity: int = 0
var next_uid: int = 1


func _init(p_db: GameDb, p_rng: Rng) -> void:
	db = p_db
	cfg = db.get_config("loot")
	rng = p_rng


## Rarity weights after magic find and the tier multiplier: both scale only
## rarities from boostFromRarity up. Disabled rarities weigh 0.
func rarity_weights(rare_mult: float, magic_find: float) -> Array[float]:
	var out: Array[float] = []
	var boost_from: int = Items.rarity_index(cfg, str(cfg["boostFromRarity"]))
	var list: Array = cfg["rarities"]
	for i: int in list.size():
		var r: Dictionary = list[i]
		var w: float = _f(r["weight"])
		if r["enabled"] != true:
			w = 0.0
		elif i >= boost_from:
			w *= rare_mult * (1.0 + magic_find)
		out.append(w)
	return out


func roll_rarity(rare_mult: float, magic_find: float) -> String:
	var list: Array = cfg["rarities"]
	var r: Dictionary = list[rng.weighted_index(rarity_weights(rare_mult, magic_find))]
	return r["id"]


## Legendaries whose sources include this map, its region, the monster or its tier.
func legendary_candidates(map_id: String, monster_id: String, tier: String) -> Array[String]:
	var region: String = db.get_map(map_id).get("regionId", "")
	var out: Array[String] = []
	for id: String in db.ids("legendary"):
		var src: Dictionary = db.get_legendary(id)["sources"]
		if (src.get("maps", []) as Array).has(map_id) \
				or (region != "" and (src.get("regions", []) as Array).has(region)) \
				or (src.get("monsters", []) as Array).has(monster_id) \
				or (src.get("tiers", []) as Array).has(tier):
			out.append(id)
	return out


## Base for a random drop: minIlvl <= ilvl, preferring bases within
## baseIlvlWindow levels of ilvl.
func pick_base(ilvl: int) -> String:
	var window: int = _i(cfg["baseIlvlWindow"])
	var near: Array[String] = []
	var any: Array[String] = []
	var lowest: String = ""
	var lowest_lv: int = 1 << 30
	for id: String in db.ids("item"):
		var lv: int = _i(db.get_item(id)["minIlvl"])
		if lv < lowest_lv:
			lowest_lv = lv
			lowest = id
		if lv <= ilvl:
			any.append(id)
			if lv >= ilvl - window:
				near.append(id)
	var pool: Array[String] = near if not near.is_empty() else any
	if pool.is_empty():
		return lowest
	return pool[rng.int_range(0, pool.size() - 1)]


## One item of the given rarity. A legendary needs a matching source; with
## none it stays epic. Returns the item.
func make_item(rarity: String, ilvl: int, map_id: String, monster_id: String,
		tier: String) -> Dictionary:
	var r: String = rarity
	var lid: String = ""
	if r == "legendary":
		var cands: Array[String] = legendary_candidates(map_id, monster_id, tier)
		if cands.is_empty():
			r = "epic"
		else:
			lid = cands[rng.int_range(0, cands.size() - 1)]
	var base_id: String = pick_base(ilvl)
	var lv: int = ilvl
	if lid != "":
		base_id = db.get_legendary(lid)["baseId"]
		pity = 0
		lv = maxi(ilvl, _i(db.get_item(base_id)["minIlvl"]))
	var item: Dictionary = Items.create(db, rng, next_uid, base_id, r, lv, lid)
	next_uid += 1
	return item


## The luk 100 passive's "extra loot roll": one item rolled with the normal
## rarity weights (no tier multiplier, no pity, no rune / card / material).
func roll_extra(monster: Dictionary, map_id: String, magic_find: float) -> Dictionary:
	var rarity: String = roll_rarity(1.0, magic_find)
	var ilvl: int = _i(monster.get("level", 1))
	return {"kind": "item", "item": make_item(rarity, ilvl, map_id, str(monster.get("id", "")),
			str(monster.get("tier", "normal")))}


## All drops for one kill. tier is the monster's effective tier (an elite
## stand-in uses tier_elite's table).
func roll_kill(monster: Dictionary, tier: String, map_id: String, magic_find: float,
		card_find: float) -> Array[Dictionary]:
	pity += 1
	var table_id: String = monster.get("dropTableId", "")
	if tier != str(monster.get("tier", tier)) and db.has_record("drop_table", "tier_" + tier):
		table_id = "tier_" + tier
	var table: Dictionary = db.get_drop_table(table_id)
	var out: Array[Dictionary] = []
	if table.is_empty():
		return out
	var ilvl: int = _i(monster.get("level", 1))
	var mid: String = monster.get("id", "")
	var limit: int = _i(cfg["legendaryPity"])
	if rng.chance(_f(table["equipChance"])):
		var span: Array = table["equipCount"]
		var n: int = rng.int_range(_i(span[0]), _i(span[1]))
		var mult: float = _f(table["rareWeightMult"])
		var items: Array[Dictionary] = []
		for i: int in n:
			var rarity: String = roll_rarity(mult, magic_find)
			if rarity == "epic" and pity >= limit \
					and not legendary_candidates(map_id, mid, tier).is_empty():
				rarity = "legendary"
			items.append(make_item(rarity, ilvl, map_id, mid, tier))
		var floor_r: String = table.get("guaranteeMinRarity", "")
		if floor_r != "" and not items.is_empty():
			var need: int = Items.rarity_index(cfg, floor_r)
			var best: int = -1
			for it: Dictionary in items:
				best = maxi(best, Items.rarity_index(cfg, str(it["rarity"])))
			if best < need:
				items[items.size() - 1] = make_item(floor_r, ilvl, map_id, mid, tier)
		for it: Dictionary in items:
			out.append({"kind": "item", "item": it})
	if rng.chance(_f(table["runeChance"])):
		var runes: Array[String] = db.ids("rune")
		if not runes.is_empty():
			out.append({"kind": "rune", "id": runes[rng.int_range(0, runes.size() - 1)]})
	if rng.chance(_f(table["materialChance"])):
		out.append({"kind": "material", "id": cfg["materialId"], "count": 1})
	var card_id: String = monster.get("cardId", "")
	if card_id != "" and rng.chance(_f(table["cardChance"]) * (1.0 + card_find)):
		out.append({"kind": "card", "id": card_id})
	return out


static func _f(v: Variant) -> float:
	return type_convert(v, TYPE_FLOAT)


static func _i(v: Variant) -> int:
	return type_convert(v, TYPE_INT)
