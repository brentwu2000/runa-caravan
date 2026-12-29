class_name M20Acceptance
extends PanelAcceptance
## ROADMAP M20 acceptance run (`godot --path client -- --acceptance=m20`, dev server up): a
## fresh guest account raised to Lv 50 with the DEV-ONLY `dev:grant --level=50`, the three
## members changed into blade_guard / arcanist / ranger, then only the panel's own methods:
## the promotion dialog (also with the demo lock of ui.json content.lockedGates switched on
## for its screenshot), each member promoted through the dialog's button and the confirm
## (level, skills and gear kept, +10 skill points, through the real server), the grouped
## skill tree of two advanced classes, a settlement after the promotions, the strip with the
## promoted party and its celebration, and a gallery of the six advanced heroes next to
## their base classes.
## Writes client/reports/m20-acceptance.json and docs/screenshots/M20-*.png, then quits
## (exit code 0 = every check passed).
## `--perf-party=base|promoted [--perf-idle=<sec>]`: a CPU comparison account instead (same
## Lv 50 party, promoted or not, no screenshots): it settles, closes the panel and leaves the
## strip idle for the given time between "PERF IDLE START" / "PERF IDLE END" lines.

const BASES: Array[String] = ["blade_guard", "arcanist", "ranger"]
const PROMOTE: Array[String] = ["blood_berserker", "chronomancer", "trapper"]
## Base class -> its two advanced classes (the gallery's rows).
const TREE: Array[Array] = [["blade_guard", "blood_berserker", "oathshield"], ["arcanist", "elementalist", "chronomancer"], ["ranger", "hawkeye", "trapper"]]

var perf_party: String = ""
var perf_idle: float = 90.0


func begin(m: Node) -> void:
	super.begin(m)
	report_name = "m20-acceptance.json"
	for a: String in OS.get_cmdline_user_args():
		if a.begins_with("--perf-party="):
			perf_party = a.trim_prefix("--perf-party=")
			report_name = "m20-perf-%s.json" % perf_party
		elif a.begins_with("--perf-idle="):
			perf_idle = a.trim_prefix("--perf-idle=").to_float()
	if shot_prefix == "M9-":
		shot_prefix = "M20-"


