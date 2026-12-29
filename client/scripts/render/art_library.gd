class_name ArtLibrary
extends RefCounted
## Sprites by id from res://art/manifest.json (written by `pnpm gen-art`).
## Unknown ids get a visible magenta placeholder instead of crashing.

const MANIFEST: String = "res://art/manifest.json"
## One-shot animations (attack wind-up and lunge, hurt, down) play at least this fast; only
## the idle loop follows the caller's (shared idle clock) rate.
const ONESHOT_FPS: float = 8.0
## Picture window of icon/card_frame* (tools/gen-placeholder-art.ts CARD_WINDOW).
const CARD_WINDOW: Rect2i = Rect2i(4, 4, 20, 22)

var _sprites: Dictionary = {}
var _rarity_colors: Dictionary = {}
var _textures: Dictionary = {}
var _frames: Dictionary = {}


static func load_default() -> ArtLibrary:
	var lib: ArtLibrary = ArtLibrary.new()
	lib.load_manifest_text(FileAccess.get_file_as_string(MANIFEST))
	return lib


func load_manifest_text(text: String) -> void:
	var parsed: Variant = Js.parse(text)
	if not parsed is Dictionary:
		push_warning("art manifest missing or invalid: run `pnpm gen-art`")
		return
	var m: Dictionary = parsed
	_sprites = Js.dict(m, "sprites")
	_rarity_colors = Js.dict(m, "rarityColors")


func has(id: String) -> bool:
	return _sprites.has(id)


func entry(id: String) -> Dictionary:
	return Js.dict(_sprites, id)


func frame_size(id: String) -> Vector2i:
	var e: Dictionary = entry(id)
	if e.is_empty():
		return Vector2i(8, 8)
	return Vector2i(Js.i(e, "frameW", 8), Js.i(e, "frameH", 8))


## Width of the figure without its weapon reach (texels); the frame width when not given.
func body_width(id: String) -> int:
	var e: Dictionary = entry(id)
	return Js.i(e, "bodyW", frame_size(id).x)


## Bag / equipment icon of an item: a legendary's own picture first, then by weapon or
## offhand type, then by slot (`icon/legendary_<id>`, `icon/item_<type>`, `icon/item_<slot>`
## in the manifest); null when there is none.
func item_icon(item: Dictionary, names: ClientData) -> Texture2D:
	var base: Dictionary = names.record("items", Js.s(item, "baseId")) if names != null else {}
	var slot: String = Js.s(item, "slot", Js.s(base, "slot"))
	var leg: String = Js.s(item, "legendaryId")
	for key: String in ["icon/legendary_" + leg, "icon/item_" + Js.s(base, "weaponType"), "icon/item_" + slot]:
		if not key.ends_with("_") and has(key):
			return texture(key)
	return null


func rarity_color(rarity: String) -> Color:
	var hex: String = Js.s(_rarity_colors, rarity, "#ffffff")
	return Color.from_string(hex, Color.WHITE)


func texture(id: String) -> Texture2D:
	if _textures.has(id):
		var cached: Texture2D = _textures[id]
		return cached
	var tex: Texture2D = _load_texture(Js.s(entry(id), "file"))
	if tex == null:
		push_warning("art: no sprite '%s'" % id)
		tex = _placeholder()
	_textures[id] = tex
	return tex


## One AtlasTexture per frame of the sheet.
func frame(id: String, index: int) -> Texture2D:
	var size: Vector2i = frame_size(id)
	var at: AtlasTexture = AtlasTexture.new()
	at.atlas = texture(id)
	at.region = Rect2(index * size.x, 0, size.x, size.y)
	return at


## SpriteFrames with the manifest's animations (idle loops; others play once, ONESHOT_FPS).
func sprite_frames(id: String, fps: float = 3.0) -> SpriteFrames:
	if _frames.has(id):
		var cached: SpriteFrames = _frames[id]
		return cached
	var sf: SpriteFrames = SpriteFrames.new()
	sf.remove_animation("default")
	var anims: Dictionary = Js.dict(entry(id), "anims")
	if anims.is_empty():
		anims = {"idle": [0]}
	for key: Variant in anims.keys():
		var anim: String = str(key)
		sf.add_animation(anim)
		sf.set_animation_speed(anim, fps if anim == "idle" else maxf(fps, ONESHOT_FPS))
		sf.set_animation_loop(anim, anim == "idle")
		for v: Variant in Js.arr(anims, anim):
			var idx: float = type_convert(v, TYPE_FLOAT)
			sf.add_frame(anim, frame(id, roundi(idx)))
	_frames[id] = sf
	return sf


func _load_texture(path: String) -> Texture2D:
	if path.is_empty():
		return null
	if ResourceLoader.exists(path):
		var res: Resource = load(path)
		if res is Texture2D:
			var t: Texture2D = res
			return t
	# not imported yet (fresh `pnpm gen-art` without an editor import): read the PNG directly
	var img: Image = Image.load_from_file(ProjectSettings.globalize_path(path))
	if img == null or img.is_empty():
		return null
	return ImageTexture.create_from_image(img)


## A soul card for the cards tab: the card frame (gold for an MVP) with the top of the
## monster's idle figure in its picture window, cut at 1:1 (no scaling). Built once per id.
func card_icon(monster_key: String, mvp: bool) -> Texture2D:
	var key: String = "card:%s:%s" % [monster_key, "mvp" if mvp else "n"]
	if _textures.has(key):
		var cached: Texture2D = _textures[key]
		return cached
	var frame_tex: Texture2D = texture("icon/card_frame_mvp" if mvp else "icon/card_frame")
	var card: Image = frame_tex.get_image()
	var sheet_tex: Texture2D = texture(monster_key)
	var sheet: Image = sheet_tex.get_image()
	if card == null or sheet == null or not has(monster_key):
		return frame_tex
	card.convert(Image.FORMAT_RGBA8)
	sheet.convert(Image.FORMAT_RGBA8)
	var fs: Vector2i = frame_size(monster_key)
	var fig: Image = sheet.get_region(Rect2i(Vector2i.ZERO, fs))
	var used: Rect2i = fig.get_used_rect()
	# the head and shoulders: centred across, from one pixel above the top (small figures
	# sit centred in the window)
	var src: Rect2i = Rect2i(used.position.x + (used.size.x - CARD_WINDOW.size.x) / 2, used.position.y - 1, CARD_WINDOW.size.x, CARD_WINDOW.size.y)
	if used.size.y < CARD_WINDOW.size.y:
		src.position.y = used.position.y - (CARD_WINDOW.size.y - used.size.y) / 2
	# a wide figure whose face is not at the top centre names its portrait centre
	var at: Array = Js.arr(entry(monster_key), "cardAt")
	if at.size() == 2:
		var ax: float = type_convert(at[0], TYPE_FLOAT)
		var ay: float = type_convert(at[1], TYPE_FLOAT)
		src.position = Vector2i(roundi(ax) - CARD_WINDOW.size.x / 2, roundi(ay) - CARD_WINDOW.size.y / 2)
	var clip: Rect2i = src.intersection(Rect2i(Vector2i.ZERO, fs))
	if clip.size.x > 0 and clip.size.y > 0:
		card.blend_rect(fig, clip, CARD_WINDOW.position + clip.position - src.position)
	var tex: ImageTexture = ImageTexture.create_from_image(card)
	_textures[key] = tex
	return tex


func _placeholder() -> Texture2D:
	var img: Image = Image.create(8, 8, false, Image.FORMAT_RGBA8)
	img.fill(Color.MAGENTA)
	return ImageTexture.create_from_image(img)
