extends GdUnitTestSuite
## LeaderboardView (rows, own highlight, week picker) and MvpModel (events, countdown,
## announcements) plus Online's REST / WS glue over fakes.

const ME: String = "00000000-0000-4000-8000-0000000000ff"


func _board() -> Dictionary:
	return {
		"board": "mvp/great_mochi", "week": "2026-W52",
		"entries": [
			{"rank": 1, "accountId": "00000000-0000-4000-8000-0000000000aa", "displayName": "甲", "value": 98.26, "achievedAt": 1},
			{"rank": 2, "accountId": ME, "displayName": "我自己", "value": 120.0, "achievedAt": 2},
		],
		"me": {"rank": 2, "value": 120.0, "achievedAt": 2},
	}


func test_rows_highlight_own_account() -> void:
	var rows: Array[Dictionary] = LeaderboardView.rows(_board(), ME)
	assert_int(rows.size()).is_equal(2)
	assert_bool(Js.b(rows[0], "mine")).is_false()
	assert_bool(Js.b(rows[1], "mine")).is_true()
	assert_str(Js.s(rows[0], "value")).is_equal("98.3 秒")
	assert_str(LeaderboardView.me_text(_board())).is_equal("我的名次：第 2 名（120.0 秒）")
	var none: Dictionary = _board()
	none["me"] = null
	assert_str(LeaderboardView.me_text(none)).is_equal("我的名次：未上榜")
	assert_bool(Js.b(LeaderboardView.rows(_board(), "")[1], "mine")).is_false()


func test_values_labels_and_paths() -> void:
	assert_str(LeaderboardView.value_text("level", 23.0)).is_equal("Lv 23")
	assert_str(LeaderboardView.value_text("cards", 7.0)).is_equal("7 張")
	assert_str(LeaderboardView.board_label("level", null)).is_equal("等級")
	assert_str(LeaderboardView.board_label("mvp/great_mochi", null)).is_equal("MVP 最快擊殺：great_mochi")
	assert_str(LeaderboardView.board_label("mvp/great_mochi", ClientData.load_default())).is_equal("MVP 最快擊殺：%s" % ClientData.load_default().name_of("monsters", "great_mochi"))
	assert_str(LeaderboardView.path("level", "2026-W01")).is_equal("/leaderboards/level")
	assert_str(LeaderboardView.path("mvp/great_mochi", "")).is_equal("/leaderboards/mvp/great_mochi")
	assert_str(LeaderboardView.path("mvp/great_mochi", "2026-W51")).is_equal("/leaderboards/mvp/great_mochi?week=2026-W51")


func test_week_picker_iso_weeks_across_years() -> void:
	assert_array(LeaderboardView.weeks_back("2026-W52", 3)).is_equal(["2026-W52", "2026-W51", "2026-W50"])
	# 2026 has 53 ISO weeks; 2027-W01 starts on Monday 2027-01-04
	assert_array(LeaderboardView.weeks_back("2027-W02", 4)).is_equal(["2027-W02", "2027-W01", "2026-W53", "2026-W52"])
	assert_array(LeaderboardView.weeks_back("2021-W01", 2)).is_equal(["2021-W01", "2020-W53"])
	assert_array(LeaderboardView.weeks_back("bad", 3)).is_empty()
	assert_str(LeaderboardView.iso_week(Time.get_unix_time_from_datetime_string("2026-12-22T10:00:00"))).is_equal("2026-W52")


# ------------------------------------------------------------------ MvpModel

func _spawn(id: String, closes: int) -> Dictionary:
	return {"eventId": id, "mvpId": "great_mochi", "mapId": "wheatfield_cellar", "spawnedAt": closes - 600_000, "closesAt": closes, "firstKill": null, "serverTime": closes - 600_000}


