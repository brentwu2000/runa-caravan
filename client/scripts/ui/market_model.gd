class_name MarketModel
extends RefCounted
## Marketplace cache and view model (GDD 15.4) for the panel's market page: the last
## search page, GET /market/mine (own listings, today's purchases, listing conditions),
## the last price quote, and the sale / expiry notices from WS. Prices, fees, nets, the
## allowed range and every condition are the server's numbers; nothing here computes a
## price or a fee (CLAUDE.md 1). Seller names are user text: shown in plain-text controls.

signal changed

## Search filters in query order (ARCHITECTURE 3 GET /market/search).
const SEARCH_KEYS: Array[String] = ["kind", "slot", "rarity", "goodsId", "minIlvl", "maxIlvl", "minPrice", "maxPrice", "sort"]
## Filters that only apply to equipment (dropped when searching materials or runes).
const ITEM_ONLY_KEYS: Array[String] = ["slot", "rarity", "minIlvl", "maxIlvl"]
const INT_KEYS: Array[String] = ["minIlvl", "maxIlvl", "minPrice", "maxPrice"]
const KINDS: Array[String] = ["", "item", "material", "rune"]
const KIND_NAMES: Dictionary = {"": "全部種類", "item": "裝備", "material": "材料", "rune": "技能符文"}
const SORTS: Array[String] = ["newest", "price_asc", "price_desc"]
const SORT_NAMES: Dictionary = {"newest": "最新上架", "price_asc": "價格低 → 高", "price_desc": "價格高 → 低"}
const MAX_NOTICES: int = 20

var names: ClientData = null
## Last GET /market/search answer {page, pageSize, total, listings} and its filters.
var search: Dictionary = {}
var search_filters: Dictionary = {}
## GET /market/mine answer ({} until loaded).
var mine: Dictionary = {}
## Last GET /market/quote answer and what it was for ("kind|id|quantity"); the answer
## carries the queried price with the server's fee and net for it.
var quote: Dictionary = {}
var quote_key: String = ""
## Error code of a quote the server refused (the goods cannot be listed), for quote_key.
var quote_refusal: String = ""
## Sale / expiry notices, newest first: {kind: "sold"|"expired", listingId, text}.
var notices: Array[Dictionary] = []


func _init(client_data: ClientData = null) -> void:
	names = client_data


# ------------------------------------------------------------------ query building

## GET path of one search page: only set filters, equipment filters only for equipment,
## numbers only when > 0, `page` at least 1.
static func search_path(filters: Dictionary, page: int) -> String:
	var kind: String = Js.s(filters, "kind")
	var parts: Array[String] = []
	for key: String in SEARCH_KEYS:
		if (kind == "material" or kind == "rune") and ITEM_ONLY_KEYS.has(key):
			continue
		if INT_KEYS.has(key):
			var n: int = Js.i(filters, key)
			if n > 0:
				parts.append("%s=%d" % [key, n])
			continue
		var v: String = Js.s(filters, key).strip_edges()
		if not v.is_empty():
			parts.append("%s=%s" % [key, v.uri_encode()])
	parts.append("page=%d" % maxi(1, page))
	return "/market/search?" + "&".join(parts)


## GET path of the allowed price range: an item by id, a stackable by id and quantity;
## with `price` > 0 the server also answers the fee and net of a sale at that price.
static func quote_path(kind: String, id: String, quantity: int, price: int = 0) -> String:
	var path: String = ""
	if kind == "item":
		path = "/market/quote?kind=item&itemId=%s" % id.uri_encode()
	else:
		path = "/market/quote?kind=%s&goodsId=%s&quantity=%d" % [kind, id.uri_encode(), maxi(1, quantity)]
	if price > 0:
		path += "&price=%d" % price
	return path


static func quote_key_of(kind: String, id: String, quantity: int) -> String:
	return "%s|%s|%d" % [kind, id, 1 if kind == "item" else maxi(1, quantity)]


## POST /market/list body.
static func list_body(kind: String, id: String, quantity: int, price: int) -> Dictionary:
	if kind == "item":
		return {"kind": "item", "itemId": id, "price": price}
	return {"kind": kind, "goodsId": id, "quantity": maxi(1, quantity), "price": price}


# ------------------------------------------------------------------ loading

func load_search(body: Dictionary, filters: Dictionary) -> void:
	search = body.duplicate(true)
	search_filters = filters.duplicate()
	changed.emit()


func load_mine(body: Dictionary) -> void:
	mine = body.duplicate(true)
	changed.emit()


func load_quote(body: Dictionary, key: String) -> void:
	quote = body.duplicate(true)
	quote_key = key
	quote_refusal = ""
	changed.emit()


