class_name ProgressModel
extends RefCounted
## Player-facing progress hints (2026-12-23 playtest fixes): the unspent-points badge, the
## "下一個目標" line, the settlement-retreat notice and the MVP attempt outcome. Pure
## functions over server state the client already has (GET /me, settle responses, MVP
## attempts) plus the display data; nothing here computes a game result.
##
## A "progress state" is {level, gold, party, unlockedMaps, mapId, autoBuild}: built from
## /me, updated by every settlement and by the open panel's PanelModel.
##
## The only local record is which MVPs this account has defeated (a display flag for the
## demo-complete message and the next goal; the server keeps the attempts themselves).

const PATH: String = "user://progress.cfg"


# ------------------------------------------------------------------ state

static func state_from_me(me: Dictionary) -> Dictionary:
	var p: Dictionary = Js.dict(me, "player")
	return {
		"level": Js.i(p, "level"),
		"gold": Js.i(p, "gold"),
		"party": Js.dicts(Js.arr(me, "party")),
		"unlockedMaps": Js.strings(Js.arr(p, "unlockedMaps")),
		"mapId": Js.s(p, "mapId"),
		"autoBuild": Js.b(p, "autoBuild"),
		"bagCount": Js.arr(me, "bag").size(),
		"bagCapacity": Js.i(p, "bagCapacity"),
	}


## A settle response's state on top of `state` (autoBuild is not in it: kept).
static func merge_settle(state: Dictionary, response: Dictionary) -> Dictionary:
	var out: Dictionary = state.duplicate(true)
	var st: Dictionary = Js.dict(response, "state")
	if st.is_empty():
		return out
	out["level"] = Js.i(st, "level")
	out["gold"] = Js.i(st, "gold")
	var party: Array[Dictionary] = Js.dicts(Js.arr(st, "party"))
	if not party.is_empty():
		out["party"] = party
	if st.has("unlockedMaps"):
		out["unlockedMaps"] = Js.strings(Js.arr(st, "unlockedMaps"))
	if st.has("mapId"):
		out["mapId"] = Js.s(st, "mapId")
	if st.has("bagCount"):
		out["bagCount"] = Js.i(st, "bagCount")
	return out


static func state_from_panel(m: PanelModel) -> Dictionary:
	return {
		"level": m.level,
		"gold": m.gold,
		"party": m.party.duplicate(true),
		"unlockedMaps": m.unlocked_maps.duplicate(),
		"mapId": m.map_id,
		"autoBuild": m.auto_build,
		"bagCount": m.bag.size(),
		"bagCapacity": m.bag_capacity,
	}


# ------------------------------------------------------------------ unspent points

## Total unspent points: {"attr": n, "skill": n}.
static func unspent(state: Dictionary) -> Dictionary:
	var attr: int = 0
	var skill: int = 0
	for c: Dictionary in Js.dicts(Js.arr(state, "party")):
		attr += Js.i(c, "attributePoints")
		skill += Js.i(c, "skillPoints")
	return {"attr": attr, "skill": skill}


## Automatic allocation is off and some member has points left.
static func needs_allocation(state: Dictionary) -> bool:
	if Js.b(state, "autoBuild"):
		return false
	var u: Dictionary = unspent(state)
	return Js.i(u, "attr") + Js.i(u, "skill") > 0


static func attr_pending(state: Dictionary) -> bool:
	return not Js.b(state, "autoBuild") and Js.i(unspent(state), "attr") > 0


static func skill_pending(state: Dictionary) -> bool:
	return not Js.b(state, "autoBuild") and Js.i(unspent(state), "skill") > 0


## Strip badge text ("" = no badge).
static func badge_text(state: Dictionary) -> String:
	return "未配點" if needs_allocation(state) else ""


