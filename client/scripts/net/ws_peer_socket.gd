class_name WsPeerSocket
extends WsSocket
## WsSocket over WebSocketPeer. Protocol ping frames from the server are answered by
## WebSocketPeer itself (pong frames), so nothing here handles them.

var _peer: WebSocketPeer = null


func open(url: String, headers: PackedStringArray) -> Error:
	_peer = WebSocketPeer.new()
	_peer.handshake_headers = headers
	# the server's frames are small JSON; keep the default buffers
	return _peer.connect_to_url(url)


func poll() -> void:
	if _peer != null:
		_peer.poll()


func state() -> WsSocket.State:
	if _peer == null:
		return WsSocket.State.CLOSED
	match _peer.get_ready_state():
		WebSocketPeer.STATE_CONNECTING:
			return WsSocket.State.CONNECTING
		WebSocketPeer.STATE_OPEN:
			return WsSocket.State.OPEN
		WebSocketPeer.STATE_CLOSING:
			return WsSocket.State.CLOSING
	return WsSocket.State.CLOSED


func receive() -> Array[String]:
	var out: Array[String] = []
	if _peer == null:
		return out
	while _peer.get_available_packet_count() > 0:
		out.append(_peer.get_packet().get_string_from_utf8())
	return out


func send_text(text: String) -> Error:
	if _peer == null or _peer.get_ready_state() != WebSocketPeer.STATE_OPEN:
		return ERR_UNAVAILABLE
	return _peer.send_text(text)


func close() -> void:
	if _peer != null:
		_peer.close()
