extends GdUnitTestSuite

const STORE: String = "user://test_session_machine.cfg"

var fake: FakeTransport
var api: ApiClient
var machine: SessionMachine
var t: float = 100.0
var states: Array[int] = []
var settles: int = 0
var journals: Array[Dictionary] = []


func _clock() -> float:
	return t


func _settle_body(offline: bool, gold: int) -> Dictionary:
	return {
		"summary": {"dtSec": 30.0 if not offline else 7200.0, "offline": offline, "kills": 3},
		"script": [{"tMs": 100, "kind": "spawn", "monsterId": "m"}],
		"state": {"level": 2, "gold": gold, "party": []},
	}


func before_test() -> void:
	DirAccess.remove_absolute(ProjectSettings.globalize_path(STORE))
	fake = FakeTransport.new()
	api = ApiClient.new(fake, "http://test/v1")
	machine = SessionMachine.new(api, TokenStore.new(STORE), _clock)
	t = 100.0
	states.clear()
	settles = 0
	journals.clear()
	machine.state_changed.connect(func(s: SessionMachine.State) -> void: states.append(s))
	machine.settled.connect(func(_b: Dictionary) -> void: settles += 1)
	machine.journal.connect(func(s: Dictionary) -> void: journals.append(s))
	fake.on("POST /auth/guest", [FakeTransport.ok({"accessToken": "A", "refreshToken": "R-refresh-token-1", "guestId": "guest-1"})])
	fake.on("GET /me", [FakeTransport.ok({"player": {"level": 2, "gold": 10}, "party": []})])


func after_test() -> void:
	DirAccess.remove_absolute(ProjectSettings.globalize_path(STORE))


func test_startup_logs_in_loads_me_settles_and_saves_guest_id() -> void:
	fake.on("POST /idle/settle", [FakeTransport.ok(_settle_body(true, 50))])
	machine.start()
	await machine.poll()
	assert_array(fake.paths()).is_equal(["POST /auth/guest", "GET /me", "POST /idle/settle"])
	assert_int(machine.state).is_equal(SessionMachine.State.ONLINE)
	assert_int(settles).is_equal(1)
	assert_int(journals.size()).is_equal(1)
	assert_float(machine.next_action_at).is_equal(130.0)
	var saved: Dictionary = TokenStore.new(STORE).load_values()
	assert_str(Js.s(saved, "guestId")).is_equal("guest-1")
	assert_str(Js.s(saved, "refreshToken")).is_equal("R-refresh-token-1")


func test_settles_every_30_seconds_without_journal_when_online() -> void:
	fake.on("POST /idle/settle", [FakeTransport.ok(_settle_body(false, 50))])
	machine.start()
	await machine.poll()
	t = 129.0
	await machine.poll()
	assert_int(settles).is_equal(1)
	t = 130.0
	await machine.poll()
	assert_int(settles).is_equal(2)
	assert_int(journals.size()).is_equal(0)
	assert_array(fake.paths().slice(-1)).is_equal(["POST /idle/settle"])


func test_goes_offline_retries_every_10s_and_recovers() -> void:
	fake.on("POST /idle/settle", [FakeTransport.ok(_settle_body(false, 50))])
	machine.start()
	await machine.poll()
	# server stops
	fake.down = true
	t = 130.0
	await machine.poll()
	assert_int(machine.state).is_equal(SessionMachine.State.OFFLINE)
	assert_float(machine.next_action_at).is_equal(140.0)
	var calls_offline: int = fake.calls.size()
	t = 139.0
	await machine.poll()
	assert_int(fake.calls.size()).is_equal(calls_offline)
	t = 140.0
	await machine.poll()
	assert_int(machine.state).is_equal(SessionMachine.State.OFFLINE)
	assert_float(machine.next_action_at).is_equal(150.0)
	# server back: the reconnect reloads /me and settles the gap
	fake.down = false
	t = 150.0
	await machine.poll()
	assert_int(machine.state).is_equal(SessionMachine.State.ONLINE)
	assert_array(fake.paths().slice(-2)).is_equal(["GET /me", "POST /idle/settle"])
	assert_array(states).is_equal([
		SessionMachine.State.CONNECTING, SessionMachine.State.ONLINE,
		SessionMachine.State.OFFLINE, SessionMachine.State.ONLINE,
	])


func test_unreachable_at_startup_is_offline() -> void:
	fake.down = true
	machine.start()
	await machine.poll()
	assert_int(machine.state).is_equal(SessionMachine.State.OFFLINE)
	assert_float(machine.next_action_at).is_equal(110.0)


func test_settle_too_soon_stays_online_and_waits_retry_after() -> void:
	fake.on("POST /idle/settle", [FakeTransport.err(429, "SETTLE_TOO_SOON", PackedStringArray(["retry-after: 4"]))])
	machine.start()
	await machine.poll()
	assert_int(machine.state).is_equal(SessionMachine.State.ONLINE)
	assert_float(machine.next_action_at).is_equal(104.0)
	assert_int(settles).is_equal(0)


func test_stored_refresh_token_is_used_before_guest_login() -> void:
	TokenStore.new(STORE).save_values("guest-9", "R-stored-refresh-token")
	fake.on("POST /auth/refresh", [FakeTransport.ok({"accessToken": "B", "refreshToken": "R-rotated-refresh-tok"})])
	fake.on("POST /idle/settle", [FakeTransport.ok(_settle_body(false, 1))])
	machine.start()
	await machine.poll()
	assert_array(fake.paths()).is_equal(["POST /auth/refresh", "GET /me", "POST /idle/settle"])
	assert_str(Js.s(TokenStore.new(STORE).load_values(), "refreshToken")).is_equal("R-rotated-refresh-tok")