## Per member: "劍衛：屬性 40、技能 40".
static func badge_tooltip(state: Dictionary, names: ClientData) -> String:
	var lines: Array[String] = ["有隊員的點數還沒分配（自動配點已關閉）："]
	var members: Array[Dictionary] = Js.dicts(Js.arr(state, "party"))
	members.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return Js.i(a, "slot") < Js.i(b, "slot"))
	for c: Dictionary in members:
		var a: int = Js.i(c, "attributePoints")
		var s: int = Js.i(c, "skillPoints")
		if a + s <= 0:
			continue
		var cls: String = Js.s(c, "classId")
		lines.append("%s Lv %d：屬性 %d、技能 %d" % [names.name_of("classes", cls) if names != null else cls, Js.i(c, "level"), a, s])
	lines.append("到面板「裝備與屬性」「技能與符文」分配，或打開「升級時自動配點與學技能」。")
	return "\n".join(lines)


# ------------------------------------------------------------------ next goal

## The first map with an MVP in data order: the demo's goal ({mapId, mvpId} or {}).
static func demo_mvp(names: ClientData) -> Dictionary:
	if names == null:
		return {}
	for mp: Dictionary in names.rows("maps"):
		var mvp: String = Js.s(mp, "mvpId")
		if not mvp.is_empty():
			return {"mapId": Js.s(mp, "id"), "mvpId": mvp}
	return {}


## A member who can change class now: the server's /me `promotable` when present (M20),
## else level reached for a next class (older payloads, settle states).
static func class_change_ready(state: Dictionary, names: ClientData) -> bool:
	for c: Dictionary in Js.dicts(Js.arr(state, "party")):
		if c.has("promotable"):
			if not Js.arr(c, "promotable").is_empty():
				return true
			continue
		for nxt: Dictionary in PanelModel.next_classes(Js.s(c, "classId"), names):
			if Js.b(nxt, "enabled", true) and not PanelModel.class_gated(Js.s(nxt, "id"), names) and Js.i(c, "level") >= Js.i(nxt, "unlockLevel"):
				return true
	return false


## Whether a member can be promoted into an advanced class now (/me `promotable`).
static func promotion_ready(state: Dictionary, names: ClientData) -> bool:
	for c: Dictionary in Js.dicts(Js.arr(state, "party")):
		for id: String in Js.strings(Js.arr(c, "promotable")):
			if PanelModel.is_promotion(Js.s(c, "classId"), id, names):
				return true
	return false


## Levels the closest base-class member still needs for a promotion when it is near (within
## PROMOTION_SOON levels and an advanced class is open in this build); 0 otherwise.
const PROMOTION_SOON: int = 5
static func promotion_soon(state: Dictionary, names: ClientData) -> int:
	var best: int = 0
	for c: Dictionary in Js.dicts(Js.arr(state, "party")):
		for nxt: Dictionary in PanelModel.next_classes(Js.s(c, "classId"), names):
			if not PanelModel.is_promotion(Js.s(c, "classId"), Js.s(nxt, "id"), names) or PanelModel.class_gated(Js.s(nxt, "id"), names):
				continue
			var gap: int = Js.i(nxt, "unlockLevel") - Js.i(c, "level")
			if gap > 0 and gap <= PROMOTION_SOON:
				best = gap if best == 0 else mini(best, gap)
	return best


