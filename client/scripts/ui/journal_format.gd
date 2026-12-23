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


## Level-ups per member from summary.levelsGained (index = party slot order) and, when
## known, the party after the settlement (`party`: CharacterDto with slot / classId /
## level), e.g. "3 位隊員各升 13 級（Lv 16 → 29）" or "升級：劍衛 +13（Lv 16 → 29）、…".
## Without levelsGained: the total ("升級 N 次").
## summary.memberLevels [{from, to}] (party order), when the server sends it, wins over
## levelsGained + party.
static func level_line(summary: Dictionary, names: ClientData = null, party: Array[Dictionary] = []) -> String:
	var ml: Array[Dictionary] = Js.dicts(Js.arr(summary, "memberLevels"))
	if not ml.is_empty():
		return _member_levels_line(ml, names, party)
	var gained: Array = Js.arr(summary, "levelsGained")
	var total: int = Js.i(summary, "levelUps")
	if gained.is_empty():
		return "升級 %d 次" % total if total > 0 else ""
	var members: Array[Dictionary] = party.duplicate(true)
	members.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return Js.i(a, "slot") < Js.i(b, "slot"))
	var gains: Array[int] = []
	for g: Variant in gained:
		gains.append(roundi(str(g).to_float()))
	var any: bool = false
	var all_same: bool = true
	for g: int in gains:
		any = any or g > 0
		all_same = all_same and g == gains[0]
	if not any:
		return ""
	var have_party: bool = members.size() == gains.size()
	if all_same and gains.size() > 1:
		var span: String = ""
		if have_party:
			var to: int = Js.i(members[0], "level")
			var same_level: bool = true
			for c: Dictionary in members:
				same_level = same_level and Js.i(c, "level") == to
			if same_level:
				span = "（Lv %d → %d）" % [to - gains[0], to]
		return "%d 位隊員各升 %d 級%s" % [gains.size(), gains[0], span]
	var parts: Array[String] = []
	for i: int in gains.size():
		if gains[i] <= 0:
			continue
		if have_party:
			var cls: String = Js.s(members[i], "classId")
			var lv: int = Js.i(members[i], "level")
			parts.append("%s +%d（Lv %d → %d）" % [names.name_of("classes", cls) if names != null else cls, gains[i], lv - gains[i], lv])
		else:
			parts.append("隊員 %d +%d" % [i + 1, gains[i]])
	return "升級：%s" % "、".join(parts)


static func _member_levels_line(ml: Array[Dictionary], names: ClientData, party: Array[Dictionary]) -> String:
	var members: Array[Dictionary] = party.duplicate(true)
	members.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return Js.i(a, "slot") < Js.i(b, "slot"))
	var first: Dictionary = ml[0]
	var same: bool = true
	var any: bool = false
	for e: Dictionary in ml:
		any = any or Js.i(e, "to") > Js.i(e, "from")
		same = same and Js.i(e, "from") == Js.i(first, "from") and Js.i(e, "to") == Js.i(first, "to")
	if not any:
		return ""
	if same and ml.size() > 1:
		return "%d 位隊員各升 %d 級（Lv %d → %d）" % [ml.size(), Js.i(first, "to") - Js.i(first, "from"), Js.i(first, "from"), Js.i(first, "to")]
	var parts: Array[String] = []
	for i: int in ml.size():
		var e: Dictionary = ml[i]
		var up: int = Js.i(e, "to") - Js.i(e, "from")
		if up <= 0:
			continue
		var who: String = "隊員 %d" % (i + 1)
		if members.size() == ml.size():
			var cls: String = Js.s(members[i], "classId")
			who = names.name_of("classes", cls) if names != null else cls
		parts.append("%s +%d（Lv %d → %d）" % [who, up, Js.i(e, "from"), Js.i(e, "to")])
	return "升級：%s" % "、".join(parts)


