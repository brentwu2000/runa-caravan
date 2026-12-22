class_name OnboardingAcceptance
extends Node
## ROADMAP M13 "新手引導 5 步" acceptance run (`godot --path client -- --acceptance=m13`,
## dev server up): a fresh guest account walks the 5 guide steps through the same methods
## the buttons call, and each step must advance only once the server confirmed the action:
##
## 1 the guide shows on the strip (HUD framed) -> "下一步"
## 2 the menu button is framed -> open the panel
## 3 idle time (dev:grant --backdate-hours, then the panel's settle) drops gear ->
##   identify -> quick compare (must not advance) -> equip
## 4 autoBuild off on the equipment & stats page
## 5 idle time until a second map unlocks -> change map; the guide closes
## then: progress persisted (done), the menu's "新手引導" restarts it, "跳過引導" ends it;
## the session stays online the whole time (the guide never blocks settlement).
## Writes client/reports/m13-acceptance.json and docs/screenshots/M13-onboarding-{1..5}.png
## (the guide card beside the framed window), then quits (exit 0 = every check passed).

const SESSION_FILE: String = "user://acceptance13_session.cfg"
const GUIDE_FILE: String = "user://onboarding-acceptance.cfg"
const BACKDROP: Color = Color("3b4a5c")
## GUIDE in main.gd's MenuId.
const MENU_GUIDE: int = 5

var main: Node
var ob: Onboarding
var panel: PanelWindow
var account: String = ""
var repo_root: String = ""
var checks: Array[Dictionary] = []
var loop_settles: int = 0
var left_online: int = 0
var _started: bool = false
var compare_ok: bool = false
var compare_text: String = ""


func begin(m: Node) -> void:
	main = m
	repo_root = ProjectSettings.globalize_path("res://").path_join("..").simplify_path()
	DirAccess.remove_absolute(ProjectSettings.globalize_path(SESSION_FILE))
	DirAccess.remove_absolute(ProjectSettings.globalize_path(GUIDE_FILE))
	Session.machine.store = TokenStore.new(SESSION_FILE)
	Session.machine.state_changed.connect(_on_state)
	Session.machine.settled.connect(func(_r: Dictionary) -> void: loop_settles += 1)


func _on_state(s: SessionMachine.State) -> void:
	if _started and s != SessionMachine.State.ONLINE:
		left_online += 1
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


func dev_grant(args: Array[String]) -> Dictionary:
	var pnpm: String = OS.get_environment("PNPM_BIN")
	if pnpm.is_empty():
		pnpm = "pnpm"
	var argv: PackedStringArray = PackedStringArray(["-C", repo_root, "--filter", "@rune/server", "-s", "dev:grant", "--account=" + account])
	argv.append_array(PackedStringArray(args))
	var out: Array = []
	var code: int = OS.execute(pnpm, argv, out, true)
	var text: String = "" if out.is_empty() else str(out[0]).strip_edges()
	var last: String = text.get_slice("\n", text.get_slice_count("\n") - 1)
	print("dev:grant %s -> %d %s" % [" ".join(args), code, last])
	var parsed: Variant = Js.parse(last)
	if code != 0 or not parsed is Dictionary:
		return {}
	var d: Dictionary = parsed
	return d


func _model() -> OnboardingModel:
	return ob.model


func _window_up() -> bool:
	return ob.window != null and is_instance_valid(ob.window) and ob.window.visible


