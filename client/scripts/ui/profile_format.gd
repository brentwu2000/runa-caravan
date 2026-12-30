class_name ProfileFormat
extends RefCounted
## Display text for the player profile: display-name rename hints (GDD 15.1), the
## legendary pity counter (GDD 9.2 step 6) and card book region pages (GDD 10). Numbers
## come from the server (/me, settle) and the exported display data; nothing is decided here.

const NAME_MIN_DEFAULT: int = 2
const NAME_MAX_DEFAULT: int = 12


## Length check before sending (the server checks length, characters and blocked words
## again). "" when the name may be sent.
static func name_input_error(raw: String, names: ClientData) -> String:
	var ui: Dictionary = names.record("ui", "displayName") if names != null else {}
	var lo: int = Js.i(ui, "minLength", NAME_MIN_DEFAULT)
	var hi: int = Js.i(ui, "maxLength", NAME_MAX_DEFAULT)
	var n: int = raw.strip_edges().length()
	if n < lo or n > hi:
		return "名稱需為 %d–%d 字" % [lo, hi]
	return ""


## "首次改名免費" / "現在可以改名" / "下次可改名：12/31 08:00".
static func rename_hint(name_chosen: bool, next_change_at: int, server_ms: int, utc_offset_hours: int = 8) -> String:
	if not name_chosen:
		return "首次改名免費，之後每 30 天可改一次"
	if next_change_at <= server_ms:
		return "現在可以改名（之後 30 天內不能再改）"
	return "下次可改名：%s" % date_text(next_change_at, utc_offset_hours)


## "2027/1/31 08:00" in the given offset (Asia/Taipei by default).
static func date_text(at_ms: int, utc_offset_hours: int = 8) -> String:
	var d: Dictionary = Time.get_datetime_dict_from_unix_time(floori(at_ms / 1000.0) + utc_offset_hours * 3600)
	return "%d/%d/%d %02d:%02d" % [Js.i(d, "year"), Js.i(d, "month"), Js.i(d, "day"), Js.i(d, "hour"), Js.i(d, "minute")]


## Error text of a failed rename: NAME_COOLDOWN names the time from error.details;
## NAME_INVALID says why (details.reason). Limits from the exported ui "displayName".
static func rename_error(r: ApiResponse, names: ClientData = null, utc_offset_hours: int = 8) -> String:
	var ui: Dictionary = names.record("ui", "displayName") if names != null else {}
	if r.error_code == "NAME_COOLDOWN":
		var at: int = Js.i(r.error_details, "nextChangeAt")
		if at > 0:
			var days: int = Js.i(ui, "changeCooldownDays")
			var every: String = "名稱每 %d 天只能改一次" % days if days > 0 else "名稱改過後要等一段時間才能再改"
			return "%s，下次可改：%s" % [every, date_text(at, utc_offset_hours)]
	if r.error_code == "NAME_INVALID":
		var reason: String = Js.s(r.error_details, "reason")
		if reason == "length":
			var lo: int = Js.i(ui, "minLength")
			var hi: int = Js.i(ui, "maxLength")
			if lo > 0 and hi > 0:
				return "名稱長度需為 %d–%d 字" % [lo, hi]
		var why: String = str(RENAME_REASONS.get(reason, ""))
		if not why.is_empty():
			return why
	return ErrorMessages.text(r.error_code)


## NAME_INVALID details.reason -> the specific message (services/displayName.ts; the
## length one is built from the exported limits, this is its fallback).
const RENAME_REASONS: Dictionary = {
	"reserved": "這是系統預設名稱格式，請換一個",
	"blocked": "名稱含有不當字詞，請換一個",
	"chars": "名稱只能用中日韓文字、英文字母、數字、空白與底線、連字號、點",
	"length": "名稱長度不符合規定",
}


## "傳說保底：1234 / 3000" (threshold from the exported ui "loot" record).
static func pity_text(pity: int, names: ClientData) -> String:
	var cap: int = Js.i(names.record("ui", "loot"), "legendaryPity") if names != null else 0
	if cap <= 0:
		return "傳說保底：%d" % pity
	return "傳說保底：%d / %d" % [mini(pity, cap), cap]


## Card book region pages: [{id, name, got, total, done, bonusText}] in export order.
## `cards`: the server's collection (registered card id -> counts).
static func card_pages(names: ClientData, cards: Dictionary) -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	for p: Dictionary in names.rows("card_pages"):
		var ids: Array[String] = Js.strings(Js.arr(p, "cards"))
		var got: int = 0
		for id: String in ids:
			if cards.has(id):
				got += 1
		var region: String = Js.s(p, "id")
		out.append({
			"id": region, "name": names.name_of("regions", region),
			"got": got, "total": ids.size(), "done": ids.size() > 0 and got == ids.size(),
			"bonusText": Js.s(p, "bonusText"),
			"gated": PanelModel.region_gated(region, names),
		})
	return out


## "麥浪平原 3 / 16　完成加成：經驗 +5%（已生效）"; a region the demo build has not opened
## ends with "　試玩版未開放".
static func page_line(page: Dictionary) -> String:
	var bonus: String = Js.s(page, "bonusText")
	var state: String = "（已生效）" if Js.b(page, "done") else "（收齊後生效）"
	var tail: String = "　完成加成：%s%s" % [bonus, state] if not bonus.is_empty() else ""
	var gate: String = "　試玩版未開放" if Js.b(page, "gated") else ""
	return "%s %d / %d%s%s" % [Js.s(page, "name"), Js.i(page, "got"), Js.i(page, "total"), tail, gate]
