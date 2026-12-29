class_name UiTheme
extends RefCounted
## The shared pixel-art Theme resource of every client window (panel, journal, dialogs, strip
## HUD). Frames are 9-slice StyleBoxTextures cut from the CC0 Ninja Adventure "Theme Wood" UI
## pieces (client/assets/ui/ninja-adventure/, recoloured here to a warm wood / ember palette)
## plus small pixel pieces drawn in code (inset fields, bars, scrollbars, check boxes,
## ornaments). Every art pixel is drawn as PX x PX screen pixels (integer scale, Nearest
## filter, texture margins in whole art pixels) so corners never blur or stretch.
## Text uses a SystemFont with CJK fallbacks (CLAUDE.md 5: no font files are bundled).

## Godot reads the whole font file into memory, so the order prefers small CJK fonts:
## Hiragino Sans TC (17 MB) before PingFang TC (78 MB) on macOS (DECISIONS 2026-12-23).
const FONT_NAMES: PackedStringArray = [
	"Microsoft JhengHei UI", "Microsoft JhengHei", "Hiragino Sans TC", "PingFang TC", "Heiti TC",
	"Noto Sans CJK TC", "Noto Sans TC", "Source Han Sans TC", "sans-serif",
]
## Small fonts with the symbols the UI uses (✓ ✕ ▶ − ≤ ≥ ・) that the CJK fonts lack, so
## the OS fallback lookup (which loads another full CJK font) is rarely reached.
const SYMBOL_FALLBACKS: Array[Array] = [
	["Segoe UI Symbol", "Menlo", "DejaVu Sans"],
	["Hiragino Sans", "Yu Gothic UI", "Noto Sans CJK JP"],
]

## Screen pixels per art pixel.
const PX: int = 2
const ART_DIR: String = "res://assets/ui/ninja-adventure/Ui/Theme/Theme Wood/"

const BG: Color = Color("211b17")
const PANEL: Color = Color("2e2620")
const PANEL_DARK: Color = Color("1b1613")
const FRAME: Color = Color("d9a066")
const FRAME_DIM: Color = Color("6f573c")
const TEXT: Color = Color("f5e9d0")
const TEXT_DIM: Color = Color("b8a587")
const ACCENT: Color = Color("ffbf69")
const BUTTON: Color = Color("4a3a2c")
const BUTTON_HOVER: Color = Color("4d3b2a")
const BUTTON_PRESSED: Color = Color("2a211b")
const OK_COLOR: Color = Color("a6dc6e")
const ERROR_COLOR: Color = Color("ff8a70")
## Dark text on the orange buttons / hovered rows.
const INK: Color = Color("24170f")

## Palette of the source art (Ninja Adventure "Theme Wood").
const OUTLINE: Color = Color("131b1b")
const EMBER: Color = Color("f06733")
const EMBER_LIGHT: Color = Color("ffad55")
const RUST: Color = Color("9b513c")
const WOOD: Color = Color("6f573c")
const WOOD_LIGHT: Color = Color("a3754e")
const WOOD_DARK: Color = Color("46382b")
const INSET: Color = Color("17120f")

static var _theme: Theme = null
static var _art: Dictionary = {}
static var _framed: Dictionary = {}
## Scaled frame textures of slot_box / toast_box per colour key: rows and toasts ask for the
## same few rims again and again, so each texture is built once (the StyleBox stays a fresh
## object, callers may change its margins).
static var _box_tex: Dictionary = {}
static var _ornament: Texture2D = null


static func get_theme() -> Theme:
	if _theme != null:
		return _theme
	var f: SystemFont = SystemFont.new()
	f.font_names = FONT_NAMES
	f.antialiasing = TextServer.FONT_ANTIALIASING_GRAY
	f.hinting = TextServer.HINTING_NORMAL
	var fallbacks: Array[Font] = []
	for names: Array in SYMBOL_FALLBACKS:
		var fb: SystemFont = SystemFont.new()
		fb.font_names = PackedStringArray(names)
		fb.antialiasing = TextServer.FONT_ANTIALIASING_GRAY
		fallbacks.append(fb)
	f.fallbacks = fallbacks
	# Controls outside a themed Control/Window (labels under the Node2D stage, popups)
	# use the engine default theme: give it the same font, or Chinese text there makes
	# the OS fallback load a second copy of the CJK font (~75 MB on macOS).
	ThemeDB.fallback_font = f
	ThemeDB.get_default_theme().default_font = f
	var t: Theme = Theme.new()
	t.default_font = f
	t.default_font_size = 13
	_build(t)
	_theme = t
	return _theme


