class_name CardBook
extends RefCounted
## Soul cards (GDD 10): loose cards, gold-card fusion, socketing, the
## collection book and its region-page bonuses. Account-wide.
##
## A socketed card is stored on the item as {"id": cardId, "gold": bool}.

var owned: Dictionary = {}       # cardId -> loose normal cards
var gold: Dictionary = {}        # cardId -> loose gold cards
var registered: Dictionary = {}  # cardId -> true; never removed


## Adds a card; returns true when it is registered for the first time.
func add(card_id: String, count: int = 1) -> bool:
	owned[card_id] = _i(owned.get(card_id, 0)) + count
	if registered.has(card_id):
		return false
	registered[card_id] = true
	return true


## fuseCount normal cards -> one gold card.
func fuse(cfg: Dictionary, card_id: String) -> String:
	var need: int = _i(cfg["cards"]["fuseCount"])
	if _i(owned.get(card_id, 0)) < need:
		return "not_enough_cards"
	owned[card_id] = _i(owned[card_id]) - need
	gold[card_id] = _i(gold.get(card_id, 0)) + 1
	return ""


static func free_sockets(item: Dictionary) -> int:
	return _i(item.get("sockets", 0)) - (item.get("cards", []) as Array).size()


static func fits(cfg: Dictionary, card: Dictionary, item: Dictionary) -> bool:
	var slots: Array = cfg["cards"]["slotMap"][str(card["slot"])]
	return slots.has(str(item.get("slot", "")))


## Sockets a loose card (normal or gold). Cards cannot be removed again
## except by extract(), which destroys the item.
func socket(db: GameDb, item: Dictionary, card_id: String, is_gold: bool = false) -> String:
	var cfg: Dictionary = db.get_config("loot")
	var pool: Dictionary = gold if is_gold else owned
	if _i(pool.get(card_id, 0)) <= 0:
		return "no_card"
	if item.get("identified", true) != true:
		return "unidentified"
	if free_sockets(item) <= 0:
		return "no_free_socket"
	if not fits(cfg, db.get_card(card_id), item):
		return "wrong_slot"
	pool[card_id] = _i(pool[card_id]) - 1
	if not item.has("cards"):
		item["cards"] = []
	(item["cards"] as Array).append({"id": card_id, "gold": is_gold})
	return ""


## Soul pliers: returns every socketed card to the loose pool. The caller
## destroys the item (and spends the pliers).
func extract(item: Dictionary) -> Array[String]:
	var out: Array[String] = []
	for c: Variant in item.get("cards", []):
		var entry: Dictionary = c
		var cid: String = entry["id"]
		var pool: Dictionary = gold if entry.get("gold", false) == true else owned
		pool[cid] = _i(pool.get(cid, 0)) + 1
		out.append(cid)
	item["cards"] = []
	return out


func page_progress(db: GameDb, region_id: String) -> Dictionary:
	var page: Dictionary = db.get_region(region_id).get("cardPage", {})
	var cards: Array = page.get("cards", [])
	var have: int = 0
	for c: Variant in cards:
		if registered.has(str(c)):
			have += 1
	return {"have": have, "total": cards.size(),
			"complete": not cards.is_empty() and have == cards.size()}


## Permanent bonuses of every completed region page (applied to the party).
func bonus_effects(db: GameDb) -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	for rid: String in db.ids("region"):
		if page_progress(db, rid)["complete"]:
			for e: Variant in db.get_region(rid)["cardPage"]["bonus"]:
				out.append(e)
	return out


## The effects a socketed card entry contributes (gold = × goldMultiplier).
static func entry_effects(db: GameDb, entry: Variant) -> Array:
	var cid: String = ""
	var is_gold: bool = false
	if entry is Dictionary:
		var d: Dictionary = entry
		cid = d.get("id", "")
		is_gold = d.get("gold", false) == true
	else:
		cid = str(entry)
	var effects: Array = db.get_card(cid).get("effects", [])
	if not is_gold:
		return effects
	var m: float = _f(db.get_config("loot")["cards"]["goldMultiplier"])
	var out: Array = []
	for e: Variant in effects:
		out.append(scale_effect(e, m))
	return out


## Multiplies positive "value" and "multiplier" numbers (also Scaling base / perLevel)
## and trigger "chance" (capped at 1) anywhere in the effect.
static func scale_effect(v: Variant, m: float) -> Variant:
	if v is Array:
		var out: Array = []
		for x: Variant in v:
			out.append(scale_effect(x, m))
		return out
	if not v is Dictionary:
		return v
	var d: Dictionary = (v as Dictionary).duplicate(true)
	for k: Variant in d:
		var key: String = str(k)
		var x: Variant = d[k]
		if key == "value" or key == "multiplier":
			d[k] = _scale_number(x, m)
		elif key == "chance" and (x is float or x is int):
			d[k] = minf(1.0, _f(x) * m)
		elif x is Dictionary or x is Array:
			d[k] = scale_effect(x, m)
	return d


static func _scale_number(x: Variant, m: float) -> Variant:
	if x is float or x is int:
		return _f(x) * m if _f(x) > 0.0 else x  # penalties are not amplified
	if x is Dictionary:
		var s: Dictionary = (x as Dictionary).duplicate()
		for k: String in ["base", "perLevel"]:
			if s.has(k):
				s[k] = _f(s[k]) * m
		return s
	return x


static func _f(v: Variant) -> float:
	return type_convert(v, TYPE_FLOAT)


static func _i(v: Variant) -> int:
	return type_convert(v, TYPE_INT)