func test_spawn_first_kill_and_end_flow() -> void:
	var m: MvpModel = MvpModel.new()
	m.on_spawn(_spawn("e1", 1_000_600_000))
	assert_bool(Js.b(Js.dict(m.events, "e1"), "canChallenge")).is_false()
	assert_str(m.announcements[0]).contains("出現")
	m.load_current({"serverTime": 1, "events": [{"eventId": "e1", "mvpId": "great_mochi", "mapId": "wheatfield_cellar", "spawnedAt": 1_000_000_000, "closesAt": 1_000_600_000, "firstKill": null, "canChallenge": true, "myAttempt": null}], "next": [{"mapId": "mossgrove_hollow", "mvpId": "ancient_mossking", "at": 1_000_000_000 + 30 * 60_000}]})
	assert_bool(Js.b(Js.dict(m.events, "e1"), "canChallenge")).is_true()
	assert_str(m.active(1_000_000_000).get("eventId", "")).is_equal("e1")
	assert_str(MvpModel.countdown(m.active(1_000_000_000), 1_000_000_000)).is_equal("10:00")
	assert_array(m.next_lines(1_000_000_000)).is_equal(["ancient_mossking（mossgrove_hollow）：約 30 分後"])
	m.on_first_kill({"eventId": "e1", "mvpId": "great_mochi", "accountId": "x", "displayName": "甲", "seconds": 136.66})
	assert_str(Js.s(Js.dict(Js.dict(m.events, "e1"), "firstKill"), "displayName")).is_equal("甲")
	assert_str(m.announcements[0]).is_equal("甲 全服首殺「great_mochi」（136.7 秒）！")
	m.on_end({"eventId": "e1", "mvpId": "great_mochi", "attempts": 2, "firstKill": {"displayName": "甲", "seconds": 136.66}, "topDamage": {"displayName": "乙", "damage": 40000, "seconds": 180}})
	assert_bool(m.events.has("e1")).is_false()
	assert_str(m.announcements[0]).is_equal("「great_mochi」挑戰結束，2 人挑戰：首殺 甲（136.7 秒）、最高傷害 乙（40000）")


func test_expired_windows_are_not_active_and_attempt_closes_the_button() -> void:
	var m: MvpModel = MvpModel.new()
	m.load_current({"events": [{"eventId": "e1", "closesAt": 500, "canChallenge": true}, {"eventId": "e2", "closesAt": 900, "canChallenge": true}]})
	assert_str(Js.s(m.active(600), "eventId")).is_equal("e2")
	assert_bool(m.active(900).is_empty()).is_true()
	m.apply_attempt({"eventId": "e2", "mvpId": "great_mochi", "killed": true, "seconds": 90.0, "damage": 5, "firstKill": false, "drops": [{"id": "i1"}, {"id": "i2"}], "bonusDrops": []})
	var e: Dictionary = Js.dict(m.events, "e2")
	assert_bool(Js.b(e, "canChallenge")).is_false()
	assert_str(m.result_text(Js.dict(e, "myAttempt"))).is_equal("擊倒「great_mochi」：90.0 秒、傷害 5、掉落 2 件")
	assert_bool(Js.dict(e, "firstKill").is_empty()).is_true()
	assert_str(m.result_text({"auto": true, "mvpId": "x", "killed": false, "seconds": 180.0, "damage": 7})).is_equal("（自動前往）未能擊倒「x」（180 秒）、傷害 7、掉落 0 件")


# ------------------------------------------------------------------ Online glue

var _t: int = 0
var _sockets: Array[FakeWsSocket] = []


func _clock() -> int:
	return _t


func _new_sock() -> WsSocket:
	var s: FakeWsSocket = FakeWsSocket.new()
	_sockets.append(s)
	return s


func _tok() -> String:
	return "A"


func _online() -> Array:
	var fake: FakeTransport = FakeTransport.new()
	var api: ApiClient = ApiClient.new(fake, "http://test/v1")
	api.access_token = "A"
	_sockets = []
	var ws: WsClient = WsClient.new("ws://h/v1/ws", _new_sock, _tok, _clock)
	var machine: SessionMachine = SessionMachine.new(api, TokenStore.new("user://test_online.cfg"), func() -> float: return 0.0)
	var o: Online = auto_free(Online.new())
	o.setup(api, ws, machine, null, _clock)
	return [o, fake, _sockets, machine]


func test_send_chat_goes_over_ws_with_client_id_and_offline_fails_locally() -> void:
	var parts: Array = _online()
	var o: Online = parts[0]
	var sock: Array[FakeWsSocket] = parts[2]
	assert_str(o.send_chat("world", "hi")).is_equal("CHAT_OFFLINE")
	assert_bool(o.chat.pending.is_empty()).is_true()
	o.ws.start()
	o.ws.poll()
	sock[0].next_state = WsSocket.State.OPEN
	sock[0].push("hello", {"accountId": "me", "serverTime": 100, "heartbeatSec": 30})
	o.ws.poll()
	assert_str(o.my_account_id).is_equal("me")
	assert_str(o.send_chat("world", " hi ")).is_equal("")
	var sent: Dictionary = Js.parse(sock[0].sent[0])
	assert_str(Js.s(sent, "type")).is_equal("chat.send")
	var data: Dictionary = Js.dict(sent, "data")
	assert_str(Js.s(data, "text")).is_equal("hi")
	assert_bool(o.chat.pending.has(Js.s(data, "clientId"))).is_true()
	sock[0].push("chat.ack", {"clientId": Js.s(data, "clientId"), "id": "m1", "at": 1})
	o.ws.poll()
	assert_bool(o.chat.pending.is_empty()).is_true()
	assert_str(o.send_chat("system", "x")).is_equal("CHAT_CHANNEL_READ_ONLY")