## Flat frame for rows and small boxes: square fill, chamfered 1-pixel corners (no
## anti-aliasing), so ad-hoc rows match the pixel frames.
static func box(bg: Color, border: Color, width: int = 2, pad: int = 6) -> StyleBoxFlat:
	var sb: StyleBoxFlat = StyleBoxFlat.new()
	sb.bg_color = bg
	sb.border_color = border
	sb.set_border_width_all(width)
	sb.set_corner_radius_all(PX if width > 0 else 0)
	sb.corner_detail = 1
	sb.anti_aliasing = false
	sb.set_content_margin_all(pad)
	return sb


# ------------------------------------------------------------------ frames

## The big ember frame (window body, tab page, dialogs).
static func frame_box(pad: int = 6) -> StyleBoxTexture:
	return _box_from(_art_texture("frame"), 6, 6, 5, 5, pad, PX)


## The wooden section frame (UiTheme.section, onboarding card).
static func section_box(pad: int = 4) -> StyleBoxTexture:
	return _box_from(_art_texture("section"), 6, 6, 5, 5, pad, PX)


## Sunken field (inputs, lists, bar backgrounds).
static func inset_box(pad: int = 4) -> StyleBoxTexture:
	return _box_from(_art_texture("inset"), 2, 2, 2, 2, pad, PX)


## Item slot with a rarity-coloured rim.
static func slot_box(rim: Color, pad: int = 2) -> StyleBoxTexture:
	var key: String = "slot:" + rim.to_html()
	if not _box_tex.has(key):
		_box_tex[key] = ImageTexture.create_from_image(_scaled(_slot_image(rim), PX))
	var tex: Texture2D = _box_tex[key]
	return _box_from(tex, 2, 2, 2, 2, pad, PX)


## ProgressBar fill in a colour (top highlight, bottom shade).
static func bar_fill(color: Color) -> StyleBoxTexture:
	var img: Image = _blank(Vector2i(4, 4))
	img.fill_rect(Rect2i(0, 0, 4, 1), color.lightened(0.35))
	img.fill_rect(Rect2i(0, 1, 4, 2), color)
	img.fill_rect(Rect2i(0, 3, 4, 1), color.darkened(0.35))
	return _tex_box(img, 1, 1, 1, 1, 0)


## Toast / small HUD frame (strip): 1-pixel rim in `rim`, dark fill, notched corners.
static func toast_box(rim: Color, fill: Color = Color(0.07, 0.055, 0.045, 0.94), pad: int = 3) -> StyleBoxTexture:
	var key: String = "toast:%s:%s" % [rim.to_html(), fill.to_html()]
	if not _box_tex.has(key):
		var img: Image = _rounded(Vector2i(6, 6), OUTLINE, fill)
		img.fill_rect(Rect2i(1, 1, 4, 1), rim)
		img.fill_rect(Rect2i(1, 1, 1, 4), rim)
		img.fill_rect(Rect2i(4, 1, 1, 4), rim.darkened(0.3))
		img.fill_rect(Rect2i(1, 4, 4, 1), rim.darkened(0.3))
		img.fill_rect(Rect2i(2, 2, 2, 2), fill)
		_box_tex[key] = ImageTexture.create_from_image(img)
	var tex: Texture2D = _box_tex[key]
	return _box_from(tex, 2, 2, 2, 2, pad, 1)


## An icon placed in a slot frame with a rarity rim (cached per icon and colour); used where
## a list can only hold a Texture2D (ItemList rows).
static func framed_icon(icon: Texture2D, rim: Color) -> Texture2D:
	if icon == null:
		return null
	var key: String = "%d:%s" % [icon.get_instance_id(), rim.to_html()]
	if _framed.has(key):
		var cached: Texture2D = _framed[key]
		return cached
	var src: Image = icon.get_image()
	if src == null or src.is_empty():
		return icon
	src = src.duplicate() as Image
	if src.is_compressed():
		src.decompress()
	src.convert(Image.FORMAT_RGBA8)
	var s: Vector2i = src.get_size()
	var frame: Image = _scaled(_slot_image(rim), 1)
	var out: Image = _blank(s + Vector2i(6, 6))
	_nine(frame, out, 2)
	out.blend_rect(src, Rect2i(Vector2i.ZERO, s), Vector2i(3, 3))
	var tex: ImageTexture = ImageTexture.create_from_image(out)
	_framed[key] = tex
	return tex


## A small ember diamond for headings.
static func ornament() -> Texture2D:
	if _ornament != null:
		return _ornament
	var rows: PackedStringArray = ["..o..", ".oeo.", "oeyeo", ".oeo.", "..o.."]
	var img: Image = _blank(Vector2i(5, 5))
	var pal: Dictionary = {"o": OUTLINE, "e": EMBER, "y": EMBER_LIGHT}
	for y: int in rows.size():
		for x: int in rows[y].length():
			var ch: String = rows[y][x]
			if pal.has(ch):
				var c: Color = pal[ch]
				img.set_pixel(x, y, c)
	_ornament = ImageTexture.create_from_image(_scaled(img))
	return _ornament


