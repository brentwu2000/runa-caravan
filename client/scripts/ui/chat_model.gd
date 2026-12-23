class_name ChatModel
extends RefCounted
## Chat display cache (GDD 15.5): the last 200 messages per channel, own messages waiting
## for their `chat.ack`, the send cooldown from an error's retryAfterSec and the mute end
## from `chat.muted`. Sending goes over WS `chat.send` with a clientId the server echoes in
## chat.ack / error. Every rule (length, rate, level, filter, mute) is the server's; the
## checks here only spare a request that would certainly be refused.

signal changed

const CHANNELS: Array[String] = ["world", "guild", "system"]
const MAX_MESSAGES: int = 200
const MAX_LENGTH: int = 200
## A send without ack or error after this long is shown as failed.
const ACK_TIMEOUT_MS: int = 10000
## Message ids remembered for de-duplication (oldest forgotten first).
const MAX_SEEN: int = 500

var my_account_id: String = ""
## The guild channel is open (the caller is in a guild; set from GuildModel).
var in_guild: bool = false
## Guild whose messages the guild channel holds ("" = none).
var guild_id: String = ""
## channel -> Array[Dictionary] (ChatMessageDto), oldest first.
var messages: Dictionary = {"world": [], "guild": [], "system": []}
## clientId -> {"channel", "text", "at" (local ms)}, in send order.
var pending: Dictionary = {}
## Local monotonic ms until which sending waits (retryAfterSec of a RATE_LIMITED error).
var cooldown_until_ms: int = 0
## Server epoch ms of the mute end (0 = not muted as far as the client knows).
var muted_until_ms: int = 0
## Why the mute (chat.muted `reason` / `source` when the server sends one: "auto" /
## "reports" = several players reported, "admin" = a moderator); "" = not said.
var mute_reason: String = ""
## The server's "permanent" mute end (9999-12-31).
const PERMANENT_UNTIL_MS: int = 253402214400000
## The server refused a send with CHAT_MUTED but said no end (e.g. an admin mute before its
## chat.muted push): muted until a chat.muted / chat.ack says otherwise.
var muted_open_ended: bool = false
## Localized text of the last send failure ("" after a successful send).
var last_error: String = ""
var last_error_code: String = ""

var _seq: int = 0
var _seen: Dictionary = {}
var _seen_order: Array[String] = []


## Replaces a channel with GET /chat/history (oldest first); later live messages append.
func load_history(channel: String, list: Array) -> void:
	var out: Array[Dictionary] = []
	for m: Dictionary in Js.dicts(list):
		out.append(m)
		_remember(Js.s(m, "id"))
	# live messages that arrived after the history request was answered stay
	for m: Dictionary in channel_messages(channel):
		if not _contains(out, Js.s(m, "id")):
			out.append(m)
	_trim(out)
	messages[channel] = out
	changed.emit()


## Membership changed (joined, left, kicked, another guild): the guild channel starts
## empty for the new guild (its history is loaded again when shown).
func set_guild(id: String) -> void:
	in_guild = not id.is_empty()
	if id == guild_id:
		return
	guild_id = id
	messages["guild"] = []
	changed.emit()


## A live `chat.message`. Returns false for a duplicate (history and live overlap).
func add_message(msg: Dictionary) -> bool:
	var id: String = Js.s(msg, "id")
	var channel: String = Js.s(msg, "channel", "world")
	if id.is_empty() or _seen.has(id):
		return false
	_remember(id)
	var list: Array[Dictionary] = channel_messages(channel)
	list.append(msg)
	_trim(list)
	messages[channel] = list
	# own message broadcast before its ack: it replaces the oldest pending one of the channel
	if not my_account_id.is_empty() and Js.s(msg, "senderId") == my_account_id:
		for cid: String in pending.keys():
			if Js.s(Js.dict(pending, cid), "channel") == channel:
				pending.erase(cid)
				break
	changed.emit()
	return true


func channel_messages(channel: String) -> Array[Dictionary]:
	var v: Variant = messages.get(channel, [])
	var out: Array[Dictionary] = []
	if v is Array:
		var a: Array = v
		out.assign(a)
	return out


## Messages to draw for a channel: stored ones, then own messages still waiting for an
## ack (with "pending": true).
func visible_messages(channel: String) -> Array[Dictionary]:
	var out: Array[Dictionary] = channel_messages(channel)
	for cid: String in pending.keys():
		var p: Dictionary = pending[cid]
		if Js.s(p, "channel") == channel:
			out.append({"id": "", "clientId": cid, "channel": channel, "senderId": my_account_id, "senderName": "我", "text": Js.s(p, "text"), "pending": true})
	return out


## A new clientId for chat.send (unique within this run; not a game value).
func next_client_id(local_ms: int) -> String:
	_seq += 1
	return "c%d-%d" % [local_ms, _seq]