func _run() -> void:
	await _wait(0.5)
	var opened: Variant = main.call("open_panel")
	panel = opened
	await _frames()
	var m: PanelModel = panel.model
	account = m.account_id
	check("new guest account (3 members, Lv 1)", m.party.size() == 3 and _min_level() == 1, account)
	var lv: Dictionary = dev_grant(["--level=50", "--backdate-hours=0.2"])
	var sr: ApiResponse = await panel.actions.settle()
	check("dev:grant --level=50, then a settle", not lv.is_empty() and sr.is_ok() and _min_level() >= 50, "min Lv %d (%s)" % [_min_level(), sr.error_code])

	# ---- base classes first (a recruit cannot skip a tier), autoBuild off so points are ours
	var eq: EquipTab = panel.page("equip")
	panel.select_tab("equip")
	await eq.set_auto_build(false)
	for i: int in 3:
		panel.select_member(_member_id(i))
		await _frames(2)
		var cr: ApiResponse = await eq.class_change(BASES[i])
		await panel.actions.auto_stats(_member_id(i))
		await panel.actions.auto_skills(_member_id(i))
		check("member %d -> %s, auto stats / skills" % [i, BASES[i]], cr.is_ok() and Js.s(m.party[i], "classId") == BASES[i], panel.status_text)
	await panel.actions.refresh_me()
	var listed: bool = true
	for i: int in 3:
		var want: Array[String] = []
		for c: Dictionary in PanelModel.next_classes(BASES[i], panel.names):
			want.append(Js.s(c, "id"))
		var got: Array[String] = Js.strings(Js.arr(m.party[i], "promotable"))
		got.sort()
		want.sort()
		listed = listed and got == want
	check("/me lists both advanced classes as promotable for every Lv 50 member", listed,
			" | ".join(PackedStringArray(m.party.map(func(c: Dictionary) -> String: return ",".join(Js.strings(Js.arr(c, "promotable")))))))
	if not perf_party.is_empty():
		await _perf_run(eq)
		return

	# ---- the equipment page: the promotion buttons and hint
	panel.select_member(_member_id(0))
	await _frames(4)
	panel.capture(_shot("equip-promotable"))
	# ---- the demo build's lock (the export writes lockedGates only when online.content.demo)
	var content: Dictionary = panel.names.record("ui", "content")
	content["lockedGates"] = ["post_demo"]
	eq.refresh()
	panel.select_tab("skills")
	await _frames(4)
	var sk_locked: SkillsTab = panel.page("skills")
	sk_locked.refresh()
	check("demo lock: skill tree says the advanced classes are locked", _labels(sk_locked.tree_box).contains("試玩版尚未開放"))
	panel.select_tab("equip")
	await _frames(4)
	var need: float = eq.get_combined_minimum_size().x
	check("demo lock: equip tab hint, fits 1280 px (needs %d)" % roundi(need), _labels(eq.class_box).contains("試玩版尚未開放") and need <= 1250.0)
	panel.capture(_shot("equip-promotion-locked"))
	var dlg: ClassDialog = eq.open_class_dialog("blood_berserker")
	await _frames(8)
	var locked_ok: bool = dlg.buttons.size() == 2
	for b: Variant in dlg.buttons.values():
		var lb: Button = b
		locked_ok = locked_ok and lb.disabled and lb.tooltip_text == "試玩版尚未開放"
	check("demo lock: both advanced classes show 試玩版尚未開放", locked_ok)
	_save(dlg, "promotion-locked")
	dlg.hide()
	content["lockedGates"] = []
	eq.refresh()

	# ---- promote each member through the dialog's button and the confirm
	for i: int in 3:
		panel.select_member(_member_id(i))
		await _frames(2)
		dlg = eq.open_class_dialog(PROMOTE[i])
		await _frames(6)
		var btn: Button = dlg.buttons.get(PROMOTE[i], null)
		var dialog_ok: bool = dlg.promotion and dlg.buttons.size() == 2 and btn != null and not btn.disabled and btn.text.begins_with("晉升為")
		check("promotion dialog %d: %s offers 2 advanced classes" % [i, BASES[i]], dialog_ok, dlg.title)
		if i == 0:
			_save(dlg, "promotion-dialog")
		var before: Dictionary = m.party[i].duplicate(true)
		if btn != null:
			btn.pressed.emit()
		await _frames(6)
		var confirm: String = eq.pending_promotion_text()
		check("confirm %d explains what is kept and gained" % i, confirm.contains("保留：等級") and confirm.contains("+10 技能點") and confirm.contains("不能改回"), confirm.replace("\n", " "))
		if i == 0:
			_save(eq.promote_dialog, "promotion-confirm")
		var r: ApiResponse = await eq.accept_promotion()
		await _frames(2)
		var after: Dictionary = m.party[i]
		var kept: bool = true
		var old_skills: Dictionary = Js.dict(before, "skills")
		for sid: Variant in old_skills.keys():
			kept = kept and Js.i(Js.dict(after, "skills"), str(sid)) == Js.i(old_skills, str(sid))
		var gear_kept: bool = Js.arr(after, "equipment").size() == Js.arr(before, "equipment").size()
		check("member %d promoted to %s: level, skills, gear kept, +10 skill points" % [i, PROMOTE[i]],
				r != null and r.is_ok() and Js.s(after, "classId") == PROMOTE[i] and Js.i(after, "level") == Js.i(before, "level")
				and kept and gear_kept and Js.i(after, "skillPoints") == Js.i(before, "skillPoints") + 10,
				"%s Lv %d->%d, points %d->%d, skills kept=%s, gear %d->%d" % [panel.status_text, Js.i(before, "level"), Js.i(after, "level"),
				Js.i(before, "skillPoints"), Js.i(after, "skillPoints"), str(kept), Js.arr(before, "equipment").size(), Js.arr(after, "equipment").size()])

	# ---- the skill tree: inherited base skills, then the 8 advanced ones (learned with the points)
	var sk: SkillsTab = panel.page("skills")
	panel.select_tab("skills")
	for i: int in 3:
		panel.select_member(_member_id(i))
		await _frames(2)
		await sk.auto_learn()
		await _frames(4)
		var new_learned: int = 0
		for s: Dictionary in PanelModel.class_skills(PROMOTE[i], panel.names):
			if Js.s(s, "classId") == PROMOTE[i] and Js.i(Js.dict(m.party[i], "skills"), Js.s(s, "id")) > 0:
				new_learned += 1
		var heads: Array[String] = sk.group_headers()
		check("skills tab %s: 16 rows, inherited + advanced headers, new skills learned" % PROMOTE[i],
				sk.skill_row_count() == 16 and heads.size() == 2 and heads[0].ends_with("（繼承）") and heads[1].ends_with("（進階）") and new_learned >= 4,
				"rows=%d heads=%s learned=%d points=%d" % [sk.skill_row_count(), ",".join(heads), new_learned, Js.i(m.party[i], "skillPoints")])
		if i < 2:
			panel.capture(_shot("skills-%s" % PROMOTE[i]))
	panel.select_tab("equip")
	panel.select_member(_member_id(0))
	await _frames(4)
	panel.capture(_shot("equip-promoted"))

	# ---- a settlement after the promotions
	var stage: Stage = main.get("_stage")
	stage.queue.clear()
	dev_grant(["--backdate-hours=0.2"])
	var r2: ApiResponse = await panel.actions.settle()
	var adv_casts: Dictionary = {}
	for e: Dictionary in Js.dicts(Js.arr(r2.body(), "script")):
		if Js.s(e, "kind") == "cast":
			var sid: String = Js.s(e, "skillId")
			if PROMOTE.has(Js.s(panel.names.record("skills", sid), "classId")):
				adv_casts[sid] = true
	var classes_after: Array[String] = []
	for c: Dictionary in Js.dicts(Js.arr(Js.dict(r2.body(), "state"), "party")):
		classes_after.append(Js.s(c, "classId"))
	classes_after.sort()
	var want_sorted: Array[String] = PROMOTE.duplicate()
	want_sorted.sort()
	check("settle after promotion: ok, the party keeps its advanced classes", r2.is_ok() and classes_after == want_sorted,
			"%s kills=%d advanced casts=%s" % [r2.error_code, Js.i(Js.dict(r2.body(), "summary"), "kills"), ",".join(PackedStringArray(adv_casts.keys()))])

	# ---- the strip: the promotion celebration (queued while the panel held the strip), then play
	panel.queue_free()
	var celebrated: bool = false
	for _k: int in 20:
		await _wait(0.1)
		if stage.tick_fx_count() >= 5:
			celebrated = true
			break
	if not celebrated:
		# the cue already ran while the panel was open: replay the same set_party step
		var base_ids: Array[String] = BASES.duplicate()
		var adv_ids: Array[String] = PROMOTE.duplicate()
		stage.set_party(base_ids)
		stage.set_party(adv_ids)
		for _k: int in 20:
			await _wait(0.1)
			if stage.tick_fx_count() >= 5:
				break
	# the strip redraws on the idle clock: let the cue's first tick reach the screen
	await _wait(0.15)
	check("strip celebrates the promotion (label + sparkles)", stage.tick_fx_count() >= 5, "replayed=%s fx=%d" % [str(not celebrated), stage.tick_fx_count()])
	_strip_shot("strip-promotion")
	var seen: bool = false
	for _k: int in 300:
		await _wait(0.1)
		if stage.monster_count() >= 1:
			seen = true
			break
	await _wait(0.6)
	_strip_shot("strip-promoted-party")
	check("strip plays the settle with the promoted party", seen)
	_gallery_shot()
	_finish()