# ------------------------------------------------------------------ theme

static func _build(t: Theme) -> void:
	for c: String in ["Label", "Button", "CheckBox", "CheckButton", "OptionButton", "LineEdit", "ItemList", "TabBar", "TabContainer", "PopupMenu", "RichTextLabel", "SpinBox", "MenuButton", "TooltipLabel"]:
		t.set_color("font_color", c, TEXT)
	t.set_color("default_color", "RichTextLabel", TEXT)
	t.set_color("font_outline_color", "Label", Color(0, 0, 0, 0.6))

	t.set_stylebox("panel", "Panel", frame_box())
	t.set_stylebox("panel", "PanelContainer", frame_box())
	t.set_stylebox("panel", "PopupPanel", frame_box(4))
	t.set_stylebox("panel", "AcceptDialog", frame_box(8))
	t.set_stylebox("embedded_border", "Window", frame_box())
	t.set_constant("buttons_separation", "AcceptDialog", 12)
	var tip: StyleBoxTexture = toast_box(EMBER_LIGHT, Color("221a14"), 4)
	tip.set_content_margin_all(6)
	t.set_stylebox("panel", "TooltipPanel", tip)
	t.set_color("font_color", "TooltipLabel", TEXT)

	# buttons: the ember pixel buttons, dark ink text (contrast > 5:1)
	# normal buttons are tan wood (calm in dense pages); hover lights up in ember
	t.set_stylebox("normal", "Button", _button_box("button_normal", 0, {"ffad55": Color("ecc995"), "f06733": Color("c99a63"), "9b513c": Color("7a5a3c")}))
	t.set_stylebox("hover", "Button", _button_box("button_hover", 0))
	t.set_stylebox("pressed", "Button", _button_box("button_pressed", 1))
	t.set_stylebox("hover_pressed", "Button", _button_box("button_pressed", 1))
	t.set_stylebox("disabled", "Button", _button_box("button_disabled", 0, {"46402e": OUTLINE, "a3754e": Color("5a4636"), "755b3e": Color("3e3128")}))
	t.set_stylebox("focus", "Button", StyleBoxEmpty.new())
	t.set_color("font_color", "Button", INK)
	t.set_color("font_hover_color", "Button", INK)
	t.set_color("font_focus_color", "Button", INK)
	t.set_color("font_pressed_color", "Button", TEXT)
	t.set_color("font_hover_pressed_color", "Button", Color.WHITE)
	t.set_color("font_disabled_color", "Button", Color("a39276"))
	t.set_color("icon_normal_color", "Button", Color.WHITE)

	# drop-downs read as fields, not as buttons
	for c: String in ["OptionButton", "MenuButton"]:
		t.set_stylebox("normal", c, inset_box(3))
		t.set_stylebox("hover", c, _inset_hover(3))
		t.set_stylebox("pressed", c, _inset_hover(3))
		t.set_stylebox("hover_pressed", c, _inset_hover(3))
		t.set_stylebox("disabled", c, _inset_disabled(3))
		t.set_stylebox("focus", c, StyleBoxEmpty.new())
		for k: String in ["font_color", "font_focus_color", "font_pressed_color", "font_hover_pressed_color"]:
			t.set_color(k, c, TEXT)
		t.set_color("font_hover_color", c, Color.WHITE)
		t.set_color("font_disabled_color", c, TEXT_DIM)
	t.set_icon("arrow", "OptionButton", _arrow_down())
	t.set_constant("arrow_margin", "OptionButton", 4)

	for c: String in ["CheckBox", "CheckButton"]:
		for s: String in ["normal", "pressed", "disabled", "hover_pressed"]:
			t.set_stylebox(s, c, box(Color(0, 0, 0, 0), Color(0, 0, 0, 0), 0, 4))
		t.set_stylebox("hover", c, box(Color(1, 0.85, 0.6, 0.07), Color(0, 0, 0, 0), 0, 4))
		t.set_stylebox("focus", c, StyleBoxEmpty.new())
		for k: String in ["font_color", "font_focus_color", "font_pressed_color", "font_hover_pressed_color"]:
			t.set_color(k, c, TEXT)
		t.set_color("font_hover_color", c, Color.WHITE)
		t.set_color("font_disabled_color", c, TEXT_DIM)

	t.set_stylebox("normal", "LineEdit", inset_box(3))
	t.set_stylebox("focus", "LineEdit", _focus_ring())
	t.set_stylebox("read_only", "LineEdit", _inset_disabled(3))
	t.set_color("caret_color", "LineEdit", ACCENT)
	t.set_color("selection_color", "LineEdit", Color(EMBER, 0.45))
	t.set_color("font_placeholder_color", "LineEdit", Color(TEXT_DIM, 0.75))
	t.set_stylebox("panel", "ItemList", inset_box(4))
	t.set_stylebox("focus", "ItemList", StyleBoxEmpty.new())
	var sel: StyleBoxTexture = toast_box(EMBER_LIGHT, Color("4a3221"), 2)
	t.set_stylebox("selected", "ItemList", sel)
	t.set_stylebox("selected_focus", "ItemList", sel)
	t.set_stylebox("cursor", "ItemList", StyleBoxEmpty.new())
	t.set_stylebox("cursor_unfocused", "ItemList", StyleBoxEmpty.new())
	t.set_stylebox("hovered", "ItemList", box(Color(1, 0.85, 0.6, 0.07), Color(0, 0, 0, 0), 0, 2))
	t.set_color("font_selected_color", "ItemList", Color.WHITE)
	t.set_color("font_hovered_color", "ItemList", Color.WHITE)
	t.set_color("guide_color", "ItemList", Color(WOOD, 0.35))
	t.set_constant("v_separation", "ItemList", 3)
	t.set_stylebox("normal", "RichTextLabel", box(Color(0, 0, 0, 0), Color(0, 0, 0, 0), 0, 2))

	# tabs: the selected tab opens into the ember page frame; others are wood
	t.set_stylebox("panel", "TabContainer", frame_box(6))
	t.set_stylebox("tab_selected", "TabContainer", _tab_box("tab_selected", {"ffad55": EMBER_LIGHT, "f38c4c": EMBER}, PANEL))
	t.set_stylebox("tab_unselected", "TabContainer", _tab_box("tab_unselected", {"6f573c": OUTLINE, "f38c4c": WOOD_LIGHT, "a3754e": WOOD}, Color("3a2e25")))
	t.set_stylebox("tab_hovered", "TabContainer", _tab_box("tab_unselected", {"6f573c": OUTLINE, "f38c4c": EMBER_LIGHT, "a3754e": EMBER}, Color("4a3828")))
	t.set_stylebox("tab_disabled", "TabContainer", _tab_box("tab_unselected", {"6f573c": OUTLINE, "f38c4c": WOOD, "a3754e": WOOD_DARK}, Color("2a221c")))
	t.set_stylebox("tab_focus", "TabContainer", StyleBoxEmpty.new())
	t.set_stylebox("tabbar_background", "TabContainer", StyleBoxEmpty.new())
	t.set_color("font_selected_color", "TabContainer", ACCENT)
	t.set_color("font_unselected_color", "TabContainer", Color("d8c7a8"))
	t.set_color("font_hovered_color", "TabContainer", Color.WHITE)
	t.set_color("font_disabled_color", "TabContainer", TEXT_DIM)
	t.set_font_size("font_size", "TabContainer", 15)
	t.set_constant("side_margin", "TabContainer", 6)

	t.set_stylebox("background", "ProgressBar", inset_box(0))
	t.set_stylebox("fill", "ProgressBar", bar_fill(Color("e3a33c")))
	t.set_color("font_color", "ProgressBar", TEXT)
	t.set_color("font_outline_color", "ProgressBar", OUTLINE)
	t.set_constant("outline_size", "ProgressBar", 3)

	t.set_stylebox("panel", "PopupMenu", frame_box(4))
	var hov: StyleBoxTexture = toast_box(EMBER_LIGHT, Color("4a3221"), 2)
	t.set_stylebox("hover", "PopupMenu", hov)
	t.set_color("font_hover_color", "PopupMenu", Color.WHITE)
	t.set_color("font_disabled_color", "PopupMenu", TEXT_DIM)
	t.set_color("font_separator_color", "PopupMenu", TEXT_DIM)
	t.set_constant("v_separation", "PopupMenu", 6)
	t.set_icon("radio_checked", "PopupMenu", _check_icon(true, false, true))
	t.set_icon("radio_unchecked", "PopupMenu", _check_icon(false, false, true))
	t.set_icon("radio_checked_disabled", "PopupMenu", _check_icon(true, true, true))
	t.set_icon("radio_unchecked_disabled", "PopupMenu", _check_icon(false, true, true))
	# check items (the strip menu's 閒置音樂) use the same pixel box as CheckBox
	t.set_icon("checked", "PopupMenu", _check_icon(true, false))
	t.set_icon("unchecked", "PopupMenu", _check_icon(false, false))
	t.set_icon("checked_disabled", "PopupMenu", _check_icon(true, true))
	t.set_icon("unchecked_disabled", "PopupMenu", _check_icon(false, true))

	t.set_stylebox("separator", "HSeparator", _rule())
	t.set_constant("separation", "HSeparator", 8)
	t.set_constant("separation", "HBoxContainer", 6)
	t.set_constant("separation", "VBoxContainer", 4)

	_build_scroll(t)
	_build_slider(t)

	t.set_icon("checked", "CheckBox", _check_icon(true, false))
	t.set_icon("unchecked", "CheckBox", _check_icon(false, false))
	t.set_icon("checked_disabled", "CheckBox", _check_icon(true, true))
	t.set_icon("unchecked_disabled", "CheckBox", _check_icon(false, true))
	t.set_icon("checked", "CheckButton", _switch_icon(true, false))
	t.set_icon("unchecked", "CheckButton", _switch_icon(false, false))
	t.set_icon("checked_disabled", "CheckButton", _switch_icon(true, true))
	t.set_icon("unchecked_disabled", "CheckButton", _switch_icon(false, true))
	var up: ImageTexture = _spin_icon()
	t.set_icon("updown", "SpinBox", up)


