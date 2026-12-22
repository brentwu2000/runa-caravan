class_name Online
extends Node
## The online features of M10 in one place (GDD 6.5, 15.2, 15.5): wires WS messages to the
## MVP / chat / marquee models and runs their REST calls. Owned by the main scene; the
## management panel's MVP, leaderboard and chat pages use it.
##
## - mvp.spawn -> spawn flash + GET /mvp/current (canChallenge, next spawns)
## - challenge(): POST /mvp/challenge; the response's script plays on the strip and /me is
##   reloaded (gold, bag, cards come from the server)
## - mvp.result (auto-go, own) -> GET /mvp/current, then play myAttempt.script
## - state.invalidate -> SessionMachine reloads /me
## - chat.* -> ChatModel; system channel messages -> the strip marquee

signal mvp_spawned(event: Dictionary)
## An attempt (manual or auto-go) whose script the strip should play.
signal play_attempt(attempt: Dictionary)
signal link_changed(up: bool)

var api: ApiClient
var ws: WsClient
var session: SessionMachine
var names: ClientData
var mvp: MvpModel
var chat: ChatModel = ChatModel.new()
var marquee: MarqueeQueue = MarqueeQueue.new()
var my_account_id: String = ""
## Auto-go results waiting for their script (eventId -> true).
var _auto_pending: Dictionary = {}
## Attempts already played (eventId -> true).
var _played: Dictionary = {}
var _clock_ms: Callable


func setup(client: ApiClient, ws_client: WsClient, machine: SessionMachine, client_data: ClientData, clock_ms: Callable = Callable()) -> void:
	api = client
	ws = ws_client
	session = machine
	names = client_data
	mvp = MvpModel.new(client_data)
	_clock_ms = clock_ms
	ws.hello.connect(_on_hello)
	ws.link_changed.connect(func(up: bool) -> void: link_changed.emit(up))
	ws.mvp_spawn.connect(_on_spawn)
	ws.mvp_first_kill.connect(func(d: Dictionary) -> void: mvp.on_first_kill(d))
	ws.mvp_end.connect(func(d: Dictionary) -> void: mvp.on_end(d))
	ws.mvp_result.connect(_on_result)
	ws.state_invalidate.connect(_on_invalidate)
	ws.chat_message.connect(_on_chat)
	ws.chat_ack.connect(func(d: Dictionary) -> void: chat.on_ack(d))
	ws.chat_muted.connect(func(d: Dictionary) -> void: chat.on_muted(d))
	ws.error_received.connect(_on_ws_error)


func _process(_delta: float) -> void:
	if not chat.pending.is_empty():
		chat.expire_pending(local_ms())


func local_ms() -> int:
	if _clock_ms.is_valid():
		var t: int = _clock_ms.call()
		return t
	return Time.get_ticks_msec()


func server_ms() -> int:
	return ws.clock.now_ms(local_ms())


func ws_up() -> bool:
	return ws.is_up()


func set_account(account_id: String) -> void:
	my_account_id = account_id
	chat.my_account_id = account_id


# ------------------------------------------------------------------ MVP

func refresh_mvp() -> ApiResponse:
	var sent_at: int = local_ms()
	var r: ApiResponse = await api.request("GET", "/mvp/current")
	if not r.is_ok():
		return r
	var body: Dictionary = r.body()
	if not ws.clock.synced:
		ws.clock.sync(Js.i(body, "serverTime"), local_ms(), local_ms() - sent_at)
	mvp.load_current(body)
	for e: Dictionary in Js.dicts(Js.arr(body, "events")):
		var id: String = Js.s(e, "eventId")
		var attempt: Dictionary = Js.dict(e, "myAttempt")
		if _auto_pending.has(id) and not attempt.is_empty():
			_auto_pending.erase(id)
			_play(attempt)
	return r


func challenge(event_id: String) -> ApiResponse:
	var r: ApiResponse = await api.request("POST", "/mvp/challenge", {"eventId": event_id})
	if r.is_ok():
		var attempt: Dictionary = r.body()
		mvp.apply_attempt(attempt)
		_play(attempt)
		session.invalidate_me()
	elif r.error_code == "MVP_ALREADY_CHALLENGED" or r.error_code == "MVP_NOT_ACTIVE" \
			or r.error_code == "MVP_EVENT_NOT_FOUND" or r.error_code == "MAP_LOCKED":
		mvp.mark_unavailable(event_id)
		await refresh_mvp()
	return r


func _play(attempt: Dictionary) -> void:
	var id: String = Js.s(attempt, "eventId")
	if _played.has(id):
		return
	_played[id] = true
	play_attempt.emit(attempt)


func _on_spawn(data: Dictionary) -> void:
	mvp.on_spawn(data)
	mvp_spawned.emit(data)
	await refresh_mvp()


func _on_result(data: Dictionary) -> void:
	_auto_pending[Js.s(data, "eventId")] = true
	await refresh_mvp()


func _on_invalidate(_data: Dictionary) -> void:
	session.invalidate_me()


func _on_hello(data: Dictionary) -> void:
	set_account(Js.s(data, "accountId"))
	# events may have spawned or ended while the socket was down
	await refresh_mvp()


# ------------------------------------------------------------------ chat

func _on_chat(msg: Dictionary) -> void:
	if chat.add_message(msg) and Js.s(msg, "channel") == "system":
		marquee.push(Js.s(msg, "id"), Js.s(msg, "text"))


func _on_ws_error(data: Dictionary) -> void:
	if not chat.on_error(data, local_ms()):
		print("ws error: %s %s" % [Js.s(data, "code"), Js.s(data, "message")])


## Sends over WS; returns "" or the error code that stopped it on this side.
func send_chat(channel: String, text: String) -> String:
	var block: String = chat.send_block(channel, text, local_ms(), server_ms())
	if not block.is_empty():
		chat.cancel_send("", block)
		return block
	var cid: String = chat.begin_send(channel, text, local_ms())
	if not ws.send("chat.send", {"channel": channel, "text": text.strip_edges(), "clientId": cid}):
		chat.cancel_send(cid, "CHAT_OFFLINE")
		return "CHAT_OFFLINE"
	return ""


func load_history(channel: String) -> ApiResponse:
	var r: ApiResponse = await api.request("GET", "/chat/history?channel=%s" % channel)
	if r.is_ok():
		chat.load_history(channel, Js.arr(r.body(), "messages"))
	return r


func report(message_id: String) -> ApiResponse:
	return await api.request("POST", "/chat/report", {"messageId": message_id})


# ------------------------------------------------------------------ leaderboards

func boards() -> ApiResponse:
	return await api.request("GET", "/leaderboards")


func leaderboard(board: String, week: String) -> ApiResponse:
	return await api.request("GET", LeaderboardView.path(board, week))
