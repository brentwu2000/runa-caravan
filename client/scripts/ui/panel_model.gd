class_name PanelModel
extends RefCounted
## The panel's display cache of the server state (ARCHITECTURE 2: the server is the
## authority; this only mirrors GET /me and applies write responses). Nothing here
## computes a game result: no costs, rates or rolls; unspent points come from the server.

signal changed

const RARITY_NAMES: Dictionary = {
	"common": "普通", "magic": "魔法", "rare": "稀有", "epic": "史詩",
	"legendary": "傳說", "mythic": "神話", "ancient": "遠古",
}
const SLOTS: Array[String] = ["weapon", "offhand", "head", "body", "gloves", "boots", "belt", "amulet", "ring"]
const SLOT_NAMES: Dictionary = {
	"weapon": "武器", "offhand": "副手", "head": "頭部", "body": "身體", "gloves": "手套",
	"boots": "鞋子", "belt": "腰帶", "amulet": "項鍊", "ring": "戒指",
}
## Weapon / offhand types (classes.json weaponTypes, items.json weaponType): display names.
const WEAPON_TYPE_NAMES: Dictionary = {
	"sword": "劍", "staff": "法杖", "bow": "弓", "shield": "盾", "orb": "法珠", "quiver": "箭袋",
}
## M18 derived stats that only some classes raise: shown only when not 0, as percents.
const OPTIONAL_STATS: Array[String] = ["healPower", "poisonDamage", "summonDamage"]
const ATTRIBUTES: Array[String] = ["str", "agi", "vit", "int", "dex", "luk"]
const ATTRIBUTE_NAMES: Dictionary = {
	"str": "力量", "agi": "敏捷", "vit": "體質", "int": "智力", "dex": "靈巧", "luk": "幸運",
}
const MATERIAL_NAMES: Dictionary = {
	"refine_ore": "精煉礦", "soulCrystal": "魂晶", "diamondChisel": "鑽石鑿",
	"identifyScroll": "鑑定卷軸", "guardStone": "守護石", "guildCoin": "公會幣",
	"cardTongs": "抽魂鉗",
}
const STUCK_TEXT: Dictionary = {
	"low_damage": ["隊伍火力不足：王戰超過 120 秒還打不倒", "先檢查每位隊員都有裝武器，再精煉或更換武器、把點數配在主要攻擊屬性、學習傷害技能"],
	"burst_death": ["隊員在 2 秒內從滿血被打倒", "提高體質、換上防具或回復類魂卡"],
	"resist_gap": ["受到的傷害大多來自同一種元素", "換上對應元素抗性的裝備或魂卡"],
}

var loaded: bool = false
var account_id: String = ""
var display_name: String = ""
## Display-name rename state (GDD 15.1): the auto-generated name is renamed for free;
## after that the next rename waits until next_name_change_at (server ms, 0 = now).
var name_chosen: bool = false
var next_name_change_at: int = 0
## GDD 9.2 step 6: kills since the last legendary (the server's counter).
var legendary_pity: int = 0
var level: int = 0
var gold: int = 0
var map_id: String = ""
var unlocked_maps: Array[String] = []
var state_version: int = 0
var bag_capacity: int = 0
var auto_build: bool = false
## GDD 6.5 "go to the MVP when it appears" (the server challenges for this account).
var mvp_auto_go: bool = false
## GDD 2.4 respec status from the server {freeLeft, nextCost: {characterId: gold}}.
var respec: Dictionary = {}
var filter_rules: Array = []
var materials: Dictionary = {}
var runes: Dictionary = {}
var cards: Dictionary = {}
var party: Array[Dictionary] = []
var bag: Array[Dictionary] = []
## Summary of the latest settlement seen (fallback / canClear / stuckReason).
var last_summary: Dictionary = {}
## The last settlement retreat (summary.retreat {fromMapId, toMapId, reason?}) until the
## player picks a map again: the map hint keeps saying why the party was pulled back.
var last_retreat: Dictionary = {}


static func from_me(me: Dictionary) -> PanelModel:
	var m: PanelModel = PanelModel.new()
	m.load_me(me)
	return m


