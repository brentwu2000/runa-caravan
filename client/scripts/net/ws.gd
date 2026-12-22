extends Node
## Autoload `Ws`: WebSocket client (ARCHITECTURE 4 / 8). Server messages
## `{ "type": ..., "data": ... }` become the `message` signal; reconnects every 10 s.
## The server has no /v1/ws endpoint yet (M10), so env.cfg keeps ws_enabled=false and
## connect_with_token() is a no-op until then.

signal message(type: String, data: Variant)
signal connected
signal disconnected

const RECONNECT_SEC: float = 10.0

var _peer: WebSocketPeer = null
var _url: String = ""
var _token: String = ""
var _was_open: bool = false
var _retry_at: float = 0.0


func _ready() -> void:
	set_process(false)


func connect_with_token(token: String) -> void:
	if not Api.env.ws_enabled or Api.env.ws_url.is_empty():
		return
	_url = Api.env.ws_url
	_token = token
	_open()
	set_process(true)


func send_json(type: String, data: Variant) -> void:
	if _peer != null and _peer.get_ready_state() == WebSocketPeer.STATE_OPEN:
		_peer.send_text(JSON.stringify({"type": type, "data": data}))


func _open() -> void:
	_peer = WebSocketPeer.new()
	_peer.handshake_headers = PackedStringArray(["Authorization: Bearer %s" % _token])
	if _peer.connect_to_url(_url) != OK:
		_retry_at = Time.get_ticks_msec() / 1000.0 + RECONNECT_SEC


func _process(_delta: float) -> void:
	if _peer == null:
		return
	_peer.poll()
	var st: WebSocketPeer.State = _peer.get_ready_state()
	if st == WebSocketPeer.STATE_OPEN:
		if not _was_open:
			_was_open = true
			connected.emit()
		while _peer.get_available_packet_count() > 0:
			var parsed: Variant = Js.parse(_peer.get_packet().get_string_from_utf8())
			if parsed is Dictionary:
				var msg: Dictionary = parsed
				message.emit(Js.s(msg, "type"), msg.get("data", null))
	elif st == WebSocketPeer.STATE_CLOSED:
		if _was_open:
			_was_open = false
			disconnected.emit()
			_retry_at = Time.get_ticks_msec() / 1000.0 + RECONNECT_SEC
		if Time.get_ticks_msec() / 1000.0 >= _retry_at:
			_open()
