class_name FilterRules
extends RefCounted
## Pickup filter editor model (GDD 9.7) <-> the server's FilterRule schema
## (packages/core schemas.ts): `{ when: { rarity?, minRarity?, maxRarity?, slot?, classId?,
## minSockets?, maxSockets?, affix? }, action: keep | salvage | sell }`, first match wins,
## at most MAX_RULES. Editor rows are flat dictionaries; conditions the editor cannot show
## (rarity / slot lists, maxSockets, a second rarity bound) are kept untouched in `extra`.

const MAX_RULES: int = 32
const ACTIONS: Array[String] = ["keep", "salvage", "sell"]
const ACTION_NAMES: Dictionary = {"keep": "保留", "salvage": "分解", "sell": "賣出"}
## Rarity condition kinds of the editor ("" = any rarity).
const RARITY_OPS: Array[String] = ["", "eq", "min", "max"]
const RARITY_OP_NAMES: Dictionary = {"": "任何稀有度", "eq": "稀有度 =", "min": "稀有度 ≥", "max": "稀有度 ≤"}


static func new_row() -> Dictionary:
	return {
		"action": "keep", "rarity_op": "", "rarity": "common", "slot": "", "class_id": "",
		"min_sockets": 0, "affix": "", "extra": {},
	}


static func from_rules(rules: Array) -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	for r: Dictionary in Js.dicts(rules):
		out.append(from_rule(r))
	return out


static func from_rule(rule: Dictionary) -> Dictionary:
	var row: Dictionary = new_row()
	row["action"] = Js.s(rule, "action", "keep")
	var extra: Dictionary = {}
	var when: Dictionary = Js.dict(rule, "when")
	for key: String in when.keys():
		var v: Variant = when[key]
		match key:
			"rarity":
				var one: String = _single(v)
				if not one.is_empty() and Js.s(row, "rarity_op").is_empty():
					row["rarity_op"] = "eq"
					row["rarity"] = one
				else:
					extra[key] = v
			"minRarity", "maxRarity":
				var op: String = "min" if key == "minRarity" else "max"
				if v is String and Js.s(row, "rarity_op").is_empty():
					row["rarity_op"] = op
					row["rarity"] = Js.s(when, key)
				else:
					extra[key] = v
			"slot":
				var s: String = _single(v)
				if s.is_empty():
					extra[key] = v
				else:
					row["slot"] = s
			"classId":
				row["class_id"] = Js.s(when, key)
			"affix":
				row["affix"] = Js.s(when, key)
			"minSockets":
				var n: int = Js.i(when, key)
				if n > 0:
					row["min_sockets"] = n
				else:
					extra[key] = v
			_:
				extra[key] = v
	row["extra"] = extra
	return row


static func to_rules(rows: Array[Dictionary]) -> Array:
	var out: Array = []
	for row: Dictionary in rows:
		out.append(to_rule(row))
	return out


static func to_rule(row: Dictionary) -> Dictionary:
	var when: Dictionary = Js.dict(row, "extra").duplicate(true)
	var op: String = Js.s(row, "rarity_op")
	var rarity: String = Js.s(row, "rarity")
	if not rarity.is_empty():
		match op:
			"eq":
				when["rarity"] = rarity
			"min":
				when["minRarity"] = rarity
			"max":
				when["maxRarity"] = rarity
	if not Js.s(row, "slot").is_empty():
		when["slot"] = Js.s(row, "slot")
	if not Js.s(row, "class_id").is_empty():
		when["classId"] = Js.s(row, "class_id")
	var sockets: int = Js.i(row, "min_sockets")
	if sockets > 0:
		when["minSockets"] = sockets
	if not Js.s(row, "affix").is_empty():
		when["affix"] = Js.s(row, "affix")
	return {"when": when, "action": Js.s(row, "action", "keep")}


## "" when the rows can be sent; otherwise a client-side error code (see ErrorMessages).
static func validate(rows: Array[Dictionary]) -> String:
	if rows.size() > MAX_RULES:
		return "FILTER_TOO_MANY_RULES"
	for row: Dictionary in rows:
		if not ACTIONS.has(Js.s(row, "action")):
			return "FILTER_BAD_ACTION"
		if not RARITY_OPS.has(Js.s(row, "rarity_op")):
			return "FILTER_BAD_ACTION"
	return ""


## One-line zh-TW summary of a rule for lists.
static func describe(rule: Dictionary, names: ClientData) -> String:
	var when: Dictionary = Js.dict(rule, "when")
	var parts: Array[String] = []
	for key: String in when.keys():
		var v: Variant = when[key]
		var shown: String = JSON.stringify(v) if not v is String else Js.s(when, key)
		match key:
			"rarity":
				parts.append("稀有度 %s" % shown)
			"minRarity":
				parts.append("稀有度 ≥ %s" % shown)
			"maxRarity":
				parts.append("稀有度 ≤ %s" % shown)
			"slot":
				parts.append("部位 %s" % shown)
			"classId":
				parts.append("職業可用 %s" % names.name_of("classes", shown))
			"minSockets":
				parts.append("孔 ≥ %d" % Js.i(when, key))
			"maxSockets":
				parts.append("孔 ≤ %d" % Js.i(when, key))
			"affix":
				parts.append("含詞綴 %s" % shown)
	var cond: String = "任何物品" if parts.is_empty() else "、".join(parts)
	return "%s → %s" % [cond, ACTION_NAMES.get(Js.s(rule, "action"), Js.s(rule, "action"))]


static func _single(v: Variant) -> String:
	if v is String:
		var s: String = v
		return s
	if v is Array:
		var a: Array = v
		if a.size() == 1 and a[0] is String:
			var s0: String = a[0]
			return s0
	return ""