## The server refused to quote these goods (same codes as POST /market/list).
func load_quote_refusal(code: String, key: String) -> void:
	quote = {}
	quote_key = key
	quote_refusal = code
	changed.emit()


func clear_quote() -> void:
	quote = {}
	quote_key = ""
	quote_refusal = ""
	changed.emit()


func has_quote(key: String) -> bool:
	return not quote.is_empty() and quote_key == key


## The refusal code for these goods ("" = none known).
func refusal_for(key: String) -> String:
	return quote_refusal if quote_key == key else ""


## The server's fee / net of the current quote when it was asked for `price`, else {}.
func quoted_fee(price: int) -> Dictionary:
	if quote.is_empty() or Js.i(quote, "price") != price or price <= 0:
		return {}
	if not (quote.get("fee", null) is float or quote.get("fee", null) is int):
		return {}
	return {"fee": Js.i(quote, "fee"), "net": Js.i(quote, "net")}


func search_listings() -> Array[Dictionary]:
	return Js.dicts(Js.arr(search, "listings"))


func my_listings() -> Array[Dictionary]:
	return Js.dicts(Js.arr(mine, "listings"))


func find_listing(listing_id: String) -> Dictionary:
	for l: Dictionary in my_listings():
		if Js.s(l, "id") == listing_id:
			return l
	for l: Dictionary in search_listings():
		if Js.s(l, "id") == listing_id:
			return l
	return {}


func page_count() -> int:
	var size: int = maxi(1, Js.i(search, "pageSize", 1))
	return maxi(1, ceili(Js.i(search, "total") / float(size)))


## A write answer (list / cancel / buy): its listing replaces the own copy (or joins the
## own list when it is mine), a bought listing leaves the search page, and the buy's
## boughtToday is the new purchase count.
func apply_write(body: Dictionary) -> void:
	var listing: Dictionary = Js.dict(body, "listing")
	var id: String = Js.s(listing, "id")
	if Js.b(listing, "mine") and not mine.is_empty():
		var rows: Array = Js.arr(mine, "listings").duplicate(true)
		var found: bool = false
		for i: int in rows.size():
			var row: Dictionary = rows[i]
			if Js.s(row, "id") == id:
				rows[i] = listing.duplicate(true)
				found = true
		if not found:
			rows.push_front(listing.duplicate(true))
		mine["listings"] = rows
	if Js.s(listing, "status") != "active":
		_drop_from_search(id)
	if body.has("boughtToday") and not mine.is_empty():
		mine["boughtToday"] = Js.i(body, "boughtToday")
	changed.emit()


## A listing the server says is gone (sold, cancelled, expired or unknown).
func mark_gone(listing_id: String) -> void:
	_drop_from_search(listing_id)
	changed.emit()


func _drop_from_search(listing_id: String) -> void:
	if search.is_empty():
		return
	var kept: Array = []
	for l: Dictionary in search_listings():
		if Js.s(l, "id") != listing_id:
			kept.append(l)
	search["listings"] = kept


# ------------------------------------------------------------------ notices (WS)

## market.sold {listingId, kind, goodsId, quantity, price, fee, net}: the notice text.
func on_sold(data: Dictionary) -> String:
	var known: Dictionary = find_listing(Js.s(data, "listingId"))
	var what: String = goods_name(known) if not known.is_empty() else _goods_name(Js.s(data, "kind"), Js.s(data, "goodsId"), Js.i(data, "quantity"))
	var text: String = "交易所成交：%s 以 %s 金幣售出，手續費 %s，實收 %s 金幣" % [
		what, GuildModel.num(Js.i(data, "price")), GuildModel.num(Js.i(data, "fee")), GuildModel.num(Js.i(data, "net")),
	]
	_push_notice("sold", Js.s(data, "listingId"), text)
	return text


## market.expired {listingId, returned}: returned = back in the bag; otherwise the item
## is still escrowed and "領回" (POST /market/cancel) claims it once the bag has room.
func on_expired(data: Dictionary) -> String:
	var known: Dictionary = find_listing(Js.s(data, "listingId"))
	var what: String = goods_name(known) if not known.is_empty() else "掛單物品"
	var text: String = ""
	if Js.b(data, "returned"):
		text = "交易所掛單到期未售出：%s 已退回" % what
	else:
		text = "交易所掛單到期未售出：背包已滿，%s 仍由交易所保管，請到「我的掛單」領回" % what
	_push_notice("expired", Js.s(data, "listingId"), text)
	return text


func _push_notice(kind: String, listing_id: String, text: String) -> void:
	notices.push_front({"kind": kind, "listingId": listing_id, "text": text})
	while notices.size() > MAX_NOTICES:
		notices.pop_back()
	changed.emit()


