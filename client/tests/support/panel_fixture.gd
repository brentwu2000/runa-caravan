class_name PanelFixture
extends RefCounted
## A GET /me body shaped like apps/server/src/routes/me.schema.ts (test data only).

const C0: String = "00000000-0000-4000-8000-000000000001"
const C1: String = "00000000-0000-4000-8000-000000000002"
const SWORD: String = "00000000-0000-4000-8000-0000000000a1"
const OLD_SWORD: String = "00000000-0000-4000-8000-0000000000a2"
const BOOTS: String = "00000000-0000-4000-8000-0000000000a3"


static func item(id: String, base: String, slot: String, rarity: String, where: String, char_id: Variant) -> Dictionary:
	return {
		"id": id, "baseId": base, "slot": slot, "rarity": rarity, "ilvl": 10, "refine": 0,
		"identified": true, "bound": false, "sockets": 1 if rarity == "epic" else 0, "cards": [],
		"location": where, "characterId": char_id, "affixes": [{"id": "str_flat", "value": 4, "tier": 1}],
		"effects": [],
	}


static func member(id: String, slot: int, class_id: String, level: int, equipment: Array) -> Dictionary:
	return {
		"id": id, "slot": slot, "classId": class_id, "level": level, "xp": 10, "xpToNext": 500,
		"allocated": {"str": 2}, "skills": {"heavy_slash": 1}, "skillRunes": {"heavy_slash": ["split"]},
		"autoCast": [], "skillBar": ["heavy_slash"],
		"attributePoints": 5, "skillPoints": 2, "equipment": equipment,
	}


static func me() -> Dictionary:
	return {
		"serverTime": 1, "dataVersion": "x",
		"account": {"id": "00000000-0000-4000-8000-0000000000ff", "displayName": "旅人"},
		"player": {
			"level": 12, "gold": 5000, "mapId": "wheatfield_2", "unlockedMaps": ["wheatfield_1", "wheatfield_2"],
			"lastSettledAt": 1, "stateVersion": 7, "legendaryPity": 0, "bagCapacity": 60,
			"filterRules": [{"when": {"minSockets": 1}, "action": "keep"}],
			"materials": {"refine_ore": 4}, "runes": {"split": 1, "leech": 2}, "autoBuild": true,
			"mvpAutoGo": false,
		},
		# slot order is deliberately reversed: the model sorts by slot
		"party": [
			member(C1, 1, "arcanist", 11, []),
			member(C0, 0, "blade_guard", 12, [item(OLD_SWORD, "sword_5", "weapon", "magic", "equipped", C0)]),
		],
		"bag": [
			item(SWORD, "sword_10", "weapon", "epic", "inventory", null),
			item(BOOTS, "boots_1", "boots", "common", "inventory", null),
		],
		"cards": {"windmill_moth_card": {"count": 1, "gold": 0}},
	}
