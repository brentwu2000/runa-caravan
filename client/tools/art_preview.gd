extends SceneTree
## Art preview captures (no server): the strip stage with each map's ground and monsters,
## an MVP fight and a gallery of every monster / class sprite. Presentation only: the
## events below are hand-made decoration, not game results.
## Usage (needs a display, not --headless):
##   godot --path client -s tools/art_preview.gd -- --out=<dir> [--prefix=M14-art-]
##     [--manifest=<abs path>] (another art manifest, e.g. a candidate look to compare)
##     [--only=<map id>] (just that map's strip)

const W: int = 1280
const H: int = 96
const BACKDROP: Color = Color("3b4a5c")
const BAND_COLOR: Color = Color(0.08, 0.07, 0.11, 0.55)
const PARTY: Array[String] = ["blade_guard", "arcanist", "ranger"]

var out_dir: String = ""
var manifest_path: String = ""
var only_map: String = ""
var prefix: String = "M14-art-"
var art: ArtLibrary
var data: ClientData
var holder: Control


func _initialize() -> void:
	for a: String in OS.get_cmdline_user_args():
		if a.begins_with("--out="):
			out_dir = a.trim_prefix("--out=")
		elif a.begins_with("--prefix="):
			prefix = a.trim_prefix("--prefix=")
		elif a.begins_with("--manifest="):
			manifest_path = a.trim_prefix("--manifest=")
		elif a.begins_with("--only="):
			only_map = a.trim_prefix("--only=")
	if out_dir.is_empty():
		printerr("art_preview: --out=<dir> required")
		quit(2)
		return
	if manifest_path.is_empty():
		art = ArtLibrary.load_default()
	else:
		art = ArtLibrary.new()
		art.load_manifest_text(FileAccess.get_file_as_string(manifest_path))
	data = ClientData.load_default()
	root.size = Vector2i(W, H)
	root.transparent_bg = false
	_run.call_deferred()


func _run() -> void:
	# spawn lists are not in the client's display data: read the core data (dev tool only)
	var core: String = ProjectSettings.globalize_path("res://").path_join("../packages/core/data/maps.json")
	var parsed: Variant = Js.parse(FileAccess.get_file_as_string(core))
	var maps: Array = parsed if parsed is Array else []
	for mp: Dictionary in Js.dicts(maps):
		if only_map.is_empty() or Js.s(mp, "id") == only_map:
			await _strip_map(mp)
	if not only_map.is_empty():
		quit(0)
		return
	# every MVP on the strip (the six region MVPs on their own maps)
	var homes: Dictionary = {"great_mochi": "wheatfield_cellar", "ancient_mossking": "mossgrove_hollow", "sand_whale_saha": "redsand_nest", "abyssal_angler": "fogharbor_temple", "nameless_codex": "skylibrary_vault", "hrimthurs_king": "frostfang_ossuary"}
	for m: Dictionary in data.rows("monsters"):
		if Js.s(m, "tier") == "mvp":
			var mid: String = Js.s(m, "id")
			await _mvp(mid, Js.s(homes, mid, "mossgrove_2"))
	await _drops("wheatfield_1")
	await _gallery()
	await _cards()
	quit(0)


func _fresh(map_id: String) -> Stage:
	if holder != null:
		holder.queue_free()
	holder = Control.new()
	holder.size = Vector2(W, H)
	root.add_child(holder)
	var bg: ColorRect = ColorRect.new()
	bg.color = BACKDROP
	bg.size = Vector2(W, H)
	holder.add_child(bg)
	var band: ColorRect = ColorRect.new()
	band.color = BAND_COLOR
	band.position = Vector2(0, H - 30)
	band.size = Vector2(W - 160, 30)
	holder.add_child(band)
	var lane: Rect2 = Rect2(0, 0, W - 168, H)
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
	stage.set_party(PARTY)
	# map name and id on two lines inside the 160 px handle area (never past the edge)
	var name_label: Label = Label.new()
	name_label.text = data.name_of("maps", map_id)
	name_label.add_theme_font_size_override("font_size", 13)
	name_label.position = Vector2(W - 156, 10)
	name_label.size = Vector2(152, 20)
	name_label.clip_text = true
	holder.add_child(name_label)
	var id_label: Label = Label.new()
	id_label.text = map_id
	id_label.add_theme_font_size_override("font_size", 10)
	id_label.add_theme_color_override("font_color", Color(1, 1, 1, 0.7))
	id_label.position = Vector2(W - 156, 32)
	id_label.size = Vector2(152, 16)
	id_label.clip_text = true
	holder.add_child(id_label)
	return stage