## CPU comparison: the Lv 50 base party, promoted or not, idles with the panel closed.
func _perf_run(eq: EquipTab) -> void:
	if perf_party == "promoted":
		for i: int in 3:
			panel.select_member(_member_id(i))
			await _frames(2)
			var r: ApiResponse = await eq.class_change(PROMOTE[i])
			await panel.actions.auto_skills(_member_id(i))
			check("perf: member %d -> %s" % [i, PROMOTE[i]], r.is_ok(), r.error_code)
	dev_grant(["--backdate-hours=0.05"])
	await panel.actions.settle()
	panel.queue_free()
	await _wait(5.0)
	print("PERF IDLE START %s pid=%d" % [perf_party, OS.get_process_id()])
	await _wait(perf_idle)
	print("PERF IDLE END %s" % perf_party)
	_finish()


## The main window (the strip) over the desktop colour.
func _strip_shot(name: String) -> void:
	var strip: Image = main.get_viewport().get_texture().get_image()
	strip.convert(Image.FORMAT_RGBA8)
	var out: Image = Image.create(strip.get_width(), strip.get_height(), false, Image.FORMAT_RGBA8)
	out.fill(Color("3b4a5c"))
	out.blend_rect(strip, Rect2i(Vector2i.ZERO, strip.get_size()), Vector2i.ZERO)
	out.save_png(_shot(name))
	print("capture: %s" % _shot(name))


## Each base hero followed by its two advanced classes (idle frame 0, 4x, nearest).
func _gallery_shot() -> void:
	var art: ArtLibrary = panel.art if panel != null and is_instance_valid(panel) else ArtLibrary.load_default()
	const S: int = 4
	const CELL: Vector2i = Vector2i(48, 48)
	var img: Image = Image.create(CELL.x * S * 3 + 16, CELL.y * S * 3 + 16, false, Image.FORMAT_RGBA8)
	img.fill(Color("3b4a5c"))
	var ok: bool = true
	for row: int in TREE.size():
		for col: int in 3:
			var id: String = "class/" + str(TREE[row][col])
			var size: Vector2i = art.frame_size(id)
			var tex: Texture2D = art.texture(id)
			if tex == null or size.x <= 0:
				ok = false
				continue
			var frame: Image = tex.get_image().get_region(Rect2i(Vector2i.ZERO, size))
			frame.convert(Image.FORMAT_RGBA8)
			frame.resize(size.x * S, size.y * S, Image.INTERPOLATE_NEAREST)
			var at: Vector2i = Vector2i(8 + col * CELL.x * S + (CELL.x * S - size.x * S) / 2, 8 + row * CELL.y * S + CELL.y * S - size.y * S - 8)
			img.blend_rect(frame, Rect2i(Vector2i.ZERO, frame.get_size()), at)
	img.save_png(_shot("hero-gallery"))
	print("capture: %s" % _shot("hero-gallery"))
	check("hero gallery: 3 base classes and their 6 advanced classes", ok)


## Label texts under `n` (one per line).
func _labels(n: Node) -> String:
	var out: String = ""
	var l: Label = n as Label
	if l != null:
		out += l.text + "\n"
	for c: Node in n.get_children():
		out += _labels(c)
	return out
