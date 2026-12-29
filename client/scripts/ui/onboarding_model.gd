class_name OnboardingModel
extends RefCounted
## The 5-step new-player guide (ROADMAP M13) as a pure state machine: no nodes, no
## network. The guide only teaches; it never changes game state. Steps 3-5 advance only
## on a write the server accepted for the player (PanelActions.confirmed: the request the
## panel sent, after its response was applied); state that merely arrives through a
## settlement or GET /me (e.g. a settlement retreat rewriting mapId, GDD 5.5; automatic
## point allocation) never completes a step. Snapshots of /me or the PanelModel only feed
## the hints.
##
## 1 WELCOME       the strip (party, level, gold, link); "下一步" (nothing to do yet)
## 2 OPEN_PANEL    the management panel is open and its /me loaded
## 3 EQUIP         an accepted POST /party/equip that puts an item on (re-equipping the
##                 same item counts)
## 4 ATTRIBUTES    an accepted POST /party/stats: allocate, auto, or autoBuild turned on;
##                 or "保持自動配點" while the server says autoBuild is on (automatic
##                 allocation is the default, easy path: turning it off never completes
##                 the step, so nobody leaves the guide with points silently piling up)
## 5 MAP_OR_CLASS  an accepted POST /idle/map or POST /party/class-change
##
## Step 3 deferral: when the bag has gear but none of it fits any current member (early
## drops such as a shield or quiver are class gear; display check only, see
## PanelModel.class_can_use), the guide moves on to steps 4-5 and comes back to step 3
## after step 5 (typically a class change); a second time there it waits with a hint (the
## player may skip). The snapshot's "equippable" count drives it (-1 = unknown: no
## deferral).
##
## An action counts only while its step is current. skip_step() ("略過此步") passes the
## current step; skip() ends the guide. Progress is kept per account in a ConfigFile under
## user:// (a server flag could replace it later); finishing or skipping marks the
## account done, and restart() (the menu's "新手引導") starts again from step 1.

signal changed

enum Step { WELCOME = 1, OPEN_PANEL = 2, EQUIP = 3, ATTRIBUTES = 4, MAP_OR_CLASS = 5, DONE = 6 }

const STEP_COUNT: int = 5
const DEFERRED_NOTE: String = "（第 3 步「換上掉落的裝備」先略過：目前的掉落要轉職後才能裝備，完成第 5 步後會回到第 3 步。）"
const DEFERRED_HINT: String = "目前的掉落要轉職後才能裝備，可先略過此步，轉職後再回來。"
const DEFAULT_PATH: String = "user://onboarding.cfg"

const TITLES: Dictionary = {
	Step.WELCOME: "歡迎來到符文旅團",
	Step.OPEN_PANEL: "打開管理面板",
	Step.EQUIP: "換上掉落的裝備",
	Step.ATTRIBUTES: "屬性與技能點數",
	Step.MAP_OR_CLASS: "換地圖或轉職",
}
const BODIES: Dictionary = {
	Step.WELCOME: "工作列上的小隊會自己打怪。右邊的框顯示旅團等級、金幣與連線狀態；伺服器每 30 秒結算一次收穫，關掉遊戲也照算。",
	Step.OPEN_PANEL: "點右邊框裡的選單按鈕，選「開啟面板」。背包、裝備、技能、地圖都在面板裡。",
	Step.EQUIP: "到「背包」頁選一件裝備，按「一鍵比較」看 DPS 變化，再按「裝備」換上。",
	Step.ATTRIBUTES: "「升級時自動配點與學技能」預設開啟：隊員升級時伺服器自動配點、學技能，最省事。按「保持自動配點」完成這一步；想自己配就關掉它，用 + / − 配點再按「確認配點」。",
	Step.MAP_OR_CLASS: "到「地圖」頁換到已解鎖的下一張地圖；隊員 Lv 10 起也可以在「裝備與屬性」頁轉職。",
}
## Which panel tab each step points at ("" = the strip).
const TABS: Dictionary = {
	Step.WELCOME: "", Step.OPEN_PANEL: "", Step.EQUIP: "bag", Step.ATTRIBUTES: "equip", Step.MAP_OR_CLASS: "maps",
}

var account_id: String = ""
var step: int = Step.WELCOME
var done: bool = false
var skipped: bool = false
var panel_open: bool = false
var path: String = DEFAULT_PATH
var _last: Dictionary = {}
## Step 3 was put off for lack of usable gear; `back_to_equip`: steps 4-5 are done and
## the guide returned to step 3 (it ends after it).
var equip_deferred: bool = false
var back_to_equip: bool = false


func _init(file_path: String = DEFAULT_PATH) -> void:
	path = file_path


# ------------------------------------------------------------------ snapshots