func test_rejected_refresh_falls_back_to_guest_login_with_saved_id() -> void:
	TokenStore.new(STORE).save_values("guest-9", "R-stale-refresh-token")
	fake.on("POST /auth/refresh", [FakeTransport.err(401, "UNAUTHORIZED")])
	fake.on("POST /idle/settle", [FakeTransport.ok(_settle_body(false, 1))])
	machine.start()
	await machine.poll()
	assert_array(fake.paths().slice(0, 2)).is_equal(["POST /auth/refresh", "POST /auth/guest"])
	assert_str(str(fake.calls[1]["body"])).contains("guest-9")
	assert_int(machine.state).is_equal(SessionMachine.State.ONLINE)


func test_mid_session_token_refresh_is_persisted() -> void:
	fake.on("POST /idle/settle", [
		FakeTransport.ok(_settle_body(false, 1)),
		FakeTransport.err(401, "TOKEN_EXPIRED"),
		FakeTransport.ok(_settle_body(false, 1)),
	])
	fake.on("POST /auth/refresh", [FakeTransport.ok({"accessToken": "C", "refreshToken": "R-mid-session-rotated"})])
	machine.start()
	await machine.poll()
	t = 130.0
	await machine.poll()
	assert_int(settles).is_equal(2)
	assert_str(Js.s(TokenStore.new(STORE).load_values(), "refreshToken")).is_equal("R-mid-session-rotated")


func test_rate_limited_waits_retry_after() -> void:
	fake.on("POST /idle/settle", [FakeTransport.err(429, "RATE_LIMITED", PackedStringArray(["retry-after: 25"]))])
	machine.start()
	await machine.poll()
	assert_float(machine.next_action_at).is_equal(125.0)


func test_invalidate_reloads_me_at_the_next_poll_without_waiting_for_the_settle() -> void:
	fake.on("POST /idle/settle", [FakeTransport.ok(_settle_body(false, 50))])
	var loaded: Array[int] = []
	machine.me_loaded.connect(func(me: Dictionary) -> void: loaded.append(Js.i(Js.dict(me, "player"), "gold")))
	machine.start()
	await machine.poll()
	fake.on("GET /me", [FakeTransport.ok({"player": {"level": 2, "gold": 99}, "party": []})])
	machine.invalidate_me()
	t += 1.0
	await machine.poll()
	assert_array(loaded).is_equal([10, 99])
	assert_bool(machine.me_stale).is_false()
	assert_array(fake.paths()).is_equal(["POST /auth/guest", "GET /me", "POST /idle/settle", "GET /me"])
	assert_float(machine.next_action_at).is_equal(130.0)


func test_demo_full_is_its_own_state_waits_retry_after_and_keeps_the_guest_id() -> void:
	fake.on("POST /auth/guest", [
		FakeTransport.err(503, "DEMO_FULL", PackedStringArray(["retry-after: 3600"])),
		FakeTransport.err(503, "DEMO_FULL"),
		FakeTransport.ok({"accessToken": "A", "refreshToken": "R-refresh-token-1"}),
	])
	fake.on("POST /idle/settle", [FakeTransport.ok(_settle_body(false, 50))])
	var codes: Array[String] = []
	machine.failed.connect(func(code: String, _m: String) -> void: codes.append(code))
	machine.start()
	await machine.poll()
	assert_int(machine.state).is_equal(SessionMachine.State.DEMO_FULL)
	assert_array(codes).is_equal(["DEMO_FULL"])
	assert_float(machine.next_action_at).is_equal(3700.0)
	# the id is generated and saved before the first attempt
	var first_body: String = fake.calls[0]["body"]
	var first: Dictionary = JSON.parse_string(first_body)
	var gid: String = Js.s(first, "guestId")
	assert_bool(gid.length() == 36).is_true()
	assert_str(Js.s(TokenStore.new(STORE).load_values(), "guestId")).is_equal(gid)
	# no Retry-After: the reconnect interval, never less
	t = 3700.0
	await machine.poll()
	assert_int(machine.state).is_equal(SessionMachine.State.DEMO_FULL)
	assert_float(machine.next_action_at).is_equal(3710.0)
	t = 3710.0
	await machine.poll()
	assert_int(machine.state).is_equal(SessionMachine.State.ONLINE)
	var guests: Array[String] = []
	for c: Dictionary in fake.calls:
		if c["path"] == "/auth/guest":
			var raw: String = c["body"]
			var body: Dictionary = JSON.parse_string(raw)
			guests.append(Js.s(body, "guestId"))
	assert_array(guests).is_equal([gid, gid, gid])
	assert_str(Js.s(TokenStore.new(STORE).load_values(), "guestId")).is_equal(gid)
	assert_array(states).is_equal([
		SessionMachine.State.CONNECTING, SessionMachine.State.DEMO_FULL, SessionMachine.State.ONLINE,
	])


func test_new_guest_ids_are_uuid_v4() -> void:
	var a: String = SessionMachine.new_guest_id()
	var re: RegEx = RegEx.create_from_string("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
	assert_object(re.search(a)).is_not_null()
	assert_str(SessionMachine.new_guest_id()).is_not_equal(a)
