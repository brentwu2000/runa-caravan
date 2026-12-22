extends GdUnitTestSuite
## WsClient over a fake socket and a fake clock: connect with the current token, message
## parsing and dispatch, heartbeat, reconnect backoff; ServerClock countdown math.

var t: int = 1000
var token: String = "tok-1"
var sockets: Array[FakeWsSocket] = []
var ws: WsClient


func _clock() -> int:
	return t


func _token() -> String:
	return token


func _factory() -> WsSocket:
	var s: FakeWsSocket = FakeWsSocket.new()
	sockets.append(s)
	return s


func before_test() -> void:
	t = 1000
	token = "tok-1"
	sockets.clear()
	ws = WsClient.new("ws://h/v1/ws", _factory, _token, _clock)


func _open_with_hello(server_time: int = 5_000_000) -> FakeWsSocket:
	ws.start()
	ws.poll()
	var s: FakeWsSocket = sockets[sockets.size() - 1]
	s.next_state = WsSocket.State.OPEN
	s.push("hello", {"accountId": "acc-1", "serverTime": server_time, "heartbeatSec": 30})
	ws.poll()
	return s


func test_connects_with_the_current_access_token_in_query_and_header() -> void:
	token = "a b+c"
	ws.start()
	ws.poll()
	assert_int(sockets.size()).is_equal(1)
	assert_str(sockets[0].url).is_equal("ws://h/v1/ws?access_token=a%20b%2Bc")
	assert_bool(sockets[0].headers.has("Authorization: Bearer a b+c")).is_true()


func test_waits_for_a_token_before_dialing() -> void:
	token = ""
	ws.start()
	ws.poll()
	assert_int(sockets.size()).is_equal(0)
	token = "tok"
	t += 1000
	ws.poll()
	assert_int(sockets.size()).is_equal(1)


func test_hello_sets_account_heartbeat_clock_and_link_up() -> void:
	var ups: Array[bool] = []
	ws.link_changed.connect(func(up: bool) -> void: ups.append(up))
	_open_with_hello(5_000_000)
	assert_bool(ws.is_up()).is_true()
	assert_array(ups).is_equal([true])
	assert_str(ws.account_id).is_equal("acc-1")
	assert_int(ws.heartbeat_sec).is_equal(30)
	t += 2500
	assert_int(ws.clock.now_ms(t)).is_equal(5_002_500)


func test_dispatches_each_type_to_its_signal() -> void:
	var got: Array[String] = []
	ws.mvp_spawn.connect(func(d: Dictionary) -> void: got.append("spawn:" + Js.s(d, "eventId")))
	ws.mvp_first_kill.connect(func(d: Dictionary) -> void: got.append("fk:" + Js.s(d, "displayName")))
	ws.mvp_end.connect(func(_d: Dictionary) -> void: got.append("end"))
	ws.mvp_result.connect(func(_d: Dictionary) -> void: got.append("result"))
	ws.state_invalidate.connect(func(d: Dictionary) -> void: got.append("inv:" + Js.s(d, "reason")))
	ws.chat_message.connect(func(d: Dictionary) -> void: got.append("msg:" + Js.s(d, "text")))
	ws.chat_ack.connect(func(d: Dictionary) -> void: got.append("ack:" + Js.s(d, "clientId")))
	ws.chat_muted.connect(func(_d: Dictionary) -> void: got.append("muted"))
	ws.error_received.connect(func(d: Dictionary) -> void: got.append("err:" + Js.s(d, "code")))
	ws.market_sold.connect(func(d: Dictionary) -> void: got.append("sold:" + Js.s(d, "listingId")))
	ws.market_expired.connect(func(d: Dictionary) -> void: got.append("expired:" + str(Js.b(d, "returned"))))
	ws.other.connect(func(type: String, _d: Variant) -> void: got.append("other:" + type))
	var s: FakeWsSocket = _open_with_hello()
	s.push("mvp.spawn", {"eventId": "e1", "serverTime": 9_000_000})
	s.push("mvp.firstKill", {"displayName": "A"})
	s.push("mvp.end", {})
	s.push("mvp.result", {})
	s.push("state.invalidate", {"reason": "mvp.auto"})
	s.push("chat.message", {"text": "hi"})
	s.push("chat.ack", {"clientId": "c1"})
	s.push("chat.muted", {"until": 1})
	s.push("error", {"code": "RATE_LIMITED"})
	s.push("market.sold", {"listingId": "L1"})
	s.push("market.expired", {"listingId": "L2", "returned": false})
	s.push("trade.later", {})
	s.inbox.append("not json")
	s.inbox.append("[1, 2]")
	ws.poll()
	assert_array(got).is_equal(["spawn:e1", "fk:A", "end", "result", "inv:mvp.auto", "msg:hi", "ack:c1", "muted", "err:RATE_LIMITED", "sold:L1", "expired:false", "other:trade.later"])
	# mvp.spawn carries serverTime: the clock follows it
	assert_int(ws.clock.now_ms(t)).is_equal(9_000_000)


