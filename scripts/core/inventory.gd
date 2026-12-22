class_name Inventory
extends RefCounted
## Bag with the pickup filter (GDD 9.7). Rules run top to bottom; the first
## match decides keep | salvage | sell; no match keeps. A full bag makes room
## by salvaging its lowest-rarity item (or the new one if that is lowest).
## Salvage gives salvageOre[rarity] ore; sell gives sellGoldPerIlvl[rarity] × ilvl.

var cfg: Dictionary
var capacity: int = 60
var items: Array[Dictionary] = []
var rules: Array[Dictionary] = []
var ore: int = 0
var gold: int = 0


func _init(loot_cfg: Dictionary) -> void:
	cfg = loot_cfg
	capacity = _i(cfg["inventorySize"])
	for r: Variant in cfg["defaultFilter"]:
		rules.append((r as Dictionary).duplicate(true))


static func matches(cfg: Dictionary, when: Dictionary, item: Dictionary) -> bool:
	var ri: int = Items.rarity_index(cfg, str(item["rarity"]))
	if when.has("rarity"):
		var rv: Variant = when["rarity"]
		if not ((rv is Array and (rv as Array).has(item["rarity"])) or rv == item["rarity"]):
			return false
	if when.has("minRarity") and ri < Items.rarity_index(cfg, str(when["minRarity"])):
		return false
	if when.has("maxRarity") and ri > Items.rarity_index(cfg, str(when["maxRarity"])):
		return false
	if when.has("slot"):
		var sv: Variant = when["slot"]
		if not ((sv is Array and (sv as Array).has(item["slot"])) or sv == item["slot"]):
			return false
	if when.has("classId"):
		var chain: Array[String] = [str(when["classId"])]
		if not Items.usable_by(item, chain):
			return false
	var sockets: int = _i(item.get("sockets", 0))
	if when.has("minSockets") and sockets < _i(when["minSockets"]):
		return false
	if when.has("maxSockets") and sockets > _i(when["maxSockets"]):
		return false
	if when.has("affix"):
		var found: bool = false
		for a: Variant in item.get("affixes", []):
			if (a as Dictionary).get("id") == when["affix"]:
				found = true
		if not found:
			return false
	return true


func decide(item: Dictionary) -> String:
	for r: Dictionary in rules:
		var w: Dictionary = r["when"]
		if matches(cfg, w, item):
			return r["action"]
	return "keep"


## Picks up an item. Returns {"action": keep|salvage|sell, "removed": item or {}}.
func add(item: Dictionary) -> Dictionary:
	var action: String = decide(item)
	var out: Dictionary = {"action": action, "removed": {}}
	if action == "salvage":
		salvage(item)
		return out
	if action == "sell":
		sell(item)
		return out
	if items.size() >= capacity:
		var low: int = -1
		var low_r: int = Items.rarity_index(cfg, str(item["rarity"]))
		for i: int in items.size():
			var r: int = Items.rarity_index(cfg, str(items[i]["rarity"]))
			if r < low_r:
				low_r = r
				low = i
		if low < 0:
			salvage(item)
			out["action"] = "salvage"
			return out
		out["removed"] = items[low]
		salvage(items[low])
		items.remove_at(low)
	items.append(item)
	return out


func salvage(item: Dictionary) -> void:
	var table: Array = cfg["salvageOre"]
	ore += _i(table[Items.rarity_index(cfg, str(item["rarity"]))])


func sell(item: Dictionary) -> void:
	var table: Array = cfg["sellGoldPerIlvl"]
	gold += roundi(_f(table[Items.rarity_index(cfg, str(item["rarity"]))])
			* _f(item["ilvl"]))


static func _f(v: Variant) -> float:
	return type_convert(v, TYPE_FLOAT)


static func _i(v: Variant) -> int:
	return type_convert(v, TYPE_INT)