func load_me(me: Dictionary) -> void:
	var acc: Dictionary = Js.dict(me, "account")
	account_id = Js.s(acc, "id")
	display_name = Js.s(acc, "displayName")
	name_chosen = acc.get("nameChangedAt", null) != null
	next_name_change_at = Js.i(acc, "nextNameChangeAt")
	var p: Dictionary = Js.dict(me, "player")
	legendary_pity = Js.i(p, "legendaryPity")
	level = Js.i(p, "level")
	gold = Js.i(p, "gold")
	map_id = Js.s(p, "mapId")
	unlocked_maps = Js.strings(Js.arr(p, "unlockedMaps"))
	state_version = Js.i(p, "stateVersion")
	bag_capacity = Js.i(p, "bagCapacity")
	auto_build = Js.b(p, "autoBuild")
	mvp_auto_go = Js.b(p, "mvpAutoGo")
	respec = Js.dict(p, "respec").duplicate(true)
	filter_rules = Js.arr(p, "filterRules").duplicate(true)
	materials = Js.dict(p, "materials").duplicate()
	runes = Js.dict(p, "runes").duplicate()
	cards = Js.dict(me, "cards").duplicate(true)
	party = Js.dicts(Js.arr(me, "party").duplicate(true))
	party.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return Js.i(a, "slot") < Js.i(b, "slot"))
	bag = Js.dicts(Js.arr(me, "bag").duplicate(true))
	loaded = true
	changed.emit()


# ------------------------------------------------------------------ lookups

func member(character_id: String) -> Dictionary:
	for c: Dictionary in party:
		if Js.s(c, "id") == character_id:
			return c
	return {}


func member_index(character_id: String) -> int:
	for i: int in party.size():
		if Js.s(party[i], "id") == character_id:
			return i
	return -1


## A bag or equipped item by id ({} when unknown).
func find_item(item_id: String) -> Dictionary:
	for it: Dictionary in bag:
		if Js.s(it, "id") == item_id:
			return it
	for c: Dictionary in party:
		for it: Dictionary in Js.dicts(Js.arr(c, "equipment")):
			if Js.s(it, "id") == item_id:
				return it
	return {}


func equipped(character_id: String, slot: String) -> Dictionary:
	for it: Dictionary in Js.dicts(Js.arr(member(character_id), "equipment")):
		if Js.s(it, "slot") == slot:
			return it
	return {}


## Every item of the player (bag first, then the party's equipment).
func all_items() -> Array[Dictionary]:
	var out: Array[Dictionary] = bag.duplicate()
	for c: Dictionary in party:
		out.append_array(Js.dicts(Js.arr(c, "equipment")))
	return out


func material(key: String) -> int:
	return Js.i(materials, key)


## Owned runes minus those slotted anywhere in the party (runes are owned, not consumed).
func free_runes() -> Dictionary:
	var out: Dictionary = {}
	for id: String in runes.keys():
		out[id] = Js.i(runes, id)
	for c: Dictionary in party:
		var sr: Dictionary = Js.dict(c, "skillRunes")
		for sid: String in sr.keys():
			for rid: String in Js.strings(Js.arr(sr, sid)):
				out[rid] = Js.i(out, rid) - 1
	return out


func loose_cards(card_id: String) -> int:
	return Js.i(Js.dict(cards, card_id), "count")


# ------------------------------------------------------------------ applying responses

## PartyResponse / ClassChangeResponse / SkillsResponse: the changed member (with its
## equipment) and gold. Items that left the member's equipment are back in the bag;
## items that joined it left the bag.
func apply_party(body: Dictionary) -> void:
	if body.has("gold"):
		gold = Js.i(body, "gold")
	state_version = maxi(state_version, Js.i(body, "stateVersion"))
	var ch: Dictionary = Js.dict(body, "character")
	if ch.is_empty():
		changed.emit()
		return
	var idx: int = member_index(Js.s(ch, "id"))
	var old_eq: Array[Dictionary] = [] if idx < 0 else Js.dicts(Js.arr(party[idx], "equipment"))
	var new_eq: Array[Dictionary] = Js.dicts(Js.arr(ch, "equipment"))
	var new_ids: Array[String] = []
	for it: Dictionary in new_eq:
		new_ids.append(Js.s(it, "id"))
		_remove_from_bag(Js.s(it, "id"))
	for it: Dictionary in old_eq:
		if not new_ids.has(Js.s(it, "id")):
			var back: Dictionary = it.duplicate(true)
			back["location"] = "inventory"
			back["characterId"] = null
			bag.append(back)
	if idx < 0:
		party.append(ch.duplicate(true))
	else:
		party[idx] = ch.duplicate(true)
	changed.emit()


## StatsResponse: character and autoBuild are both optional.
func apply_stats(body: Dictionary) -> void:
	if body.has("autoBuild"):
		auto_build = Js.b(body, "autoBuild")
	apply_party(body)


## Respec status of a stats / skills write (both carry it after the M13 change).
func apply_respec(body: Dictionary) -> void:
	if body.has("respec"):
		respec = Js.dict(body, "respec").duplicate(true)


## Gold the next respec of this member costs (0 = today's free one; -1 = unknown).
func respec_cost(character_id: String) -> int:
	if respec.is_empty():
		return -1
	if Js.i(respec, "freeLeft") > 0:
		return 0
	return Js.i(Js.dict(respec, "nextCost"), character_id, -1)


