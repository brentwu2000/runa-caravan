class_name M18Acceptance
extends PanelAcceptance
## ROADMAP M18 acceptance run (`godot --path client -- --acceptance=m18`, dev server up): a
## fresh guest account levelled to 10 through settlements (dev:grant backdates the clock,
## as in M9), then only the panel's own methods: the class dialog (also with the demo lock
## of ui.json content.lockedGates switched on for its screenshot), a class change of each
## member into shadowstep / cleric / artificer, the skill tree of each new class, a few
## skills learned (turret, heal, poison, curse), and one settlement whose event script must
## carry the turret summon and skill cues that the strip then plays.
## Writes client/reports/m18-acceptance.json and docs/screenshots/M18-*.png, then quits
## (exit code 0 = every check passed).

const NEW_CLASSES: Array[String] = ["shadowstep", "cleric", "artificer"]
## Skills learned per member (one level each, in this order) after the class change.
const LEARN: Array[Array] = [["venom_edge", "shade_strike", "twin_fang"], ["mending_prayer", "holy_bolt", "devotion"], ["gear_turret", "bolt_volley", "tinkering"]]


## The party it changes into (`--perf-party`: the original blade_guard / arcanist /
## ranger, skills auto-learned, screenshots to user:// only: a CPU comparison account).
var classes: Array[String] = NEW_CLASSES.duplicate()
var perf_party: bool = false


func begin(m: Node) -> void:
	super.begin(m)
	if OS.get_cmdline_user_args().has("--perf-party"):
		perf_party = true
		classes = ["blade_guard", "arcanist", "ranger"]
	report_name = "m18-acceptance.json"
	if shot_prefix == "M9-":
		shot_prefix = "M18-"


