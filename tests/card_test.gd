extends GdUnitTestSuite
## M5: soul cards, sockets, gold fusion, collection book and page bonuses.

var db: GameDb
var cfg: Dictionary


func before() -> void:
	db = GameDb.load_dir("res://data")
	cfg = db.get_config("loot")


func _ff(v: Variant) -> float:
	return type_convert(v, TYPE_FLOAT)


func _ii(v: Variant) -> int:
	return type_convert(v, TYPE_INT)


func _armor(sockets: int) -> Dictionary:
	var it: Dictionary = Items.create(db, Rng.new(1), 1, "body_12", "epic", 12)
	Items.identify(it)
	it["sockets"] = sockets
	return it


func test_every_normal_monster_card_has_effects() -> void:
	var with_effects: int = 0
	for cid: String in db.ids("card"):
		var c: Dictionary = db.get_card(cid)
		if db.get_monster(str(c["monsterId"])).get("shell", false) == true:
			continue  # regions after mossgrove are placeholders until later milestones
		var effects: Array = c["effects"]
		assert_bool(effects.is_empty()).override_failure_message(cid + " has no effects").is_false()
		with_effects += 1
	assert_int(with_effects).is_greater_equal(30)


func test_socketed_card_shows_in_collect_effects() -> void:
	var book: CardBook = CardBook.new()
	book.add("mochi_strawberry_card")
	var ch: Character = Character.create(db)
	var it: Dictionary = _armor(1)
	assert_str(book.socket(db, it, "mochi_strawberry_card")).is_empty()
	ch.equipment["body"] = it
	var es: EffectSet = Effects.collect_effects(ch, db)
	var found: bool = false
	for e: Dictionary in es.stats:
		if str(e["source"]) == "card:mochi_strawberry_card":
			found = true
	assert_bool(found).is_true()
	var base: float = _ff(Stats.compute(Character.create(db), db)["stats"]["maxHp"])
	var with_card: float = _ff(Stats.compute(ch, db)["stats"]["maxHp"])
	assert_float(with_card).is_greater(base)


func test_socket_rules() -> void:
	var book: CardBook = CardBook.new()
	var it: Dictionary = _armor(1)
	assert_str(book.socket(db, it, "mochi_strawberry_card")).is_equal("no_card")
	book.add("mochi_strawberry_card", 2)
	book.add("windmill_moth_card")
	assert_str(book.socket(db, it, "windmill_moth_card")).is_equal("wrong_slot")
	var hidden: Dictionary = _armor(1)
	hidden["identified"] = false
	assert_str(book.socket(db, hidden, "mochi_strawberry_card")).is_equal("unidentified")
	assert_str(book.socket(db, it, "mochi_strawberry_card")).is_empty()
	assert_str(book.socket(db, it, "mochi_strawberry_card")).is_equal("no_free_socket")
	assert_int(_ii(book.owned["mochi_strawberry_card"])).is_equal(1)
	# any-slot cards fit anything; accessory cards fit rings
	var ring: Dictionary = Items.create(db, Rng.new(2), 2, "ring_15", "epic", 15)
	Items.identify(ring)
	book.add("gilded_mochi_card")
	assert_str(book.socket(db, ring, "gilded_mochi_card")).is_empty()


func test_socketed_card_still_counts_in_book() -> void:
	var book: CardBook = CardBook.new()
	assert_bool(book.add("mochi_strawberry_card")).is_true()
	assert_bool(book.add("mochi_strawberry_card")).is_false()
	var it: Dictionary = _armor(2)
	book.socket(db, it, "mochi_strawberry_card")
	book.socket(db, it, "mochi_strawberry_card")
	assert_int(_ii(book.owned["mochi_strawberry_card"])).is_equal(0)
	assert_bool(book.registered.has("mochi_strawberry_card")).is_true()
	var p: Dictionary = book.page_progress(db, "wheatfield")
	assert_int(_ii(p["have"])).is_equal(1)