static func _build_scroll(t: Theme) -> void:
	# track: 5-pixel sunken groove; grabber: a wooden peg with an ember hover
	for c: String in ["VScrollBar", "HScrollBar"]:
		var v: bool = c == "VScrollBar"
		var size: Vector2i = Vector2i(5, 6) if v else Vector2i(6, 5)
		var track: Image = _rounded(size, Color(0, 0, 0, 0), INSET)
		t.set_stylebox("scroll", c, _tex_box(track, 2, 2, 2, 2, 0))
		t.set_stylebox("scroll_focus", c, _tex_box(track, 2, 2, 2, 2, 0))
		t.set_stylebox("grabber", c, _tex_box(_peg(size, WOOD_LIGHT, Color("eecf9b")), 2, 2, 2, 2, 0))
		t.set_stylebox("grabber_highlight", c, _tex_box(_peg(size, EMBER, EMBER_LIGHT), 2, 2, 2, 2, 0))
		t.set_stylebox("grabber_pressed", c, _tex_box(_peg(size, RUST, EMBER), 2, 2, 2, 2, 0))
		var none: ImageTexture = ImageTexture.create_from_image(_blank(Vector2i(1, 1)))
		for k: String in ["increment", "increment_highlight", "increment_pressed", "decrement", "decrement_highlight", "decrement_pressed"]:
			t.set_icon(k, c, none)


