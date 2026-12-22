class_name WsClient
extends RefCounted
## WebSocket protocol client (ARCHITECTURE 4), independent of the scene tree so tests can
## drive it with a fake socket and a fake clock. Call poll() every frame.
##
## - Connects to `<ws_url>?access_token=<JWT>` (also sent as `Authorization: Bearer`),
##   asking `token_provider` for the CURRENT access token on every attempt, so a reconnect
##   uses the token the REST client last refreshed. An expired token does not drop an open
##   socket; a rejected handshake (401) just closes and the next attempt has a fresh one.
## - Reconnects with backoff (BACKOFF_SEC, then every 10 s like the REST loop).
## - Heartbeat: the server's ping frames are answered by WebSocketPeer; on top of that the
##   client sends an app-level `ping` every `heartbeatSec` (from hello) and drops the socket
##   when nothing at all arrived for two beats (a half-open TCP connection).
## - Every `{type, data}` message becomes a typed signal; serverTime stamps sync `clock`.

enum Link { IDLE, CONNECTING, OPEN, WAITING }

signal link_changed(up: bool)
signal hello(data: Dictionary)
signal pong(data: Dictionary)
signal mvp_spawn(data: Dictionary)
signal mvp_first_kill(data: Dictionary)
signal mvp_end(data: Dictionary)
signal mvp_result(data: Dictionary)
signal state_invalidate(data: Dictionary)
signal chat_message(data: Dictionary)
signal chat_ack(data: Dictionary)
signal chat_muted(data: Dictionary)
## `guild.update {guildId, reason, accountId, by, boss?}` (members and the affected account).
signal guild_update(data: Dictionary)
## M12 marketplace (seller only): own listing sold / expired.
signal market_sold(data: Dictionary)
signal market_expired(data: Dictionary)
signal error_received(data: Dictionary)
## A type this client does not know (market.sold, server.notice before their milestones).
signal other(type: String, data: Variant)

const BACKOFF_SEC: Array[int] = [1, 2, 5, 10]
const CONNECT_TIMEOUT_SEC: int = 10
const DEFAULT_HEARTBEAT_SEC: int = 30

var url: String = ""
var link: Link = Link.IDLE
var clock: ServerClock = ServerClock.new()
var heartbeat_sec: int = DEFAULT_HEARTBEAT_SEC
var account_id: String = ""
## Attempts since the last hello (selects the backoff step).
var failures: int = 0
## Connection attempts made (tests read it).
var attempts: int = 0
var last_url: String = ""

var _socket: WsSocket = null
var _socket_factory: Callable
var _token_provider: Callable
var _clock_ms: Callable
var _next_attempt_ms: int = 0
var _opened_at_ms: int = 0
var _last_rx_ms: int = 0
var _next_ping_ms: int = 0
var _ping_sent_ms: int = 0
var _up: bool = false


## `socket_factory` returns a new WsSocket; `token_provider` the current access token
## ("" = not logged in yet); `clock_ms` monotonic milliseconds.
func _init(ws_url: String, socket_factory: Callable, token_provider: Callable, clock_ms: Callable) -> void:
	url = ws_url
	_socket_factory = socket_factory
	_token_provider = token_provider
	_clock_ms = clock_ms


func now() -> int:
	var t: int = _clock_ms.call()
	return t


func is_up() -> bool:
	return _up


## Starts connecting (no-op when already running).
func start() -> void:
	if link != Link.IDLE:
		return
	link = Link.WAITING
	_next_attempt_ms = now()


func stop() -> void:
	if _socket != null:
		_socket.close()
	_socket = null
	link = Link.IDLE
	_set_up(false)


## Sends `{type, data}`; false when the socket is not open.
func send(type: String, data: Variant) -> bool:
	if _socket == null or link != Link.OPEN or _socket.state() != WsSocket.State.OPEN:
		return false
	return _socket.send_text(JSON.stringify({"type": type, "data": data})) == OK