## The line next to the respec buttons (GDD 2.4).
func respec_hint(character_id: String) -> String:
	var cost: int = respec_cost(character_id)
	if cost == 0:
		return "洗點：今日免費 %d 次（屬性與技能共用）" % Js.i(respec, "freeLeft")
	if cost > 0:
		return "今日免費洗點已用完；這位隊員洗點需 %s 金幣" % GuildModel.num(cost)
	return "洗點每日免費一次，之後收費（伺服器計算）。"


## POST /items/extract-cards: the item is gone, its cards are loose again, tongs spent.
func apply_extract(body: Dictionary) -> void:
	_remove_from_bag(Js.s(body, "destroyedItemId"))
	_merge_cards(Js.dict(body, "cards"))
	if body.has("materials"):
		materials = Js.dict(body, "materials").duplicate()
	state_version = maxi(state_version, Js.i(body, "stateVersion"))
	changed.emit()


## POST /shop/buy: gold and materials after the purchase.
func apply_shop_buy(body: Dictionary) -> void:
	gold = Js.i(body, "gold", gold)
	if body.has("materials"):
		materials = Js.dict(body, "materials").duplicate()
	state_version = maxi(state_version, Js.i(body, "stateVersion"))
	changed.emit()


## ItemWriteResponse (identify / refine / reforge / socket): the new item, gold, materials;
## socket also returns the changed card records.
func apply_item(body: Dictionary) -> void:
	var item: Dictionary = Js.dict(body, "item")
	var id: String = Js.s(item, "id")
	for i: int in bag.size():
		if Js.s(bag[i], "id") == id:
			bag[i] = item.duplicate(true)
	for c: Dictionary in party:
		var eq: Array = Js.arr(c, "equipment")
		for i: int in eq.size():
			var it: Dictionary = eq[i]
			if Js.s(it, "id") == id:
				eq[i] = item.duplicate(true)
	if body.has("gold"):
		gold = Js.i(body, "gold")
	if body.has("materials"):
		materials = Js.dict(body, "materials").duplicate()
	_merge_cards(Js.dict(body, "cards"))
	state_version = maxi(state_version, Js.i(body, "stateVersion"))
	changed.emit()


func apply_salvage(body: Dictionary) -> void:
	for id: String in Js.strings(Js.arr(body, "salvagedItemIds")):
		_remove_from_bag(id)
	materials = Js.dict(body, "materials").duplicate()
	state_version = maxi(state_version, Js.i(body, "stateVersion"))
	changed.emit()


func apply_filter(body: Dictionary) -> void:
	filter_rules = Js.arr(body, "rules").duplicate(true)
	state_version = maxi(state_version, Js.i(body, "stateVersion"))
	changed.emit()


func apply_cards(body: Dictionary) -> void:
	_merge_cards(Js.dict(body, "cards"))
	state_version = maxi(state_version, Js.i(body, "stateVersion"))
	changed.emit()


func apply_mvp_auto(body: Dictionary) -> void:
	mvp_auto_go = Js.b(body, "mvpAutoGo", mvp_auto_go)
	state_version = maxi(state_version, Js.i(body, "stateVersion"))
	changed.emit()


func apply_map(body: Dictionary) -> void:
	map_id = Js.s(body, "mapId", map_id)
	state_version = maxi(state_version, Js.i(body, "stateVersion"))
	changed.emit()


## Market write answer (POST /market/list, cancel, buy): the caller's gold, materials and
## runes after the write; a listed item left the bag (escrow), a cancelled / claimed / bought
## item (`item`) is in the bag now. An older stateVersion is ignored.
func apply_market(body: Dictionary) -> void:
	if Js.i(body, "stateVersion") < state_version:
		return
	gold = Js.i(body, "gold", gold)
	if body.has("materials"):
		materials = Js.dict(body, "materials").duplicate()
	if body.has("runes"):
		runes = Js.dict(body, "runes").duplicate()
	var listing: Dictionary = Js.dict(body, "listing")
	if Js.s(listing, "status") == "active" and Js.b(listing, "mine"):
		_remove_from_bag(Js.s(Js.dict(listing, "item"), "id"))
	var item: Dictionary = Js.dict(body, "item")
	if not item.is_empty() and find_item(Js.s(item, "id")).is_empty():
		bag.append(item.duplicate(true))
	state_version = Js.i(body, "stateVersion")
	changed.emit()


## GuildActionResponse.state {stateVersion, gold, materials} (create, donate): the
## resources the server left after the write; null / {} = unchanged.
func apply_guild_state(st: Dictionary) -> void:
	if st.is_empty() or Js.i(st, "stateVersion") < state_version:
		return
	gold = Js.i(st, "gold", gold)
	materials = Js.dict(st, "materials").duplicate()
	state_version = Js.i(st, "stateVersion")
	changed.emit()


