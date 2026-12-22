class_name FakeWsSocket
extends WsSocket
## Test double for WsSocket: tests set `next_state`, queue incoming frames with push() and
## read what the client sent from `sent`.

var url: String = ""
var headers: PackedStringArray = PackedStringArray()
var next_state: WsSocket.State = WsSocket.State.CONNECTING
var inbox: Array[String] = []
var sent: Array[String] = []
var closed: bool = false
var open_result: Error = OK


func open(u: String, h: PackedStringArray) -> Error:
	url = u
	headers = h
	return open_result


func state() -> WsSocket.State:
	return next_state


func receive() -> Array[String]:
	var out: Array[String] = []
	out.assign(inbox)
	inbox.clear()
	return out


func send_text(text: String) -> Error:
	sent.append(text)
	return OK


func close() -> void:
	closed = true
	next_state = WsSocket.State.CLOSED


func push(type: String, data: Variant) -> void:
	inbox.append(JSON.stringify({"type": type, "data": data}))


## Types of the messages sent, in order.
func sent_types() -> Array[String]:
	var out: Array[String] = []
	for t: String in sent:
		var p: Variant = Js.parse(t)
		if p is Dictionary:
			var d: Dictionary = p
			out.append(Js.s(d, "type"))
	return out
