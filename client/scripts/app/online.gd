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
## - M11 guilds: GuildModel (GET /guilds/mine, writes, guild boss status / attack);
##   guild.update -> refetch what it names (GuildModel.refetch_for; "boss" also moves the
##   pool bar from its payload at once); the attack's script plays on the strip like an MVP
## - M12 marketplace: MarketModel (search, mine, quote, list / cancel / buy); market.sold
##   and market.expired become notices (`market_notice`: the strip toast and the panel) and
##   refetch GET /market/mine; state.invalidate market.* refetches it too

signal mvp_spawned(event: Dictionary)
## An attempt (manual or auto-go) whose script the strip should play.
signal play_attempt(attempt: Dictionary)
signal link_changed(up: bool)
## A guild boss attack (POST /boss/attack answer) whose script the strip should play.
signal play_guild_boss(attack: Dictionary)
## A marketplace notice (own listing sold / expired) for the strip toast and the panel.
signal market_notice(text: String)

## HTTP statuses of a quote the server refused because the goods cannot be listed (the
## POST /market/list refusals): the form shows the message and disables listing.
const QUOTE_REFUSAL_STATUS: Array[int] = [403, 404, 409]

var api: ApiClient
var ws: WsClient
var session: SessionMachine
var names: ClientData
var mvp: MvpModel
var chat: ChatModel = ChatModel.new()
var marquee: MarqueeQueue = MarqueeQueue.new()
var guild: GuildModel = GuildModel.new()
var market: MarketModel = MarketModel.new()
var notices: NoticeModel = NoticeModel.new()
var my_account_id: String = ""
## Auto-go results waiting for their script (eventId -> true).
var _auto_pending: Dictionary = {}
## Attempts already played (eventId -> true).
var _played: Dictionary = {}
var _clock_ms: Callable
## Guild refetches running / asked again while running (kind -> true).
var _inflight: Dictionary = {}
var _again: Dictionary = {}


func setup(client: ApiClient, ws_client: WsClient, machine: SessionMachine, client_data: ClientData, clock_ms: Callable = Callable()) -> void:
	api = client
	ws = ws_client
	session = machine
	names = client_data
	mvp = MvpModel.new(client_data)
	market.names = client_data
	notices.names = client_data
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
	ws.guild_update.connect(_on_guild_update)
	ws.market_sold.connect(_on_market_sold)
	ws.market_expired.connect(_on_market_expired)
	guild.changed.connect(func() -> void: chat.set_guild(guild.guild_id()))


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


## A /me answer: the account's chat mute in force (account.chatMute) seeds the chat page.
func on_me(me: Dictionary) -> void:
	chat.load_mute(Js.dict(me, "account").get("chatMute", null))


func set_account(account_id: String) -> void:
	my_account_id = account_id
	chat.my_account_id = account_id
	guild.my_account_id = account_id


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


func _on_invalidate(data: Dictionary) -> void:
	session.invalidate_me()
	# the weekly guild boss rewards arrived: the page's "last reward" line changes
	if Js.s(data, "reason").begins_with("guild") and guild.in_guild():
		schedule_guild("boss")
	# a sale / an expiry return changed gold or the bag: the own listings changed too
	if Js.s(data, "reason").begins_with("market"):
		schedule_guild("market")


func _on_hello(data: Dictionary) -> void:
	set_account(Js.s(data, "accountId"))
	# events may have spawned or ended (and the guild changed) while the socket was down
	schedule_guild("mine")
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


# ------------------------------------------------------------------ guilds (GDD 15.3)

## GET /guilds/mine: the own guild (or none) and the own applications.
func refresh_guild() -> ApiResponse:
	var r: ApiResponse = await api.request("GET", "/guilds/mine")
	if r.is_ok():
		guild.load_mine(r.body())
	return r


func load_guild_detail() -> ApiResponse:
	if not guild.in_guild():
		return await refresh_guild()
	var r: ApiResponse = await api.request("GET", "/guilds/%s" % guild.guild_id())
	if r.is_ok():
		guild.load_detail(r.body())
	elif r.error_code == "GUILD_NOT_FOUND" or r.error_code == "GUILD_NOT_MEMBER":
		await refresh_guild()
	return r