func _strip_map(mp: Dictionary) -> void:
	var map_id: String = Js.s(mp, "id")
	var stage: Stage = _fresh(map_id)
	var ids: Array[String] = []
	for s: Variant in Js.arr(mp, "spawns"):
		if s is Dictionary:
			var d: Dictionary = s
			ids.append(Js.s(d, "monsterId"))
		else:
			ids.append(str(s))
	if not Js.s(mp, "bossId").is_empty():
		ids.append(Js.s(mp, "bossId"))
	for id: String in ids:
		stage.play_event({"kind": "spawn", "monsterId": id})
	await _wait(1.0)
	if ids.size() > 0:
		stage.play_event({"kind": "kill", "monsterId": ids[0]})
		stage.play_event({"kind": "drop", "monsterId": ids[0], "rarity": "rare"})
	await _wait(0.35)
	await _capture("strip-%s" % map_id)


## Rarity beams of every grade and a soul card turning over, on a map strip.
func _drops(map_id: String) -> void:
	var stage: Stage = _fresh(map_id)
	var ids: Array[String] = ["mochi_strawberry", "mochi_matcha", "straw_chick", "dandelion_hare", "mochi_strawberry", "mochi_sesame", "gilded_mochi"]
	for id: String in ids:
		stage.play_event({"kind": "spawn", "monsterId": id})
	await _wait(0.8)
	var grades: Array[String] = ["common", "magic", "rare", "epic", "legendary", "mythic", "ancient"]
	for i: int in ids.size():
		stage.play_event({"kind": "kill", "monsterId": ids[i]})
		stage.play_event({"kind": "drop", "monsterId": ids[i], "rarity": grades[i], "action": "keep"})
	stage.play_event({"kind": "card", "monsterId": ids[1]})
	await _wait(0.7)
	await _capture("drops-%s" % map_id)


## Soul cards: the back, the two strip faces (4x), and the cards-tab card of every MVP and a
## few normal monsters (portrait in the frame, 2x), with the rarity beams and the card glow.
func _cards() -> void:
	if holder != null:
		holder.queue_free()
	root.size = Vector2i(1280, 520)
	holder = Control.new()
	holder.size = Vector2(root.size)
	root.add_child(holder)
	var bg: ColorRect = ColorRect.new()
	bg.color = BACKDROP
	bg.size = holder.size
	holder.add_child(bg)
	var x: float = 12.0
	for id: String in ["icon/card", "icon/card_face", "icon/card_face_mvp", "fx/card_glow"]:
		_pic(art.texture(id), Vector2(x, 12), 4)
		x += art.frame_size(id).x * 4 + 16
	for r: String in ["common", "magic", "rare", "epic", "legendary", "mythic", "ancient"]:
		_pic(art.texture("fx/beam_" + r), Vector2(x, 4), 2)
		x += 7 * 2 + 10
	var keys: Array[Array] = []
	for m: Dictionary in data.rows("monsters"):
		var tier: String = Js.s(m, "tier")
		if tier == "mvp" or Js.s(m, "id") in ["mochi_strawberry", "bog_frog", "toxic_parasol", "boarman_grunt", "hollow_warden", "windmill_keeper", "datepalm_crab", "camelbell_brigand", "sandpit_wormmother", "chestnut_urchin", "paper_lantern_jelly", "ropeknot_bosun", "fogbreath_clam", "bookmark_moth", "brushtail_fox", "abacus_clerk", "bookshelf_colossus", "frost_tangyuan", "frostfang_lynx", "yeti_brute", "ossuary_warden"]:
			keys.append([Js.s(m, "id"), tier == "mvp"])
	var i: int = 0
	for k: Array in keys:
		var mid: String = k[0]
		var mvp: bool = k[1]
		var pos: Vector2 = Vector2(12 + (i % 18) * 70, 130 + floori(i / 18.0) * 100)
		_pic(art.card_icon("monster/" + mid, mvp), pos, 2)
		var l: Label = Label.new()
		l.text = mid
		l.add_theme_font_size_override("font_size", 8)
		l.clip_text = true
		l.size = Vector2(66, 12)
		l.position = pos + Vector2(0, 74)
		holder.add_child(l)
		i += 1
	await _wait(0.3)
	await _capture("cards")


func _pic(tex: Texture2D, pos: Vector2, scale: int) -> void:
	var t: TextureRect = TextureRect.new()
	t.texture = tex
	t.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	t.size = tex.get_size()
	t.scale = Vector2(scale, scale)
	t.position = pos
	holder.add_child(t)


