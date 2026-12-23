extends GdUnitTestSuite
## Remaining-playtest polish (2026-12-23): strip toast queue order, market daily purchase
## cap, card effect text, guild tech bonus / offline cap lines, guild boss weekly notice.

var names: ClientData


func before() -> void:
	names = ClientData.load_default()


func test_toast_queue_puts_notices_before_routine_notes_and_drops_duplicates() -> void:
	var q: ToastQueue = ToastQueue.new()
	q.push("背包已滿", Color.ORANGE, ToastQueue.ROUTINE)
	q.push("交易所成交", Color.GREEN, ToastQueue.NOTICE)
	q.push("MVP 首殺", Color.GREEN, ToastQueue.NOTICE)
	q.push("背包已滿", Color.ORANGE, ToastQueue.ROUTINE)
	q.push("擊倒 MVP", Color.GREEN, ToastQueue.RESULT)
	q.push_front("被遮住的", Color.WHITE, ToastQueue.ROUTINE)
	var order: Array[String] = []
	while not q.is_empty():
		order.append(Js.s(q.pop(), "text"))
	assert_array(order).is_equal(["被遮住的", "擊倒 MVP", "交易所成交", "MVP 首殺", "背包已滿"])
	assert_dict(q.pop()).is_empty()


func test_toast_queue_coalesces_kinds_and_caps_routine_notes() -> void:
	var q: ToastQueue = ToastQueue.new()
	q.push("背包已滿，3 件", Color.ORANGE, ToastQueue.ROUTINE, "bag")
	q.push("撤退", Color.ORANGE, ToastQueue.ROUTINE, "retreat")
	q.push("背包已滿，7 件", Color.ORANGE, ToastQueue.ROUTINE, "bag")
	assert_array(q.items.map(func(e: Dictionary) -> String: return Js.s(e, "text"))).is_equal(["撤退", "背包已滿，7 件"])
	# a toast taken off the screen does not come back behind a newer one of its kind
	q.push_front("背包已滿，1 件", Color.ORANGE, ToastQueue.ROUTINE, "bag")
	assert_int(q.size()).is_equal(2)
	q = ToastQueue.new()
	for i: int in 25:
		q.push("通知 %d" % i, Color.GREEN, ToastQueue.NOTICE)
	for i: int in 5:
		q.push("提示 %d" % i, Color.ORANGE, ToastQueue.ROUTINE)
	# notices are never dropped; routine notes go once the queue is past the cap
	assert_int(q.size()).is_equal(25)
	assert_bool(q.has("通知 0")).is_true()
	assert_bool(q.has("提示 4")).is_false()
	q = ToastQueue.new()
	for i: int in 25:
		q.push("提示 %d" % i, Color.ORANGE, ToastQueue.ROUTINE)
	assert_int(q.size()).is_equal(ToastQueue.MAX_ITEMS)
	assert_bool(q.has("提示 0")).is_false()
	assert_bool(q.has("提示 24")).is_true()


func test_market_buy_limit_from_mine() -> void:
	var mk: MarketModel = MarketModel.new(names)
	assert_bool(mk.buy_limit_reached()).is_false()
	mk.mine = {"boughtToday": 29, "dailyPurchaseCap": 30}
	assert_str(mk.buy_limit_text()).is_empty()
	mk.mine["boughtToday"] = 30
	assert_str(mk.buy_limit_text()).is_equal("今日購買已達上限（30/30）")
	mk.mine["boughtToday"] = 12
	mk.mark_buy_limit()
	assert_bool(mk.buy_limit_reached()).is_true()


func test_card_effect_text_in_card_and_item_details() -> void:
	assert_str(PanelModel.card_effect_text(names, "mochi_strawberry_card")).is_equal("最大生命 +8%、LUK +2")
	assert_str(PanelModel.card_effect_text(names, "no_such_card")).is_equal("無")
	var item: Dictionary = {"id": "i1", "baseId": "iron_sword", "rarity": "magic", "ilvl": 5, "identified": true, "sockets": 2,
		"cards": [{"id": "mochi_strawberry_card", "gold": true}], "affixes": []}
	var lines: Array[String] = PanelModel.item_details(item, names)
	assert_str(lines[0]).is_equal("魔法・iLv 5")
	assert_str(PanelModel.item_details({"baseId": "body_12", "rarity": "rare", "ilvl": 14}, names)[0]).is_equal("稀有・身體・iLv 14")
	assert_bool(lines.has("孔：草莓大福麻糬魂卡（金）、空孔")).is_true()
	assert_bool(lines.has("　草莓大福麻糬魂卡（金）：%s" % Js.s(names.record("cards", "mochi_strawberry_card"), "goldText"))).is_true()
	var normal: Dictionary = item.duplicate(true)
	normal["cards"] = [{"id": "mochi_strawberry_card", "gold": false}]
	assert_bool(PanelModel.item_details(normal, names).has("　草莓大福麻糬魂卡：最大生命 +8%、LUK +2")).is_true()