func search_guilds(query: String, page: int = 1) -> ApiResponse:
	var path: String = "/guilds?page=%d" % maxi(1, page)
	if not query.strip_edges().is_empty():
		path += "&q=%s" % query.strip_edges().uri_encode()
	var r: ApiResponse = await api.request("GET", path)
	if r.is_ok():
		guild.load_search(r.body())
	return r


func create_guild(guild_name: String) -> ApiResponse:
	return await _guild_write("POST", "/guilds", {"name": guild_name.strip_edges()})


## A write on guild `id`: "apply", "withdraw", "leave", "level-up" (no body), "approve",
## "reject", "kick", "promote", "demote", "transfer" ({accountId}), "donate", "tech".
func guild_action(id: String, action: String, body: Dictionary = {}) -> ApiResponse:
	return await _guild_write("POST", "/guilds/%s/%s" % [id, action], body)


func _guild_write(method: String, path: String, body: Dictionary) -> ApiResponse:
	var r: ApiResponse = await api.request(method, path, body)
	if r.is_ok():
		guild.apply_action(r.body())
		# an application (or its withdrawal, or leaving) is listed by /guilds/mine only
		if not guild.in_guild():
			await refresh_guild()
	elif r.error_code in ["GUILD_NOT_FOUND", "GUILD_NOT_MEMBER", "GUILD_ALREADY_MEMBER", "GUILD_APPLICATION_NOT_FOUND"]:
		await refresh_guild()
	return r


## GET /guilds/:id/boss (also syncs the server clock for the reset countdowns).
func refresh_guild_boss() -> ApiResponse:
	if not guild.in_guild():
		return null
	var sent_at: int = local_ms()
	var r: ApiResponse = await api.request("GET", "/guilds/%s/boss" % guild.guild_id())
	if r.is_ok():
		if not ws.clock.synced:
			ws.clock.sync(Js.i(r.body(), "serverTime"), local_ms(), local_ms() - sent_at)
		guild.load_boss(r.body())
	elif r.error_code == "GUILD_NOT_MEMBER" or r.error_code == "GUILD_NOT_FOUND":
		await refresh_guild()
	return r


func guild_boss_board() -> ApiResponse:
	var r: ApiResponse = await api.request("GET", "/leaderboards/guildboss")
	if r.is_ok():
		guild.load_board(r.body())
	return r


## POST /guilds/:id/boss/attack: the server simulates the fight; its script plays on the
## strip, the pool and attempts come from the answer, then the status is refetched.
func attack_guild_boss() -> ApiResponse:
	var r: ApiResponse = await api.request("POST", "/guilds/%s/boss/attack" % guild.guild_id(), {})
	if r.is_ok():
		guild.apply_attack(r.body())
		play_guild_boss.emit(r.body())
		schedule_guild("boss")
	elif r.error_code == "GUILD_BOSS_NO_ATTEMPTS" or r.error_code == "GUILD_BOSS_WEEK_CLOSED":
		schedule_guild("boss")
	elif r.error_code == "GUILD_NOT_MEMBER" or r.error_code == "GUILD_NOT_FOUND":
		await refresh_guild()
	return r


func _on_guild_update(data: Dictionary) -> void:
	if Js.s(data, "reason") == "boss":
		guild.apply_boss_update(data)
	for kind: String in GuildModel.refetch_for(data, my_account_id, guild.guild_id()):
		schedule_guild(kind)


## Runs one refetch ("mine", "guild", "boss", "market" = GET /market/mine); a burst of
## updates costs at most one more request per kind after the running one.
func schedule_guild(kind: String) -> void:
	if _inflight.has(kind):
		_again[kind] = true
		return
	_inflight[kind] = true
	match kind:
		"mine":
			await refresh_guild()
		"guild":
			await load_guild_detail()
		"boss":
			await refresh_guild_boss()
		"market":
			await refresh_market_mine()
	_inflight.erase(kind)
	if _again.has(kind):
		_again.erase(kind)
		schedule_guild(kind)


# ------------------------------------------------------------------ marketplace (GDD 15.4)

