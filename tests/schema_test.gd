extends GdUnitTestSuite


func _monster(id: String, tier: String = "normal") -> Dictionary:
	return {
		"id": id, "name": "測試", "name_en": "Test", "tier": tier, "level": 3.0,
		"race": "plant", "element": "none", "size": "small", "behavior": "passive",
		"shape": "blob", "palette": ["#ffffff", "#000000", "#ff0000"], "artNote": "x",
		"dropTableId": "tier_normal", "cardId": id + "_card",
	}


func test_real_data_loads_without_errors() -> void:
	var db: GameDb = GameDb.load_dir("res://data")
	assert_array(db.errors).is_empty()
	assert_int(db.count("class")).is_equal(6)
	assert_int(db.count("skill")).is_equal(24)
	assert_int(db.count("rune")).is_equal(10)
	assert_int(db.count("monster")).is_equal(40)
	assert_int(db.count("map")).is_equal(7)


func test_db_queries_and_int_conversion() -> void:
	var db: GameDb = GameDb.load_dir("res://data")
	var m: Dictionary = db.get_monster("mochi_strawberry")
	assert_str(m["name"]).is_equal("草莓大福麻糬")
	assert_int(typeof(m["level"])).is_equal(TYPE_INT)
	var lr: Array = db.get_map("wheatfield_1")["levelRange"]
	assert_int(typeof(lr[0])).is_equal(TYPE_INT)
	assert_dict(db.get_monster("no_such_monster")).is_empty()
	assert_int(db.skills_for_class("ranger").size()).is_equal(8)


func test_records_are_read_only() -> void:
	var db: GameDb = GameDb.load_dir("res://data")
	var m: Dictionary = db.get_monster("mochi_strawberry")
	assert_bool(m.is_read_only()).is_true()
	var palette: Array = m["palette"]
	assert_bool(palette.is_read_only()).is_true()


func test_errors_name_file_and_json_path() -> void:
	var s: Schema = Schema.new()
	var bad: Dictionary = _monster("m1")
	bad["tier"] = "legend"
	bad["level"] = 2.5
	bad["oops"] = 1
	s.validate_file("monsters.json", "monster", [_monster("m0"), bad])
	assert_array(s.errors).contains([
		"monsters.json: [1].tier: expected one of [\"normal\", \"elite\", \"boss\", \"mvp\"], got \"legend\"",
		"monsters.json: [1].level: expected integer, got 2.5",
		"monsters.json: [1].oops: unknown field",
	])


func test_missing_monster_reports_referencing_map() -> void:
	var s: Schema = Schema.new()
	var monsters: Dictionary = s.validate_file("monsters.json", "monster", [_monster("m1")])
	var maps: Dictionary = s.validate_file("maps.json", "map", [{
		"id": "field_a", "name": "田", "name_en": "Field", "regionId": "r",
		"levelRange": [1, 5], "density": 3, "eliteRate": 0.1, "elementBias": [],
		"spawns": [{"monsterId": "m1", "weight": 1}, {"monsterId": "gone", "weight": 1}],
		"progressToBoss": 10, "background": "bg",
	}])
	assert_array(s.errors).is_empty()
	s.check_references({"monster": monsters, "map": maps, "region": {"r": {}},
			"card": {"m1_card": {"monsterId": "m1"}}, "drop_table": {"tier_normal": {}}})
	assert_array(s.errors).contains_exactly([
		"maps.json: field_a.spawns[1].monsterId: unknown monster 'gone' (map 'field_a')",
	])


func test_duplicate_ids_rejected() -> void:
	var s: Schema = Schema.new()
	s.validate_file("monsters.json", "monster", [_monster("m1"), _monster("m1")])
	assert_array(s.errors).contains_exactly(["monsters.json: [1].id: duplicate id \"m1\""])


func test_effect_dsl_validation() -> void:
	var s: Schema = Schema.new()
	s.effect({"kind": "stat", "stat": "atk", "op": "mul", "value": {"base": 0.02, "perLevel": 0.02}}, "e0")
	s.effect({"kind": "trigger", "on": "hit", "chance": 0.1,
			"action": {"do": "applyStatus", "status": "poison", "stacks": 1}}, "e1")
	assert_array(s.errors).is_empty()
	s.effect({"kind": "stat", "stat": "power", "op": "add", "value": 1}, "e2")
	s.effect({"kind": "trigger", "on": "hit", "chance": 1, "action": {"do": "explode"}}, "e3")
	s.effect({"kind": "damageVs", "filter": {}, "value": 0.1}, "e4")
	assert_int(s.errors.size()).is_equal(3)


func test_malformed_shapes_do_not_break_reference_checks() -> void:
	var s: Schema = Schema.new()
	var bad_map: Dictionary = {
		"id": "field_b", "name": "田", "name_en": "Field", "regionId": "r",
		"levelRange": [1, 5], "density": 3, "eliteRate": 0.1, "elementBias": [],
		"spawns": "oops", "progressToBoss": 10, "background": "bg",
	}
	var mon: Dictionary = _monster("m2")
	mon["variantOf"] = "oops"
	var maps: Dictionary = s.validate_file("maps.json", "map", [bad_map])
	var monsters: Dictionary = s.validate_file("monsters.json", "monster", [mon])
	var shape_errors: int = s.errors.size()
	assert_int(shape_errors).is_equal(2)
	# A later dangling reference must still be reported after the malformed ones.
	s.check_references({"map": maps, "monster": monsters, "region": {"r": {}},
			"card": {}, "drop_table": {"tier_normal": {}}})
	assert_array(s.errors).contains([
		"monsters.json: m2.cardId: unknown card 'm2_card' (monster 'm2')",
	])
