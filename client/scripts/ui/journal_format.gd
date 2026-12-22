class_name JournalFormat
extends RefCounted
## Text lines of the offline "旅團日誌" (GDD 11.3): totals, then the haul from the highest
## rarity down. Every number is copied from the server's settle summary.

const RARITY_ORDER: Array[String] = ["ancient", "mythic", "legendary", "epic", "rare", "magic", "common"]
const RARITY_NAMES: Dictionary = {
	"common": "普通", "magic": "魔法", "rare": "稀有", "epic": "史詩",
	"legendary": "傳說", "mythic": "神話", "ancient": "遠古",
}


static func duration_text(sec: float) -> String:
	var total: int = floori(sec)
	var h: int = floori(total / 3600.0)
	var m: int = floori((total % 3600) / 60.0)
	if h > 0:
		return "%d 小時 %d 分" % [h, m]
	if m > 0:
		return "%d 分 %d 秒" % [m, total % 60]
	return "%d 秒" % total


## `names` resolves display names (may be null: ids are shown).
static func lines(summary: Dictionary, names: ClientData = null) -> Array[String]:
	var out: Array[String] = []
	out.append("離線 %s" % duration_text(Js.f(summary, "dtSec")))
	var discarded: float = Js.f(summary, "discardedSec")
	if discarded > 0.0:
		out.append("（超過上限的 %s 未計入）" % duration_text(discarded))
	out.append("擊殺 %d　經驗 +%d　金幣 +%d" % [Js.i(summary, "kills"), Js.i(summary, "xp"), Js.i(summary, "gold")])
	var ups: int = Js.i(summary, "levelUps")
	if ups > 0:
		out.append("升級 %d 次" % ups)
	for id: String in Js.strings(Js.arr(summary, "legendaries")):
		out.append("★ 傳說：%s" % (names.name_of("legendaries", id) if names != null else id))
	var items: Dictionary = Js.dict(summary, "items")
	for r: String in RARITY_ORDER:
		var c: Dictionary = Js.dict(items, r)
		var dropped: int = Js.i(c, "dropped")
		if dropped <= 0:
			continue
		var parts: Array[String] = []
		for pair: Array in [["kept", "保留"], ["salvaged", "分解"], ["sold", "賣出"]]:
			var key: String = pair[0]
			var label: String = pair[1]
			var n: int = Js.i(c, key)
			if n > 0:
				parts.append("%s %d" % [label, n])
		out.append("%s裝備 ×%d（%s）" % [RARITY_NAMES.get(r, r), dropped, "、".join(parts)])
	var cards: Array[String] = Js.strings(Js.arr(summary, "cards"))
	if not cards.is_empty():
		var new_cards: Array[String] = Js.strings(Js.arr(summary, "newCards"))
		var shown: Array[String] = []
		for id: String in cards:
			var nm: String = names.name_of("cards", id) if names != null else id
			shown.append(nm + ("（新）" if new_cards.has(id) else ""))
		out.append("魂卡 ×%d：%s" % [cards.size(), "、".join(shown)])
	var runes: int = Js.arr(summary, "runes").size()
	if runes > 0:
		out.append("符文 ×%d" % runes)
	if Js.f(summary, "materials") > 0.0:
		out.append("精煉材料 ×%d" % Js.i(summary, "materials"))
	if out.size() == 3 and Js.i(summary, "kills") == 0:
		out.append("這段時間旅團沒有收穫。")
	return out
