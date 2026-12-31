extends SceneTree
## M23 formation captures (no server): the strip stage playing hand-made cue scripts so the
## formation, engagements, a charge and its intercept, an MVP fight and a full pack can be
## checked by eye. Presentation only: the events below are decoration, not game results.
## Usage (needs a display, not --headless):
##   godot --path client -s tools/m23_preview.gd -- --out=<dir> [--prefix=M23-]

const W: int = 1280
const H: int = 96
const BACKDROP: Color = Color("3b4a5c")
const BAND_COLOR: Color = Color(0.08, 0.07, 0.11, 0.55)

var out_dir: String = ""
var prefix: String = "M23-"
var art: ArtLibrary
var data: ClientData
var holder: Control


func _initialize() -> void:
	for a: String in OS.get_cmdline_user_args():
		if a.begins_with("--out="):
			out_dir = a.trim_prefix("--out=")
		elif a.begins_with("--prefix="):
			prefix = a.trim_prefix("--prefix=")
	if out_dir.is_empty():
		printerr("m23_preview: --out=<dir> required")
		quit(2)
		return
	art = ArtLibrary.load_default()
	data = ClientData.load_default()
	root.size = Vector2i(W, H)
	root.transparent_bg = false
	_run.call_deferred()


func _run() -> void:
	await _rest()
	await _engagement()
	await _farming()
	await _dive(false)
	await _dive(true)
	await _mvp()
	await _full_pack(W, "8-monsters")
	await _full_pack(760, "8-monsters-narrow")
	quit(0)


func _fresh(map_id: String, party: Array[String], width: int = W) -> Stage:
	if holder != null:
		holder.queue_free()
	root.size = Vector2i(width, H)
	holder = Control.new()
	holder.size = Vector2(width, H)
	root.add_child(holder)
	var bg: ColorRect = ColorRect.new()
	bg.color = BACKDROP
	bg.size = Vector2(width, H)
	holder.add_child(bg)
	var band: ColorRect = ColorRect.new()
	band.color = BAND_COLOR
	band.position = Vector2(0, H - 30)
	band.size = Vector2(width - 160, 30)
	holder.add_child(band)
	var lane: Rect2 = Rect2(0, 0, width - 168, H)
	var key: String = "bg/" + Js.s(data.record("maps", map_id), "background")
	if art.has(key):
		var g: TextureRect = TextureRect.new()
		g.texture = art.texture(key)
		g.stretch_mode = TextureRect.STRETCH_TILE
		g.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
		g.scale = Vector2(2, 2)
		var th: float = g.texture.get_height()
		g.size = Vector2(ceilf(lane.size.x / 2.0), th)
		g.position = Vector2(0, lane.end.y - th * 2.0)
		holder.add_child(g)
	var stage: Stage = Stage.new()
	stage.setup(art, data)
	holder.add_child(stage)
	stage.configure(lane, 2.0)
	stage.set_party(party)
	var name_label: Label = Label.new()
	name_label.text = data.name_of("maps", map_id)
	name_label.add_theme_font_size_override("font_size", 13)
	name_label.position = Vector2(width - 156, 10)
	name_label.size = Vector2(152, 20)
	name_label.clip_text = true
	holder.add_child(name_label)
	return stage


func _spawns(ids: Array[String]) -> Array:
	var out: Array = []
	for i: int in ids.size():
		out.append({"tMs": i * 120, "kind": "spawn", "monsterId": ids[i], "uid": i + 1})
	return out


func _rest() -> void:
	var stage: Stage = _fresh("wheatfield_1", ["blade_guard", "arcanist", "ranger"] as Array[String])
	var ids: Array[String] = ["mochi_strawberry", "straw_chick", "dandelion_hare", "mochi_matcha", "mochi_sesame", "straw_chick"]
	stage.queue.enqueue(_spawns(ids), 3000, Time.get_ticks_msec())
	await _wait(3.0)
	await _capture("formation-rest", stage)


## One engagement: the guard walks up and strikes, the arcanist casts, the ranger shoots,
## a monster steps out at the guard; frames every 250 ms for the sequence.
func _engagement() -> void:
	var stage: Stage = _fresh("mossgrove_2", ["blade_guard", "arcanist", "ranger"] as Array[String])
	var ids: Array[String] = ["bog_frog", "glow_moth", "toxic_parasol", "bog_frog", "glow_moth"]
	var events: Array = _spawns(ids)
	events.append_array([
		{"tMs": 1800, "kind": "hit", "member": 0, "uid": 1, "attack": "melee"},
		{"tMs": 1900, "kind": "hit", "member": 2, "uid": 2, "attack": "ranged"},
		{"tMs": 2050, "kind": "hit", "member": 1, "uid": 1, "attack": "cast"},
		{"tMs": 2350, "kind": "hit", "member": 0, "uid": 2, "incoming": true, "attack": "melee"},
		{"tMs": 2700, "kind": "hit", "member": 0, "uid": 1, "attack": "melee", "result": "crit"},
		{"tMs": 3300, "kind": "kill", "member": 0, "uid": 1, "monsterId": "bog_frog"},
	])
	stage.queue.enqueue(events, 6000, Time.get_ticks_msec())
	await _wait(1.45)
	for k: int in 6:
		await _capture("engage-seq-%d" % (k + 1), stage)
		await _wait(0.22)
	await _wait(0.2)
	await _capture("engagement", stage)