## SettleResponse: state deltas (members without equipment, new / destroyed items,
## changed card records) plus the summary for the map hint.
func apply_settle(body: Dictionary) -> void:
	var st: Dictionary = Js.dict(body, "state")
	if st.is_empty():
		return
	level = Js.i(st, "level", level)
	gold = Js.i(st, "gold", gold)
	map_id = Js.s(st, "mapId", map_id)
	legendary_pity = Js.i(st, "legendaryPity", legendary_pity)
	unlocked_maps = Js.strings(Js.arr(st, "unlockedMaps"))
	materials = Js.dict(st, "materials").duplicate()
	runes = Js.dict(st, "runes").duplicate()
	state_version = maxi(state_version, Js.i(st, "stateVersion"))
	for c: Dictionary in Js.dicts(Js.arr(st, "party")):
		var idx: int = member_index(Js.s(c, "id"))
		var merged: Dictionary = c.duplicate(true)
		merged["equipment"] = [] if idx < 0 else Js.arr(party[idx], "equipment")
		if idx < 0:
			party.append(merged)
		else:
			party[idx] = merged
	for id: String in Js.strings(Js.arr(st, "destroyedItemIds")):
		_remove_from_bag(id)
	for it: Dictionary in Js.dicts(Js.arr(st, "newItems")):
		if find_item(Js.s(it, "id")).is_empty():
			bag.append(it.duplicate(true))
	_merge_cards(Js.dict(st, "cards"))
	last_summary = Js.dict(body, "summary").duplicate(true)
	var rt: Dictionary = Js.dict(last_summary, "retreat")
	if not rt.is_empty():
		last_retreat = rt.duplicate(true)
	changed.emit()


## PATCH /me/name response {displayName, nameChangedAt, nextChangeAt}.
func apply_display_name(body: Dictionary) -> void:
	display_name = Js.s(body, "displayName", display_name)
	name_chosen = body.get("nameChangedAt", null) != null
	next_name_change_at = Js.i(body, "nextChangeAt")
	changed.emit()


func _remove_from_bag(id: String) -> void:
	for i: int in range(bag.size() - 1, -1, -1):
		if Js.s(bag[i], "id") == id:
			bag.remove_at(i)


func _merge_cards(changed_cards: Dictionary) -> void:
	for id: String in changed_cards.keys():
		cards[id] = Js.dict(changed_cards, id).duplicate()


# ------------------------------------------------------------------ view models

static func rarity_name(rarity: String) -> String:
	return RARITY_NAMES.get(rarity, rarity)


static func slot_name(slot: String) -> String:
	return SLOT_NAMES.get(slot, slot)


## "+3 鐵劍" / "未鑑定的 鐵劍" / legendary name.
static func item_title(item: Dictionary, names: ClientData) -> String:
	var base: String = names.name_of("items", Js.s(item, "baseId"))
	var leg: String = Js.s(item, "legendaryId")
	if not leg.is_empty():
		base = names.name_of("legendaries", leg)
	var t: String = base
	var r: int = Js.i(item, "refine")
	if r > 0:
		t = "+%d %s" % [r, t]
	if not Js.b(item, "identified", true):
		t = "未鑑定的 %s" % t
	return t


## One line for lists: title, rarity, ilvl, sockets.
static func item_line(item: Dictionary, names: ClientData) -> String:
	var s: String = "%s【%s】iLv %d" % [item_title(item, names), rarity_name(Js.s(item, "rarity")), Js.i(item, "ilvl")]
	var sockets: int = Js.i(item, "sockets")
	if sockets > 0:
		s += "  孔 %d/%d" % [Js.arr(item, "cards").size(), sockets]
	return s