static func _build_slider(t: Theme) -> void:
	var groove: Image = _rounded(Vector2i(6, 4), OUTLINE, INSET)
	t.set_stylebox("slider", "HSlider", _tex_box(groove, 2, 1, 2, 1, 0))
	var fill: Image = _rounded(Vector2i(6, 4), OUTLINE, EMBER)
	fill.fill_rect(Rect2i(1, 1, 4, 1), EMBER_LIGHT)
	t.set_stylebox("grabber_area", "HSlider", _tex_box(fill, 2, 1, 2, 1, 0))
	t.set_stylebox("grabber_area_highlight", "HSlider", _tex_box(fill, 2, 1, 2, 1, 0))
	var grab: Image = _peg(Vector2i(5, 7), WOOD_LIGHT, Color("eecf9b"))
	t.set_icon("grabber", "HSlider", ImageTexture.create_from_image(_scaled(grab)))
	t.set_icon("grabber_highlight", "HSlider", ImageTexture.create_from_image(_scaled(_peg(Vector2i(5, 7), EMBER, EMBER_LIGHT))))
	t.set_icon("grabber_disabled", "HSlider", ImageTexture.create_from_image(_scaled(_peg(Vector2i(5, 7), WOOD, WOOD_LIGHT))))
	t.set_icon("tick", "HSlider", ImageTexture.create_from_image(_blank(Vector2i(1, 1))))


# ------------------------------------------------------------------ art pieces

## The scaled texture of an art piece, built once: every section / page / field frame of
## every page shares it (only the StyleBox is a fresh object per caller).
static func _art_texture(id: String) -> Texture2D:
	var key: String = "art:" + id
	if not _box_tex.has(key):
		_box_tex[key] = ImageTexture.create_from_image(_scaled(_art_image(id), PX))
	var tex: Texture2D = _box_tex[key]
	return tex


