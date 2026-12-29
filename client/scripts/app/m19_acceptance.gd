class_name M19Acceptance
extends PanelAcceptance
## ROADMAP M19 acceptance run (`godot --path client -- --acceptance=m19`, dev server up): a
## fresh guest account raised to Lv 30 with the DEV-ONLY `dev:grant --level=30` (the same
## tool backdates the idle clock), three class changes, auto stats / skills and ilvl 35
## commons from dev:grant on every member, then only the panel's own methods: the maps tab
## with region 3 (redsand_1 open after a settle, the deeper maps locked, and the demo lock of
## ui.json content.lockedGates switched on for its screenshot), a map change to redsand_1, a
## settlement there whose script spawns region 3 monsters on the strip, the soul-card book
## with the redsand page, and the MVP tab listing the sand whale.
## Writes client/reports/m19-acceptance.json and docs/screenshots/M19-*.png, then quits
## (exit code 0 = every check passed).
## `--perf-map=<map id> [--perf-idle=<sec>]`: a CPU comparison account instead (same party
## and gear, no screenshots): it moves to that map, settles, closes the panel and leaves the
## strip idle for the given time between "PERF IDLE START" / "PERF IDLE END" lines.

const CLASSES: Array[String] = ["blade_guard", "arcanist", "ranger"]
## ilvl 35 commons per member (common: identified, so they equip at once).
const GEAR: Array[Array] = [["sword_35", "shield_36", "body_36", "head_36"], ["staff_35", "orb_36", "body_36", "head_36"], ["bow_35", "quiver_36", "body_36", "head_36"]]
const REDSAND: Array[String] = ["redsand_1", "redsand_2", "redsand_nest"]
const WHALE: String = "sand_whale_saha"

var perf_map: String = ""
var perf_idle: float = 90.0


func begin(m: Node) -> void:
	super.begin(m)
	report_name = "m19-acceptance.json"
	for a: String in OS.get_cmdline_user_args():
		if a.begins_with("--perf-map="):
			perf_map = a.trim_prefix("--perf-map=")
			report_name = "m19-perf.json"
		elif a.begins_with("--perf-idle="):
			perf_idle = a.trim_prefix("--perf-idle=").to_float()
	if shot_prefix == "M9-":
		shot_prefix = "M19-"