## Detail lines of an item (affix texts from affixes.json with the server's values).
static func item_details(item: Dictionary, names: ClientData) -> Array[String]:
	var out: Array[String] = []
	# the slot from the item, else its base item's (a listing may carry only the base id)
	var slot: String = Js.s(item, "slot")
	if slot.is_empty() and names != null:
		slot = Js.s(names.record("items", Js.s(item, "baseId")), "slot")
	var head: Array[String] = [rarity_name(Js.s(item, "rarity"))]
	if not slot.is_empty():
		head.append(slot_name(slot))
	head.append("iLv %d" % Js.i(item, "ilvl"))
	out.append("・".join(head))
	var base_stats: String = stats_line(Js.dict(item, "stats"), names)
	if not base_stats.is_empty():
		out.append("基礎%s：%s" % ["（含精煉）" if Js.i(item, "refine") > 0 else "", base_stats])
	if not Js.b(item, "identified", true):
		out.append("（未鑑定：詞綴隱藏）")
	for a: Dictionary in Js.dicts(Js.arr(item, "affixes")):
		out.append("・" + affix_text(a, names))
	var leg: String = Js.s(item, "legendaryId")
	if not leg.is_empty():
		out.append("★ " + Js.s(names.record("legendaries", leg), "text"))
	var sockets: int = Js.i(item, "sockets")
	if sockets > 0:
		var cs: Array[String] = []
		var effects: Array[String] = []
		for c: Dictionary in Js.dicts(Js.arr(item, "cards")):
			cs.append(names.name_of("cards", Js.s(c, "id")) + ("（金）" if Js.b(c, "gold") else ""))
			effects.append("　%s%s：%s" % [names.name_of("cards", Js.s(c, "id")), "（金）" if Js.b(c, "gold") else "", card_effect_text(names, Js.s(c, "id"), Js.b(c, "gold"))])
		for _i: int in range(cs.size(), sockets):
			cs.append("空孔")
		out.append("孔：" + "、".join(cs))
		out.append_array(effects)
	if Js.b(item, "bound"):
		out.append("帳號綁定")
	return out


## Display hint only (the server decides on POST /party/equip, services/party canEquip):
## whether a member of class `class_id` could wear the item, from the exported items.json
## classIds / weaponType and classes.json parentId / weaponTypes / offhandTypes.
static func class_can_use(names: ClientData, class_id: String, item: Dictionary) -> bool:
	if names == null:
		return true
	var base: Dictionary = names.record("items", Js.s(item, "baseId"))
	if base.is_empty():
		return true  # unknown base (e.g. a legendary): do not claim it is unusable
	var ids: Array[String] = Js.strings(Js.arr(base, "classIds"))
	if ids.is_empty():
		return true
	var c: String = class_id
	for _guard: int in 8:
		if c.is_empty():
			break
		if ids.has(c):
			return true
		c = Js.s(names.record("classes", c), "parentId")
	var wt: String = Js.s(base, "weaponType")
	if wt.is_empty():
		return false
	var cls: Dictionary = names.record("classes", class_id)
	var types: Array[String] = Js.strings(Js.arr(cls, "weaponTypes" if Js.s(base, "slot") == "weapon" else "offhandTypes"))
	return types.has(wt)


## Whether any current member could wear the item (display hint, see class_can_use).
static func party_can_use(names: ClientData, party: Array, item: Dictionary) -> bool:
	for c: Dictionary in Js.dicts(party):
		if class_can_use(names, Js.s(c, "classId"), item):
			return true
	return party.is_empty()


## A card's effect as exported display text: cards.json `goldText` for a gold card (falls
## back to `text`), `text` for a normal one; "無" without either.
static func card_effect_text(names: ClientData, card_id: String, gold: bool = false) -> String:
	var rec: Dictionary = names.record("cards", card_id) if names != null else {}
	var t: String = Js.s(rec, "goldText") if gold else ""
	if t.is_empty():
		t = Js.s(rec, "text")
	return t if not t.is_empty() else "無"


## Stat labels in display order from ui.json {id: "stats", labels: [{key, name}]}.
static func stat_labels(names: ClientData) -> Array[Dictionary]:
	if names == null:
		return []
	return Js.dicts(Js.arr(names.record("ui", "stats"), "labels"))


## A server stat value for display: critChance / critDmg are fractions (0.05 = 5 %),
## aps has two decimals, the rest are whole numbers (items: 0.1 rounding).
static func stat_value_text(key: String, v: float) -> String:
	if key == "critChance" or key == "critDmg" or OPTIONAL_STATS.has(key):
		var pct: float = v * 100.0
		return ("%d%%" % roundi(pct)) if is_equal_approx(pct, roundf(pct)) else "%.1f%%" % pct
	if key == "aps":
		return "%.2f" % v
	return str(roundi(v)) if is_equal_approx(v, roundf(v)) else "%.1f" % v


## "攻擊 11　防禦 3" from a server stats dict (ItemDto.stats / CharacterDto.derived), keys in
## ui.json order; unknown keys last by name. "" when empty.
static func stats_line(stats: Dictionary, names: ClientData, sep: String = "　") -> String:
	var parts: Array[String] = []
	for pair: Array in stat_pairs(stats, names):
		parts.append("%s %s" % [pair[0], pair[1]])
	return sep.join(parts)


