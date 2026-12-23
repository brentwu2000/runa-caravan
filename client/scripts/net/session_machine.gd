class_name SessionMachine
extends RefCounted
## Login and idle-settlement loop (ARCHITECTURE 8, GDD 11.2 / 12), independent of the
## scene tree so tests can drive it with a fake transport and a fake clock.
##
## CONNECTING: log in (refresh token, else guest) -> GET /me -> POST /idle/settle.
## ONLINE:     POST /idle/settle every 30 s.
## OFFLINE:    the server is unreachable; retry the CONNECTING sequence every 10 s.
## DEMO_FULL:  the public demo has no room for a new guest (503 DEMO_FULL); retry after
##             Retry-After (at least 10 s) with the same guest id.
## Nothing here changes a displayed number on its own: every value comes from a response.

enum State { STOPPED, CONNECTING, ONLINE, OFFLINE, DEMO_FULL }

signal state_changed(state: State)
signal me_loaded(me: Dictionary)
## The full SettleResponse body.
signal settled(response: Dictionary)
## An offline settlement ("旅團日誌"): the response summary.
signal journal(summary: Dictionary)
signal failed(code: String, message: String)

const SETTLE_INTERVAL_SEC: float = 30.0
const RECONNECT_INTERVAL_SEC: float = 10.0
## Used when SETTLE_TOO_SOON comes without Retry-After.
const TOO_SOON_RETRY_SEC: float = 10.0

var api: ApiClient
var store: TokenStore
var state: State = State.STOPPED
var me: Dictionary = {}
var guest_id: String = ""
## Time of the next settle (ONLINE) or connection attempt (CONNECTING / OFFLINE).
var next_action_at: float = 0.0
var busy: bool = false
## Set by invalidate_me() (WS state.invalidate): GET /me again at the next poll.
var me_stale: bool = false
var _clock: Callable


## `clock` returns monotonic seconds.
func _init(client: ApiClient, token_store: TokenStore, clock: Callable) -> void:
	api = client
	store = token_store
	_clock = clock
	# a refresh inside api.request() rotates the refresh token: persist it at once,
	# or the next start would reuse a revoked token (server treats that as theft)
	api.tokens_changed.connect(_save)


func now() -> float:
	var t: float = _clock.call()
	return t


func start() -> void:
	var saved: Dictionary = store.load_values()
	guest_id = Js.s(saved, "guestId")
	if api.refresh_token.is_empty():
		api.refresh_token = Js.s(saved, "refreshToken")
	_set_state(State.CONNECTING)
	next_action_at = now()


func stop() -> void:
	_set_state(State.STOPPED)


## The server says its state changed outside this client's requests (WS
## `state.invalidate`, e.g. an auto-go MVP fight): reload GET /me at the next poll.
func invalidate_me() -> void:
	me_stale = true


## Call every frame (or from a timer); runs at most one step at a time.
func poll() -> void:
	if busy or state == State.STOPPED:
		return
	if state == State.ONLINE and me_stale:
		busy = true
		await _reload_me()
		busy = false
		return
	if now() < next_action_at:
		return
	busy = true
	if state == State.ONLINE:
		await _settle()
	else:
		await _connect()
	busy = false


func _connect() -> void:
	if not api.has_session():
		var ok: bool = await _login()
		if not ok:
			return
	var r: ApiResponse = await api.request("GET", "/me")
	if not r.is_ok():
		_fail(r)
		return
	me = r.body()
	me_stale = false
	me_loaded.emit(me)
	await _settle()


func _reload_me() -> void:
	me_stale = false
	var r: ApiResponse = await api.request("GET", "/me")
	if r.is_ok():
		me = r.body()
		me_loaded.emit(me)
		return
	_fail(r)


func _login() -> bool:
	if not api.refresh_token.is_empty():
		var rr: ApiResponse = await api.refresh()
		if rr.is_ok():
			_save()
			return true
		if rr.is_unreachable():
			_fail(rr)
			return false
	if guest_id.is_empty():
		# fixed before the first attempt and kept across retries (DEMO_FULL), so the
		# account the server eventually creates is the one this install remembers
		guest_id = new_guest_id()
		_save()
	var r: ApiResponse = await api.login_guest(guest_id)
	if not r.is_ok():
		_fail(r)
		return false
	guest_id = Js.s(r.body(), "guestId", guest_id)
	_save()
	return true


func _settle() -> void:
	var r: ApiResponse = await api.request("POST", "/idle/settle", {})
	if r.is_ok():
		var body: Dictionary = r.body()
		_set_state(State.ONLINE)
		next_action_at = now() + SETTLE_INTERVAL_SEC
		settled.emit(body)
		var summary: Dictionary = Js.dict(body, "summary")
		if Js.b(summary, "offline"):
			journal.emit(summary)
		return
	if r.error_code == "SETTLE_TOO_SOON":
		# connected, just early (e.g. a restart right after the last settle)
		_set_state(State.ONLINE)
		var wait: float = float(r.retry_after_sec) if r.retry_after_sec > 0 else TOO_SOON_RETRY_SEC
		next_action_at = now() + wait
		return
	_fail(r)


## Random UUID v4 for a new guest login id (an identifier, not a game result).
static func new_guest_id() -> String:
	var b: PackedByteArray = Crypto.new().generate_random_bytes(16)
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	var h: String = b.hex_encode()
	return "%s-%s-%s-%s-%s" % [h.substr(0, 8), h.substr(8, 4), h.substr(12, 4), h.substr(16, 4), h.substr(20, 12)]


func _fail(r: ApiResponse) -> void:
	failed.emit(r.error_code, r.error_message)
	if r.error_code == "DEMO_FULL":
		# reachable but full: not "offline"; wait as told, never faster than a reconnect
		next_action_at = now() + maxf(float(r.retry_after_sec), RECONNECT_INTERVAL_SEC)
		_set_state(State.DEMO_FULL)
		return
	next_action_at = now() + RECONNECT_INTERVAL_SEC
	if r.status == 429 and r.retry_after_sec > 0:
		next_action_at = now() + maxf(float(r.retry_after_sec), RECONNECT_INTERVAL_SEC)
	if r.is_unreachable():
		_set_state(State.OFFLINE)
		return
	if r.status == 401:
		# token unusable and refresh failed: log in again on the next attempt
		api.clear_tokens()
		_save()
		_set_state(State.CONNECTING)
	elif state != State.ONLINE:
		_set_state(State.CONNECTING)


func _save() -> void:
	store.save_values(guest_id, api.refresh_token)


func _set_state(s: State) -> void:
	if s == state:
		return
	state = s
	state_changed.emit(s)