# ------------------------------------------------------------------ view text

## Display name of a listing's goods ("+2 鐵劍", "精煉礦 ×50").
func goods_name(listing: Dictionary) -> String:
	var item: Dictionary = Js.dict(listing, "item")
	if Js.s(listing, "kind") == "item" and not item.is_empty() and names != null:
		return PanelModel.item_title(item, names)
	return _goods_name(Js.s(listing, "kind"), Js.s(listing, "goodsId"), Js.i(listing, "quantity", 1))


func _goods_name(kind: String, goods_id: String, quantity: int) -> String:
	var n: String = goods_id
	match kind:
		"item":
			n = names.name_of("items", goods_id) if names != null else goods_id
		"material":
			n = str(PanelModel.MATERIAL_NAMES.get(goods_id, goods_id))
		"rune":
			n = "符文「%s」" % (names.name_of("runes", goods_id) if names != null else goods_id)
	if kind != "item" and quantity > 1:
		n += " ×%d" % quantity
	return n


## One search-result line: goods (rarity, iLv for items), price, seller.
func search_line(listing: Dictionary) -> String:
	var s: String = goods_name(listing)
	var item: Dictionary = Js.dict(listing, "item")
	if not item.is_empty():
		s += "【%s】iLv %d" % [PanelModel.rarity_name(Js.s(item, "rarity")), Js.i(item, "ilvl")]
	return "%s　%s 金幣　賣家 %s" % [s, GuildModel.num(Js.i(listing, "price")), Js.s(listing, "sellerName")]


## Detail lines of a listing: the server's item snapshot, price, seller, time left.
func detail_lines(listing: Dictionary, now_ms: int, clock_ok: bool) -> Array[String]:
	var out: Array[String] = [goods_name(listing)]
	var item: Dictionary = Js.dict(listing, "item")
	if not item.is_empty() and names != null:
		out.append_array(PanelModel.item_details(item, names))
	elif Js.s(listing, "kind") != "item":
		out.append("數量 %d" % Js.i(listing, "quantity", 1))
	out.append("售價 %s 金幣" % GuildModel.num(Js.i(listing, "price")))
	out.append("賣家 %s" % Js.s(listing, "sellerName"))
	if clock_ok:
		out.append("剩餘 %s" % time_left(Js.i(listing, "expiresAt"), now_ms))
	return out


## "47 小時 5 分" / "12 分" / "不到 1 分" until `expires_at` (server ms).
static func time_left(expires_at: int, now_ms: int) -> String:
	var mins: int = maxi(0, floori((expires_at - now_ms) / 60000.0))
	if mins <= 0:
		return "不到 1 分"
	if mins < 60:
		return "%d 分" % mins
	return "%d 小時 %d 分" % [floori(mins / 60.0), mins % 60]


## Status of an own listing (server status and escrow flag; time left on the server clock).
static func status_text(listing: Dictionary, now_ms: int, clock_ok: bool) -> String:
	var escrowed: bool = Js.b(listing, "escrowed")
	match Js.s(listing, "status"):
		"active":
			if not clock_ok:
				return "販售中"
			if Js.i(listing, "expiresAt") <= now_ms:
				return "已到期，等待退回"
			return "販售中（剩 %s）" % time_left(Js.i(listing, "expiresAt"), now_ms)
		"sold":
			return "已售出：手續費 %s，實收 %s 金幣" % [GuildModel.num(Js.i(listing, "fee")), GuildModel.num(Js.i(listing, "net"))]
		"cancelled":
			return "已下架"
		"expired":
			return "已過期：背包已滿，交易所保管中" if escrowed else "已過期，已退回"
	return Js.s(listing, "status")


## The button an own listing offers: "cancel" (active, escrowed), "claim" (expired but
## still escrowed: the bag was full), "" (closed).
static func action_for(listing: Dictionary) -> String:
	if not Js.b(listing, "escrowed"):
		return ""
	match Js.s(listing, "status"):
		"active":
			return "cancel"
		"expired":
			return "claim"
	return ""


## "掛單 3 / 10　今日已購 2 / 30 筆" from GET /market/mine.
func summary_text() -> String:
	if mine.is_empty():
		return "讀取中…"
	return "掛單 %d / %d　今日已購 %d / %d 筆（台灣時間 0 點重置）" % [
		Js.i(mine, "openCount"), Js.i(mine, "maxOpen"), Js.i(mine, "boughtToday"), Js.i(mine, "dailyPurchaseCap"),
	]