## [[label, value text], ...] in display order.
static func stat_pairs(stats: Dictionary, names: ClientData) -> Array[Array]:
	var out: Array[Array] = []
	var seen: Dictionary = {}
	for l: Dictionary in stat_labels(names):
		var k: String = Js.s(l, "key")
		if stats.has(k):
			seen[k] = true
			if OPTIONAL_STATS.has(k) and is_zero_approx(Js.f(stats, k)):
				continue
			out.append([Js.s(l, "name", k), stat_value_text(k, Js.f(stats, k))])
	var rest: Array[String] = []
	for k: Variant in stats.keys():
		if OPTIONAL_STATS.has(str(k)) and is_zero_approx(Js.f(stats, str(k))):
			continue
		if not seen.has(str(k)):
			rest.append(str(k))
	rest.sort()
	for k: String in rest:
		out.append([k, stat_value_text(k, Js.f(stats, k))])
	return out


static func affix_text(affix: Dictionary, names: ClientData) -> String:
	var tmpl: String = Js.s(names.record("affixes", Js.s(affix, "id")), "text", Js.s(affix, "id") + " {v}")
	var v: float = Js.f(affix, "value")
	# "{v}%" templates carry fractions (0.05 = 5 %): display formatting only
	if tmpl.contains("{v}%"):
		v *= 100.0
	var shown: String = str(roundi(v)) if is_equal_approx(v, roundf(v)) else "%.1f" % v
	return tmpl.replace("{v}", shown)


## Class ids from the member's class up to the starter class.
static func class_chain(class_id: String, names: ClientData) -> Array[String]:
	var out: Array[String] = []
	var id: String = class_id
	while not id.is_empty() and not out.has(id):
		out.append(id)
		id = Js.s(names.record("classes", id), "parentId")
	return out


## Classes the member can change into next (display; the server validates).
static func next_classes(class_id: String, names: ClientData) -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	for c: Dictionary in names.rows("classes"):
		if Js.s(c, "parentId") == class_id:
			out.append(c)
	return out


## Whether the class is locked by a content gate (ui.json content.lockedGates lists its
## releaseGate: the demo build). Display only: the server answers CLASS_GATED.
static func class_gated(class_id: String, names: ClientData) -> bool:
	var gate: String = Js.s(names.record("classes", class_id), "releaseGate")
	if gate.is_empty():
		return false
	return Js.strings(Js.arr(names.record("ui", "content"), "lockedGates")).has(gate)


## Whether the map's region is locked by a content gate (regions.json releaseGate listed
## in ui.json content.lockedGates: the demo build). Display only: the server answers
## MAP_GATED and never puts such a map in unlockedMaps.
static func map_gated(map_id: String, names: ClientData) -> bool:
	return region_gated(Js.s(names.record("maps", map_id), "regionId"), names)


## Whether a region is locked by a content gate (see map_gated; the card book's pages).
static func region_gated(region_id: String, names: ClientData) -> bool:
	var region: Dictionary = names.record("regions", region_id)
	var gate: String = Js.s(region, "releaseGate")
	if gate.is_empty():
		return false
	return Js.strings(Js.arr(names.record("ui", "content"), "lockedGates")).has(gate)


## Item names a class change to `class_id` hands out (ui.json classStarters).
static func class_starter_names(class_id: String, names: ClientData) -> Array[String]:
	var out: Array[String] = []
	for c: Dictionary in Js.dicts(Js.arr(names.record("ui", "classStarters"), "classes")):
		if Js.s(c, "classId") == class_id:
			for b: String in Js.strings(Js.arr(c, "baseIds")):
				out.append(names.name_of("items", b))
	return out


## "劍、盾" from a class's weaponTypes + offhandTypes.
static func class_weapons_text(class_id: String, names: ClientData) -> String:
	var cls: Dictionary = names.record("classes", class_id)
	var parts: Array[String] = []
	for t: String in Js.strings(Js.arr(cls, "weaponTypes")):
		parts.append(str(WEAPON_TYPE_NAMES.get(t, t)))
	var off: Array[String] = []
	for t: String in Js.strings(Js.arr(cls, "offhandTypes")):
		off.append(str(WEAPON_TYPE_NAMES.get(t, t)))
	var text: String = "、".join(parts)
	if not off.is_empty():
		text += "（副手：%s）" % "、".join(off)
	return text


## A class card for the class-change dialog: {id, name, role, description, weapons,
## starter, actives, passives (skill records of that class only), unlockLevel, enabled,
## gated}.
static func class_card(class_id: String, names: ClientData) -> Dictionary:
	var cls: Dictionary = names.record("classes", class_id)
	var actives: Array[Dictionary] = []
	var passives: Array[Dictionary] = []
	for s: Dictionary in names.rows("skills"):
		if Js.s(s, "classId") != class_id:
			continue
		if Js.s(s, "kind") == "active":
			actives.append(s)
		else:
			passives.append(s)
	return {
		"id": class_id,
		"name": Js.s(cls, "name", class_id),
		"role": Js.s(cls, "role"),
		"description": Js.s(cls, "description"),
		"weapons": class_weapons_text(class_id, names),
		"starter": "、".join(class_starter_names(class_id, names)),
		"actives": actives,
		"passives": passives,
		"unlockLevel": Js.i(cls, "unlockLevel"),
		"enabled": Js.b(cls, "enabled", true),
		"gated": class_gated(class_id, names),
		"tier": Js.s(cls, "tier"),
		"points": Js.i(cls, "promotionSkillPoints"),
		"parentName": names.name_of("classes", Js.s(cls, "parentId")),
		"inherited": class_skills(Js.s(cls, "parentId"), names).size(),
	}