## The fields the guide watches, from a GET /me body (`names`: exported data for the
## "equippable" display count; null = unknown).
static func snapshot_from_me(me: Dictionary, names: ClientData = null) -> Dictionary:
	var p: Dictionary = Js.dict(me, "player")
	var party: Array = Js.arr(me, "party")
	return {
		"party": party.duplicate(true),
		"mapId": Js.s(p, "mapId"),
		"autoBuild": Js.b(p, "autoBuild"),
		"bagCount": Js.arr(me, "bag").size(),
		"gear": _gear_counts(Js.dicts(Js.arr(me, "bag")), party, names),
		"promotionLevel": PanelModel.promotion_level(names) if names != null else 0,
	}


## The same fields from the panel's mirror of the server state.
static func snapshot_from_panel(m: PanelModel, names: ClientData = null) -> Dictionary:
	return {
		"party": m.party.duplicate(true),
		"mapId": m.map_id,
		"autoBuild": m.auto_build,
		"bagCount": m.bag.size(),
		"gear": _gear_counts(m.bag, m.party, names),
		"promotionLevel": PanelModel.promotion_level(names) if names != null else 0,
	}


## Bag gear: {"identified": n, "unidentified": n, "equippable": n (some member could wear
## it; -1 without names)}.
static func _gear_counts(bag: Array[Dictionary], party: Array = [], names: ClientData = null) -> Dictionary:
	var known: int = 0
	var hidden: int = 0
	var usable: int = 0
	for it: Dictionary in bag:
		if not PanelModel.SLOTS.has(Js.s(it, "slot")):
			continue
		if Js.b(it, "identified", true):
			known += 1
		else:
			hidden += 1
		if names != null and PanelModel.party_can_use(names, party, it):
			usable += 1
	return {"identified": known, "unidentified": hidden, "equippable": usable if names != null else -1}


## The bag has gear and none of it fits the current party (known only with names).
static func nothing_equippable(snap: Dictionary) -> bool:
	var gear: Dictionary = Js.dict(snap, "gear")
	return Js.i(gear, "equippable", -1) == 0 and Js.i(gear, "identified") + Js.i(gear, "unidentified") > 0


# ------------------------------------------------------------------ persistence

## Loads this account's progress (a new account starts at step 1).
func load_account(id: String) -> void:
	account_id = id
	step = Step.WELCOME
	done = false
	skipped = false
	equip_deferred = false
	back_to_equip = false
	_last = {}
	var cfg: ConfigFile = ConfigFile.new()
	if not id.is_empty() and cfg.load(path) == OK and cfg.has_section(id):
		var saved_step: int = cfg.get_value(id, "step", Step.WELCOME)
		var saved_done: bool = cfg.get_value(id, "done", false)
		var saved_skipped: bool = cfg.get_value(id, "skipped", false)
		step = clampi(saved_step, Step.WELCOME, Step.DONE)
		done = saved_done
		skipped = saved_skipped
		var saved_deferred: bool = cfg.get_value(id, "equip_deferred", false)
		var saved_back: bool = cfg.get_value(id, "back_to_equip", false)
		equip_deferred = saved_deferred
		back_to_equip = saved_back
	if done:
		step = Step.DONE
	changed.emit()


func save() -> void:
	if account_id.is_empty():
		return
	var cfg: ConfigFile = ConfigFile.new()
	cfg.load(path)
	cfg.set_value(account_id, "step", step)
	cfg.set_value(account_id, "done", done)
	cfg.set_value(account_id, "skipped", skipped)
	cfg.set_value(account_id, "equip_deferred", equip_deferred)
	cfg.set_value(account_id, "back_to_equip", back_to_equip)
	cfg.save(path)


# ------------------------------------------------------------------ inputs

func active() -> bool:
	return not account_id.is_empty() and not done


## A server-confirmed state (snapshot_from_me / snapshot_from_panel): hints, and the
## step 3 deferral (it reorders the steps; it never completes one).
func observe(snap: Dictionary) -> void:
	var hint_before: String = _hint()
	_last = snap
	if active() and step == Step.EQUIP and not back_to_equip and nothing_equippable(snap):
		equip_deferred = true
		_go(Step.ATTRIBUTES)
		return
	if _hint() != hint_before:
		changed.emit()


## A write the server accepted (PanelActions.confirmed): kind "equip" | "stats" |
## "class" | "map" and the request body sent.
func action_confirmed(kind: String, request: Dictionary) -> void:
	if not active():
		return
	var counts: bool = false
	match step:
		Step.EQUIP:
			counts = kind == "equip" and request.get("itemId", null) is String and not Js.s(request, "itemId").is_empty()
		Step.ATTRIBUTES:
			var action: String = Js.s(request, "action")
			counts = kind == "stats" and (action in ["allocate", "auto"] or (action == "autoBuild" and Js.b(request, "enabled")))
		Step.MAP_OR_CLASS:
			counts = kind == "map" or kind == "class"
	if counts:
		_next()


