class_name WsSocket
extends RefCounted
## One WebSocket connection as WsClient needs it. WsPeerSocket wraps Godot's
## WebSocketPeer; tests substitute a fake (tests/support/fake_ws_socket.gd).

enum State { CONNECTING, OPEN, CLOSING, CLOSED }


func open(_url: String, _headers: PackedStringArray) -> Error:
	return ERR_UNAVAILABLE


func poll() -> void:
	pass


func state() -> State:
	return State.CLOSED


## Text frames received since the last call.
func receive() -> Array[String]:
	return []


func send_text(_text: String) -> Error:
	return ERR_UNAVAILABLE


func close() -> void:
	pass