## Whether changing from `from_id` to `to_id` is an advanced promotion (M20: the new class is
## tier "advanced" directly below the current one); a promotion keeps level, gear and skills.
static func is_promotion(from_id: String, to_id: String, names: ClientData) -> bool:
	var cls: Dictionary = names.record("classes", to_id)
	return Js.s(cls, "tier") == "advanced" and Js.s(cls, "parentId") == from_id


## The level advanced classes open at (classes.json unlockLevel of tier "advanced"; 0 when
## the data has none). Display only: the server's `promotable` decides.
static func promotion_level(names: ClientData) -> int:
	var lv: int = 0
	for c: Dictionary in names.rows("classes"):
		if Js.s(c, "tier") == "advanced" and Js.b(c, "enabled", true):
			lv = Js.i(c, "unlockLevel") if lv == 0 else mini(lv, Js.i(c, "unlockLevel"))
	return lv


## Why this member cannot change into the card's class now ("" when it can): the card's
## own block (demo gate, level), then the server's `promotable` list when /me sent one.
static func member_block_text(member: Dictionary, card: Dictionary) -> String:
	var block: String = class_block_text(card, Js.i(member, "level"))
	if not block.is_empty() or not member.has("promotable"):
		return block
	if not Js.strings(Js.arr(member, "promotable")).has(Js.s(card, "id")):
		return "目前不能晉升" if Js.s(card, "tier") == "advanced" else "目前不能轉職"
	return ""


## The promotion confirm text: what is kept, what is gained, and that it cannot be undone.
static func promotion_confirm_text(member: Dictionary, class_id: String, names: ClientData) -> String:
	var card: Dictionary = class_card(class_id, names)
	var from: String = names.name_of("classes", Js.s(member, "classId"))
	var lines: Array[String] = [
		"將「%s Lv %d」晉升為「%s」？" % [from, Js.i(member, "level"), Js.s(card, "name")],
		"保留：等級、經驗、屬性點、已學的%s技能、符文與裝備（不會重置）。" % from,
		"獲得：%d 個主動 + %d 個被動新技能%s。" % [
			Js.arr(card, "actives").size(), Js.arr(card, "passives").size(),
			"，與 +%d 技能點" % Js.i(card, "points") if Js.i(card, "points") > 0 else ""],
		"晉升後不能改回%s，也不能換成另一個進階職業。" % from,
	]
	return "\n".join(lines)


## Why a member at `level` cannot change into the card's class now ("" when it can; display
## only, the server checks again).
static func class_block_text(card: Dictionary, level: int) -> String:
	if Js.b(card, "gated"):
		return "試玩版尚未開放"
	if not Js.b(card, "enabled", true):
		return "未開放"
	if level < Js.i(card, "unlockLevel"):
		return "Lv %d 才能%s" % [Js.i(card, "unlockLevel"), "晉升" if Js.s(card, "tier") == "advanced" else "轉職"]
	return ""


## Skills of the member's class chain in data order.
static func class_skills(class_id: String, names: ClientData) -> Array[Dictionary]:
	var chain: Array[String] = class_chain(class_id, names)
	var out: Array[Dictionary] = []
	for s: Dictionary in names.rows("skills"):
		if chain.has(Js.s(s, "classId")):
			out.append(s)
	return out


## class_skills grouped by class along the chain: the oldest class first (inherited base
## skills, then the advanced class's own), data order inside a class.
static func skills_by_class(class_id: String, names: ClientData) -> Array[Dictionary]:
	var chain: Array[String] = class_chain(class_id, names)
	chain.reverse()
	var all: Array[Dictionary] = class_skills(class_id, names)
	var out: Array[Dictionary] = []
	for c: String in chain:
		for s: Dictionary in all:
			if Js.s(s, "classId") == c:
				out.append(s)
	return out