## The recoloured source pieces (art pixels, not yet scaled), cached.
static func _art_image(id: String) -> Image:
	if _art.has(id):
		var cached: Image = _art[id]
		return cached
	var img: Image
	match id:
		"frame":
			# ember rim, the olive inside turned into the dark page colour
			img = _recolour(_load("nine_path_panel_2"), {"46402e": Color("120e0c"), "6f4959": Color("6e3527"), "56634d": PANEL_DARK, "8d977f": PANEL})
		"section":
			# the light frame turned into dark wood with a warm lip
			img = _recolour(_load("nine_path_panel_disabled"), {"46402e": OUTLINE, "eecf9b": WOOD, "56634d": Color("120e0c"), "8d977f": WOOD_LIGHT})
			img.fill_rect(Rect2i(6, 6, 5, 5), Color("261f1a"))
			img.fill_rect(Rect2i(5, 5, 6, 1), Color("171210"))
			img.fill_rect(Rect2i(5, 5, 1, 6), Color("171210"))
		"inset":
			img = _rounded(Vector2i(6, 6), Color("5a4532"), INSET)
			img.fill_rect(Rect2i(1, 1, 4, 1), Color("0c0907"))
			img.fill_rect(Rect2i(1, 1, 1, 4), Color("0c0907"))
		_:
			img = _blank(Vector2i(4, 4))
	_art[id] = img
	return img


static func _load(file: String) -> Image:
	var path: String = ART_DIR + file + ".png"
	var img: Image = null
	if ResourceLoader.exists(path):
		var tex: Texture2D = load(path) as Texture2D
		if tex != null:
			img = tex.get_image()
	if img == null or img.is_empty():
		# not imported yet (fresh checkout without an editor import): read the PNG directly
		img = Image.load_from_file(ProjectSettings.globalize_path(path))
	if img == null or img.is_empty():
		push_warning("ui: missing %s" % path)
		return _rounded(Vector2i(16, 16), OUTLINE, PANEL)
	img = img.duplicate() as Image
	if img.is_compressed():
		img.decompress()
	img.convert(Image.FORMAT_RGBA8)
	return img


## Swaps exact source colours (6-digit lowercase hex keys).
static func _recolour(img: Image, swap: Dictionary) -> Image:
	for y: int in img.get_height():
		for x: int in img.get_width():
			var c: Color = img.get_pixel(x, y)
			if c.a < 0.01:
				continue
			var key: String = c.to_html(false)
			if swap.has(key):
				var n: Color = swap[key]
				img.set_pixel(x, y, Color(n, c.a * n.a))
	return img


static func _button_box(file: String, sink: int, swap: Dictionary = {}) -> StyleBoxTexture:
	var img: Image = _recolour(_load(file), swap)
	# the pressed piece is drawn one pixel lower: keep the label aligned with it
	var sb: StyleBoxTexture = _tex_box(img, 3, 3 + sink, 3, 3 - sink, 0)
	sb.content_margin_left = 8
	sb.content_margin_right = 8
	sb.content_margin_top = 3 + sink * PX
	sb.content_margin_bottom = 5 - sink * PX
	return sb


static func _tab_box(file: String, swap: Dictionary, inside: Color) -> StyleBoxTexture:
	var img: Image = _recolour(_load(file), swap)
	var top: int = 4 if file == "tab_selected" else 5
	img.fill_rect(Rect2i(4, top, 6, 12 - top), inside)
	var sb: StyleBoxTexture = _tex_box(img, 4, top, 6, 0, 0)
	sb.content_margin_left = 12
	sb.content_margin_right = 14
	sb.content_margin_top = top * PX - 2
	sb.content_margin_bottom = 4
	return sb


static func _inset_hover(pad: int) -> StyleBoxTexture:
	var img: Image = _rounded(Vector2i(6, 6), EMBER_LIGHT, Color("241b15"))
	img.fill_rect(Rect2i(1, 1, 4, 1), Color("0c0907"))
	img.fill_rect(Rect2i(1, 1, 1, 4), Color("0c0907"))
	return _tex_box(img, 2, 2, 2, 2, pad)


static func _inset_disabled(pad: int) -> StyleBoxTexture:
	var img: Image = _rounded(Vector2i(6, 6), Color("3b2f25"), Color("1e1915"))
	return _tex_box(img, 2, 2, 2, 2, pad)


static func _focus_ring() -> StyleBoxTexture:
	var img: Image = _rounded(Vector2i(6, 6), EMBER_LIGHT, INSET)
	img.fill_rect(Rect2i(1, 1, 4, 1), Color("0c0907"))
	return _tex_box(img, 2, 2, 2, 2, 3)


static func _slot_image(rim: Color) -> Image:
	var img: Image = _rounded(Vector2i(6, 6), OUTLINE, Color("1f1915"))
	img.fill_rect(Rect2i(1, 1, 4, 4), rim)
	img.fill_rect(Rect2i(2, 2, 2, 2), Color("1f1915"))
	img.set_pixel(4, 4, rim.darkened(0.35))
	img.set_pixel(3, 4, rim.darkened(0.35))
	img.set_pixel(4, 3, rim.darkened(0.35))
	return img


