extends GdUnitTestSuite
## Leveling, attribute allocation, auto-allocate, class change and skill
## learning rules (GDD 2.1, 2.4, 3.1, 4.1).

var db: GameDb


func before() -> void:
	db = GameDb.load_dir("res://data")


func test_new_character_is_starter_level_1() -> void:
	var ch: Character = Character.create(db)
	assert_str(ch.class_id).is_equal("recruit")
	assert_int(ch.level).is_equal(1)
	assert_int(ch.base_attribute(db, "str")).is_equal(5)
	assert_int(ch.unspent_attribute_points(db)).is_equal(0)
	assert_int(ch.unspent_skill_points(db)).is_equal(0)


func test_xp_curve_and_level_up() -> void:
	# floor(50 * lv^2.2)
	assert_int(Character.xp_to_next(db, 1)).is_equal(50)
	assert_int(Character.xp_to_next(db, 2)).is_equal(229)
	assert_int(Character.xp_to_next(db, 10)).is_equal(7924)
	var ch: Character = Character.create(db)
	assert_int(ch.add_xp(db, 49)).is_equal(0)
	assert_int(ch.add_xp(db, 1 + 229 + 5)).is_equal(2)
	assert_int(ch.level).is_equal(3)
	assert_int(ch.xp).is_equal(5)
	assert_int(ch.unspent_attribute_points(db)).is_equal(10)
	assert_int(ch.unspent_skill_points(db)).is_equal(2)


func test_level_cap_stops_xp() -> void:
	var ch: Character = Character.create(db)
	ch.level = 99
	assert_int(ch.add_xp(db, 999999999)).is_equal(1)
	assert_int(ch.level).is_equal(100)
	assert_int(ch.xp).is_equal(0)
	assert_int(ch.add_xp(db, 1000)).is_equal(0)


func test_manual_allocation() -> void:
	var ch: Character = Character.create(db)
	ch.level = 3
	assert_str(ch.allocate(db, "str", 11)).is_equal("not_enough_points")
	assert_str(ch.allocate(db, "foo", 1)).is_equal("unknown_attribute")
	assert_str(ch.allocate(db, "str", 0)).is_equal("invalid_amount")
	assert_str(ch.allocate(db, "str", 4)).is_empty()
	assert_int(ch.base_attribute(db, "str")).is_equal(9)
	assert_int(ch.unspent_attribute_points(db)).is_equal(6)
	ch.reset_attributes()
	assert_int(ch.unspent_attribute_points(db)).is_equal(10)


func test_auto_allocate_follows_class_ratios() -> void:
	var ch: Character = Character.create(db)
	ch.class_id = "blade_guard"  # str .5, vit .3, agi .1, dex .1
	ch.level = 3
	assert_int(ch.auto_allocate(db)).is_equal(10)
	assert_int(ch.allocated["str"]).is_equal(5)
	assert_int(ch.allocated["vit"]).is_equal(3)
	assert_int(ch.allocated["agi"]).is_equal(1)
	assert_int(ch.allocated["dex"]).is_equal(1)
	assert_int(ch.allocated["int"]).is_equal(0)
	ch.level = 21  # 100 points in total
	ch.auto_allocate(db)
	assert_int(ch.allocated["str"]).is_equal(50)
	assert_int(ch.allocated["vit"]).is_equal(30)
	assert_int(ch.unspent_attribute_points(db)).is_equal(0)


func test_class_change_at_level_10() -> void:
	var ch: Character = Character.create(db)
	ch.level = 9
	assert_str(ch.promote(db, "blade_guard")).is_equal("level_too_low")
	ch.level = 10
	assert_str(ch.promote(db, "cleric")).is_equal("class_disabled")
	assert_str(ch.promote(db, "no_such")).is_equal("unknown_class")
	assert_str(ch.promote(db, "blade_guard")).is_empty()
	assert_str(ch.class_id).is_equal("blade_guard")
	assert_str(ch.promote(db, "arcanist")).is_equal("not_next_class")
	assert_array(ch.class_chain(db)).is_equal(["blade_guard", "recruit"])