## Quick compare result (GDD 9.6, POST /sim/preview): the member's own DPS and damage
## taken per second against the training target; a null change shows "無法比較".
static func compare_text(b: Dictionary, names: ClientData) -> String:
	var lines: Array[String] = [
		"對「%s」模擬 %d 秒（%s，只計這位隊員）：" % [
			names.name_of("monsters", Js.s(b, "targetId")), roundi(Js.f(b, "seconds")), slot_name(Js.s(b, "slot")),
		],
		"DPS %.1f → %.1f（%s）" % [Js.f(b, "dpsBefore"), Js.f(b, "dpsAfter"), change_text(b, "dpsChangePct")],
	]
	if Js.f(b, "takenBefore") <= 0.0 and Js.f(b, "takenAfter") <= 0.0:
		lines.append("承受傷害：沒有被攻擊，無法比較")
	else:
		lines.append("承受傷害 %.1f → %.1f /秒（%s）" % [Js.f(b, "takenBefore"), Js.f(b, "takenAfter"), change_text(b, "takenChangePct")])
	return "\n".join(lines)


## "+12.3%", or "無法比較" when the server sent null (nothing to compare against).
static func change_text(b: Dictionary, key: String) -> String:
	var v: Variant = b.get(key, null)
	if not (v is float or v is int):
		return "無法比較"
	return "%+.1f%%" % Js.f(b, key)


## GDD 4.2: how many active skills the auto-cast bar holds (exported from combat.json;
## layout only, the server validates the order).
static func auto_cast_slots(names: ClientData) -> int:
	return Js.i(names.record("ui", "autoCast"), "maxSkills", 4)


## The member's auto-cast bar (GDD 4.2) as the server reports it (`skillBar`, the player's
## order or the default one).
static func auto_cast_order(member_dict: Dictionary) -> Array[String]:
	return Js.strings(Js.arr(member_dict, "skillBar"))


## Learned active skills of the member that are not on the bar (skill-table order).
static func off_bar_skills(member_dict: Dictionary, names: ClientData) -> Array[String]:
	var learned: Dictionary = Js.dict(member_dict, "skills")
	var bar: Array[String] = auto_cast_order(member_dict)
	var out: Array[String] = []
	for s: Dictionary in class_skills(Js.s(member_dict, "classId"), names):
		var id: String = Js.s(s, "id")
		if Js.s(s, "kind") == "active" and Js.i(learned, id) > 0 and not bar.has(id):
			out.append(id)
	return out


## The bar with entry `index` moved by `delta` (-1 up, +1 down); unchanged copy when the
## move leaves the bar.
static func moved(order: Array[String], index: int, delta: int) -> Array[String]:
	var out: Array[String] = order.duplicate()
	var to: int = index + delta
	if index < 0 or index >= out.size() or to < 0 or to >= out.size():
		return out
	var tmp: String = out[index]
	out[index] = out[to]
	out[to] = tmp
	return out


static func rune_slots(skill: Dictionary) -> int:
	if Js.s(skill, "kind") != "active":
		return 0
	return Js.i(skill, "runeSlots", 2)


## The hint lines of a settlement retreat ({fromMapId, toMapId, reason?}); [] if none.
static func retreat_hint(retreat: Dictionary, names: ClientData) -> Array[String]:
	if retreat.is_empty():
		return []
	var out: Array[String] = ["旅團剛才打不過「%s」，已撤回「%s」掛機。" % [names.name_of("maps", Js.s(retreat, "fromMapId")), names.name_of("maps", Js.s(retreat, "toMapId"))]]
	var pair: Array = STUCK_TEXT.get(Js.s(retreat, "reason"), [])
	if pair.size() == 2:
		out.append("原因：%s" % str(pair[0]))
		out.append("建議：%s" % str(pair[1]))
	else:
		out.append("原因：隊伍全滅或擊殺不足")
	out.append("準備好之後，在上方地圖列表按「前往」再挑戰一次。")
	return out


## Map hint (GDD 5.5) from the latest settlement summary; [] when there is nothing to say.
static func stuck_hint(summary: Dictionary, names: ClientData) -> Array[String]:
	if summary.is_empty():
		return []
	var out: Array[String] = []
	var requested: String = Js.s(summary, "requestedMapId")
	var can_clear: bool = Js.b(summary, "canClear", true)
	if Js.b(summary, "fallback"):
		var settled_on: String = Js.s(summary, "mapId")
		if settled_on.is_empty():
			out.append("目前的隊伍打不過「%s」與前面的地圖，這段時間沒有收穫。" % names.name_of("maps", requested))
		else:
			out.append("打不過「%s」，已退回「%s」繼續刷。" % [names.name_of("maps", requested), names.name_of("maps", settled_on)])
	elif not can_clear:
		out.append("「%s」目前打不過。" % names.name_of("maps", requested))
	if not can_clear or Js.b(summary, "fallback"):
		var reason: String = Js.s(summary, "stuckReason")
		var pair: Array = STUCK_TEXT.get(reason, [])
		if pair.size() == 2:
			out.append("原因：%s" % str(pair[0]))
			out.append("建議：%s" % str(pair[1]))
		else:
			out.append("原因：隊伍全滅或擊殺不足")
	return out