func _run() -> void:
	await _wait(1.0)
	var got: Variant = main.get("onboarding")
	ob = got
	if ob == null:
		check("onboarding node exists", false)
		_finish()
		return
	var g: OnboardingModel = _model()
	account = g.account_id
	await _frames(4)

	# ---- 1: welcome on the strip
	check("1 fresh guest: guide at step 1, card shown, HUD framed",
			g.step == OnboardingModel.Step.WELCOME and _window_up() and ob.strip_highlight.rects().size() == 1,
			"%s | %s" % [g.title(), account])
	_shot_strip(1)
	# the idle loop keeps settling while the card is up (a fresh account's first settle is
	# SETTLE_TOO_SOON; the next one follows within 30 s)
	var t0: int = Time.get_ticks_msec()
	while loop_settles == 0 and Time.get_ticks_msec() - t0 < 45000:
		await _wait(0.5)
	check("1 idle settlement runs while the guide is shown", loop_settles > 0 and g.step == OnboardingModel.Step.WELCOME and _window_up(),
			"%d loop settle(s) in %.1f s" % [loop_settles, (Time.get_ticks_msec() - t0) / 1000.0])
	ob.window.next_button.pressed.emit()
	await _frames(4)

	# ---- 2: open the panel
	check("2 step 2 after 下一步, menu button framed", g.step == OnboardingModel.Step.OPEN_PANEL and ob.strip_highlight.rects().size() == 1
			and not ob.window.next_button.visible, g.title())
	_shot_strip(2)
	var opened: Variant = main.call("open_panel")
	panel = opened
	await _frames(6)
	check("2->3 panel open with /me: step 3, strip frame cleared", g.step == OnboardingModel.Step.EQUIP and ob.strip_highlight.rects().is_empty(), g.title())
	var m: PanelModel = panel.model

	# ---- 3: a dropped item, quick compare, equip
	var bag: BagTab = panel.page("bag")
	panel.select_tab("bag")
	var candidates: Array[String] = _equippable(m)
	for i: int in 6:
		if not candidates.is_empty():
			break
		dev_grant(["--backdate-hours=3"])
		var sr: ApiResponse = await panel.actions.settle()
		candidates = _equippable(m)
		print("settle %d: %s bag=%d equippable=%d" % [i, "ok" if sr.is_ok() else sr.error_code, m.bag.size(), candidates.size()])
	# drops arrive unidentified (identify on the bag page, gold) and some are class-bound:
	# compare and equip each until the server accepts one; a dev item only as a fallback
	for id: String in _unidentified(m):
		bag.select_items([id])
		await bag.identify_selected("gold")
		print("identify %s: %s" % [id, panel.status_text])
	candidates = _equippable(m)
	var fixture: bool = false
	var equipped: String = await _compare_and_equip(bag, candidates)
	if equipped.is_empty():
		fixture = true
		dev_grant(["--item=boots_1:common:1"])
		await panel.actions.refresh_me()
		var fresh_ids: Array[String] = []
		for id: String in _equippable(m):
			if not candidates.has(id):
				fresh_ids.append(id)
		equipped = await _compare_and_equip(bag, fresh_ids)
	check("3 dropped gear in the bag", not candidates.is_empty(), "%d identified gear%s" % [candidates.size(), " (dev fixture equipped)" if fixture else " (idle drop equipped)"])
	check("3 quick compare did not advance the guide", compare_ok, compare_text)
	await _frames(4)
	check("3->4 equip confirmed by the server: step 4", not equipped.is_empty() and g.step == OnboardingModel.Step.ATTRIBUTES,
			"%s %s" % [panel.status_text, PanelModel.item_line(m.find_item(equipped), panel.names)])

	# ---- 4: attribute points (autoBuild off)
	var eq: EquipTab = panel.page("equip")
	panel.select_tab("equip")
	await _frames(4)
	_shot_panel(4)
	await eq.set_auto_build(false)
	await _frames(4)
	check("4->5 autoBuild off confirmed: step 5", panel.status_ok and not m.auto_build and g.step == OnboardingModel.Step.MAP_OR_CLASS, panel.status_text)

	# ---- 5: change map (idle until a second map unlocks)
	var maps: MapsTab = panel.page("maps")
	panel.select_tab("maps")
	for i: int in 8:
		if not _other_map(m).is_empty():
			break
		dev_grant(["--backdate-hours=12"])
		var sr5: ApiResponse = await panel.actions.settle()
		print("settle %d: %s unlocked=%s" % [i, "ok" if sr5.is_ok() else sr5.error_code, ",".join(m.unlocked_maps)])
	await _frames(4)
	check("5 still on step 5 after settlements (no map change yet)", g.step == OnboardingModel.Step.MAP_OR_CLASS, ",".join(m.unlocked_maps))
	_shot_panel(5)
	var target: String = _other_map(m)
	dev_grant(["--backdate-hours=0.05"])
	await maps.change_map(target)
	await _frames(4)
	check("5 map change confirmed: guide done, card closed, frames cleared",
			panel.status_ok and m.map_id == target and g.done and not g.skipped and not _window_up() and not ob.strip_highlight.visible,
			"%s map=%s" % [panel.status_text, m.map_id])

	# ---- persistence, re-open from the menu, skip
	var fresh: OnboardingModel = OnboardingModel.new(GUIDE_FILE)
	fresh.load_account(account)
	check("progress persisted per account (done, shown once)", fresh.done and not fresh.skipped and not fresh.active())
	main.call("_on_menu", MENU_GUIDE)
	await _frames(4)
	check("menu 新手引導 re-opens it at step 1", g.step == OnboardingModel.Step.WELCOME and _window_up(), g.title())
	ob.window.skip_button.pressed.emit()
	await _frames(4)
	var again: OnboardingModel = OnboardingModel.new(GUIDE_FILE)
	again.load_account(account)
	check("跳過引導 ends it and is persisted", g.done and g.skipped and not _window_up() and again.done and again.skipped)
	check("session stayed online the whole run", Session.machine.state == SessionMachine.State.ONLINE and left_online == 0,
			"loop settles during the run: %d" % loop_settles)
	_finish()