func test_skill_learning_rules() -> void:
	var ch: Character = Character.create(db)
	ch.level = 10
	assert_str(ch.learn_skill(db, "heavy_slash")).is_equal("wrong_class")
	ch.promote(db, "blade_guard")
	assert_int(ch.unspent_skill_points(db)).is_equal(9)
	assert_str(ch.learn_skill(db, "fireball")).is_equal("wrong_class")
	assert_str(ch.learn_skill(db, "nope")).is_equal("unknown_skill")
	for i: int in 9:
		assert_str(ch.learn_skill(db, "heavy_slash")).is_empty()
	assert_str(ch.learn_skill(db, "heavy_slash")).is_equal("not_enough_points")
	ch.level = 11
	assert_str(ch.learn_skill(db, "heavy_slash")).is_empty()
	ch.level = 12
	assert_str(ch.learn_skill(db, "heavy_slash")).is_equal("max_level")
	assert_int(ch.skill_level("heavy_slash")).is_equal(10)


func test_skill_requires_checked() -> void:
	var fixture: GameDb = _db_with_requirement()
	assert_array(fixture.errors).is_empty()
	var ch: Character = Character.create(fixture)
	ch.level = 20
	ch.promote(fixture, "blade_guard")
	assert_str(ch.learn_skill(fixture, "whirlwind")).is_equal("requires_not_met")
	ch.learn_skill(fixture, "heavy_slash")
	ch.learn_skill(fixture, "heavy_slash")
	assert_str(ch.learn_skill(fixture, "whirlwind")).is_equal("requires_not_met")
	ch.learn_skill(fixture, "heavy_slash")
	assert_str(ch.learn_skill(fixture, "whirlwind")).is_empty()


func test_rune_slot_rules() -> void:
	var ch: Character = Character.create(db)
	ch.level = 20
	ch.promote(db, "arcanist")
	var none: Array[String] = ["split"]
	assert_str(ch.set_runes(db, "fireball", none)).is_equal("skill_not_learned")
	ch.learn_skill(db, "fireball")
	ch.learn_skill(db, "ice_spike")
	ch.learn_skill(db, "meditation")
	assert_str(ch.set_runes(db, "meditation", none)).is_equal("not_active_skill")
	assert_str(ch.set_runes(db, "fireball", ["split"] as Array[String])).is_equal("rune_not_applicable")
	assert_str(ch.set_runes(db, "fireball", ["spread", "split"] as Array[String])).is_equal("runes_exclusive")
	assert_str(ch.set_runes(db, "fireball", ["delay", "echo", "leech"] as Array[String])).is_equal("too_many_runes")
	assert_str(ch.set_runes(db, "fireball", ["echo", "echo"] as Array[String])).is_equal("duplicate_rune")
	assert_str(ch.set_runes(db, "fireball", ["spread", "convert_ice"] as Array[String])).is_empty()
	assert_str(ch.set_runes(db, "ice_spike", ["split"] as Array[String])).is_empty()
	assert_array(ch.skill_runes["fireball"]).is_equal(["spread", "convert_ice"])


## Copy of data/ where whirlwind requires heavy_slash Lv 3 (real data has no
## prerequisites yet).
func _db_with_requirement() -> GameDb:
	var dir: String = "user://test_fixture_requires"
	DirAccess.make_dir_recursive_absolute(dir)
	for f: String in DirAccess.get_files_at("res://data"):
		if not f.ends_with(".json"):
			continue
		var text: String = FileAccess.get_file_as_string("res://data".path_join(f))
		if f == "skills.json":
			var parsed: Array = JSON.parse_string(text)
			for s: Dictionary in parsed:
				if s["id"] == "whirlwind":
					s["requires"] = [{"skillId": "heavy_slash", "level": 3}]
			text = JSON.stringify(parsed)
		var out: FileAccess = FileAccess.open(dir.path_join(f), FileAccess.WRITE)
		out.store_string(text)
		out.close()
	return GameDb.load_dir(dir)