func _run() -> void:
	await _wait(0.5)
	var opened: Variant = main.call("open_panel")
	panel = opened
	await _frames()
	var m: PanelModel = panel.model
	account = m.account_id
	check("new guest account (3 members, Lv 1)", m.party.size() == 3 and _min_level() == 1, account)
	var lv: Dictionary = dev_grant(["--level=30", "--backdate-hours=0.2"])
	var sr: ApiResponse = await panel.actions.settle()
	check("dev:grant --level=30, then a settle", not lv.is_empty() and sr.is_ok() and _min_level() >= 30, "min Lv %d (%s)" % [_min_level(), sr.error_code])
	check("the settle opens redsand_1 only (unlockAfter mossgrove_hollow, Lv 30)",
			m.unlocked_maps.has("redsand_1") and not m.unlocked_maps.has("redsand_2") and not m.unlocked_maps.has("redsand_nest"),
			",".join(m.unlocked_maps))

	# ---- the party: class change, auto stats / skills, ilvl 35 commons
	var eq: EquipTab = panel.page("equip")
	panel.select_tab("equip")
	for i: int in 3:
		panel.select_member(_member_id(i))
		await _frames(2)
		var cr: ApiResponse = await eq.class_change(CLASSES[i])
		await panel.actions.auto_stats(_member_id(i))
		await panel.actions.auto_skills(_member_id(i))
		check("member %d -> %s, auto stats / skills" % [i, CLASSES[i]], cr.is_ok() and Js.s(m.party[i], "classId") == CLASSES[i], panel.status_text)
	if m.bag_capacity - m.bag.size() < 13:
		var room: Array[String] = []
		for it: Dictionary in m.bag.slice(0, 13):
			room.append(Js.s(it, "id"))
		await panel.actions.salvage(room)
	var args: Array[String] = []
	for kit: Array in GEAR:
		for base: String in kit:
			args.append("--item=%s:common:%d" % [base, 36 if base.ends_with("_36") else 35])
	var g: Dictionary = dev_grant(args)
	var ids: Array[String] = Js.strings(Js.arr(g, "itemIds"))
	await panel.actions.refresh_me()
	var equipped: int = 0
	for i: int in 3:
		for k: int in GEAR[i].size():
			var idx: int = i * 4 + k
			if idx >= ids.size():
				continue
			var it: Dictionary = m.find_item(ids[idx])
			var slot: String = Js.s(it, "slot", Js.s(panel.names.record("items", Js.s(it, "baseId")), "slot"))
			var er: ApiResponse = await panel.actions.equip(_member_id(i), slot, ids[idx])
			if er.is_ok():
				equipped += 1
			else:
				print("equip %s on %d: %s" % [GEAR[i][k], i, er.error_code])
	check("ilvl 35 gear equipped (12 pieces)", equipped == 12, "%d / %d" % [equipped, ids.size()])
	if not perf_map.is_empty():
		await _perf_run()
		return

	# ---- maps tab: region 3 as shipped in local dev (redsand_1 open, the rest locked)
	var maps: MapsTab = panel.page("maps")
	panel.select_tab("maps")
	await _frames(4)
	var region3: String = panel.names.name_of("regions", "redsand")
	check("maps tab lists the three redsand maps (%s)" % region3, _maps_text(maps).contains(panel.names.name_of("maps", "redsand_nest")) and _maps_text(maps).contains(region3))
	panel.capture(_shot("ui-maps"))
	# the demo build's lock (the export writes lockedGates only when online.content.demo)
	var content: Dictionary = panel.names.record("ui", "content")
	content["lockedGates"] = ["post_demo"]
	maps.refresh()
	await _frames(4)
	var locked_text: String = _maps_text(maps)
	var all_gated: bool = true
	for id: String in REDSAND:
		all_gated = all_gated and PanelModel.map_gated(id, panel.names)
	check("demo lock: region 3 shows 試玩版未開放, MAP_GATED text", all_gated and locked_text.count("試玩版未開放") >= 2
			and ErrorMessages.text("MAP_GATED") == "試玩版尚未開放這個地區", "%d marks" % locked_text.count("試玩版未開放"))
	panel.capture(_shot("ui-maps-locked"))
	content["lockedGates"] = []
	maps.refresh()
	await _frames(2)

	# ---- soul-card book: the redsand page
	var cards: CardsTab = panel.page("cards")
	panel.select_tab("cards")
	await _frames(4)
	var book: String = ""
	for c: Node in cards.pages_box.get_children():
		var l: Label = c as Label
		if l != null:
			book += l.text + "\n"
	check("card book lists the %s page" % region3, book.contains(region3), book.strip_edges().replace("\n", " | "))
	panel.capture(_shot("ui-cards"))

	# ---- MVP tab: the sand whale is scheduled (next spawn) or open now
	var mvp: MvpTab = panel.page("mvp")
	panel.select_tab("mvp")
	await mvp.reload()
	await _frames(4)
	var whale_name: String = panel.names.name_of("monsters", WHALE)
	var listed: bool = _tree_text(mvp).contains(whale_name)
	check("MVP tab lists %s" % whale_name, listed, _tree_text(mvp).replace("\n", " | ").left(400))
	panel.capture(_shot("ui-mvp"))

	# ---- change map to redsand_1 and settle there (the strip plays the region's monsters)
	await maps.change_map("redsand_1")
	check("change map to redsand_1", panel.status_ok and m.map_id == "redsand_1", panel.status_text)
	var stage: Stage = main.get("_stage")
	stage.queue.clear()
	dev_grant(["--backdate-hours=0.3"])
	var r: ApiResponse = await panel.actions.settle()
	var summary: Dictionary = Js.dict(r.body(), "summary")
	var spawned: Dictionary = {}
	for e: Dictionary in Js.dicts(Js.arr(r.body(), "script")):
		if Js.s(e, "kind") == "spawn":
			spawned[Js.s(e, "monsterId")] = true
	var redsand_monsters: int = 0
	for mid: Variant in spawned.keys():
		for sp: Dictionary in Js.dicts(Js.arr(_core_map("redsand_1"), "spawns")):
			if Js.s(sp, "monsterId") == str(mid):
				redsand_monsters += 1
	check("settle on redsand_1: its monsters in the script", r.is_ok() and Js.s(summary, "requestedMapId", m.map_id) == "redsand_1" and redsand_monsters > 0,
			"%s kills=%d fallback=%s spawned=%s" % [r.error_code, Js.i(summary, "kills"), str(Js.b(summary, "fallback")), ",".join(PackedStringArray(spawned.keys()))])

	# ---- the strip plays it once the panel lets go of it (events that fall due while the
	# panel holds the strip are dropped, so it closes right after the settle)
	panel.queue_free()
	var seen: bool = false
	# (the script samples a few spawn / kill pairs of the settle: one monster at a time)
	for _k: int in 300:
		await _wait(0.1)
		if stage.monster_count() >= 1:
			seen = true
			break
	await _wait(0.4)
	var strip: Image = main.get_viewport().get_texture().get_image()
	strip.convert(Image.FORMAT_RGBA8)
	var out: Image = Image.create(strip.get_width(), strip.get_height(), false, Image.FORMAT_RGBA8)
	out.fill(Color("3b4a5c"))
	out.blend_rect(strip, Rect2i(Vector2i.ZERO, strip.get_size()), Vector2i.ZERO)
	out.save_png(_shot("strip-redsand_1-live"))
	print("capture: %s" % _shot("strip-redsand_1-live"))
	check("strip plays the redsand_1 script", seen)
	_finish()


## CPU comparison: the same party idles on `perf_map` with the panel closed.
func _perf_run() -> void:
	var r: ApiResponse = await panel.actions.change_map(perf_map)
	check("perf: change map to %s" % perf_map, r.is_ok() and panel.model.map_id == perf_map, r.error_code)
	dev_grant(["--backdate-hours=0.05"])
	await panel.actions.settle()
	panel.queue_free()
	await _wait(5.0)
	print("PERF IDLE START %s pid=%d" % [perf_map, OS.get_process_id()])
	await _wait(perf_idle)
	print("PERF IDLE END %s" % perf_map)
	_finish()


## All label / button text under the maps tab's rows (one line per row).
func _maps_text(maps: MapsTab) -> String:
	return _tree_text(maps.rows_box)


func _tree_text(n: Node) -> String:
	var out: String = ""
	var l: Label = n as Label
	if l != null:
		out += l.text + "\n"
	for c: Node in n.get_children():
		out += _tree_text(c)
	return out


## The core map record (spawn lists are not in the client's display data; dev tool only).
func _core_map(map_id: String) -> Dictionary:
	var path: String = repo_root.path_join("packages/core/data/maps.json")
	var parsed: Variant = Js.parse(FileAccess.get_file_as_string(path))
	var rows: Array = parsed if parsed is Array else []
	for mp: Dictionary in Js.dicts(rows):
		if Js.s(mp, "id") == map_id:
			return mp
	return {}