func _run() -> void:
	await _wait(0.5)
	var opened: Variant = main.call("open_panel")
	panel = opened
	await _frames()
	var m: PanelModel = panel.model
	account = m.account_id
	var all_recruits: bool = m.party.size() == 3
	for c: Dictionary in m.party:
		all_recruits = all_recruits and Js.s(c, "classId") == "recruit"
	check("new guest account (3 recruits)", all_recruits, account)

	for i: int in 12:
		if _min_level() >= 10:
			break
		dev_grant(["--backdate-hours=12"])
		var sr: ApiResponse = await panel.actions.settle()
		print("settle %d: %s lv=%d" % [i, sr.error_code if not sr.is_ok() else "ok", _min_level()])
	check("party reached Lv 10 through settlements", _min_level() >= 10, "min Lv %d" % _min_level())
	if m.bag_capacity - m.bag.size() < 6:
		var room: Array[String] = []
		for it: Dictionary in m.bag.slice(0, 8):
			room.append(Js.s(it, "id"))
		await panel.actions.salvage(room)

	var eq: EquipTab = panel.page("equip")
	panel.select_tab("equip")
	panel.select_member(_member_id(0))
	await _frames(4)
	# ---- the demo build's lock (the export writes lockedGates only when online.content.demo)
	var content: Dictionary = panel.names.record("ui", "content")
	content["lockedGates"] = ["post_demo"]
	eq.refresh()
	var dlg: ClassDialog = eq.open_class_dialog("cleric")
	await _frames(8)
	var locked_ok: bool = true
	for id: String in NEW_CLASSES:
		var b: Button = dlg.buttons.get(id, null)
		locked_ok = locked_ok and b != null and b.disabled and b.tooltip_text == "試玩版尚未開放"
	var guard_btn: Button = dlg.buttons.get("blade_guard", null)
	check("demo lock: new classes show 試玩版尚未開放, base classes stay open", locked_ok and guard_btn != null and not guard_btn.disabled)
	_save(dlg, "class-locked")
	dlg.hide()
	content["lockedGates"] = []
	eq.refresh()
	# ---- the class dialog as shipped in local dev (nothing locked)
	dlg = eq.open_class_dialog("artificer")
	await _frames(8)
	var open_ok: bool = dlg.buttons.size() == 6
	for id: String in NEW_CLASSES:
		var b2: Button = dlg.buttons.get(id, null)
		open_ok = open_ok and b2 != null and not b2.disabled
	check("class dialog lists 6 classes, the new ones open at Lv 10", open_ok, "%d cards" % dlg.buttons.size())
	_save(dlg, "class-dialog")
	dlg.hide()

	# ---- class change through the dialog's button, autoBuild off so the skills are ours
	await eq.set_auto_build(false)
	for i: int in 3:
		panel.select_member(_member_id(i))
		await _frames(2)
		dlg = eq.open_class_dialog(classes[i])
		await _frames(2)
		var bag_before: int = m.bag.size()
		var pressed: Button = dlg.buttons.get(classes[i], null)
		if pressed != null:
			pressed.pressed.emit()
		# the button starts the request; wait for its status line (after the bag reload)
		var done: String = "已轉職為%s" % panel.names.name_of("classes", classes[i])
		for _k: int in 80:
			if panel.status_text.begins_with(done) and not panel.actions.busy:
				break
			await _wait(0.1)
		check("class change %d -> %s (starter weapon)" % [i, classes[i]], Js.s(m.party[i], "classId") == classes[i] and m.bag.size() > bag_before,
				"%s, bag %d -> %d" % [panel.status_text, bag_before, m.bag.size()])

	# ---- skill tree per new class: its 8 skills, learn the cue skills
	var sk: SkillsTab = panel.page("skills")
	panel.select_tab("skills")
	for i: int in 3:
		panel.select_member(_member_id(i))
		await _frames(3)
		var want: Array[Dictionary] = PanelModel.class_skills(classes[i], panel.names)
		var own: int = 0
		for s: Dictionary in want:
			if Js.s(s, "classId") == classes[i]:
				own += 1
		var learned: Array[String] = []
		if perf_party:
			await sk.auto_learn()
		else:
			for sid: String in LEARN[i]:
				await sk.learn_skill(sid)
				if Js.i(Js.dict(m.party[i], "skills"), sid) >= 1:
					learned.append(sid)
		await _frames(4)
		check("skills tab %s: %d skills shown, learned %s" % [classes[i], sk.tree_box.get_child_count(), ",".join(learned)],
				own == 8 and sk.tree_box.get_child_count() == want.size() and learned.has(LEARN[i][0]), panel.status_text)
		panel.capture(_shot("skills-%s" % classes[i]))
	panel.select_tab("equip")
	panel.select_member(_member_id(2))
	await _frames(4)
	panel.capture(_shot("equip-artificer"))

	# ---- one settlement: the script carries the turret and the skill cues
	# (the levelling settles queued 30 s scripts behind each other: start this one now)
	var stage: Stage = main.get("_stage")
	stage.queue.clear()
	dev_grant(["--backdate-hours=0.2"])
	var r: ApiResponse = await panel.actions.settle()
	var summons: int = 0
	var casts: Dictionary = {}
	for e: Dictionary in Js.dicts(Js.arr(r.body(), "script")):
		if Js.s(e, "kind") == "summon" and Js.s(e, "summonId") == "gear_turret" and Js.i(e, "member") == 2:
			summons += 1
		elif Js.s(e, "kind") == "cast":
			casts[Js.s(e, "skillId")] = true
	check("settle script: gear_turret summons and skill cues", r.is_ok() and summons > 0 and casts.has("mending_prayer") and casts.has("venom_edge"),
			"%s summons=%d casts=%s" % [r.error_code, summons, ",".join(PackedStringArray(casts.keys()))])
	# the strip plays it once the panel no longer holds it
	panel.queue_free()
	var seen: bool = false
	for _k: int in 120:
		await _wait(0.1)
		if stage.summon_count() > 0:
			seen = true
			break
	check("strip playback shows the turret", seen, "party=%s" % ",".join(PackedStringArray(classes)))
	await _wait(0.8)
	var strip: Image = main.get_viewport().get_texture().get_image()
	strip.convert(Image.FORMAT_RGBA8)
	var out: Image = Image.create(strip.get_width(), strip.get_height(), false, Image.FORMAT_RGBA8)
	out.fill(Color("3b4a5c"))
	out.blend_rect(strip, Rect2i(Vector2i.ZERO, strip.get_size()), Vector2i.ZERO)
	out.save_png(_shot("strip-party"))
	print("capture: %s" % _shot("strip-party"))
	_finish()


func _shot(name: String) -> String:
	if perf_party:
		return ProjectSettings.globalize_path("user://perf-party-%s.png" % name)
	return super._shot(name)
