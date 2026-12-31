class_name PanelAcceptance
extends Node
## ROADMAP M9 acceptance run (`godot --path client -- --acceptance=m9`, dev server up):
## a fresh guest account, then only the management panel's own action methods (the same
## ones its buttons call) for: class change, stats, equip, rune, auto-cast order, card,
## refine, map change, MVP auto-go.
##
## Things idle time cannot guarantee come from the DEV-ONLY server script
## `pnpm --filter @rune/server dev:grant` (locked transaction + services/inventory.ts):
## lastSettledAt is moved back 12 h before each panel settle (like the server tests'
## clock), and one epic sword, one soul card and one rune are granted.
## Writes client/reports/m9-acceptance.json and docs/screenshots/M9-*.png, then quits
## (exit code 0 = every check passed). `--shots=<prefix>` renames the screenshots
## (default M9-; e.g. --shots=M14-art- for the art review). `--ui-gallery` also saves every
## tab and the dialogs (rename, paid respec, card extract, audio settings, guide card, a long
## status line, a toast) for the UI art review.

const SESSION_FILE: String = "user://acceptance_session.cfg"
const SHOTS: Array[String] = ["bag", "equip", "skills", "cards", "smithy", "maps"]

var main: Node
var panel: PanelWindow
var account: String = ""
var repo_root: String = ""
var checks: Array[Dictionary] = []
var _started: bool = false
var shot_prefix: String = "M9-"
var ui_gallery: bool = false
## File name of the JSON report under client/reports/.
var report_name: String = "m9-acceptance.json"


func begin(m: Node) -> void:
	main = m
	for a: String in OS.get_cmdline_user_args():
		if a.begins_with("--shots="):
			shot_prefix = a.trim_prefix("--shots=")
		elif a == "--ui-gallery":
			ui_gallery = true
	repo_root = ProjectSettings.globalize_path("res://").path_join("..").simplify_path()
	DirAccess.remove_absolute(ProjectSettings.globalize_path(SESSION_FILE))
	Session.machine.store = TokenStore.new(SESSION_FILE)
	Session.machine.state_changed.connect(_on_state)


func _on_state(s: SessionMachine.State) -> void:
	if s == SessionMachine.State.ONLINE and not _started:
		_started = true
		_run()


func check(label: String, ok: bool, detail: String = "") -> bool:
	checks.append({"step": label, "ok": ok, "detail": detail})
	print("ACCEPT %s %s %s" % ["PASS" if ok else "FAIL", label, detail])
	return ok


func _frames(n: int = 3) -> void:
	for _i: int in n:
		await get_tree().process_frame


func _wait(sec: float) -> void:
	await get_tree().create_timer(sec).timeout


## POST /idle/settle through the panel. The session's own 30 s loop can settle moments
## before (SETTLE_TOO_SOON): then waits the server's Retry-After (5 s without one), repeats
## the DEV-ONLY backdate when `backdate_hours` > 0 (the loop used up the earlier one) and
## settles again, up to `tries` times.
func settle_retry(backdate_hours: float = 0.0, tries: int = 3) -> ApiResponse:
	var r: ApiResponse = await panel.actions.settle()
	for _k: int in tries:
		if r.error_code != "SETTLE_TOO_SOON":
			break
		print("settle: SETTLE_TOO_SOON, retry after %d s" % r.retry_after_sec)
		await _wait(float(r.retry_after_sec if r.retry_after_sec > 0 else 5) + 0.5)
		if backdate_hours > 0.0:
			dev_grant(["--backdate-hours=%s" % backdate_hours])
		r = await panel.actions.settle()
	return r


