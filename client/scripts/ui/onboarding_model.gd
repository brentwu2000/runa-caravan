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
## An action counts only while its step is current. skip_step() ("略過此步") passes the
## current step; skip() ends the guide. Progress is kept per account in a ConfigFile under
## user:// (a server flag could replace it later); finishing or skipping marks the
## account done, and restart() (the menu's "新手引導") starts again from step 1.

signal changed

enum Step { WELCOME = 1, OPEN_PANEL = 2, EQUIP = 3, ATTRIBUTES = 4, MAP_OR_CLASS = 5, DONE = 6 }

const STEP_COUNT: int = 5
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


func _init(file_path: String = DEFAULT_PATH) -> void:
	path = file_path


# ------------------------------------------------------------------ snapshots

## The fields the guide watches, from a GET /me body.
static func snapshot_from_me(me: Dictionary) -> Dictionary:
	var p: Dictionary = Js.dict(me, "player")
	return {
		"party": Js.arr(me, "party").duplicate(true),
		"mapId": Js.s(p, "mapId"),
		"autoBuild": Js.b(p, "autoBuild"),
		"bagCount": Js.arr(me, "bag").size(),
		"gear": _gear_counts(Js.dicts(Js.arr(me, "bag"))),
	}


## The same fields from the panel's mirror of the server state.
static func snapshot_from_panel(m: PanelModel) -> Dictionary:
	return {
		"party": m.party.duplicate(true),
		"mapId": m.map_id,
		"autoBuild": m.auto_build,
		"bagCount": m.bag.size(),
		"gear": _gear_counts(m.bag),
	}


## Bag gear: {"identified": n, "unidentified": n}.
static func _gear_counts(bag: Array[Dictionary]) -> Dictionary:
	var known: int = 0
	var hidden: int = 0
	for it: Dictionary in bag:
		if not PanelModel.SLOTS.has(Js.s(it, "slot")):
			continue
		if Js.b(it, "identified", true):
			known += 1
		else:
			hidden += 1
	return {"identified": known, "unidentified": hidden}


# ------------------------------------------------------------------ persistence

## Loads this account's progress (a new account starts at step 1).
func load_account(id: String) -> void:
	account_id = id
	step = Step.WELCOME
	done = false
	skipped = false
	_last = {}
	var cfg: ConfigFile = ConfigFile.new()
	if not id.is_empty() and cfg.load(path) == OK and cfg.has_section(id):
		var saved_step: int = cfg.get_value(id, "step", Step.WELCOME)
		var saved_done: bool = cfg.get_value(id, "done", false)
		var saved_skipped: bool = cfg.get_value(id, "skipped", false)
		step = clampi(saved_step, Step.WELCOME, Step.DONE)
		done = saved_done
		skipped = saved_skipped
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
	cfg.save(path)


# ------------------------------------------------------------------ inputs

func active() -> bool:
	return not account_id.is_empty() and not done


## A server-confirmed state (snapshot_from_me / snapshot_from_panel): hints only.
func observe(snap: Dictionary) -> void:
	var hint_before: String = _hint()
	_last = snap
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
	if step >= Step.MAP_OR_CLASS:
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
