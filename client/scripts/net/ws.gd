extends Node
## Autoload `Ws`: the shared WsClient over WebSocketPeer (ARCHITECTURE 4 / 8). Idle until
## start() — the main scene calls it once the session is online — so tests and tools that
## load autoloads never touch the network. Connect to `client`'s signals for messages.

var client: WsClient


func _ready() -> void:
	client = WsClient.new(Api.env.ws_url, _new_socket, _token, _clock_ms)
	set_process(false)


func enabled() -> bool:
	return Api.env.ws_enabled and not Api.env.ws_url.is_empty()


func start() -> void:
	if not enabled():
		return
	client.start()
	set_process(true)


func stop() -> void:
	client.stop()
	set_process(false)


func send(type: String, data: Variant) -> bool:
	return client.send(type, data)


func server_now_ms() -> int:
	return client.clock.now_ms(Time.get_ticks_msec())


func _process(_delta: float) -> void:
	client.poll()


func _new_socket() -> WsSocket:
	return WsPeerSocket.new()


func _token() -> String:
	return Api.client.access_token


func _clock_ms() -> int:
	return Time.get_ticks_msec()