## Listing conditions as the server reports them, and whether this account meets them.
func conditions_text() -> String:
	if mine.is_empty():
		return ""
	var hours: String = num_text(Js.f(mine, "listMinPlayHours"))
	var played: String = num_text(Js.f(mine, "playHours"))
	var head: String = "上架條件：旅團 Lv %d 以上、帳號累計遊玩 %s 小時以上（目前已遊玩 %s 小時）" % [Js.i(mine, "listMinLevel"), hours, played]
	return head + ("　✓ 可以上架" if Js.b(mine, "canList") else "　✗ 尚未達成")


## Listing gates from the exported display data (ui.json "market"; the server checks them
## and /market/mine reports the player's progress): "" when unknown.
static func gates_text(names: ClientData) -> String:
	if names == null:
		return ""
	var m: Dictionary = names.record("ui", "market")
	if not m.has("listMinLevel"):
		return ""
	return "上架條件：旅團 Lv %d 以上、帳號累計遊玩 %s 小時以上。" % [Js.i(m, "listMinLevel"), num_text(Js.f(m, "listMinPlayHours"))]


## An error's details carry an allowed price range.
static func has_range(details: Dictionary) -> bool:
	return details.has("minPrice") and details.has("maxPrice")


## The price the form starts at for a fresh quote: the server's suggestion, else the recent
## median unit price times the quantity, else the floor; always inside the range.
static func prefill_price(q: Dictionary, quantity: int = 1) -> int:
	var lo: int = maxi(1, Js.i(q, "minPrice", 1))
	var hi: int = maxi(lo, Js.i(q, "maxPrice", lo))
	var p: int = lo
	if q.get("suggestedPrice", null) is float or q.get("suggestedPrice", null) is int:
		p = Js.i(q, "suggestedPrice")
	elif q.get("medianUnit", null) is float or q.get("medianUnit", null) is int:
		p = roundi(Js.f(q, "medianUnit") * maxi(1, quantity))
	return clampi(p, lo, hi)


## The quote's priceError for its queried price ("" = in range or no price asked).
static func price_error(q: Dictionary) -> String:
	var v: Variant = q.get("priceError", null)
	return str(v) if v is String else ""


func can_list() -> bool:
	return Js.b(mine, "canList")


## The allowed range of the current quote, the recent median, the fee rate and, for the
## price the quote was asked with, the server's fee and net.
func quote_text() -> String:
	if not quote_refusal.is_empty():
		return "無法上架：" + ErrorMessages.text(quote_refusal)
	if quote.is_empty():
		return "先查詢價格範圍（由伺服器依回收價與近期成交計算）"
	var lines: Array[String] = ["允許售價：%s – %s 金幣" % [GuildModel.num(Js.i(quote, "minPrice")), GuildModel.num(Js.i(quote, "maxPrice"))]]
	if quote.get("medianUnit", null) is float or quote.get("medianUnit", null) is int:
		lines.append("近期成交單價中位數：%s 金幣" % num_text(Js.f(quote, "medianUnit")))
	else:
		lines.append("近期沒有成交紀錄")
	lines.append("成交時收手續費 %s%%（由伺服器計算，從售價扣除）" % num_text(Js.f(quote, "feePct")))
	var price: int = Js.i(quote, "price")
	var fee: Dictionary = quoted_fee(price)
	if not fee.is_empty():
		lines.append("以 %s 金幣成交：手續費 %s，實收 %s 金幣（伺服器試算）" % [
			GuildModel.num(price), GuildModel.num(Js.i(fee, "fee")), GuildModel.num(Js.i(fee, "net"))])
	return "\n".join(lines)


static func num_text(v: float) -> String:
	if is_equal_approx(v, roundf(v)):
		return GuildModel.num(roundi(v))
	return "%.1f" % v


## Today's purchases reached the server's cap (GET /market/mine boughtToday /
## dailyPurchaseCap; a buy answer updates boughtToday). False until mine is loaded.
func buy_limit_reached() -> bool:
	return not mine.is_empty() and Js.i(mine, "dailyPurchaseCap") > 0 and Js.i(mine, "boughtToday") >= Js.i(mine, "dailyPurchaseCap")


## "今日購買已達上限（30/30）" ("" below the cap).
func buy_limit_text() -> String:
	if not buy_limit_reached():
		return ""
	return "今日購買已達上限（%d/%d）" % [Js.i(mine, "boughtToday"), Js.i(mine, "dailyPurchaseCap")]


## The server refused a buy with MARKET_DAILY_LIMIT: today's count is the cap.
func mark_buy_limit() -> void:
	if not mine.is_empty():
		mine["boughtToday"] = maxi(Js.i(mine, "boughtToday"), Js.i(mine, "dailyPurchaseCap"))
	changed.emit()
