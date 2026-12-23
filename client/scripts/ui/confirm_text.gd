class_name ConfirmText
extends RefCounted
## Texts of the confirmation dialogs shown before an irreversible or paid action
## (M13: soul-card extraction destroys the item, a paid respec costs gold). Pure: the pages
## pass what the server sent (costs, counts); nothing here decides an outcome.


## Soul pliers (GDD 10): the item is destroyed, every socketed card returns to the pool.
static func extract(item_title: String, card_names: Array[String], tongs: int) -> String:
	return "用 1 個抽魂鉗取出「%s」上的魂卡？\n取出：%s\n這件裝備會被毀掉，無法復原。（持有抽魂鉗 %d）" % [
		item_title, "、".join(card_names), tongs,
	]


## Card names of an item's sockets ("風車蛾魂卡（金）").
static func card_names(item: Dictionary, names: ClientData) -> Array[String]:
	var out: Array[String] = []
	for c: Dictionary in Js.dicts(Js.arr(item, "cards")):
		var n: String = names.name_of("cards", Js.s(c, "id"))
		out.append(n + ("（金）" if Js.b(c, "gold") else ""))
	return out


## Respec (GDD 2.4) once the daily free one is used: `what` is "屬性點" or "技能點".
static func paid_respec(member_text: String, what: String, cost: int) -> String:
	return "今日免費洗點已用完。\n重置 %s 的%s要花費 %s 金幣，確定嗎？" % [member_text, what, GuildModel.num(cost)]
