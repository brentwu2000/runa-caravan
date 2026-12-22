extends GdUnitTestSuite
## Pickup filter editor rows <-> the server FilterRule schema (packages/core schemas.ts).

const DEFAULT: Array = [
	{"when": {"minSockets": 1}, "action": "keep"},
	{"when": {"maxRarity": "rare"}, "action": "salvage"},
]


func test_default_filter_round_trips_exactly() -> void:
	var rows: Array[Dictionary] = FilterRules.from_rules(DEFAULT)
	assert_int(rows.size()).is_equal(2)
	assert_int(Js.i(rows[0], "min_sockets")).is_equal(1)
	assert_str(Js.s(rows[1], "rarity_op")).is_equal("max")
	assert_str(JSON.stringify(FilterRules.to_rules(rows))).is_equal(JSON.stringify(DEFAULT))


func test_editor_row_serializes_only_set_conditions() -> void:
	var row: Dictionary = FilterRules.new_row()
	assert_str(JSON.stringify(FilterRules.to_rule(row))).is_equal('{"action":"keep","when":{}}')
	row["rarity_op"] = "min"
	row["rarity"] = "epic"
	row["slot"] = "weapon"
	row["class_id"] = "ranger"
	row["min_sockets"] = 2
	row["affix"] = "str_flat"
	row["action"] = "sell"
	var r: Dictionary = FilterRules.to_rule(row)
	assert_str(Js.s(r, "action")).is_equal("sell")
	assert_dict(Js.dict(r, "when")).is_equal({"minRarity": "epic", "slot": "weapon", "classId": "ranger", "minSockets": 2, "affix": "str_flat"})
	assert_bool(Js.dict(r, "when")["minSockets"] is int).is_true()


func test_conditions_the_editor_cannot_show_are_preserved() -> void:
	var rules: Array = [{"when": {"rarity": ["rare", "epic"], "minRarity": "magic", "maxRarity": "epic", "maxSockets": 0, "slot": ["ring"]}, "action": "sell"}]
	var rows: Array[Dictionary] = FilterRules.from_rules(rules)
	assert_str(Js.s(rows[0], "rarity_op")).is_equal("min")
	assert_str(Js.s(rows[0], "slot")).is_equal("ring")
	var back: Dictionary = Js.dict(FilterRules.to_rule(rows[0]), "when")
	assert_dict(back).is_equal({"rarity": ["rare", "epic"], "minRarity": "magic", "maxRarity": "epic", "maxSockets": 0, "slot": "ring"})


func test_validate_limits_and_actions() -> void:
	var rows: Array[Dictionary] = []
	for i: int in FilterRules.MAX_RULES:
		rows.append(FilterRules.new_row())
	assert_str(FilterRules.validate(rows)).is_empty()
	rows.append(FilterRules.new_row())
	assert_str(FilterRules.validate(rows)).is_equal("FILTER_TOO_MANY_RULES")
	var bad: Dictionary = FilterRules.new_row()
	bad["action"] = "explode"
	assert_str(FilterRules.validate([bad])).is_equal("FILTER_BAD_ACTION")
	assert_bool(ErrorMessages.has_code("FILTER_TOO_MANY_RULES")).is_true()


func test_describe() -> void:
	var names: ClientData = ClientData.load_default()
	assert_str(FilterRules.describe(DEFAULT[1], names)).is_equal("稀有度 ≤ rare → 分解")