func dev_grant(args: Array[String]) -> Dictionary:
	var pnpm: String = OS.get_environment("PNPM_BIN")
	if pnpm.is_empty():
		pnpm = "pnpm"
	var argv: PackedStringArray = PackedStringArray(["-C", repo_root, "--filter", "@rune/server", "-s", "dev:grant", "--account=" + account])
	argv.append_array(PackedStringArray(args))
	var out: Array = []
	var code: int = OS.execute(pnpm, argv, out, true)
	var text: String = "" if out.is_empty() else str(out[0])
	print("dev:grant %s -> %d %s" % [" ".join(args), code, text.strip_edges().get_slice("\n", text.strip_edges().get_slice_count("\n") - 1)])
	var last: String = text.strip_edges().get_slice("\n", text.strip_edges().get_slice_count("\n") - 1)
	var parsed: Variant = Js.parse(last)
	if code != 0 or not parsed is Dictionary:
		return {}
	var d: Dictionary = parsed
	return d


func _member_id(i: int) -> String:
	return Js.s(panel.model.party[i], "id")


func _runes(member: Dictionary) -> String:
	return ",".join(Js.strings(Js.arr(Js.dict(member, "skillRunes"), "heavy_slash")))


func _min_level() -> int:
	var lv: int = 999
	for c: Dictionary in panel.model.party:
		lv = mini(lv, Js.i(c, "level"))
	return lv