func test_gold_fusion_scales_effects() -> void:
	var book: CardBook = CardBook.new()
	book.add("mochi_strawberry_card", 2)
	assert_str(book.fuse(cfg, "mochi_strawberry_card")).is_equal("not_enough_cards")
	book.add("mochi_strawberry_card")
	assert_str(book.fuse(cfg, "mochi_strawberry_card")).is_empty()
	assert_int(_ii(book.owned["mochi_strawberry_card"])).is_equal(0)
	assert_int(_ii(book.gold["mochi_strawberry_card"])).is_equal(1)
	var it: Dictionary = _armor(1)
	assert_str(book.socket(db, it, "mochi_strawberry_card", true)).is_empty()
	var fx: Array = CardBook.entry_effects(db, (it["cards"] as Array)[0])
	assert_float(_ff((fx[0] as Dictionary)["value"])).is_equal_approx(0.12, 0.0001)
	assert_float(_ff((fx[1] as Dictionary)["value"])).is_equal_approx(3.0, 0.0001)
	# triggers: chance scales (capped at 1), everyN does not
	var t: Dictionary = CardBook.scale_effect({"kind": "trigger", "on": "hit", "chance": 0.8,
			"everyN": 10, "action": {"do": "damage", "multiplier": 2.0}}, 1.5)
	assert_float(_ff(t["chance"])).is_equal(1.0)
	assert_int(_ii(t["everyN"])).is_equal(10)
	assert_float(_ff((t["action"] as Dictionary)["multiplier"])).is_equal(3.0)
	var pen: Dictionary = CardBook.scale_effect({"kind": "stat", "stat": "aps", "op": "mul",
			"value": -0.03}, 1.5)
	assert_float(_ff(pen["value"])).is_equal(-0.03)


func test_extract_returns_cards() -> void:
	var book: CardBook = CardBook.new()
	book.add("mochi_strawberry_card")
	var it: Dictionary = _armor(1)
	book.socket(db, it, "mochi_strawberry_card")
	assert_array(book.extract(it)).contains_exactly(["mochi_strawberry_card"])
	assert_int(_ii(book.owned["mochi_strawberry_card"])).is_equal(1)


func test_completed_page_gives_bonus() -> void:
	var book: CardBook = CardBook.new()
	var cards: Array = db.get_region("wheatfield")["cardPage"]["cards"]
	for i: int in cards.size() - 1:
		book.add(str(cards[i]))
	assert_array(book.bonus_effects(db)).is_empty()
	assert_bool(book.page_progress(db, "wheatfield")["complete"]).is_false()
	book.add(str(cards[cards.size() - 1]))
	assert_bool(book.page_progress(db, "wheatfield")["complete"]).is_true()
	var bonus: Array[Dictionary] = book.bonus_effects(db)
	assert_int(bonus.size()).is_equal(1)
	var ch: Character = Character.create(db)
	ch.bonus_effects = bonus
	var econ: Dictionary = Stats.compute(ch, db)["economy"]
	assert_float(_ff(econ.get("xpGain", 0.0))).is_equal_approx(0.05, 0.0001)


func test_card_drop_rate_per_tier() -> void:
	var loot: Loot = Loot.new(db, Rng.new(11))
	var mo: Dictionary = db.get_monster("mochi_strawberry")
	var n: int = 200000
	var got: int = 0
	for i: int in n:
		for d: Dictionary in loot.roll_kill(mo, "normal", "wheatfield_1", 0.0, 0.0):
			if d["kind"] == "card":
				got += 1
	# 0.05% -> 100 expected; 4 sigma = 40
	assert_int(got).is_between(60, 140)


func test_combat_registers_dropped_cards() -> void:
	var ch: Character = Character.create(db)
	ch.level = 12
	ch.promote(db, "blade_guard")
	ch.auto_allocate(db)
	var members: Array[Character] = [ch]
	var c: Combat = Combat.new(db, 5, "wheatfield_1", members)
	c.card_book = CardBook.new()
	c.keep_drops = false
	c.run_seconds(3600.0 * 3.0)
	assert_int(c.card_book.registered.size()).is_equal(_ii(c.totals.get("newCards", 0)))
	var total: int = 0
	for k: Variant in c.card_book.owned:
		total += _ii(c.card_book.owned[k])
	assert_int(total).is_equal(_ii(c.totals["cards"]))


func test_page_completed_in_combat_reaches_party() -> void:
	var ch: Character = Character.create(db)
	var members: Array[Character] = [ch]
	var c: Combat = Combat.new(db, 5, "wheatfield_1", members)
	c.card_book = CardBook.new()
	var cards: Array = db.get_region("wheatfield")["cardPage"]["cards"]
	for i: int in cards.size() - 1:
		c.card_book.add(str(cards[i]))
	c._record_drops([{"kind": "card", "id": str(cards[cards.size() - 1])}])
	assert_float(_ff(c.party[0].economy.get("xpGain", 0.0))).is_equal_approx(0.05, 0.0001)