func test_handle_text_rejects_invalid_frames() -> void:
	assert_str(ws.handle_text("{bad")).is_equal("")
	assert_str(ws.handle_text("{\"data\": {}}")).is_equal("")
	assert_str(ws.handle_text("{\"type\": \"pong\", \"data\": {\"serverTime\": 7}}")).is_equal("pong")


func test_send_only_when_open() -> void:
	assert_bool(ws.send("chat.send", {"text": "x"})).is_false()
	var s: FakeWsSocket = _open_with_hello()
	assert_bool(ws.send("chat.send", {"channel": "world", "text": "x", "clientId": "c1"})).is_true()
	assert_array(s.sent_types()).is_equal(["chat.send"])


func test_heartbeat_pings_and_pong_syncs_with_half_rtt() -> void:
	var s: FakeWsSocket = _open_with_hello(5_000_000)
	t += 30_000
	ws.poll()
	assert_array(s.sent_types()).is_equal(["ping"])
	t += 200
	s.push("pong", {"serverTime": 6_000_000})
	ws.poll()
	assert_int(ws.clock.now_ms(t)).is_equal(6_000_100)


func test_silent_socket_is_dropped_after_two_beats() -> void:
	var s: FakeWsSocket = _open_with_hello()
	t += 61_000
	ws.poll()
	assert_bool(s.closed).is_true()
	assert_bool(ws.is_up()).is_false()
	assert_int(ws.link).is_equal(WsClient.Link.WAITING)


func test_reconnects_with_backoff_and_a_fresh_token() -> void:
	var s: FakeWsSocket = _open_with_hello()
	s.next_state = WsSocket.State.CLOSED
	ws.poll()
	assert_bool(ws.is_up()).is_false()
	token = "tok-2"
	t += 999
	ws.poll()
	assert_int(sockets.size()).is_equal(1)
	t += 1
	ws.poll()
	assert_int(sockets.size()).is_equal(2)
	assert_str(sockets[1].url).ends_with("access_token=tok-2")
	# a refused handshake (e.g. 401): closed without hello, the wait grows 1, 2, 5, 10, 10 s
	sockets[1].next_state = WsSocket.State.CLOSED
	ws.poll()
	assert_int(WsClient.backoff_sec(ws.failures)).is_equal(2)
	assert_array([WsClient.backoff_sec(1), WsClient.backoff_sec(2), WsClient.backoff_sec(3), WsClient.backoff_sec(4), WsClient.backoff_sec(9)]).is_equal([1, 2, 5, 10, 10])
	# hello resets the backoff
	t += 2000
	ws.poll()
	sockets[2].next_state = WsSocket.State.OPEN
	sockets[2].push("hello", {"accountId": "acc-1", "serverTime": 1, "heartbeatSec": 30})
	ws.poll()
	assert_int(ws.failures).is_equal(0)


func test_connect_timeout_drops_a_hanging_handshake() -> void:
	ws.start()
	ws.poll()
	t += WsClient.CONNECT_TIMEOUT_SEC * 1000 + 1
	ws.poll()
	assert_int(ws.link).is_equal(WsClient.Link.WAITING)


func test_stop_closes_and_goes_idle() -> void:
	var s: FakeWsSocket = _open_with_hello()
	ws.stop()
	assert_bool(s.closed).is_true()
	assert_int(ws.link).is_equal(WsClient.Link.IDLE)
	t += 60_000
	ws.poll()
	assert_int(sockets.size()).is_equal(1)


# ------------------------------------------------------------------ ServerClock

func test_countdown_uses_server_offset_not_local_clock() -> void:
	var c: ServerClock = ServerClock.new()
	# local monotonic 50 s, server epoch 1_800_000_000_000 ms
	c.sync(1_800_000_000_000, 50_000)
	var closes: int = 1_800_000_000_000 + 600_000
	assert_float(c.seconds_until(closes, 50_000)).is_equal(600.0)
	assert_float(c.seconds_until(closes, 110_500)).is_equal(539.5)
	assert_str(MvpModel.countdown({"closesAt": closes}, c.now_ms(110_500))).is_equal("9:00")
	assert_str(ServerClock.mmss(59.2)).is_equal("1:00")
	assert_str(ServerClock.mmss(-3.0)).is_equal("0:00")
	# rtt correction: half the round trip is added to the stamp
	c.sync(2_000, 10_000, 300)
	assert_int(c.now_ms(10_000)).is_equal(2_150)
	# a zero / missing stamp is ignored
	c.sync(0, 99)
	assert_int(c.now_ms(10_000)).is_equal(2_150)