func _run() -> void:
	await _wait(0.5)
	var opened: Variant = main.call("open_panel")
	panel = opened
	await _frames()
	var m: PanelModel = panel.model
	account = m.account_id
	var all_recruits: bool = true
	for c: Dictionary in m.party:
		all_recruits = all_recruits and Js.s(c, "classId") == "recruit" and Js.i(c, "level") == 1
	check("new guest account (3 recruits, Lv 1)", all_recruits and m.party.size() == 3, account)

	# ---- idle time: 12 h per settlement until the party reaches Lv 10
	for i: int in 12:
		if _min_level() >= 10:
			break
		dev_grant(["--backdate-hours=12"])
		var sr: ApiResponse = await panel.actions.settle()
		print("settle %d: %s lv=%d gold=%d" % [i, sr.error_code if not sr.is_ok() else "ok", _min_level(), m.gold])
	check("party reached Lv 10 through settlements", _min_level() >= 10, "min Lv %d, gold %d, ore %d" % [_min_level(), m.gold, m.material("refine_ore")])

	# ---- 12 idle hours per settle fill the bag: make room for the dev grant and the three
	# class starter weapons (GDD class change), as online_acceptance.gd does
	if m.bag_capacity - m.bag.size() < 8:
		var room: Array[String] = []
		for it: Dictionary in m.bag.slice(0, 10):
			room.append(Js.s(it, "id"))
		var sv: ApiResponse = await panel.actions.salvage(room)
		print("salvage %d items for room: %s" % [room.size(), sv.error_code if not sv.is_ok() else "ok"])

	# ---- dev fixture: gear / card / rune that drop rates cannot guarantee
	var extra: Array[String] = ["--item=sword_10:epic:10", "--item=boots_1:common:1", "--card=windmill_moth_card:1", "--rune=split:1"]
	if m.material("refine_ore") < 1:
		extra.append("--material=refine_ore:3")
	var g: Dictionary = dev_grant(extra)
	var ids: Array[String] = Js.strings(Js.arr(g, "itemIds"))
	check("dev grant (sword, boots, card, rune)", ids.size() == 2, JSON.stringify(g))
	if ids.size() < 2:
		_finish()
		return
	var sword: String = ids[0]
	var junk: String = ids[1]
	var rr: ApiResponse = await panel.actions.refresh_me()
	panel.report(rr, "已重新整理")

	# ---- equipment & stats page: autoBuild off, class change x3, respec + allocate
	var eq: EquipTab = panel.page("equip")
	panel.select_tab("equip")
	await eq.set_auto_build(false)
	check("autoBuild off", panel.status_ok and not m.auto_build, panel.status_text)
	var classes: Array[String] = ["blade_guard", "arcanist", "ranger"]
	for i: int in 3:
		panel.select_member(_member_id(i))
		await eq.class_change(classes[i])
		check("class change %d -> %s" % [i, classes[i]], panel.status_ok and Js.s(m.party[i], "classId") == classes[i], panel.status_text)
	# class change already reset the points (autoBuild off): allocate first, then respec
	panel.select_member(_member_id(0))
	var before: int = Js.i(Js.dict(m.party[0], "allocated"), "str")
	eq.stage("str", 3)
	eq.stage("vit", 2)
	await eq.confirm_allocation()
	var after: int = Js.i(Js.dict(m.party[0], "allocated"), "str")
	check("allocate str +3 / vit +2", panel.status_ok and after == before + 3, "%s (str %d -> %d)" % [panel.status_text, before, after])
	await eq.reset_attributes()
	var reset_str: int = Js.i(Js.dict(m.party[0], "allocated"), "str")
	check("attribute respec (daily free)", panel.status_ok and reset_str == 0, "%s (str %d)" % [panel.status_text, reset_str])

	# ---- bag page: identify, quick compare, equip, filter, salvage
	var bag: BagTab = panel.page("bag")
	panel.select_tab("bag")
	bag.select_items([sword])
	await bag.identify_selected("gold")
	check("identify epic sword", panel.status_ok and Js.b(m.find_item(sword), "identified"), panel.status_text)
	await _wait(3.2)
	bag.select_items([sword])
	await bag.compare_selected()
	check("quick compare (/sim/preview)", panel.status_ok, bag.compare_label.text.replace("\n", " "))
	await bag.equip_selected()
	check("equip sword on member 0", panel.status_ok and not m.equipped(_member_id(0), "weapon").is_empty() and Js.s(m.equipped(_member_id(0), "weapon"), "id") == sword, panel.status_text)
	bag.add_rule()
	bag.set_rule_field(bag.filter_rows.size() - 1, "rarity_op", "min")
	bag.set_rule_field(bag.filter_rows.size() - 1, "rarity", "epic")
	bag.set_rule_field(bag.filter_rows.size() - 1, "action", "keep")
	bag.move_rule(bag.filter_rows.size() - 1, -(bag.filter_rows.size() - 1))
	await bag.save_filter()
	var first_rule: Dictionary = {} if m.filter_rules.is_empty() else Js.dicts(m.filter_rules)[0]
	check("save pickup filter", panel.status_ok and Js.s(Js.dict(first_rule, "when"), "minRarity") == "epic", JSON.stringify(m.filter_rules))
	bag.select_items([junk])
	await bag.salvage_selected()
	check("salvage a common item", panel.status_ok and m.find_item(junk).is_empty(), panel.status_text)

	# ---- skills page: learn, rune drag-drop target, failed drop reverts
	var sk: SkillsTab = panel.page("skills")
	panel.select_tab("skills")
	await sk.learn_skill("heavy_slash")
	check("learn heavy_slash", panel.status_ok and Js.i(Js.dict(m.party[0], "skills"), "heavy_slash") >= 1, panel.status_text)
	await sk.drop_rune("heavy_slash", 0, "split")
	check("insert rune split into heavy_slash", panel.status_ok and _runes(m.party[0]) == "split", panel.status_text)
	await sk.drop_rune("heavy_slash", 1, "split")
	check("duplicate rune rejected, UI reverted", not panel.status_ok and _runes(m.party[0]) == "split", panel.status_text)
	await sk.learn_skill("whirlwind")
	var bar0: Array[String] = PanelModel.auto_cast_order(m.party[0])
	check("learn whirlwind (default bar in skill-table order)", panel.status_ok and ",".join(bar0) == "heavy_slash,whirlwind", "%s %s" % [panel.status_text, ",".join(bar0)])
	await sk.move_skill(1, -1)
	var bar1: Array[String] = PanelModel.auto_cast_order(m.party[0])
	check("auto-cast order: whirlwind moved up", panel.status_ok and ",".join(bar1) == "whirlwind,heavy_slash", "%s %s" % [panel.status_text, ",".join(bar1)])

	# ---- cards page
	var cards: CardsTab = panel.page("cards")
	panel.select_tab("cards")
	cards.select_card("windmill_moth_card")
	cards.select_target(sword)
	await cards.insert_selected()
	var sword_cards: Array = Js.arr(m.find_item(sword), "cards")
	check("insert card into the equipped sword", panel.status_ok and sword_cards.size() == 1, panel.status_text)

	# ---- smithy page
	var smithy: SmithyTab = panel.page("smithy")
	panel.select_tab("smithy")
	smithy.select_item(sword)
	await smithy.refine_selected()
	check("refine sword", panel.status_ok and smithy.last_success and Js.i(m.find_item(sword), "refine") == 1 and Sfx.played.has("refine_success"), panel.status_text)
	await _frames(2)
	panel.capture(repo_root.path_join("docs/screenshots/%ssmithy-flash.png" % shot_prefix))

	# ---- maps page: locked map fails with a localized message, then a real change
	var maps: MapsTab = panel.page("maps")
	panel.select_tab("maps")
	var map_before: String = m.map_id
	await maps.change_map("mossgrove_hollow")
	check("locked map rejected (MAP_LOCKED), state kept", not panel.status_ok and m.map_id == map_before, panel.status_text)
	# last settlement 3 min ago -> 409 SETTLE_REQUIRED -> the panel settles and retries once
	dev_grant(["--backdate-hours=0.05"])
	await maps.change_map("wheatfield_2")
	check("change map to wheatfield_2 (after automatic settle + retry)", panel.status_ok and m.map_id == "wheatfield_2" and panel.actions.last_attempts == 2,
			"%s, attempts=%d" % [panel.status_text, panel.actions.last_attempts])

	# ---- MVP auto-go switch (stored by the server; the MVP event arrives in M10)
	await maps.set_mvp_auto_go(true)
	check("MVP auto-go on", panel.status_ok and m.mvp_auto_go and maps.mvp_toggle.button_pressed, panel.status_text)

	# ---- the server agrees (fresh GET /me)
	var me: ApiResponse = await panel.actions.refresh_me()
	var hero: Dictionary = m.party[0]
	var w: Dictionary = m.equipped(Js.s(hero, "id"), "weapon")
	check("GET /me confirms the end state", me.is_ok() and Js.s(hero, "classId") == "blade_guard" and Js.s(w, "id") == sword
			and Js.i(w, "refine") == 1 and Js.arr(w, "cards").size() == 1 and m.map_id == "wheatfield_2"
			and _runes(hero) == "split" and ",".join(PanelModel.auto_cast_order(hero)) == "whirlwind,heavy_slash"
			and m.mvp_auto_go,
			"class=%s weapon=+%d cards=%d map=%s bar=%s mvpAutoGo=%s" % [Js.s(hero, "classId"), Js.i(w, "refine"), Js.arr(w, "cards").size(), m.map_id,
				",".join(PanelModel.auto_cast_order(hero)), str(m.mvp_auto_go)])

	# ---- screenshots of every page
	await _wait(0.8)
	for t: String in SHOTS:
		panel.select_tab(t)
		if t == "bag" and not m.bag.is_empty():
			bag.select_items([Js.s(m.bag[m.bag.size() - 1], "id")])
		if t == "cards":
			cards.select_card("windmill_moth_card")
		if t == "smithy":
			smithy.select_item(sword)
		if t == "skills":
			panel.select_member(_member_id(0))
		await _frames(4)
		panel.capture(repo_root.path_join("docs/screenshots/%s%s.png" % [shot_prefix, t]))
	if ui_gallery:
		await _gallery(sword)
	_finish()