## Identified bag gear, best rarity first (the server decides whether it can be worn).
func _equippable(m: PanelModel) -> Array[String]:
	var out: Array[String] = []
	for it: Dictionary in m.bag:
		if Js.b(it, "identified", true) and PanelModel.SLOTS.has(Js.s(it, "slot")):
			out.append(Js.s(it, "id"))
	return out


## Compare (must leave the guide on step 3; screenshot 3) then equip each id until the
## server accepts one; returns its id or "".
func _compare_and_equip(bag: BagTab, ids: Array[String]) -> String:
	var g: OnboardingModel = _model()
	for id: String in ids:
		bag.select_items([id])
		await bag.compare_selected()
		await _frames(4)
		if not panel.status_ok:
			print("compare %s: %s" % [id, panel.status_text])
			continue
		compare_ok = g.step == OnboardingModel.Step.EQUIP
		compare_text = bag.compare_label.text.replace("\n", " ")
		_shot_panel(3)
		await bag.equip_selected()
		print("equip %s: %s" % [id, panel.status_text])
		if panel.status_ok:
			return id
	return ""


func _unidentified(m: PanelModel) -> Array[String]:
	var out: Array[String] = []
	for it: Dictionary in m.bag:
		if not Js.b(it, "identified", true) and PanelModel.SLOTS.has(Js.s(it, "slot")):
			out.append(Js.s(it, "id"))
	return out


func _other_map(m: PanelModel) -> String:
	for id: String in m.unlocked_maps:
		if id != m.map_id:
			return id
	return ""


# ------------------------------------------------------------------ screenshots

func _shot_path(n: int) -> String:
	return repo_root.path_join("docs/screenshots/M13-onboarding-%d.png" % n)


func _guide_image() -> Image:
	return ob.window.image() if _window_up() else Image.create(8, 8, false, Image.FORMAT_RGBA8)


## The strip's right end (the HUD) under the guide card.
func _shot_strip(n: int) -> void:
	var vp: Viewport = main.get_viewport()
	var full: Image = vp.get_texture().get_image()
	full.convert(Image.FORMAT_RGBA8)
	var crop_w: int = mini(full.get_width(), roundi(760 * vp.get_window().content_scale_factor))
	var strip: Image = full.get_region(Rect2i(full.get_width() - crop_w, 0, crop_w, full.get_height()))
	var guide: Image = _guide_image()
	var gap: int = 12
	var w: int = maxi(strip.get_width(), guide.get_width())
	var out: Image = Image.create(w, guide.get_height() + gap + strip.get_height(), false, Image.FORMAT_RGBA8)
	out.fill(BACKDROP)
	out.blend_rect(guide, Rect2i(Vector2i.ZERO, guide.get_size()), Vector2i(w - guide.get_width(), 0))
	out.blend_rect(strip, Rect2i(Vector2i.ZERO, strip.get_size()), Vector2i(w - strip.get_width(), guide.get_height() + gap))
	_save(out, n)


## The panel with the guide card beside it.
func _shot_panel(n: int) -> void:
	var p: Image = panel.get_texture().get_image()
	p.convert(Image.FORMAT_RGBA8)
	var guide: Image = _guide_image()
	var gap: int = 12
	var out: Image = Image.create(p.get_width() + gap + guide.get_width(), maxi(p.get_height(), guide.get_height()), false, Image.FORMAT_RGBA8)
	out.fill(BACKDROP)
	out.blend_rect(p, Rect2i(Vector2i.ZERO, p.get_size()), Vector2i.ZERO)
	out.blend_rect(guide, Rect2i(Vector2i.ZERO, guide.get_size()), Vector2i(p.get_width() + gap, 0))
	_save(out, n)


func _save(img: Image, n: int) -> void:
	var err: Error = img.save_png(_shot_path(n))
	check("screenshot M13-onboarding-%d" % n, err == OK, "%dx%d" % [img.get_width(), img.get_height()])


func _finish() -> void:
	var failed: int = 0
	for c: Dictionary in checks:
		if not Js.b(c, "ok"):
			failed += 1
	var report: Dictionary = {"account": account, "checks": checks, "failed": failed}
	var dir: String = ProjectSettings.globalize_path("res://reports")
	DirAccess.make_dir_recursive_absolute(dir)
	var f: FileAccess = FileAccess.open(dir.path_join("m13-acceptance.json"), FileAccess.WRITE)
	if f != null:
		f.store_string(JSON.stringify(report, "  "))
		f.close()
	print("ACCEPTANCE %s (%d checks, %d failed)" % ["OK" if failed == 0 else "FAILED", checks.size(), failed])
	get_tree().quit(0 if failed == 0 else 1)