func test_system_messages_feed_the_marquee_and_invalidate_reloads_me() -> void:
	var parts: Array = _online()
	var o: Online = parts[0]
	var machine: SessionMachine = parts[3]
	o.ws.handle_text(JSON.stringify({"type": "chat.message", "data": {"id": "s1", "channel": "system", "senderId": null, "senderName": null, "text": "首殺！", "at": 1}}))
	o.ws.handle_text(JSON.stringify({"type": "chat.message", "data": {"id": "w1", "channel": "world", "senderId": "x", "senderName": "甲", "text": "hi", "at": 1}}))
	o.ws.handle_text(JSON.stringify({"type": "chat.message", "data": {"id": "s1", "channel": "system", "senderId": null, "senderName": null, "text": "首殺！", "at": 1}}))
	assert_int(o.marquee.queued()).is_equal(1)
	assert_str(o.marquee.update(0)).is_equal("首殺！")
	assert_bool(machine.me_stale).is_false()
	o.ws.handle_text(JSON.stringify({"type": "state.invalidate", "data": {"reason": "mvp.auto"}}))
	assert_bool(machine.me_stale).is_true()


func test_challenge_plays_the_script_once_and_reloads_me() -> void:
	var parts: Array = _online()
	var o: Online = parts[0]
	var fake: FakeTransport = parts[1]
	var machine: SessionMachine = parts[3]
	var played: Array[String] = []
	o.play_attempt.connect(func(a: Dictionary) -> void: played.append(Js.s(a, "eventId")))
	o.mvp.load_current({"events": [{"eventId": "e1", "mvpId": "great_mochi", "closesAt": 999_999, "canChallenge": true}]})
	fake.on("POST /mvp/challenge", [FakeTransport.ok({"eventId": "e1", "mvpId": "great_mochi", "killed": true, "seconds": 50.0, "damage": 9, "firstKill": false, "drops": [], "bonusDrops": [], "script": [{"tMs": 0, "kind": "spawn", "monsterId": "great_mochi"}]})])
	var r: ApiResponse = await o.challenge("e1")
	assert_bool(r.is_ok()).is_true()
	assert_array(played).is_equal(["e1"])
	assert_bool(machine.me_stale).is_true()
	assert_bool(Js.b(Js.dict(o.mvp.events, "e1"), "canChallenge")).is_false()
	var body_text: String = fake.calls[0]["body"]
	var body: Dictionary = Js.parse(body_text)
	assert_str(Js.s(body, "eventId")).is_equal("e1")


func test_auto_go_result_fetches_current_and_plays_my_attempt() -> void:
	var parts: Array = _online()
	var o: Online = parts[0]
	var fake: FakeTransport = parts[1]
	var played: Array[Dictionary] = []
	o.play_attempt.connect(func(a: Dictionary) -> void: played.append(a))
	var attempt: Dictionary = {"eventId": "e1", "mvpId": "great_mochi", "auto": true, "killed": false, "seconds": 180.0, "damage": 1, "script": []}
	fake.on("GET /mvp/current", [FakeTransport.ok({"serverTime": 5_000, "events": [{"eventId": "e1", "mvpId": "great_mochi", "closesAt": 600_000, "canChallenge": false, "myAttempt": attempt}], "next": []})])
	# an attempt already there at login is not replayed
	await o.refresh_mvp()
	assert_int(played.size()).is_equal(0)
	assert_bool(o.ws.clock.synced).is_true()
	o.ws.mvp_result.emit({"eventId": "e1", "killed": false})
	await await_millis(50)
	assert_int(played.size()).is_equal(1)
	assert_bool(Js.b(played[0], "auto")).is_true()


func test_challenge_already_done_marks_the_event_and_refetches() -> void:
	var parts: Array = _online()
	var o: Online = parts[0]
	var fake: FakeTransport = parts[1]
	o.mvp.load_current({"events": [{"eventId": "e1", "closesAt": 999_999, "canChallenge": true}]})
	fake.on("POST /mvp/challenge", [FakeTransport.err(409, "MVP_ALREADY_CHALLENGED")])
	fake.on("GET /mvp/current", [FakeTransport.ok({"serverTime": 1, "events": [], "next": []})])
	var r: ApiResponse = await o.challenge("e1")
	assert_str(r.error_code).is_equal("MVP_ALREADY_CHALLENGED")
	assert_array(fake.paths()).is_equal(["POST /mvp/challenge", "GET /mvp/current"])
	assert_bool(o.mvp.events.is_empty()).is_true()
