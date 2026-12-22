class_name MvpModel
extends RefCounted
## MVP event cache (GDD 6.5): open windows from GET /mvp/current and WS mvp.*, the own
## attempt per event, the next scheduled spawns, and the announcements to show. Countdowns
## use server times only (closesAt against a ServerClock); every result is the server's.

signal changed

const MAX_ANNOUNCEMENTS: int = 8

## eventId -> MvpEventDto + "canChallenge", "myAttempt" (null / MvpChallengeResponse).
var events: Dictionary = {}
## [{mapId, mvpId, at}] from GET /mvp/current.
var next_spawns: Array[Dictionary] = []
## Newest first.
var announcements: Array[String] = []
## The last mvp.end (first kill and top damage of the window that just closed).
var last_end: Dictionary = {}
var names: ClientData = null


func _init(client_data: ClientData = null) -> void:
	names = client_data


## GET /mvp/current: the open windows replace the cache.
func load_current(body: Dictionary) -> void:
	var fresh: Dictionary = {}
	for e: Dictionary in Js.dicts(Js.arr(body, "events")):
		fresh[Js.s(e, "eventId")] = e.duplicate(true)
	events = fresh
	next_spawns = Js.dicts(Js.arr(body, "next"))
	changed.emit()


## WS mvp.spawn. Whether this account may challenge is only known after GET /mvp/current
## (map unlock is the server's call), so the button waits for that refetch.
func on_spawn(data: Dictionary) -> void:
	var e: Dictionary = data.duplicate(true)
	e.erase("serverTime")
	var old: Dictionary = Js.dict(events, Js.s(e, "eventId"))
	e["canChallenge"] = Js.b(old, "canChallenge")
	e["myAttempt"] = old.get("myAttempt", null)
	events[Js.s(e, "eventId")] = e
	announce("MVP「%s」出現在「%s」！" % [monster(Js.s(e, "mvpId")), map_name(Js.s(e, "mapId"))])


func on_first_kill(data: Dictionary) -> void:
	var id: String = Js.s(data, "eventId")
	if events.has(id):
		var e: Dictionary = events[id]
		e["firstKill"] = {"accountId": Js.s(data, "accountId"), "displayName": Js.s(data, "displayName"), "seconds": Js.f(data, "seconds")}
	announce(first_kill_text(data))


func on_end(data: Dictionary) -> void:
	events.erase(Js.s(data, "eventId"))
	last_end = data.duplicate(true)
	announce(end_text(data))


## A POST /mvp/challenge answer (or an auto-go attempt fetched with /mvp/current).
func apply_attempt(attempt: Dictionary) -> void:
	var id: String = Js.s(attempt, "eventId")
	if events.has(id):
		var e: Dictionary = events[id]
		e["myAttempt"] = attempt.duplicate(true)
		e["canChallenge"] = false
		if Js.b(attempt, "firstKill") and Js.dict(e, "firstKill").is_empty():
			e["firstKill"] = {"accountId": "", "displayName": "我", "seconds": Js.f(attempt, "seconds")}
	changed.emit()


## An event the server says this account can no longer challenge (MVP_ALREADY_CHALLENGED,
## MVP_NOT_ACTIVE): the button goes away until the next refetch.
func mark_unavailable(event_id: String) -> void:
	if events.has(event_id):
		var e: Dictionary = events[event_id]
		e["canChallenge"] = false
	changed.emit()


func announce(text: String) -> void:
	announcements.push_front(text)
	while announcements.size() > MAX_ANNOUNCEMENTS:
		announcements.pop_back()
	changed.emit()


## Open windows at server time `server_ms`, the one closing first first.
func open_events(server_ms: int) -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	for e: Dictionary in Js.dicts(events.values()):
		if Js.i(e, "closesAt") > server_ms:
			out.append(e)
	out.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return Js.i(a, "closesAt") < Js.i(b, "closesAt"))
	return out


func active(server_ms: int) -> Dictionary:
	var open: Array[Dictionary] = open_events(server_ms)
	return {} if open.is_empty() else open[0]


static func seconds_left(event: Dictionary, server_ms: int) -> float:
	return maxf(0.0, (Js.i(event, "closesAt") - server_ms) / 1000.0)


static func countdown(event: Dictionary, server_ms: int) -> String:
	return ServerClock.mmss(seconds_left(event, server_ms))


## Next spawn line, e.g. "巨大麻糬：約 12 分後"; "" when none is scheduled.
func next_lines(server_ms: int) -> Array[String]:
	var out: Array[String] = []
	var sorted: Array[Dictionary] = []
	sorted.assign(next_spawns)
	sorted.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return Js.i(a, "at") < Js.i(b, "at"))
	for n: Dictionary in sorted:
		var mins: int = maxi(0, ceili((Js.i(n, "at") - server_ms) / 60000.0))
		out.append("%s（%s）：約 %d 分後" % [monster(Js.s(n, "mvpId")), map_name(Js.s(n, "mapId")), mins])
	return out


func result_text(attempt: Dictionary) -> String:
	var how: String = "（自動前往）" if Js.b(attempt, "auto") else ""
	var n: String = monster(Js.s(attempt, "mvpId"))
	var drops: int = Js.arr(attempt, "drops").size() + Js.arr(attempt, "bonusDrops").size()
	if Js.b(attempt, "killed"):
		var fk: String = "　全服首殺！" if Js.b(attempt, "firstKill") else ""
		return "%s擊倒「%s」：%.1f 秒、傷害 %d、掉落 %d 件%s" % [how, n, Js.f(attempt, "seconds"), Js.i(attempt, "damage"), drops, fk]
	return "%s未能擊倒「%s」（%.0f 秒）、傷害 %d、掉落 %d 件" % [how, n, Js.f(attempt, "seconds"), Js.i(attempt, "damage"), drops]


func first_kill_text(data: Dictionary) -> String:
	return "%s 全服首殺「%s」（%.1f 秒）！" % [Js.s(data, "displayName"), monster(Js.s(data, "mvpId")), Js.f(data, "seconds")]


func end_text(data: Dictionary) -> String:
	var n: String = monster(Js.s(data, "mvpId"))
	var parts: Array[String] = []
	var fk: Dictionary = Js.dict(data, "firstKill")
	if not fk.is_empty():
		parts.append("首殺 %s（%.1f 秒）" % [Js.s(fk, "displayName"), Js.f(fk, "seconds")])
	var top: Dictionary = Js.dict(data, "topDamage")
	if not top.is_empty():
		parts.append("最高傷害 %s（%d）" % [Js.s(top, "displayName"), Js.i(top, "damage")])
	if parts.is_empty():
		parts.append("無人擊倒")
	return "「%s」挑戰結束，%d 人挑戰：%s" % [n, Js.i(data, "attempts"), "、".join(parts)]


func monster(id: String) -> String:
	return names.name_of("monsters", id) if names != null else id


func map_name(id: String) -> String:
	return names.name_of("maps", id) if names != null else id