func _mvp(mvp_id: String, map_id: String) -> void:
	var stage: Stage = _fresh(map_id)
	var script: Array = [{"tMs": 0, "kind": "spawn", "monsterId": mvp_id}]
	for i: int in range(1, 8):
		script.append({"tMs": i * 400, "kind": "bossHp", "monsterId": mvp_id, "hpPct": 1.0 - i * 0.08})
	if mvp_id == "sand_whale_saha":
		# the whale's cues as a challenge script carries them: a sand wave, the dive under
		# the sand at half hp (3 s), then the stun quake while it is still under
		script.append({"tMs": 300, "kind": "ability", "monsterId": mvp_id, "fx": "sand_wave", "durationMs": 0})
		script.append({"tMs": 1000, "kind": "ability", "monsterId": mvp_id, "fx": "burrow", "durationMs": 3000})
		script.append({"tMs": 1500, "kind": "ability", "monsterId": mvp_id, "fx": "quake", "durationMs": 1000})
		script.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return Js.i(a, "tMs") < Js.i(b, "tMs"))
	if mvp_id == "abyssal_angler":
		# the angler's cues as a challenge script carries them: the lure shocks the party
		# (4 s), its water bite conducts between the shocked members, the deep tide; then the
		# lights go out at half hp (the jellies stay 30 s)
		script.append({"tMs": 700, "kind": "ability", "monsterId": mvp_id, "fx": "lure", "durationMs": 4000})
		script.append({"tMs": 1000, "kind": "reaction", "reaction": "conduct"})
		script.append({"tMs": 1100, "kind": "ability", "monsterId": mvp_id, "fx": "abyss_tide", "durationMs": 0})
		script.append({"tMs": 2200, "kind": "ability", "monsterId": mvp_id, "fx": "lights_out", "durationMs": 30000, "summonId": "paper_lantern_jelly", "count": 3})
		script.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return Js.i(a, "tMs") < Js.i(b, "tMs"))
	if mvp_id == "nameless_codex":
		# the codex's cues as a challenge script carries them: three pages turn, the names
		# are erased (6 s marks over the party); then a fire hit burns the pages and the
		# forbidden chapter opens at half hp (the bookmark moths stay 30 s)
		for k: int in 3:
			script.append({"tMs": 200 + k * 300, "kind": "ability", "monsterId": mvp_id, "fx": "page_turn", "durationMs": 60000})
		script.append({"tMs": 950, "kind": "ability", "monsterId": mvp_id, "fx": "erase_name", "durationMs": 6000})
		script.append({"tMs": 1700, "kind": "ability", "monsterId": mvp_id, "fx": "burn_pages", "durationMs": 0})
		script.append({"tMs": 1750, "kind": "ability", "monsterId": mvp_id, "fx": "forbidden_chapter", "durationMs": 30000, "summonId": "bookmark_moth", "count": 3})
		script.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return Js.i(a, "tMs") < Js.i(b, "tMs"))
	if mvp_id == "hrimthurs_king":
		# the king's cues as a challenge script carries them: the frost stomps (the party's
		# frost stacks, the third freezes it for 1 s), the blizzard; at 66% hp the two rimebone
		# thralls rise (they stay 40 s) and glacial wrath encases the party for 5 s
		script.append({"tMs": 200, "kind": "ability", "monsterId": mvp_id, "fx": "frost_stomp", "durationMs": 30000, "status": "freeze", "stacks": 2})
		script.append({"tMs": 600, "kind": "ability", "monsterId": mvp_id, "fx": "frost_stomp", "durationMs": 1000, "status": "freeze", "stacks": 3})
		script.append({"tMs": 800, "kind": "ability", "monsterId": mvp_id, "fx": "blizzard", "durationMs": 0})
		script.append({"tMs": 1500, "kind": "ability", "monsterId": mvp_id, "fx": "bone_rise", "durationMs": 40000, "summonId": "rimebone_thrall", "count": 2})
		script.append({"tMs": 1550, "kind": "ability", "monsterId": mvp_id, "fx": "glacial_wrath", "durationMs": 5000})
		script.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return Js.i(a, "tMs") < Js.i(b, "tMs"))
	stage.play_mvp({"mvpId": mvp_id, "script": script}, "MVP「%s」" % data.name_of("monsters", mvp_id), "")
	if mvp_id == "hrimthurs_king":
		# the freeze and the blizzard in view; then the thralls risen and the wrath
		await _wait(1.0)
		await _capture("mvp-%s" % mvp_id)
		for _i: int in 20:
			if stage.monster_count() >= 3:
				break
			await _wait(0.05)
		await _wait(0.2)
		await _capture("mvp-%s-bones" % mvp_id)
		return
	if mvp_id == "nameless_codex":
		# three pages counted and the erased names in view; then the burn and the moths
		await _wait(1.3)
		await _capture("mvp-%s" % mvp_id)
		# the moths come on the idle tick after the event: wait for them (at most 2 s)
		for _i: int in 40:
			if stage.monster_count() >= 4:
				break
			await _wait(0.05)
		await _wait(0.1)
		await _capture("mvp-%s-chapter" % mvp_id)
		return
	if mvp_id == "sand_whale_saha":
		# the whale in view with the sand wave, then under the sand during the quake
		await _wait(0.75)
		await _capture("mvp-%s" % mvp_id)
		await _wait(1.45)
		await _capture("mvp-%s-burrow" % mvp_id)
		return
	if mvp_id == "abyssal_angler":
		# lantern, shock sparks, arcs and the tide in view; then the dark with the jellies
		await _wait(1.45)
		await _capture("mvp-%s" % mvp_id)
		# the dark comes on the idle tick after the event: wait for it (at most 2 s)
		for _i: int in 40:
			if stage.is_dark():
				break
			await _wait(0.05)
		await _wait(0.1)
		await _capture("mvp-%s-blackout" % mvp_id)
		return
	await _wait(2.2)
	await _capture("mvp-%s" % mvp_id)


