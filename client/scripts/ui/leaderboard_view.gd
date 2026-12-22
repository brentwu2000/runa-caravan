class_name LeaderboardView
extends RefCounted
## View model of the leaderboard page (GDD 15.2): board labels, rows from a
## LeaderboardResponse with the caller's own row highlighted, the "my rank" line and the
## ISO week list of the MVP week picker. Ranks and values come from the server as is.

const WEEKS_SHOWN: int = 5


static func is_weekly(board: String) -> bool:
	return board.begins_with("mvp/")


static func board_label(board: String, names: ClientData) -> String:
	match board:
		"level":
			return "等級"
		"cards":
			return "魂卡收集"
	if is_weekly(board):
		var mvp_id: String = board.trim_prefix("mvp/")
		var n: String = names.name_of("monsters", mvp_id) if names != null else mvp_id
		return "MVP 最快擊殺：%s" % n
	return board


## API path of a board (`week` only for MVP boards; "" = this week).
static func path(board: String, week: String) -> String:
	if is_weekly(board):
		var p: String = "/leaderboards/mvp/%s" % board.trim_prefix("mvp/").uri_encode()
		return p if week.is_empty() else "%s?week=%s" % [p, week.uri_encode()]
	return "/leaderboards/%s" % board.uri_encode()


static func value_text(board: String, value: float) -> String:
	if board == "level":
		return "Lv %d" % roundi(value)
	if board == "cards":
		return "%d 張" % roundi(value)
	if is_weekly(board):
		return "%s 秒" % String.num(value, 1)
	return str(value)


## Rows: {"rank", "name", "value", "mine"}.
static func rows(body: Dictionary, my_account_id: String) -> Array[Dictionary]:
	var board: String = Js.s(body, "board")
	var out: Array[Dictionary] = []
	for e: Dictionary in Js.dicts(Js.arr(body, "entries")):
		out.append({
			"rank": Js.i(e, "rank"),
			"name": Js.s(e, "displayName"),
			"value": value_text(board, Js.f(e, "value")),
			"mine": not my_account_id.is_empty() and Js.s(e, "accountId") == my_account_id,
		})
	return out


static func me_text(body: Dictionary) -> String:
	var me: Dictionary = Js.dict(body, "me")
	if me.is_empty():
		return "我的名次：未上榜"
	return "我的名次：第 %d 名（%s）" % [Js.i(me, "rank"), value_text(Js.s(body, "board"), Js.f(me, "value"))]


## `week` ("YYYY-Www", the server's current week) and the `count` - 1 weeks before it,
## newest first.
static func weeks_back(week: String, count: int = WEEKS_SHOWN) -> Array[String]:
	var out: Array[String] = []
	var monday: int = week_monday(week)
	if monday < 0:
		return out
	for k: int in count:
		out.append(iso_week(monday - k * 7 * 86400))
	return out


## Unix time (UTC midnight) of the Monday of an ISO week; -1 when `week` is malformed.
static func week_monday(week: String) -> int:
	var parts: PackedStringArray = week.split("-W")
	if parts.size() != 2 or not parts[0].is_valid_int() or not parts[1].is_valid_int():
		return -1
	var year: int = parts[0].to_int()
	var w: int = parts[1].to_int()
	var jan4: int = Time.get_unix_time_from_datetime_dict({"year": year, "month": 1, "day": 4, "hour": 0, "minute": 0, "second": 0})
	var wd: int = _iso_weekday(jan4)
	return jan4 - (wd - 1) * 86400 + (w - 1) * 7 * 86400


## ISO week label ("YYYY-Www") of a unix time.
static func iso_week(unix: int) -> String:
	var thursday: int = unix + (4 - _iso_weekday(unix)) * 86400
	var d: Dictionary = Time.get_datetime_dict_from_unix_time(thursday)
	var year: int = Js.i(d, "year")
	var jan1: int = Time.get_unix_time_from_datetime_dict({"year": year, "month": 1, "day": 1, "hour": 0, "minute": 0, "second": 0})
	var week: int = floori((thursday - jan1) / 86400.0 / 7.0) + 1
	return "%d-W%02d" % [year, week]


## 1 = Monday ... 7 = Sunday.
static func _iso_weekday(unix: int) -> int:
	var d: Dictionary = Time.get_datetime_dict_from_unix_time(unix)
	var wd: int = Js.i(d, "weekday")
	return 7 if wd == 0 else wd