## Farming as a settle script plays it: one spawn → hits → kill after another; the next
## spawns walk on early, so a pack stands two deep; the guard and a monster stepping out
## at it are engaged at once (2-D boxes: different lanes).
func _farming() -> void:
	var stage: Stage = _fresh("skylibrary_1", ["blade_guard", "arcanist", "ranger"] as Array[String])
	var ids: Array[String] = ["bookmark_moth", "origami_crane", "inkdrop_tadpole", "quill_hedgehog", "abacus_clerk"]
	var events: Array = []
	for u: int in ids.size():
		var t0: int = u * 3000
		events.append({"tMs": t0, "kind": "spawn", "monsterId": ids[u], "uid": u + 1})
		events.append({"tMs": t0 + 2200, "kind": "hit", "member": 0, "uid": u + 1, "attack": "melee"})
		events.append({"tMs": t0 + 2300, "kind": "hit", "member": 2, "uid": u + 1, "attack": "ranged"})
		events.append({"tMs": t0 + 2900, "kind": "kill", "member": 0, "uid": u + 1, "monsterId": ids[u]})
	events.append({"tMs": 2250, "kind": "hit", "member": 0, "uid": 2, "incoming": true, "attack": "melee"})
	stage.queue.enqueue(events, 16000, Time.get_ticks_msec())
	await _wait(2.1)
	await _capture("farming-pack", stage)
	await _wait(0.18)
	await _capture("two-contacts", stage)


## A charge at the back row: past the front row (or, intercepted, stopped by it).
func _dive(intercepted: bool) -> void:
	var stage: Stage = _fresh("redsand_2", ["blade_guard", "arcanist", "ranger"] as Array[String])
	var ids: Array[String] = ["sunbask_lizard", "fennec_bandit", "datepalm_crab", "fennec_bandit"]
	var events: Array = _spawns(ids)
	var charge: Dictionary = {"tMs": 1600, "kind": "charge", "uid": 2, "member": 1, "endMs": 2500}
	if intercepted:
		charge["intercepted"] = 0
		charge["member"] = 2
	events.append(charge)
	if not intercepted:
		events.append({"tMs": 2700, "kind": "hit", "member": 1, "uid": 2, "incoming": true, "attack": "melee"})
	stage.queue.enqueue(events, 6000, Time.get_ticks_msec())
	await _wait(2.05)
	await _capture("intercept-mid" if intercepted else "dive-mid", stage)
	await _wait(0.75 if not intercepted else 0.5)
	await _capture("intercept" if intercepted else "dive", stage)


func _mvp() -> void:
	var stage: Stage = _fresh("skylibrary_vault", ["blade_guard", "arcanist", "artificer"] as Array[String])
	var script: Array = [{"tMs": 0, "kind": "spawn", "monsterId": "nameless_codex", "uid": 1},
		{"tMs": 300, "kind": "summon", "member": 2, "summonId": "gear_turret", "durationMs": 20000},
		{"tMs": 900, "kind": "ability", "uid": 1, "monsterId": "nameless_codex", "fx": "page_turn", "durationMs": 60000},
		{"tMs": 1300, "kind": "ability", "uid": 1, "monsterId": "nameless_codex", "fx": "erase_name", "durationMs": 3000},
		{"tMs": 1500, "kind": "hit", "member": 0, "uid": 1, "attack": "melee"},
		{"tMs": 1650, "kind": "hit", "member": 1, "uid": 1, "attack": "cast", "result": "crit"},
		{"tMs": 1700, "kind": "ability", "uid": 1, "monsterId": "nameless_codex", "fx": "forbidden_chapter", "durationMs": 20000, "summonId": "bookmark_moth", "count": 3},
		{"tMs": 1800, "kind": "hit", "member": 2, "uid": 1, "attack": "ranged", "summonId": "gear_turret"},
		{"tMs": 2100, "kind": "bossHp", "uid": 1, "monsterId": "nameless_codex", "hpPct": 0.62},
		{"tMs": 2600, "kind": "hit", "member": 0, "uid": 1, "attack": "melee"},
		{"tMs": 9000, "kind": "bossHp", "uid": 1, "monsterId": "nameless_codex", "hpPct": 0.4}]
	stage.play_mvp({"mvpId": "nameless_codex", "script": script}, "MVP「禁書・無名典」", "")
	await _wait(1.55)
	await _capture("mvp-cues", stage)
	await _wait(1.2)
	await _capture("mvp", stage)


func _full_pack(width: int, name: String) -> void:
	var stage: Stage = _fresh("fogharbor_1", ["blade_guard", "arcanist", "ranger"] as Array[String], width)
	var ids: Array[String] = ["kelp_noodle_eel", "fogbreath_clam", "salted_fish_ghost", "kelp_noodle_eel", "ropeknot_bosun", "fogbreath_clam", "salted_fish_ghost", "kelp_noodle_eel"]
	stage.queue.enqueue(_spawns(ids), 4000, Time.get_ticks_msec())
	await _wait(3.2)
	await _capture(name, stage)


func _wait(sec: float) -> void:
	await create_timer(sec).timeout


func _capture(name: String, stage: Stage) -> void:
	await process_frame
	await process_frame
	var img: Image = root.get_texture().get_image()
	var path: String = out_dir.path_join("%s%s.png" % [prefix, name])
	var err: Error = img.save_png(path)
	print("m23_preview: %s (%s) monsters=%d overlaps=%s" % [path, error_string(err), stage.monster_count(), str(stage.overlap_pairs())])