## One search page with the page's filters (MarketModel.search_path). Its serverTime
## syncs the listing countdowns while the WS clock has not synced.
func market_search(filters: Dictionary, page: int = 1) -> ApiResponse:
	var sent_at: int = local_ms()
	var r: ApiResponse = await api.request("GET", MarketModel.search_path(filters, page))
	if r.is_ok():
		_sync_clock(r.body(), sent_at)
		market.load_search(r.body(), filters)
	return r


## GET /market/mine: own listings, today's purchases, listing conditions (serverTime as
## for the search).
func refresh_market_mine() -> ApiResponse:
	var sent_at: int = local_ms()
	var r: ApiResponse = await api.request("GET", "/market/mine")
	if r.is_ok():
		_sync_clock(r.body(), sent_at)
		market.load_mine(r.body())
	return r


func _sync_clock(body: Dictionary, sent_at: int) -> void:
	if not ws.clock.synced:
		ws.clock.sync(Js.i(body, "serverTime"), local_ms(), local_ms() - sent_at)


## GET /market/quote: the allowed price range of an item (by id) or `quantity` of a
## material / rune, after the server's listing checks; with `price` > 0 also the server's
## fee and net for that price.
func market_quote(kind: String, id: String, quantity: int, price: int = 0) -> ApiResponse:
	var r: ApiResponse = await api.request("GET", MarketModel.quote_path(kind, id, quantity, price))
	var key: String = MarketModel.quote_key_of(kind, id, quantity)
	if r.is_ok():
		market.load_quote(r.body(), key)
	elif not r.error_code.is_empty() and QUOTE_REFUSAL_STATUS.has(r.status):
		market.load_quote_refusal(r.error_code, key)
	return r


func market_list(kind: String, id: String, quantity: int, price: int) -> ApiResponse:
	var r: ApiResponse = await api.request("POST", "/market/list", MarketModel.list_body(kind, id, quantity, price))
	if r.is_ok():
		market.apply_write(r.body())
		market.clear_quote()
		schedule_guild("market")
	return r


## Cancels an active listing, or claims an expired one held while the bag was full.
func market_cancel(listing_id: String) -> ApiResponse:
	var r: ApiResponse = await api.request("POST", "/market/cancel", {"listingId": listing_id})
	if r.is_ok():
		market.apply_write(r.body())
	if r.is_ok() or r.error_code in ["MARKET_LISTING_NOT_FOUND", "MARKET_LISTING_UNAVAILABLE"]:
		schedule_guild("market")
	return r


func market_buy(listing_id: String) -> ApiResponse:
	var r: ApiResponse = await api.request("POST", "/market/buy", {"listingId": listing_id})
	if r.is_ok():
		market.apply_write(r.body())
	elif r.error_code in ["MARKET_LISTING_NOT_FOUND", "MARKET_LISTING_UNAVAILABLE"]:
		market.mark_gone(listing_id)
	elif r.error_code == "MARKET_DAILY_LIMIT":
		market.mark_buy_limit()
		schedule_guild("market")
	return r


func _on_market_sold(data: Dictionary) -> void:
	var t: String = market.on_sold(data)
	if notices.note_live("market_sold", data):
		market_notice.emit(t)
	schedule_guild("market")


func _on_market_expired(data: Dictionary) -> void:
	var t: String = market.on_expired(data)
	if notices.note_live("market_expired", data):
		market_notice.emit(t)
	schedule_guild("market")


# ------------------------------------------------------------------ notices

## A /me answer's `notices`: the texts to show now (oldest first; each notice once, live
## WS duplicates skipped); every listed id is acknowledged (POST /notices/ack) meanwhile.
func take_notices(me: Dictionary) -> Array[String]:
	var r: Dictionary = notices.take(Js.arr(me, "notices"))
	var ids: Array[String] = Js.strings(Js.arr(r, "ack"))
	if not ids.is_empty():
		ack_notices(ids)
	var texts: Array[String] = Js.strings(Js.arr(r, "texts"))
	return texts


## POST /notices/ack (an Idempotency-Key like every write); a failure is retried with the
## next /me, which lists the ids again (they are not shown twice).
func ack_notices(ids: Array[String]) -> ApiResponse:
	var r: ApiResponse = await api.request("POST", "/notices/ack", {"ids": ids})
	if r.is_ok():
		notices.acked(ids)
	return r
