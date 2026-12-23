extends GdUnitTestSuite
## Social playtest fixes (2026-12-23): chat dates / day separators / mute text, ISO week
## display, class change full-bag text, market prefill and gates, retreat hint.

var names: ClientData


func before() -> void:
	names = ClientData.load_default()


func test_chat_line_shows_the_date_for_another_day() -> void:
	# 2026-12-22 23:59 and 2026-12-23 08:00 in UTC+8
	var yesterday: int = (Time.get_unix_time_from_datetime_dict({"year": 2026, "month": 12, "day": 22, "hour": 15, "minute": 59, "second": 0})) * 1000
	var today: int = (Time.get_unix_time_from_datetime_dict({"year": 2026, "month": 12, "day": 23, "hour": 0, "minute": 0, "second": 0})) * 1000
	var m: Dictionary = {"channel": "world", "senderId": "a", "senderName": "甲", "text": "晚安", "at": yesterday}
	assert_str(ChatModel.line(m, 8, today)).is_equal("[12/22 23:59] 甲：晚安")
	assert_str(ChatModel.line(m, 8, yesterday)).is_equal("[23:59] 甲：晚安")
	assert_str(ChatModel.line(m)).is_equal("[23:59] 甲：晚安")
	assert_str(ChatModel.day_key(yesterday)).is_equal("2026-12-22")
	assert_str(ChatModel.day_label(yesterday)).is_equal("12/22（二）")


func test_mute_text_with_and_without_an_end() -> void:
	var chat: ChatModel = ChatModel.new()
	var now: int = (Time.get_unix_time_from_datetime_dict({"year": 2026, "month": 12, "day": 23, "hour": 2, "minute": 0, "second": 0})) * 1000
	assert_str(chat.mute_text(now)).is_empty()
	# an admin mute seen only as a refused send: muted, end unknown, send blocked
	chat.on_error({"replyTo": "chat.send", "clientId": "c1", "code": "CHAT_MUTED"}, 0)
	assert_bool(chat.is_muted(now)).is_true()
	assert_str(chat.mute_text(now)).contains("你目前被禁言")
	assert_str(chat.send_block("world", "hi", 0, now)).is_equal("CHAT_MUTED")
	# the push with the end: date, time and minutes left
	chat.on_muted({"until": now + 90 * 60_000})
	assert_str(chat.mute_text(now)).is_equal("你被禁言中（因多位玩家檢舉自動禁言，或由管理員處理），12/23 11:30 解除（還有 90 分鐘）。")
	# the server says why (an auto mute after reports)
	chat.on_muted({"until": now + 90 * 60_000, "reason": "auto"})
	assert_str(chat.mute_text(now)).contains("因多位玩家檢舉自動禁言")
	chat.on_muted({"until": now + 90 * 60_000, "reason": "admin"})
	assert_str(chat.mute_text(now)).starts_with("你被禁言中（由管理員禁言）")
	# lifted
	chat.on_muted({"until": null, "reason": null})
	assert_bool(chat.is_muted(now)).is_false()
	# an error that carries the end
	chat.on_error({"replyTo": "chat.send", "clientId": "c2", "code": "CHAT_MUTED", "mutedUntil": now + 3 * 3_600_000}, 0)
	assert_str(chat.mute_text(now)).contains("還有 3 小時 0 分")


func test_iso_week_text() -> void:
	assert_str(GuildModel.week_text("2026-W51")).is_equal("第 51 週（12/14–12/20）")
	assert_str(GuildModel.week_text("2026-W01")).is_equal("第 1 週（12/29–1/4）")
	assert_str(GuildModel.week_text("本週")).is_equal("本週")


func test_class_change_full_bag_text() -> void:
	assert_str(EquipTab.class_change_bag_text({})).contains("請先清出 1 格")
	assert_str(EquipTab.class_change_bag_text({"needSlots": 2})).contains("請先清出 2 格")
	assert_str(EquipTab.class_change_bag_text({"free": 0, "required": 3})).contains("請先清出 3 格")


func test_market_prefill_and_gates() -> void:
	assert_int(MarketModel.prefill_price({"minPrice": 40, "maxPrice": 400})).is_equal(40)
	assert_int(MarketModel.prefill_price({"minPrice": 40, "maxPrice": 400, "medianUnit": 120.4})).is_equal(120)
	assert_int(MarketModel.prefill_price({"minPrice": 40, "maxPrice": 400, "medianUnit": 9999})).is_equal(400)
	assert_int(MarketModel.prefill_price({"minPrice": 40, "maxPrice": 400, "suggestedPrice": 77, "medianUnit": 120})).is_equal(77)
	# a stack: the median unit price x the quantity, into the range
	assert_int(MarketModel.prefill_price({"minPrice": 40, "maxPrice": 400, "medianUnit": 12.5}, 10)).is_equal(125)
	assert_int(MarketModel.prefill_price({"minPrice": 40, "maxPrice": 400, "medianUnit": 12.5}, 50)).is_equal(400)
	assert_str(MarketModel.price_error({"priceError": "MARKET_PRICE_TOO_HIGH"})).is_equal("MARKET_PRICE_TOO_HIGH")
	assert_str(MarketModel.price_error({"priceError": null})).is_empty()
	assert_bool(MarketModel.has_range({"minPrice": 1, "maxPrice": 2})).is_true()
	assert_str(MarketModel.gates_text(names)).is_equal("上架條件：旅團 Lv 20 以上、帳號累計遊玩 10 小時以上。")
	assert_int(Js.i(names.record("ui", "chat"), "worldMinLevel")).is_equal(10)


func test_retreat_hint_keeps_the_reason() -> void:
	var lines: Array[String] = PanelModel.retreat_hint({"fromMapId": "wheatfield_cellar", "toMapId": "wheatfield_3", "reason": "low_damage"}, names)
	assert_str(lines[0]).is_equal("旅團剛才打不過「廢棄磨坊地窖」，已撤回「風車小徑」掛機。")
	assert_str(lines[1]).contains("隊伍火力不足")
	assert_str(lines[2]).contains("檢查每位隊員都有裝武器")
	assert_array(PanelModel.retreat_hint({}, names)).is_empty()


func test_chat_messages_in_time_order_pending_last() -> void:
	var list: Array[Dictionary] = [{"id": "b", "at": 300}, {"id": "p", "pending": true}, {"id": "a", "at": 100}, {"id": "c", "at": 300}]
	var ids: Array[String] = []
	for m: Dictionary in ChatModel.by_time(list):
		ids.append(Js.s(m, "id"))
	assert_array(ids).is_equal(["a", "b", "c", "p"])


func test_mute_from_me_and_error_details() -> void:
	var chat: ChatModel = ChatModel.new()
	var now: int = 1_800_000_000_000
	chat.load_mute({"until": ChatModel.PERMANENT_UNTIL_MS, "reason": "admin"})
	assert_str(chat.mute_text(now)).is_equal("你被永久禁言（由管理員禁言）。")
	chat.load_mute(null)
	assert_bool(chat.is_muted(now)).is_false()
	chat.on_error({"replyTo": "chat.send", "clientId": "c1", "code": "CHAT_MUTED", "message": "x", "details": {"until": now + 30 * 60_000, "reason": "auto"}}, 0)
	assert_str(chat.mute_text(now)).contains("因多位玩家檢舉自動禁言").contains("還有 30 分鐘")