## Every remaining tab, then each dialog in its own image (dialogs are separate OS windows).
func _gallery(sword: String) -> void:
	for t: String in PanelWindow.TAB_NAMES:
		if SHOTS.has(t):
			continue
		panel.select_tab(t)
		await _wait(0.6)
		panel.capture(_shot(t))
	# a long error in the status line (trimmed with an ellipsis, full text in the tooltip)
	panel.select_tab("bag")
	await _frames(4)
	panel.show_status(ErrorMessages.text("MARKET_ITEM_RARITY") + "；" + ErrorMessages.text("RARITY_TOO_LOW"), false)
	await _frames(4)
	panel.capture(_shot("status"))
	# rename
	panel.open_rename()
	await _frames(6)
	if panel.name_dialog != null:
		_save(panel.name_dialog, "dialog-rename")
		panel.name_dialog.hide()
	# paid respec confirm (equip page) and card extract confirm (bag page)
	var equip: EquipTab = panel.pages["equip"]
	panel.select_tab("equip")
	equip.ask_confirm(ConfirmText.paid_respec(equip.member_text(equip.selected()), "屬性點", 1000 * _min_level()), func() -> void: pass)
	await _frames(6)
	_save(equip._ask_dialog, "dialog-respec")
	equip._ask_dialog.hide()
	var bag: PanelTab = panel.pages["bag"]
	panel.select_tab("bag")
	var it: Dictionary = panel.model.find_item(sword)
	bag.ask_confirm(ConfirmText.extract(PanelModel.item_title(it, panel.names), ConfirmText.card_names(it, panel.names), panel.model.material("cardTongs")), func() -> void: pass)
	await _frames(6)
	_save(bag._ask_dialog, "dialog-extract")
	bag._ask_dialog.hide()
	# audio settings
	var audio: Variant = main.call("open_audio_settings")
	await _frames(6)
	if audio is Window:
		var aw: Window = audio
		_save(aw, "dialog-audio")
		aw.queue_free()
	# the guide card (step 1 and step 3 texts)
	var guide: OnboardingWindow = OnboardingWindow.new()
	main.add_child(guide)
	guide.setup(1.0)
	var om: OnboardingModel = OnboardingModel.new("user://ui_gallery_onboarding.cfg")
	for st: int in [OnboardingModel.Step.WELCOME, OnboardingModel.Step.ATTRIBUTES]:
		om.step = st
		guide.show_step(om)
		guide.show()
		await _frames(6)
		_save(guide, "onboarding-%d" % st)
	guide.queue_free()
	# a toast on the strip
	main.call("_put_toast", "已拾取 鐵劍【史詩】iLv 10 — 背包 58 / 60", UiTheme.ACCENT)
	await _frames(6)
	var strip: Image = main.get_viewport().get_texture().get_image()
	strip.convert(Image.FORMAT_RGBA8)
	strip.save_png(_shot("toast-strip"))


func _shot(name: String) -> String:
	return repo_root.path_join("docs/screenshots/%s%s.png" % [shot_prefix, name])


func _save(w: Window, name: String) -> void:
	var img: Image = w.get_texture().get_image()
	img.convert(Image.FORMAT_RGBA8)
	img.save_png(_shot(name))
	print("capture: %s %dx%d" % [_shot(name), img.get_width(), img.get_height()])


func _finish() -> void:
	var failed: int = 0
	for c: Dictionary in checks:
		if not Js.b(c, "ok"):
			failed += 1
	var report: Dictionary = {"account": account, "checks": checks, "failed": failed, "requests": Api.client.sent_count}
	var dir: String = ProjectSettings.globalize_path("res://reports")
	DirAccess.make_dir_recursive_absolute(dir)
	var f: FileAccess = FileAccess.open(dir.path_join(report_name), FileAccess.WRITE)
	if f != null:
		f.store_string(JSON.stringify(report, "  "))
		f.close()
	print("ACCEPTANCE %s (%d checks, %d failed)" % ["OK" if failed == 0 else "FAILED", checks.size(), failed])
	get_tree().quit(0 if failed == 0 else 1)