## `names` resolves display names (may be null: ids are shown); `party`: see level_line().
## `bag`: {count, capacity, destroyed} from the settle response's state (server numbers).
static func lines(summary: Dictionary, names: ClientData = null, party: Array[Dictionary] = [], bag: Dictionary = {}) -> Array[String]:
	var out: Array[String] = []
	out.append("離線 %s" % duration_text(Js.f(summary, "dtSec")))
	var discarded: float = Js.f(summary, "discardedSec")
	if discarded > 0.0:
		out.append("（離線超過上限，%s未計入）" % duration_text(discarded))
	var xp_note: String = "（全隊合計）" if Js.arr(summary, "xpByMember").size() > 1 else ""
	out.append("擊殺 %s　經驗 +%s%s　金幣 +%s" % [GuildModel.num(Js.i(summary, "kills")), GuildModel.num(Js.i(summary, "xp")), xp_note, GuildModel.num(Js.i(summary, "gold"))])
	var bonus: String = guild_bonus_line(summary, names)
	if not bonus.is_empty():
		out.append(bonus)
	var lv_line: String = level_line(summary, names, party)
	if not lv_line.is_empty():
		out.append(lv_line)
	# one line per legendary kind ("霜花 ×2"); the rarity table below skips the legendary
	# row when it says nothing more (every legendary drop kept and listed here)
	var legend_ids: Array[String] = Js.strings(Js.arr(summary, "legendaries"))
	var legend_count: Dictionary = {}
	var legend_order: Array[String] = []
	for id: String in legend_ids:
		if not legend_count.has(id):
			legend_order.append(id)
		legend_count[id] = Js.i(legend_count, id) + 1
	for id: String in legend_order:
		var n: int = Js.i(legend_count, id)
		out.append("★ 傳說：%s%s" % [names.name_of("legendaries", id) if names != null else id, " ×%d" % n if n > 1 else ""])
	var items: Dictionary = Js.dict(summary, "items")
	for r: String in RARITY_ORDER:
		var c: Dictionary = Js.dict(items, r)
		var dropped: int = Js.i(c, "dropped")
		if dropped <= 0:
			continue
		if r == "legendary" and dropped == legend_ids.size() and Js.i(c, "kept") == dropped:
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
		# one entry per card kind with its count; "（新）" once, for a first-ever card
		var new_cards: Array[String] = Js.strings(Js.arr(summary, "newCards"))
		var count: Dictionary = {}
		var order: Array[String] = []
		for id: String in cards:
			if not count.has(id):
				order.append(id)
			count[id] = Js.i(count, id) + 1
		var shown: Array[String] = []
		for id: String in order:
			var nm: String = names.name_of("cards", id) if names != null else id
			var n: int = Js.i(count, id)
			shown.append(nm + (" ×%d" % n if n > 1 else "") + ("（新）" if new_cards.has(id) else ""))
		out.append("魂卡 ×%d：%s" % [cards.size(), "、".join(shown)])
	var runes: int = Js.arr(summary, "runes").size()
	if runes > 0:
		out.append("符文 ×%d" % runes)
	if Js.f(summary, "materials") > 0.0:
		out.append("精煉材料 ×%d" % Js.i(summary, "materials"))
	var salvaged: int = Js.i(summary, "bagFullSalvaged") if summary.has("bagFullSalvaged") else -1
	var full: String = ProgressModel.bag_full_text(Js.i(bag, "count"), Js.i(bag, "capacity"), Js.i(bag, "destroyed"), salvaged)
	if not full.is_empty():
		out.append(full)
	if out.size() == 3 and Js.i(summary, "kills") == 0:
		out.append("這段時間旅團沒有收穫。")
	return out


## The notices that came with the resume (GET /me `notices` texts), after the summary.
static func notice_lines(notices: Array[String]) -> Array[String]:
	var out: Array[String] = []
	if notices.is_empty():
		return out
	out.append("")
	out.append("通知：")
	for t: String in notices:
		out.append("・" + t)
	return out


## summary.guildBonus {stat: percent} (server, already in the xp / gold above):
## "公會加成：經驗 +4%、金幣 +3%（已計入）"; "" without a guild bonus.
static func guild_bonus_line(summary: Dictionary, names: ClientData = null) -> String:
	var bonus: Dictionary = Js.dict(summary, "guildBonus")
	if bonus.is_empty():
		return ""
	var labels: Dictionary = {}
	if names != null:
		for l: Dictionary in Js.dicts(Js.arr(names.record("ui", "techStats"), "labels")):
			labels[Js.s(l, "key")] = Js.s(l, "name")
	var parts: Array[String] = []
	for k: Variant in bonus.keys():
		var key: String = str(k)
		var v: float = Js.f(bonus, key)
		if v == 0.0:
			continue
		var n: String = ("%d" % roundi(v)) if is_equal_approx(v, roundf(v)) else ("%.1f" % v)
		parts.append("%s +%s%%" % [str(labels.get(key, key)), n])
	if parts.is_empty():
		return ""
	return "公會加成：%s（已計入）" % "、".join(parts)