## Why a send would be refused before asking the server ("" = go ahead).
func send_block(channel: String, text: String, local_ms: int, server_ms: int) -> String:
	if channel == "system":
		return "CHAT_CHANNEL_READ_ONLY"
	if channel == "guild" and not in_guild:
		return "GUILD_REQUIRED"
	var t: String = text.strip_edges()
	if t.is_empty() or t.length() > MAX_LENGTH:
		return "CHAT_TEXT_INVALID"
	if is_muted(server_ms):
		return "CHAT_MUTED"
	if local_ms < cooldown_until_ms:
		return "RATE_LIMITED"
	return ""


## Records an outgoing message; returns its clientId.
func begin_send(channel: String, text: String, local_ms: int) -> String:
	var cid: String = next_client_id(local_ms)
	pending[cid] = {"channel": channel, "text": text.strip_edges(), "at": local_ms}
	changed.emit()
	return cid


## The socket was not open: the message never left.
func cancel_send(client_id: String, code: String) -> void:
	pending.erase(client_id)
	_set_error(code)
	changed.emit()


## `chat.ack {clientId, id, at}`: the message is stored; the broadcast shows it.
func on_ack(data: Dictionary) -> bool:
	var cid: String = Js.s(data, "clientId")
	var found: bool = pending.has(cid)
	pending.erase(cid)
	last_error = ""
	last_error_code = ""
	# the server took the message, so whatever mute the client knew of is over
	muted_until_ms = 0
	muted_open_ended = false
	changed.emit()
	return found


## `error {code, replyTo, clientId, retryAfterSec?}`. Returns true when it was about a send.
func on_error(data: Dictionary, local_ms: int) -> bool:
	if Js.s(data, "replyTo") != "chat.send":
		return false
	pending.erase(Js.s(data, "clientId"))
	var retry: int = Js.i(data, "retryAfterSec")
	var code: String = Js.s(data, "code", "INTERNAL_ERROR")
	if code == "CHAT_MUTED":
		# the end and the reason from the error details (older shapes tolerated), else
		# open-ended
		var det: Dictionary = Js.dict(data, "details")
		var until: int = maxi(maxi(Js.i(data, "mutedUntil"), Js.i(data, "until")), Js.i(det, "until"))
		var why: String = Js.s(det, "reason", Js.s(data, "reason"))
		if not why.is_empty():
			mute_reason = why
		if until > 0:
			muted_until_ms = until
		else:
			muted_open_ended = muted_until_ms <= 0
	elif retry > 0:
		cooldown_until_ms = maxi(cooldown_until_ms, local_ms + retry * 1000)
	_set_error(code)
	changed.emit()
	return true


## `chat.muted {until}` (server epoch ms; null = the mute was lifted, e.g. admin unmute).
func on_muted(data: Dictionary) -> void:
	var v: Variant = data.get("until")
	muted_open_ended = false
	mute_reason = _reason_of(data)
	if v is float or v is int:
		muted_until_ms = Js.i(data, "until")
	else:
		muted_until_ms = 0
	if muted_until_ms <= 0 and last_error_code == "CHAT_MUTED":
		last_error = ""
		last_error_code = ""
	changed.emit()


## /me `account.chatMute` {until, reason} or null: the mute in force at login.
func load_mute(chat_mute: Variant) -> void:
	if chat_mute is Dictionary:
		var d: Dictionary = chat_mute
		on_muted(d)
	elif muted_until_ms > 0 or muted_open_ended:
		on_muted({"until": null, "reason": null})


func _reason_of(data: Dictionary) -> String:
	var v: Variant = data.get("reason", data.get("source", null))
	return str(v) if v is String else ""


## Number of message ids remembered for de-duplication (at most MAX_SEEN).
func seen_count() -> int:
	return _seen_order.size()


## Sends older than ACK_TIMEOUT_MS without an answer fail (e.g. the socket died).
func expire_pending(local_ms: int) -> void:
	var expired: bool = false
	for cid: String in pending.keys():
		if local_ms - Js.i(Js.dict(pending, cid), "at") > ACK_TIMEOUT_MS:
			pending.erase(cid)
			expired = true
	if expired:
		_set_error("CHAT_NO_ACK")
		changed.emit()


func is_muted(server_ms: int) -> bool:
	return muted_open_ended or muted_until_ms > server_ms


## The mute line for the chat page ("" when not muted): end time and minutes left when the
## server gave an end.
func mute_text(server_ms: int, utc_offset_hours: int = 8) -> String:
	if not is_muted(server_ms):
		return ""
	var why: String = mute_reason_text()
	if muted_until_ms <= server_ms:
		return "你目前被禁言（%s），暫時不能發言；解除後即可發言，如有疑問請聯絡管理員。" % why
	var mins: int = ceili((muted_until_ms - server_ms) / 60000.0)
	if muted_until_ms >= PERMANENT_UNTIL_MS or mins >= 60 * 24 * 365:
		return "你被永久禁言（%s）。" % why
	var d: Dictionary = Time.get_datetime_dict_from_unix_time(floori(muted_until_ms / 1000.0) + utc_offset_hours * 3600)
	var left: String = "%d 分鐘" % mins if mins < 120 else "%d 小時 %d 分" % [floori(mins / 60.0), mins % 60]
	return "你被禁言中（%s），%d/%d %02d:%02d 解除（還有 %s）。" % [why, Js.i(d, "month"), Js.i(d, "day"), Js.i(d, "hour"), Js.i(d, "minute"), left]


