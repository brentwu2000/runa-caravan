extends GdUnitTestSuite
## Player notices (GET /me `notices`, POST /notices/ack): texts, once each, no double show
## with the live WS market events, the ack write; the journal's notice lines.

const L1: String = "11111111-1111-4111-8111-111111111111"

var names: ClientData
var _sockets: Array[FakeWsSocket] = []


func before() -> void:
	names = ClientData.load_default()


func _n(id: String, kind: String, data: Dictionary) -> Dictionary:
	return {"id": id, "kind": kind, "at": 1000, "data": data}


func test_texts_use_exported_names() -> void:
	var m: NoticeModel = NoticeModel.new(names)
	assert_str(m.text("market_sold", {"listingId": L1, "kind": "rune", "goodsId": "split", "quantity": 3, "price": 1200, "fee": 60, "net": 1140})) \
		.is_equal("交易所成交：符文「分裂」 ×3 以 1,200 金幣售出，手續費 60，實收 1,140 金幣")
	assert_str(m.text("market_expired", {"listingId": L1, "kind": "rune", "goodsId": "split", "quantity": 1, "returned": true})).is_equal("交易所掛單到期未售出：符文「分裂」 已退回")
	assert_str(m.text("market_expired", {"listingId": L1, "kind": "rune", "goodsId": "split", "quantity": 1, "returned": false})).contains("請到「我的掛單」領回")
	assert_str(m.text("guild_kicked", {"guildId": "g", "guildName": "麻糬會"})).is_equal("你已被移出公會「麻糬會」")
	assert_str(m.text("mvp_first_kill", {"eventId": "e", "mvpId": "great_mochi", "mapId": "wheatfield_cellar", "seconds": 88.04, "itemIds": ["a", "b"]})) \
		.is_equal("全服首殺「磨坊之主．大麻糬」（廢棄磨坊地窖，88.0 秒）！額外獎勵 2 件已放入背包")
	assert_str(m.text("mvp_top_damage", {"eventId": "e", "mvpId": "great_mochi", "mapId": "wheatfield_cellar", "damage": 40000, "itemIds": []})) \
		.is_equal("「磨坊之主．大麻糬」傷害第一（40,000 點）！額外獎勵已發放")
	assert_str(m.text("unknown_kind", {})).is_empty()


func test_each_notice_shows_once_and_ws_duplicates_are_skipped() -> void:
	var m: NoticeModel = NoticeModel.new(names)
	var sold: Dictionary = {"listingId": L1, "kind": "rune", "goodsId": "split", "quantity": 1, "price": 10, "fee": 1, "net": 9}
	# the live event came first: the notice is acknowledged without showing it again
	assert_bool(m.note_live("market_sold", sold)).is_true()
	var r: Dictionary = m.take([_n("n1", "market_sold", sold), _n("n2", "guild_kicked", {"guildName": "甲"})])
	assert_array(Js.arr(r, "texts")).is_equal(["你已被移出公會「甲」"])
	assert_array(Js.arr(r, "ack")).is_equal(["n1", "n2"])
	# listed again (the ack not through yet): acknowledged again, shown no more
	r = m.take([_n("n2", "guild_kicked", {"guildName": "甲"})])
	assert_array(Js.arr(r, "texts")).is_empty()
	assert_array(Js.arr(r, "ack")).is_equal(["n2"])
	# the notice came first: its later WS event is not shown
	var exp: Dictionary = {"listingId": "L2", "kind": "rune", "goodsId": "split", "quantity": 1, "returned": true}
	r = m.take([_n("n3", "market_expired", exp)])
	assert_int(Js.arr(r, "texts").size()).is_equal(1)
	assert_bool(m.note_live("market_expired", exp)).is_false()


func test_journal_lists_the_notices_after_the_summary() -> void:
	var notes: Array[String] = ["甲", "乙"]
	assert_array(JournalFormat.notice_lines(notes)).is_equal(["", "通知：", "・甲", "・乙"])
	var none: Array[String] = []
	assert_array(JournalFormat.notice_lines(none)).is_empty()


func _new_sock() -> WsSocket:
	var s: FakeWsSocket = FakeWsSocket.new()
	_sockets.append(s)
	return s


func test_online_acks_with_an_idempotency_key_and_skips_the_ws_duplicate() -> void:
	var fake: FakeTransport = FakeTransport.new()
	var api: ApiClient = ApiClient.new(fake, "http://test/v1")
	api.access_token = "A"
	var ws: WsClient = WsClient.new("ws://h/v1/ws", _new_sock, func() -> String: return "A", func() -> int: return 0)
	var machine: SessionMachine = SessionMachine.new(api, TokenStore.new("user://test_notices.cfg"), func() -> float: return 0.0)
	var o: Online = auto_free(Online.new())
	o.setup(api, ws, machine, names, func() -> int: return 0)
	fake.on("POST /notices/ack", [FakeTransport.ok({"acked": 1})])
	var sold: Dictionary = {"listingId": L1, "kind": "rune", "goodsId": "split", "quantity": 1, "price": 10, "fee": 1, "net": 9}
	var texts: Array[String] = o.take_notices({"notices": [_n("n1", "market_sold", sold)]})
	assert_int(texts.size()).is_equal(1)
	await await_millis(20)
	assert_array(fake.paths()).is_equal(["POST /notices/ack"])
	assert_str(fake.header(0, "Idempotency-Key")).is_not_empty()
	assert_dict(JSON.parse_string(str(fake.calls[0]["body"]))).is_equal({"ids": ["n1"]})
	# the WS event of the same sale shows no second toast
	var shown: Array[String] = []
	o.market_notice.connect(func(t: String) -> void: shown.append(t))
	o.ws.market_sold.emit(sold)
	assert_array(shown).is_empty()
	# nothing listed: no write
	assert_array(o.take_notices({"notices": []})).is_empty()
	assert_int(fake.paths().count("POST /notices/ack")).is_equal(1)
