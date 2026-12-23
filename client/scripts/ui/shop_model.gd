class_name ShopModel
extends RefCounted
## NPC shop page data (M13 旅團雜貨商): the GET /shop catalogue as the server sent it. Prices,
## daily limits and remaining counts come only from the server; the page uses these helpers
## to show them and to clamp the quantity picker (the server checks everything again).

## Shown over the list: what the shop is and when the limits reset.
const INTRO: String = "用金幣購買稀有材料。每種商品每日限購，台灣時間 00:00 重置。"
## What each material is for (display only).
const USES: Dictionary = {
	"identifyScroll": "鑑定史詩以上的裝備（取代金幣鑑定）",
	"soulCrystal": "鍛冶：重鑄一條詞綴",
	"diamondChisel": "鍛冶：替史詩以上裝備加孔（最多 3 孔）",
	"guardStone": "精煉 +10 以上失敗時不降級",
	"cardTongs": "背包：取出裝備上的魂卡（裝備會毀掉）",
}

var day: String = ""
var entries: Array[Dictionary] = []
var loaded: bool = false


func load_catalogue(body: Dictionary) -> void:
	day = Js.s(body, "day")
	entries = Js.dicts(Js.arr(body, "items").duplicate(true))
	loaded = true


func entry(item_id: String) -> Dictionary:
	for e: Dictionary in entries:
		if Js.s(e, "id") == item_id:
			return e
	return {}


## After a purchase: the server's remaining count for that item.
func apply_buy(body: Dictionary) -> void:
	var e: Dictionary = entry(Js.s(body, "itemId"))
	if e.is_empty():
		return
	e["remaining"] = Js.i(body, "remaining")
	e["boughtToday"] = Js.i(e, "dailyLimit") - Js.i(body, "remaining")


## Most units the player can buy now: today's remaining count and what the gold covers.
static func max_buy(e: Dictionary, gold: int) -> int:
	var price: int = Js.i(e, "price")
	if price <= 0:
		return 0
	return maxi(0, mini(Js.i(e, "remaining"), floori(float(gold) / float(price))))


## "今日剩 3 / 5" for one entry.
static func remaining_text(e: Dictionary) -> String:
	return "今日剩 %d / %d" % [Js.i(e, "remaining"), Js.i(e, "dailyLimit")]


## Why the buy button is off ("" = it is on).
static func blocked_reason(e: Dictionary, gold: int) -> String:
	if Js.i(e, "remaining") <= 0:
		return "今日已售完"
	if gold < Js.i(e, "price"):
		return "金幣不足"
	return ""