## The mute's cause for the note: the server's reason when given, else both possibilities.
func mute_reason_text() -> String:
	match mute_reason:
		"auto", "reports", "reported":
			return "因多位玩家檢舉自動禁言"
		"admin":
			return "由管理員禁言"
	return "因多位玩家檢舉自動禁言，或由管理員處理"


func cooldown_left_sec(local_ms: int) -> float:
	return maxf(0.0, (cooldown_until_ms - local_ms) / 1000.0)


## Others' player messages can be reported (not own, not system announcements).
func can_report(msg: Dictionary) -> bool:
	var sender: String = Js.s(msg, "senderId")
	return not sender.is_empty() and sender != my_account_id and Js.s(msg, "channel") != "system" \
			and not Js.b(msg, "pending")


## Messages in time order (history pages and live messages can arrive out of order);
## ties and messages still being sent (no time) keep their order, the latter last.
static func by_time(list: Array[Dictionary]) -> Array[Dictionary]:
	var keyed: Array[Array] = []
	for i: int in list.size():
		var at: int = Js.i(list[i], "at")
		keyed.append([at if at > 0 else 9_223_372_036_854_775_807, i])
	keyed.sort_custom(func(a: Array, b: Array) -> bool:
		var ta: int = a[0]
		var tb: int = b[0]
		var ia: int = a[1]
		var ib: int = b[1]
		return ta < tb or (ta == tb and ia < ib))
	var out: Array[Dictionary] = []
	for k: Array in keyed:
		var idx: int = k[1]
		out.append(list[idx])
	return out


## Local calendar day of a message ("" without a time), e.g. "2026-12-22".
static func day_key(at_ms: int, utc_offset_hours: int = 8) -> String:
	if at_ms <= 0:
		return ""
	var d: Dictionary = Time.get_datetime_dict_from_unix_time(floori(at_ms / 1000.0) + utc_offset_hours * 3600)
	return "%04d-%02d-%02d" % [Js.i(d, "year"), Js.i(d, "month"), Js.i(d, "day")]


## Day separator text, e.g. "12/22（二）".
static func day_label(at_ms: int, utc_offset_hours: int = 8) -> String:
	var d: Dictionary = Time.get_datetime_dict_from_unix_time(floori(at_ms / 1000.0) + utc_offset_hours * 3600)
	var wd: Array[String] = ["日", "一", "二", "三", "四", "五", "六"]
	return "%d/%d（%s）" % [Js.i(d, "month"), Js.i(d, "day"), wd[Js.i(d, "weekday") % 7]]


## Display line, e.g. "[12:03] 旅人：大家好"; a message from another day than `now_ms`
## (server time; 0 = unknown) shows its date: "[12/22 23:59] ".
static func line(msg: Dictionary, utc_offset_hours: int = 8, now_ms: int = 0) -> String:
	var at: int = Js.i(msg, "at")
	var stamp: String = ""
	if at > 0:
		var d: Dictionary = Time.get_datetime_dict_from_unix_time(floori(at / 1000.0) + utc_offset_hours * 3600)
		if now_ms > 0 and day_key(at, utc_offset_hours) != day_key(now_ms, utc_offset_hours):
			stamp = "[%d/%d %02d:%02d] " % [Js.i(d, "month"), Js.i(d, "day"), Js.i(d, "hour"), Js.i(d, "minute")]
		else:
			stamp = "[%02d:%02d] " % [Js.i(d, "hour"), Js.i(d, "minute")]
	var who: String = Js.s(msg, "senderName")
	if Js.s(msg, "channel") == "system" or who.is_empty():
		return "%s【系統】%s" % [stamp, Js.s(msg, "text")]
	var suffix: String = "（傳送中…）" if Js.b(msg, "pending") else ""
	return "%s%s：%s%s" % [stamp, who, Js.s(msg, "text"), suffix]


func _remember(id: String) -> void:
	if id.is_empty() or _seen.has(id):
		return
	_seen[id] = true
	_seen_order.append(id)
	while _seen_order.size() > MAX_SEEN:
		_seen.erase(_seen_order.pop_front())


func _set_error(code: String) -> void:
	last_error_code = code
	last_error = ErrorMessages.text(code)


static func _contains(list: Array[Dictionary], id: String) -> bool:
	for m: Dictionary in list:
		if Js.s(m, "id") == id:
			return true
	return false


static func _trim(list: Array[Dictionary]) -> void:
	while list.size() > MAX_MESSAGES:
		list.pop_front()