## Every monster (idle frame 0, and its hurt frame) and class (idle frame 0, and its strike
## frame, two cells wide for the weapon's reach) at the strip's 2x scale, on the band colour.
func _gallery() -> void:
	if holder != null:
		holder.queue_free()
	var monsters: Array[Dictionary] = data.rows("monsters")
	var cols: int = 14
	var cell: Vector2 = Vector2(92, 224)
	var rows: int = ceili((monsters.size() + data.rows("classes").size() * 2 + cols) / float(cols))
	root.size = Vector2i(roundi(cols * cell.x), roundi(rows * cell.y))
	holder = Control.new()
	holder.size = Vector2(root.size)
	root.add_child(holder)
	var bg: ColorRect = ColorRect.new()
	bg.color = BACKDROP
	bg.size = holder.size
	holder.add_child(bg)
	var keys: Array[String] = []
	for m: Dictionary in monsters:
		keys.append("monster/" + Js.s(m, "id"))
	for c: Dictionary in data.rows("classes"):
		keys.append("class/" + Js.s(c, "id"))
	var col: int = 0
	for i: int in keys.size():
		var key: String = keys[i]
		var wide: int = 2 if key.begins_with("class/") else 1
		if col % cols + wide > cols:
			col += cols - col % cols
		var origin: Vector2 = Vector2((col % cols) * cell.x, floori(col / float(cols)) * cell.y)
		col += wide
		var sz: Vector2i = art.frame_size(key)
		var frames: int = Js.i(art.entry(key), "frames", 1)
		var anims: Dictionary = Js.dict(art.entry(key), "anims")
		var second: Array = Js.arr(anims, "attack" if key.begins_with("class/") else "hurt")
		var last: int = mini(3, frames - 1)
		if not second.is_empty():
			var v: float = type_convert(second.back(), TYPE_FLOAT)
			last = roundi(v)
		var shown: Array[int] = [0, last]
		for j: int in shown.size():
			var t: TextureRect = TextureRect.new()
			t.texture = art.frame(key, shown[j])
			t.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
			t.size = Vector2(sz)
			# every sprite at the strip's 2x (the MVP cap is 45 px: 90 px tall)
			t.scale = Vector2(2, 2) if sz.y <= 45 and sz.x * 2 <= cell.x * wide else Vector2(1, 1)
			t.position = origin + Vector2(2, 12 + j * 92)
			holder.add_child(t)
		# a long id wraps onto a second line inside its own cell
		var l: Label = Label.new()
		l.text = key.get_slice("/", 1)
		l.add_theme_font_size_override("font_size", 9)
		l.autowrap_mode = TextServer.AUTOWRAP_ARBITRARY
		l.max_lines_visible = 2
		l.size = Vector2(cell.x - 4, 26)
		l.position = origin + Vector2(2, cell.y - 28)
		holder.add_child(l)
		var src: Label = Label.new()
		src.text = "CC0" if Js.s(art.entry(key), "source") == "cc0" else "佔位"
		src.add_theme_font_size_override("font_size", 9)
		src.add_theme_color_override("font_color", Color("8fdc6a") if src.text == "CC0" else Color("ffb347"))
		src.position = origin + Vector2(cell.x - 26, 2)
		holder.add_child(src)
	await _wait(0.3)
	await _capture("gallery")


func _wait(sec: float) -> void:
	await create_timer(sec).timeout


func _capture(name: String) -> void:
	await process_frame
	await process_frame
	var img: Image = root.get_texture().get_image()
	var path: String = out_dir.path_join("%s%s.png" % [prefix, name])
	var err: Error = img.save_png(path)
	print("art_preview: %s (%s) %dx%d" % [path, error_string(err), img.get_width(), img.get_height()])