## The welcome's "下一步"; on step 4 "保持自動配點" (only while the server state says
## automatic allocation is on).
func acknowledge() -> void:
	if not active():
		return
	if step == Step.WELCOME:
		_go(Step.OPEN_PANEL)
		_advance()
	elif step == Step.ATTRIBUTES and can_keep_auto():
		_next()


## Step 4 can be confirmed with automatic allocation as it is.
func can_keep_auto() -> bool:
	return step == Step.ATTRIBUTES and not _last.is_empty() and Js.b(_last, "autoBuild")


## The panel opened (`loaded`: its /me arrived) or closed.
func set_panel_open(is_open: bool, loaded: bool = true) -> void:
	panel_open = is_open and loaded
	_advance()


## "略過此步": the current step counts as done (the welcome has "下一步" instead).
func skip_step() -> void:
	if active() and step != Step.WELCOME:
		_next()


func skip() -> void:
	if account_id.is_empty() or done:
		return
	skipped = true
	done = true
	step = Step.DONE
	save()
	changed.emit()


## The menu's "新手引導": from step 1 again (also after finishing or skipping).
func restart() -> void:
	if account_id.is_empty():
		return
	done = false
	skipped = false
	equip_deferred = false
	back_to_equip = false
	_go(Step.WELCOME)


# ------------------------------------------------------------------ views

func title() -> String:
	if done:
		return ""
	return "新手引導 %d / %d：%s" % [step, STEP_COUNT, str(TITLES.get(step, ""))]


func body() -> String:
	if done:
		return ""
	var text: String = str(BODIES.get(step, ""))
	if equip_deferred and not back_to_equip and (step == Step.ATTRIBUTES or step == Step.MAP_OR_CLASS):
		text += "\n" + DEFERRED_NOTE
	var hint: String = _hint()
	return text if hint.is_empty() else "%s\n%s" % [text, hint]


func tab() -> String:
	return str(TABS.get(step, ""))


## A line from the latest server state that helps with the current step.
func _hint() -> String:
	match step:
		Step.EQUIP:
			var gear: Dictionary = Js.dict(_last, "gear")
			if _last.is_empty():
				return ""
			if Js.i(_last, "bagCount") == 0:
				return "背包還是空的：等下一次結算的掉落。"
			if nothing_equippable(_last):
				return DEFERRED_HINT
			if Js.i(gear, "identified") == 0 and Js.i(gear, "unidentified") > 0:
				return "背包裡的裝備都還沒鑑定：先選一件按「鑑定（金幣）」，鑑定後才能裝備。"
			if Js.i(gear, "identified") == 0:
				return "背包裡還沒有裝備：等下一次結算的掉落。"
		Step.ATTRIBUTES:
			if _last.is_empty():
				return ""
			if Js.b(_last, "autoBuild"):
				return "自動配點：開（建議）"
			var pts: int = 0
			for c: Dictionary in Js.dicts(Js.arr(_last, "party")):
				pts += Js.i(c, "attributePoints") + Js.i(c, "skillPoints")
			if pts > 0:
				return "自動配點：關。還有 %d 點沒配：配完按「確認配點」，或重新打開自動配點。" % pts
			return "自動配點：關。之後有未配點數時，工作列會顯示「未配點」。"
		Step.MAP_OR_CLASS:
			# the server lists an advanced class (M20: promotionLevel from the exported classes;
			# `promotable` never holds a demo-gated one)
			var promo_lv: int = Js.i(_last, "promotionLevel")
			for c: Dictionary in Js.dicts(Js.arr(_last, "party")):
				if promo_lv > 0 and Js.i(c, "level") >= promo_lv and not Js.arr(c, "promotable").is_empty():
					return "已有隊員達到 Lv %d，可以晉升進階職業了（保留等級與裝備）。" % promo_lv
			if max_level(_last) >= 10:
				return "已有隊員達到 Lv 10，可以轉職了。"
	return ""


# ------------------------------------------------------------------ steps

static func max_level(snap: Dictionary) -> int:
	var lv: int = 0
	for c: Dictionary in Js.dicts(Js.arr(snap, "party")):
		lv = maxi(lv, Js.i(c, "level"))
	return lv


## Steps that complete on state rather than on a write (only the panel).
func _advance() -> void:
	if active() and step == Step.OPEN_PANEL and panel_open:
		_next()


func _next() -> void:
	if step == Step.MAP_OR_CLASS and equip_deferred and not back_to_equip:
		# steps 4-5 done: back to the put-off equip step (it ends the guide)
		back_to_equip = true
		_go(Step.EQUIP)
		return
	if step >= Step.MAP_OR_CLASS or (step == Step.EQUIP and back_to_equip):
		done = true
		step = Step.DONE
		save()
		changed.emit()
		return
	_go(step + 1)
	_advance()


func _go(s: int) -> void:
	step = s
	save()
	changed.emit()