static func _rule() -> StyleBoxTexture:
	var img: Image = _blank(Vector2i(3, 2))
	img.fill_rect(Rect2i(0, 0, 3, 1), Color("120e0c"))
	img.fill_rect(Rect2i(0, 1, 3, 1), Color(WOOD, 0.8))
	var sb: StyleBoxTexture = _tex_box(img, 1, 0, 1, 0, 0)
	return sb


## A rounded art-pixel peg (scrollbar grabber, slider knob): outline, body, light left column.
static func _peg(size: Vector2i, body: Color, light: Color) -> Image:
	var img: Image = _rounded(size, OUTLINE, body)
	img.fill_rect(Rect2i(1, 1, 1, size.y - 2), light)
	img.fill_rect(Rect2i(1, 1, size.x - 2, 1), light)
	return img


static func _arrow_down() -> ImageTexture:
	var rows: PackedStringArray = ["yyyyy", ".yyy.", "..y.."]
	var img: Image = _blank(Vector2i(5, 3))
	for y: int in rows.size():
		for x: int in 5:
			if rows[y][x] == "y":
				img.set_pixel(x, y, EMBER_LIGHT)
	return ImageTexture.create_from_image(_scaled(img))


static func _spin_icon() -> ImageTexture:
	var rows: PackedStringArray = ["..y..", ".yyy.", "yyyyy", ".....", ".....", "yyyyy", ".yyy.", "..y.."]
	var img: Image = _blank(Vector2i(5, 8))
	for y: int in rows.size():
		for x: int in 5:
			if rows[y][x] == "y":
				img.set_pixel(x, y, EMBER_LIGHT)
	return ImageTexture.create_from_image(_scaled(img))


## 8x8 art-pixel check box (16x16 on screen): sunken square, an ember tick when on.
static func _check_icon(on: bool, disabled: bool, radio: bool = false) -> ImageTexture:
	var rim: Color = Color("3b2f25") if disabled else Color("8a6a48")
	var img: Image = _rounded(Vector2i(8, 8), rim, INSET)
	if radio:
		img = _blank(Vector2i(8, 8))
		img.fill_rect(Rect2i(2, 2, 4, 4), rim)
		img.fill_rect(Rect2i(3, 3, 2, 2), INSET)
	if on:
		var c: Color = WOOD_LIGHT if disabled else EMBER_LIGHT
		if radio:
			img.fill_rect(Rect2i(3, 3, 2, 2), c)
		else:
			for p: Vector2i in [Vector2i(2, 4), Vector2i(3, 5), Vector2i(4, 4), Vector2i(5, 3), Vector2i(6, 2), Vector2i(2, 3), Vector2i(3, 4), Vector2i(4, 3), Vector2i(5, 2)]:
				img.set_pixel(p.x, p.y, c)
	return ImageTexture.create_from_image(_scaled(img))


## 14x8 art-pixel switch (28x16 on screen).
static func _switch_icon(on: bool, disabled: bool) -> ImageTexture:
	var fill: Color = Color("6e3527") if on else INSET
	if disabled:
		fill = Color("1e1915")
	var img: Image = _rounded(Vector2i(14, 8), Color("3b2f25") if disabled else Color("8a6a48"), fill)
	var knob: Image = _peg(Vector2i(6, 6), WOOD if disabled else (EMBER if on else WOOD_LIGHT), WOOD_LIGHT if disabled else (EMBER_LIGHT if on else Color("eecf9b")))
	img.blend_rect(knob, Rect2i(0, 0, 6, 6), Vector2i(7 if on else 1, 1))
	return ImageTexture.create_from_image(_scaled(img))


# ------------------------------------------------------------------ pixel helpers

static func _blank(size: Vector2i) -> Image:
	var img: Image = Image.create(size.x, size.y, false, Image.FORMAT_RGBA8)
	img.fill(Color(0, 0, 0, 0))
	return img


## Filled rectangle with a 1-pixel rim and cut (transparent) corner pixels.
static func _rounded(size: Vector2i, rim: Color, fill: Color) -> Image:
	var img: Image = _blank(size)
	img.fill(rim)
	img.fill_rect(Rect2i(1, 1, size.x - 2, size.y - 2), fill)
	for p: Vector2i in [Vector2i(0, 0), Vector2i(size.x - 1, 0), Vector2i(0, size.y - 1), Vector2i(size.x - 1, size.y - 1)]:
		img.set_pixel(p.x, p.y, Color(0, 0, 0, 0))
	return img


static func _scaled(img: Image, scale: int = PX) -> Image:
	var out: Image = img.duplicate() as Image
	if scale != 1:
		out.resize(img.get_width() * scale, img.get_height() * scale, Image.INTERPOLATE_NEAREST)
	return out