func poll() -> void:
	var t: int = now()
	match link:
		Link.WAITING:
			if t >= _next_attempt_ms:
				_open(t)
		Link.CONNECTING, Link.OPEN:
			_socket.poll()
			var st: WsSocket.State = _socket.state()
			if st == WsSocket.State.OPEN:
				if link == Link.CONNECTING:
					link = Link.OPEN
					_last_rx_ms = t
					_next_ping_ms = t + heartbeat_sec * 1000
				for text: String in _socket.receive():
					_last_rx_ms = t
					handle_text(text)
				_heartbeat(t)
			elif st == WsSocket.State.CLOSED:
				_drop(t)
			elif link == Link.CONNECTING and t - _opened_at_ms > CONNECT_TIMEOUT_SEC * 1000:
				_drop(t)


## Parses one server frame and emits its signal. Returns the message type ("" = invalid).
func handle_text(text: String) -> String:
	var parsed: Variant = Js.parse(text)
	if not parsed is Dictionary:
		return ""
	var msg: Dictionary = parsed
	var type: String = Js.s(msg, "type")
	var raw: Variant = msg.get("data", null)
	var data: Dictionary = {}
	if raw is Dictionary:
		data = raw
	var t: int = now()
	match type:
		"hello":
			account_id = Js.s(data, "accountId")
			heartbeat_sec = maxi(5, Js.i(data, "heartbeatSec", DEFAULT_HEARTBEAT_SEC))
			clock.sync(Js.i(data, "serverTime"), t)
			failures = 0
			_next_ping_ms = t + heartbeat_sec * 1000
			_set_up(true)
			hello.emit(data)
		"pong":
			var rtt: int = t - _ping_sent_ms if _ping_sent_ms > 0 else 0
			_ping_sent_ms = 0
			clock.sync(Js.i(data, "serverTime"), t, rtt)
			pong.emit(data)
		"mvp.spawn":
			clock.sync(Js.i(data, "serverTime"), t)
			mvp_spawn.emit(data)
		"mvp.firstKill":
			mvp_first_kill.emit(data)
		"mvp.end":
			mvp_end.emit(data)
		"mvp.result":
			mvp_result.emit(data)
		"state.invalidate":
			state_invalidate.emit(data)
		"chat.message":
			chat_message.emit(data)
		"chat.ack":
			chat_ack.emit(data)
		"chat.muted":
			chat_muted.emit(data)
		"guild.update":
			guild_update.emit(data)
		"market.sold":
			market_sold.emit(data)
		"market.expired":
			market_expired.emit(data)
		"error":
			error_received.emit(data)
		"":
			return ""
		_:
			other.emit(type, raw)
	return type


## The backoff delay (seconds) before attempt number `failure_count` + 1.
static func backoff_sec(failure_count: int) -> int:
	return BACKOFF_SEC[clampi(failure_count - 1, 0, BACKOFF_SEC.size() - 1)]


func _open(t: int) -> void:
	var token: String = _token_provider.call()
	if token.is_empty():
		# not logged in yet: look again shortly
		_next_attempt_ms = t + 1000
		return
	attempts += 1
	_socket = _socket_factory.call()
	last_url = "%s?access_token=%s" % [url, token.uri_encode()]
	var headers: PackedStringArray = PackedStringArray(["Authorization: Bearer %s" % token])
	_opened_at_ms = t
	if _socket.open(last_url, headers) != OK:
		_drop(t)
		return
	link = Link.CONNECTING


func _heartbeat(t: int) -> void:
	if not _up:
		return
	if t - _last_rx_ms > heartbeat_sec * 2000:
		_socket.close()
		_drop(t)
		return
	if t >= _next_ping_ms:
		_next_ping_ms = t + heartbeat_sec * 1000
		if _ping_sent_ms == 0:
			_ping_sent_ms = t
		send("ping", {})


func _drop(t: int) -> void:
	_socket = null
	failures += 1
	_ping_sent_ms = 0
	link = Link.WAITING
	_next_attempt_ms = t + backoff_sec(failures) * 1000
	_set_up(false)


func _set_up(up: bool) -> void:
	if up == _up:
		return
	_up = up
	link_changed.emit(up)