func test_gold_card_effect_text_falls_back_to_text() -> void:
	assert_str(PanelModel.card_effect_text(names, "mochi_strawberry_card", true)).is_equal(Js.s(names.record("cards", "mochi_strawberry_card"), "goldText"))
	assert_str(PanelModel.card_effect_text(names, "mochi_strawberry_card", true)).is_not_equal(PanelModel.card_effect_text(names, "mochi_strawberry_card"))
	var data: ClientData = ClientData.new()
	data.add_table("cards", JSON.stringify([{"id": "plain_card", "text": "迴避 +10"}]))
	assert_str(PanelModel.card_effect_text(data, "plain_card", true)).is_equal("迴避 +10")
	assert_str(PanelModel.card_effect_text(data, "plain_card")).is_equal("迴避 +10")
	assert_str(PanelModel.card_effect_text(data, "missing", true)).is_equal("無")


func test_journal_guild_bonus_and_offline_cap_wording() -> void:
	var s: Dictionary = {"dtSec": 86400, "discardedSec": 1, "kills": 10, "xp": 100, "gold": 50, "guildBonus": {"xpGain": 4, "goldFind": 3.5}}
	var lines: Array[String] = JournalFormat.lines(s, names)
	assert_bool(lines.has("（離線超過上限，1 秒未計入）")).is_true()
	assert_bool(lines.has("公會加成：經驗 +4%、金幣 +3.5%（已計入）")).is_true()
	assert_str(JournalFormat.guild_bonus_line({"guildBonus": {}}, names)).is_empty()
	assert_str(JournalFormat.guild_bonus_line({}, names)).is_empty()


func test_guild_boss_weekly_notice_text() -> void:
	var m: NoticeModel = NoticeModel.new(names)
	var t: String = m.text("guild_boss_weekly", {"week": "2026-W51", "guildId": "g", "defeats": 2, "damage": 45000, "rank": 1, "attackers": 5,
		"rewards": {"materials": {"refine_ore": 12, "soulCrystal": 1}, "runes": ["split", "split"]}})
	assert_str(t).starts_with("公會 Boss 第 51 週（12/14–12/20）結算：擊倒 2 次，你的傷害 45,000（第 1 名 / 5 人）")
	assert_str(t).contains("精煉礦 ×12").contains("魂晶 ×1").contains("符文「分裂」 ×2")
	assert_str(m.text("guild_boss_weekly", {"week": "2026-W51", "rank": null, "damage": 0, "rewards": {}})).is_equal("公會 Boss 第 51 週（12/14–12/20）結算：你的傷害 0")


func test_final_report_polish_texts() -> void:
	# class change: a short status line, the full story in the tooltip
	var t: Dictionary = EquipTab.class_change_text("秘術師", 1, 2, true, true)
	assert_str(Js.s(t, "short")).is_equal("已轉職為秘術師（得初始武器、2 件回背包、點數已重配）")
	assert_int(Js.s(t, "short").length()).is_less(30)
	assert_str(Js.s(t, "full")).contains("並依新職業自動分配")
	assert_str(Js.s(EquipTab.class_change_text("劍衛", 0, 0, false, false), "short")).is_equal("已轉職為劍衛")
	# rename refused for the automatic-name format
	var r: ApiResponse = ApiResponse.from_http(400, JSON.stringify({"error": {"code": "NAME_INVALID", "message": "x", "details": {"reason": "reserved"}}}))
	assert_str(ProfileFormat.rename_error(r)).is_equal("這是系統預設名稱格式，請換一個")
	var plain: ApiResponse = ApiResponse.from_http(400, JSON.stringify({"error": {"code": "NAME_INVALID", "message": "x"}}))
	assert_str(ProfileFormat.rename_error(plain)).is_equal(ErrorMessages.text("NAME_INVALID"))
	# the weekly reward lists a rune kind once
	var line: String = GuildModel.reward_text({"week": "2026-W51", "defeats": 1, "damage": 100, "materials": {}, "runes": ["split", "delay", "split"]}, names)
	assert_str(line).contains("符文：分裂 ×2").contains("符文：")
	assert_int(line.count("分裂")).is_equal(1)


func test_bag_marks_class_gear_for_later() -> void:
	var party: Array = [{"classId": "recruit"}, {"classId": "recruit"}]
	assert_bool(PanelModel.party_can_use(names, party, {"baseId": "quiver_1", "slot": "offhand"})).is_false()
	party.append({"classId": "ranger"})
	assert_bool(PanelModel.party_can_use(names, party, {"baseId": "quiver_1", "slot": "offhand"})).is_true()