## One short line: what to aim for next ("" when nothing is known yet).
static func next_goal(state: Dictionary, names: ClientData, defeated: Array[String]) -> String:
	if names == null or Js.arr(state, "party").is_empty():
		return ""
	if needs_allocation(state):
		return "下一個目標：分配隊員的屬性 / 技能點數（或打開自動配點）"
	if class_change_ready(state, names):
		if promotion_ready(state, names):
			return "下一個目標：在「裝備與屬性」為 Lv %d 的隊員晉升進階職業（保留等級與裝備，+技能點）" % PanelModel.promotion_level(names)
		return "下一個目標：在「裝備與屬性」為已達轉職等級的隊員轉職"
	var soon: int = promotion_soon(state, names)
	if soon > 0:
		return "下一個目標：隊員 Lv %d 可晉升進階職業（還差 %d 級）" % [PanelModel.promotion_level(names), soon]
	var unlocked: Array[String] = Js.strings(Js.arr(state, "unlockedMaps"))
	var demo: Dictionary = demo_mvp(names)
	var demo_mvp_id: String = Js.s(demo, "mvpId")
	if not demo.is_empty() and unlocked.has(Js.s(demo, "mapId")) and not defeated.has(demo_mvp_id):
		return "下一個目標：擊敗 MVP「%s」（%s；出現時按「挑戰」）" % [names.name_of("monsters", demo_mvp_id), names.name_of("maps", Js.s(demo, "mapId"))]
	var newest: String = ""
	for mp: Dictionary in names.rows("maps"):
		if unlocked.has(Js.s(mp, "id")):
			newest = Js.s(mp, "id")
	if not newest.is_empty() and newest != Js.s(state, "mapId"):
		return "下一個目標：到「地圖」前往新解鎖的「%s」" % names.name_of("maps", newest)
	for mp: Dictionary in names.rows("maps"):
		var id: String = Js.s(mp, "id")
		if unlocked.has(id):
			continue
		var after: String = Js.s(mp, "unlockAfter")
		if not after.is_empty() and not unlocked.has(after):
			continue
		var lr: Array = Js.arr(mp, "levelRange")
		var need: int = roundi(str(lr[0]).to_float()) if lr.size() > 0 else 0
		var mvp: String = Js.s(mp, "mvpId")
		var extra: String = "（MVP「%s」出沒）" % names.name_of("monsters", mvp) if not mvp.is_empty() else ""
		return "下一個目標：旅團 Lv %d 解鎖「%s」%s" % [need, names.name_of("maps", id), extra]
	if not demo_mvp_id.is_empty() and defeated.has(demo_mvp_id):
		return "試玩目標已完成！繼續掛機、收集裝備與魂卡吧。"
	return ""


# ------------------------------------------------------------------ settlement / MVP notices

## The server moved the party back along the unlock chain (GDD 5.5); "" otherwise.
## summary.retreat {fromMapId, toMapId, reason?} is present only on the settlement that
## retreated; older servers: summary.fallback with requestedMapId != mapId.
static func retreat_text(summary: Dictionary, names: ClientData) -> String:
	var from_id: String = ""
	var to_id: String = ""
	var reason: String = ""
	var rt: Dictionary = Js.dict(summary, "retreat")
	if not rt.is_empty():
		from_id = Js.s(rt, "fromMapId")
		to_id = Js.s(rt, "toMapId")
		reason = Js.s(rt, "reason")
	elif not summary.has("memberLevels") and Js.b(summary, "fallback"):
		from_id = Js.s(summary, "requestedMapId")
		to_id = Js.s(summary, "mapId")
		reason = Js.s(summary, "stuckReason")
	if from_id.is_empty() or from_id == to_id:
		return ""
	var nm: Callable = func(id: String) -> String: return names.name_of("maps", id) if names != null else id
	var why: String = ""
	var st: Array = PanelModel.STUCK_TEXT.get(reason, [])
	if st.size() > 0:
		why = "（%s）" % str(st[0])
	return "「%s」打不過%s，旅團暫退「%s」掛機（見面板「地圖」頁）" % [nm.call(from_id), why, nm.call(to_id)]


## Key of a retreat so the notice shows once: the explicit summary.retreat is per
## settlement (always new); the fallback flag repeats every settlement while it lasts.
static func retreat_key(summary: Dictionary) -> String:
	if not Js.dict(summary, "retreat").is_empty():
		return ""
	if not Js.b(summary, "fallback"):
		return ""
	return "%s>%s" % [Js.s(summary, "requestedMapId"), Js.s(summary, "mapId")]


## {"ok": killed, "text": full line, "note": the part the stage's result banner (MvpModel
## result_text: time, damage, drops) does not already say; "" = nothing to add}.
## `first_clear`: the demo MVP fell for the first time on this account.
const FIRST_KILL_LATER: String = "全服首殺與傷害第一在活動結束時結算，獎勵另行通知。"