## 9-slice `src` (margin m, 1x) into all of `dst` (used to bake framed icons).
static func _nine(src: Image, dst: Image, m: int) -> void:
	var sw: int = src.get_width()
	var sh: int = src.get_height()
	var dw: int = dst.get_width()
	var dh: int = dst.get_height()
	for y: int in dh:
		var sy: int = y if y < m else (sh - (dh - y) if y >= dh - m else m + (y - m) % maxi(1, sh - 2 * m))
		for x: int in dw:
			var sx: int = x if x < m else (sw - (dw - x) if x >= dw - m else m + (x - m) % maxi(1, sw - 2 * m))
			dst.set_pixel(x, y, src.get_pixel(sx, sy))


## StyleBoxTexture from an art-pixel image: scaled by `scale`, texture margins in art pixels,
## content margin = frame + `pad` screen pixels.
static func _tex_box(img: Image, l: int, t: int, r: int, b: int, pad: int, scale: int = PX) -> StyleBoxTexture:
	return _box_from(ImageTexture.create_from_image(_scaled(img, scale)), l, t, r, b, pad, scale)


## A 9-slice StyleBox over an already scaled texture (margins in art pixels x `scale`).
static func _box_from(tex: Texture2D, l: int, t: int, r: int, b: int, pad: int, scale: int) -> StyleBoxTexture:
	var sb: StyleBoxTexture = StyleBoxTexture.new()
	sb.texture = tex
	sb.texture_margin_left = l * scale
	sb.texture_margin_top = t * scale
	sb.texture_margin_right = r * scale
	sb.texture_margin_bottom = b * scale
	sb.content_margin_left = l * scale + pad
	sb.content_margin_top = t * scale + pad
	sb.content_margin_right = r * scale + pad
	sb.content_margin_bottom = b * scale + pad
	sb.axis_stretch_horizontal = StyleBoxTexture.AXIS_STRETCH_MODE_STRETCH
	sb.axis_stretch_vertical = StyleBoxTexture.AXIS_STRETCH_MODE_STRETCH
	return sb


# ------------------------------------------------------------------ widgets

## Gives a window the theme and the Nearest canvas filter (a Window is its own viewport,
## so the project-wide filter setting does not reach it): pixel frames stay sharp.
static func apply(w: Window) -> void:
	w.theme = get_theme()
	w.canvas_item_default_texture_filter = Viewport.DEFAULT_CANVAS_ITEM_TEXTURE_FILTER_NEAREST


## Pops up a dialog (confirmations, rename) centred on its window at that window's UI
## scale: a dialog is its own OS window, so without the host's content_scale_factor it
## would be drawn at 1x (blurry on a Retina screen). `logical`: the minimum size in UI
## pixels (screen pixels = logical x scale).
static func popup_dialog(d: Window, logical: Vector2i = Vector2i.ZERO) -> void:
	var host_node: Node = d.get_parent()
	var host_scale: float = 1.0
	if host_node != null:
		var host: Window = host_node.get_window()
		if host != null and host != d:
			host_scale = host.content_scale_factor
	apply(d)
	d.content_scale_factor = host_scale
	d.popup_centered(Vector2i(roundi(logical.x * host_scale), roundi(logical.y * host_scale)))


## A label in a given size / color (headings, notes).
static func label(text: String, size: int = 13, color: Color = TEXT) -> Label:
	var l: Label = Label.new()
	l.text = text
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_color", color)
	return l


static func button(text: String, on_pressed: Callable) -> Button:
	var b: Button = Button.new()
	b.text = text
	b.pressed.connect(on_pressed)
	return b


## Heading row: ember diamond, the text, a thin rule to the right.
static func heading(text: String, size: int = 14) -> HBoxContainer:
	var row: HBoxContainer = HBoxContainer.new()
	row.add_theme_constant_override("separation", 6)
	var gem: TextureRect = TextureRect.new()
	gem.texture = ornament()
	gem.stretch_mode = TextureRect.STRETCH_KEEP_CENTERED
	gem.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	row.add_child(gem)
	row.add_child(label(text, size, ACCENT))
	var rule: HSeparator = HSeparator.new()
	rule.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	rule.custom_minimum_size = Vector2(12, 0)
	row.add_child(rule)
	return row


## Framed section with a heading; returns the content box.
static func section(parent: Control, heading_text: String) -> VBoxContainer:
	var pc: PanelContainer = PanelContainer.new()
	pc.add_theme_stylebox_override("panel", section_box())
	parent.add_child(pc)
	var v: VBoxContainer = VBoxContainer.new()
	pc.add_child(v)
	v.add_child(heading(heading_text))
	return v
