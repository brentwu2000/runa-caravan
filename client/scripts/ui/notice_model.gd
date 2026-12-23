class_name NoticeModel
extends RefCounted
## Player notices (GET /me `notices`, POST /notices/ack): things that happened while the
## player may have been away (own listing sold / expired, kicked from a guild, an MVP
## first-kill / top-damage reward). Each notice shows once (strip toast and, on a resume,
## the journal), then is acknowledged. A market notice whose live WS event (market.sold /
## market.expired) was already shown is acknowledged without showing it again, and a
## notice shown first blocks its later WS duplicate. Texts only: every number comes from
## the server's notice data (CLAUDE.md 1).

var names: ClientData
## Notice ids already handled (shown or skipped) this run.
var _handled: Dictionary = {}
## Event keys already shown, either way ("market_sold:<listingId>" -> true).
var _shown_keys: Dictionary = {}


func _init(client_data: ClientData = null) -> void:
	names = client_data


## The dedupe key of a notice / WS event ("" = never a duplicate).
static func key(kind: String, data: Dictionary) -> String:
	match kind:
		"market_sold", "market_expired":
			return "%s:%s" % [kind, Js.s(data, "listingId")]
		"mvp_first_kill", "mvp_top_damage":
			return "%s:%s" % [kind, Js.s(data, "eventId")]
	return ""


## A live WS event was shown (market.sold -> "market_sold"): false = its notice was shown
## already, so the caller skips it.
func note_live(kind: String, data: Dictionary) -> bool:
	var k: String = key(kind, data)
	if k.is_empty():
		return true
	if _shown_keys.has(k):
		return false
	_shown_keys[k] = true
	return true


## The `notices` list of a /me answer -> {texts: Array[String] to show (oldest first),
## ack: Array[String] of every listed id (shown now, earlier, or skipped as a duplicate)}.
func take(list: Array) -> Dictionary:
	var texts: Array[String] = []
	var ack: Array[String] = []
	for n: Dictionary in Js.dicts(list):
		var id: String = Js.s(n, "id")
		if id.is_empty():
			continue
		ack.append(id)
		if _handled.has(id):
			continue
		_handled[id] = true
		var kind: String = Js.s(n, "kind")
		var data: Dictionary = Js.dict(n, "data")
		var k: String = key(kind, data)
		if not k.is_empty():
			if _shown_keys.has(k):
				continue
			_shown_keys[k] = true
		var t: String = text(kind, data)
		if not t.is_empty():
			texts.append(t)
	return {"texts": texts, "ack": ack}


## The ids acknowledged (POST /notices/ack answered ok): nothing more to do with them.
func acked(ids: Array[String]) -> void:
	for id: String in ids:
		_handled[id] = true


func text(kind: String, data: Dictionary) -> String:
	match kind:
		"market_sold":
			return "交易所成交：%s 以 %s 金幣售出，手續費 %s，實收 %s 金幣" % [
				_goods(data), GuildModel.num(Js.i(data, "price")), GuildModel.num(Js.i(data, "fee")), GuildModel.num(Js.i(data, "net")),
			]
		"market_expired":
			if Js.b(data, "returned"):
				return "交易所掛單到期未售出：%s 已退回" % _goods(data)
			return "交易所掛單到期未售出：背包已滿，%s 仍由交易所保管，請到「我的掛單」領回" % _goods(data)
		"guild_kicked":
			var g: String = Js.s(data, "guildName")
			return "你已被移出公會「%s」" % g if not g.is_empty() else "你已被移出公會"
		"mvp_first_kill":
			return "全服首殺「%s」（%s，%.1f 秒）！%s" % [_name("monsters", Js.s(data, "mvpId")), _name("maps", Js.s(data, "mapId")), Js.f(data, "seconds"), _drops(data)]
		"mvp_top_damage":
			return "「%s」傷害第一（%s 點）！%s" % [_name("monsters", Js.s(data, "mvpId")), GuildModel.num(Js.i(data, "damage")), _drops(data)]
		"guild_boss_weekly":
			return guild_boss_text(data)
	return ""


## guild_boss_weekly {week, guildId, defeats, damage, rank|null, attackers, rewards:
## {materials: {key: n}, runes: [id]}}: the guild boss week's result and own rewards.
func guild_boss_text(data: Dictionary) -> String:
	var head: String = "公會 Boss %s結算" % GuildModel.week_text(Js.s(data, "week"))
	var parts: Array[String] = []
	if data.has("defeats"):
		parts.append("擊倒 %d 次" % Js.i(data, "defeats"))
	if data.has("damage"):
		var dmg: String = "你的傷害 %s" % GuildModel.num(Js.i(data, "damage"))
		var rank: Variant = data.get("rank", null)
		if rank is float or rank is int:
			dmg += "（第 %d 名%s）" % [Js.i(data, "rank"), " / %d 人" % Js.i(data, "attackers") if Js.i(data, "attackers") > 0 else ""]
		parts.append(dmg)
	var got: Array[String] = []
	var rewards: Dictionary = Js.dict(data, "rewards")
	var mats: Dictionary = Js.dict(rewards, "materials")
	for k: Variant in mats.keys():
		var key: String = str(k)
		if Js.i(mats, key) > 0:
			got.append("%s ×%d" % [str(PanelModel.MATERIAL_NAMES.get(key, key)), Js.i(mats, key)])
	var rune_count: Dictionary = {}
	var rune_order: Array[String] = []
	for r: String in Js.strings(Js.arr(rewards, "runes")):
		if not rune_count.has(r):
			rune_order.append(r)
		rune_count[r] = Js.i(rune_count, r) + 1
	for r: String in rune_order:
		var n: int = Js.i(rune_count, r)
		got.append("符文「%s」%s" % [_name("runes", r), " ×%d" % n if n > 1 else ""])
	if not got.is_empty():
		parts.append("獲得 " + "、".join(got))
	return head + ("：" + "，".join(parts) if not parts.is_empty() else "")


func _drops(data: Dictionary) -> String:
	var n: int = Js.arr(data, "itemIds").size()
	return "額外獎勵 %d 件已放入背包" % n if n > 0 else "額外獎勵已發放"


func _goods(data: Dictionary) -> String:
	var kind: String = Js.s(data, "kind")
	var id: String = Js.s(data, "goodsId")
	var q: int = Js.i(data, "quantity", 1)
	var n: String = id
	match kind:
		"item":
			n = _name("items", id)
		"material":
			n = str(PanelModel.MATERIAL_NAMES.get(id, id))
		"rune":
			n = "符文「%s」" % _name("runes", id)
	if kind != "item" and q > 1:
		n += " ×%d" % q
	return n


func _name(table: String, id: String) -> String:
	return names.name_of(table, id) if names != null and not id.is_empty() else id