static func attempt_outcome(attempt: Dictionary, names: ClientData, state: Dictionary, first_clear: bool) -> Dictionary:
	var id: String = Js.s(attempt, "mvpId")
	var n: String = names.name_of("monsters", id) if names != null else id
	if Js.b(attempt, "killed"):
		var t: String = "擊倒 MVP「%s」！（%.1f 秒）" % [n, Js.f(attempt, "seconds")]
		var note: String = ""
		if first_clear:
			note = "試玩目標完成，感謝遊玩！"
			t += "　" + note
		# the first kill / top damage are decided when the window closes (a notice follows)
		t += "　" + FIRST_KILL_LATER
		return {"ok": true, "text": t, "note": note}
	var why: String = "隊伍全滅" if Js.b(attempt, "wiped") else "%.0f 秒內沒能擊倒（時間到）" % Js.f(attempt, "seconds")
	var tip: String = "先分配屬性 / 技能點數" if needs_allocation(state) else "換上更好的裝備、轉職或多升幾級"
	return {"ok": false, "text": "挑戰「%s」失敗：%s。建議：%s。" % [n, why, tip], "note": "失敗原因：%s。建議：%s。" % [why, tip]}


# ------------------------------------------------------------------ bag

## The bag is at capacity (server numbers: bagCount, bagCapacity); "" otherwise.
## `destroyed`: stored items the server's full-bag rule salvaged in this settlement
## (state.destroyedItemIds; fallback only); `salvaged`: summary.bagFullSalvaged, all items
## the full-bag rule salvaged (drops and pushed-out bag items; -1 = older server).
static func bag_full_text(bag_count: int, capacity: int, destroyed: int = 0, salvaged: int = -1) -> String:
	if salvaged > 0:
		# the server's count already includes stored items the full-bag rule pushed out
		return "背包已滿，%d 件掉落已自動分解。記得整理背包。" % salvaged
	if capacity <= 0 or (bag_count < capacity and destroyed <= 0):
		return ""
	var t2: String = "背包已滿（%d / %d），之後保留的掉落會自動分解" % [bag_count, capacity]
	if destroyed > 0:
		t2 += "；這次有 %d 件背包裝備被分解" % destroyed
	return t2 + "。記得整理背包。"


# ------------------------------------------------------------------ local record

static func load_defeated(account_id: String, path: String = PATH) -> Array[String]:
	var out: Array[String] = []
	var cfg: ConfigFile = ConfigFile.new()
	if account_id.is_empty() or cfg.load(path) != OK:
		return out
	var v: Variant = cfg.get_value(account_id, "mvp_defeated", [])
	if v is Array:
		for x: Variant in v:
			out.append(str(x))
	return out


static func save_defeated(account_id: String, defeated: Array[String], path: String = PATH) -> void:
	if account_id.is_empty():
		return
	var cfg: ConfigFile = ConfigFile.new()
	cfg.load(path)
	cfg.set_value(account_id, "mvp_defeated", defeated)
	cfg.save(path)


## MVP card screenshots already taken (GDD 10), by event id, newest last; at most
## MAX_SHOT_IDS per account so the file stays small.
const MAX_SHOT_IDS: int = 50


static func load_card_shots(account_id: String, path: String = PATH) -> Array[String]:
	var out: Array[String] = []
	var cfg: ConfigFile = ConfigFile.new()
	if account_id.is_empty() or cfg.load(path) != OK:
		return out
	var v: Variant = cfg.get_value(account_id, "mvp_card_shots", [])
	if v is Array:
		for x: Variant in v:
			out.append(str(x))
	return out


## Records `event_id` as shot; false when it already was (no second screenshot).
static func mark_card_shot(account_id: String, event_id: String, path: String = PATH) -> bool:
	if account_id.is_empty() or event_id.is_empty():
		return false
	var ids: Array[String] = load_card_shots(account_id, path)
	if ids.has(event_id):
		return false
	ids.append(event_id)
	while ids.size() > MAX_SHOT_IDS:
		ids.remove_at(0)
	var cfg: ConfigFile = ConfigFile.new()
	cfg.load(path)
	cfg.set_value(account_id, "mvp_card_shots", ids)
	cfg.save(path)
	return true
