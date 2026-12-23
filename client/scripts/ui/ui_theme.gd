class_name UiTheme
extends RefCounted
## The shared pixel-style Theme resource of every client window (panel, journal, strip HUD):
## square StyleBoxFlat frames with 2 px borders, no rounding, no anti-aliased edges, a
## dusk-purple / parchment-gold palette, and a SystemFont with CJK fallbacks (CLAUDE.md 5:
## no font files are bundled or downloaded). Built once in code and shared.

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

const BG: Color = Color("1d1a2b")
const PANEL: Color = Color("2a2540")
const PANEL_DARK: Color = Color("17141f")
const FRAME: Color = Color("c9a86a")
const FRAME_DIM: Color = Color("6e5d44")
const TEXT: Color = Color("f0e6d2")
const TEXT_DIM: Color = Color("a59a86")
const ACCENT: Color = Color("e3b341")
const BUTTON: Color = Color("3d3560")
const BUTTON_HOVER: Color = Color("4d4478")
const BUTTON_PRESSED: Color = Color("29233f")
const OK_COLOR: Color = Color("8fdc6a")
const ERROR_COLOR: Color = Color("ff7a6b")

static var _theme: Theme = null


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


static func box(bg: Color, border: Color, width: int = 2, pad: int = 6) -> StyleBoxFlat:
	var sb: StyleBoxFlat = StyleBoxFlat.new()
	sb.bg_color = bg
	sb.border_color = border
	sb.set_border_width_all(width)
	sb.set_corner_radius_all(0)
	sb.anti_aliasing = false
	sb.set_content_margin_all(pad)
	return sb


static func _build(t: Theme) -> void:
	for c: String in ["Label", "Button", "CheckBox", "CheckButton", "OptionButton", "LineEdit", "ItemList", "TabBar", "TabContainer", "PopupMenu", "RichTextLabel", "SpinBox", "MenuButton", "TooltipLabel"]:
		t.set_color("font_color", c, TEXT)
	t.set_color("default_color", "RichTextLabel", TEXT)
	t.set_color("font_disabled_color", "Button", TEXT_DIM)
	t.set_color("font_hover_color", "Button", Color.WHITE)
	t.set_color("font_pressed_color", "Button", ACCENT)
	t.set_color("font_focus_color", "Button", TEXT)
	t.set_color("font_outline_color", "Label", Color(0, 0, 0, 0.6))

	t.set_stylebox("panel", "Panel", box(PANEL, FRAME))
	t.set_stylebox("panel", "PanelContainer", box(PANEL, FRAME))
	t.set_stylebox("panel", "PopupPanel", box(PANEL_DARK, FRAME))
	t.set_stylebox("panel", "TooltipPanel", box(PANEL_DARK, FRAME, 2, 4))
	t.set_stylebox("embedded_border", "Window", box(PANEL_DARK, FRAME))

	var btn: Array[String] = ["Button", "OptionButton", "MenuButton", "CheckBox", "CheckButton"]
	for c: String in btn:
		var flat: bool = c == "CheckBox" or c == "CheckButton"
		t.set_stylebox("normal", c, box(Color(0, 0, 0, 0) if flat else BUTTON, Color(0, 0, 0, 0) if flat else FRAME_DIM, 2, 5))
		t.set_stylebox("hover", c, box(BUTTON_HOVER if not flat else Color(1, 1, 1, 0.06), FRAME, 2, 5))
		t.set_stylebox("pressed", c, box(BUTTON_PRESSED, ACCENT, 2, 5))
		t.set_stylebox("disabled", c, box(Color(0.15, 0.14, 0.2), Color(0.3, 0.28, 0.3), 2, 5))
		t.set_stylebox("focus", c, box(Color(0, 0, 0, 0), ACCENT, 1, 5))

	t.set_stylebox("normal", "LineEdit", box(PANEL_DARK, FRAME_DIM, 2, 4))
	t.set_stylebox("focus", "LineEdit", box(Color(0, 0, 0, 0), ACCENT, 1, 4))
	t.set_stylebox("panel", "ItemList", box(PANEL_DARK, FRAME_DIM, 2, 4))
	t.set_stylebox("focus", "ItemList", box(Color(0, 0, 0, 0), FRAME_DIM, 2, 4))
	t.set_stylebox("selected", "ItemList", box(BUTTON_HOVER, ACCENT, 1, 2))
	t.set_stylebox("selected_focus", "ItemList", box(BUTTON_HOVER, ACCENT, 1, 2))
	t.set_stylebox("hovered", "ItemList", box(Color(1, 1, 1, 0.06), Color(0, 0, 0, 0), 0, 2))
	t.set_color("font_selected_color", "ItemList", Color.WHITE)
	t.set_constant("v_separation", "ItemList", 3)
	t.set_stylebox("normal", "RichTextLabel", box(Color(0, 0, 0, 0), Color(0, 0, 0, 0), 0, 2))

	t.set_stylebox("panel", "TabContainer", box(PANEL, FRAME, 2, 8))
	t.set_stylebox("tab_selected", "TabContainer", box(PANEL, FRAME, 2, 8))
	t.set_stylebox("tab_unselected", "TabContainer", box(PANEL_DARK, FRAME_DIM, 2, 8))
	t.set_stylebox("tab_hovered", "TabContainer", box(BUTTON_HOVER, FRAME, 2, 8))
	t.set_stylebox("tab_disabled", "TabContainer", box(PANEL_DARK, FRAME_DIM, 2, 8))
	t.set_stylebox("tab_focus", "TabContainer", box(Color(0, 0, 0, 0), ACCENT, 1, 8))
	t.set_color("font_selected_color", "TabContainer", ACCENT)
	t.set_color("font_unselected_color", "TabContainer", TEXT_DIM)
	t.set_color("font_hovered_color", "TabContainer", TEXT)
	t.set_font_size("font_size", "TabContainer", 15)

	t.set_stylebox("background", "ProgressBar", box(PANEL_DARK, FRAME_DIM, 2, 0))
	t.set_stylebox("fill", "ProgressBar", box(ACCENT, Color(0, 0, 0, 0), 0, 0))
	t.set_stylebox("panel", "PopupMenu", box(PANEL_DARK, FRAME, 2, 4))
	t.set_stylebox("hover", "PopupMenu", box(BUTTON_HOVER, Color(0, 0, 0, 0), 0, 2))
	t.set_stylebox("separator", "HSeparator", box(FRAME_DIM, Color(0, 0, 0, 0), 0, 0))
	t.set_constant("separation", "HSeparator", 6)
	t.set_constant("separation", "HBoxContainer", 6)
	t.set_constant("separation", "VBoxContainer", 4)

	# pixel check boxes / switches drawn in code (no image files)
	var on: ImageTexture = _icon(Vector2i(14, 14), FRAME, PANEL_DARK, Rect2i(3, 3, 8, 8), ACCENT)
	var off: ImageTexture = _icon(Vector2i(14, 14), FRAME_DIM, PANEL_DARK, Rect2i(), ACCENT)
	var dis: ImageTexture = _icon(Vector2i(14, 14), Color(0.3, 0.28, 0.3), Color(0.15, 0.14, 0.2), Rect2i(), ACCENT)
	t.set_icon("checked", "CheckBox", on)
	t.set_icon("unchecked", "CheckBox", off)
	t.set_icon("checked_disabled", "CheckBox", dis)
	t.set_icon("unchecked_disabled", "CheckBox", dis)
	var sw_on: ImageTexture = _icon(Vector2i(28, 14), FRAME, BUTTON_HOVER, Rect2i(16, 3, 9, 8), ACCENT)
	var sw_off: ImageTexture = _icon(Vector2i(28, 14), FRAME_DIM, PANEL_DARK, Rect2i(3, 3, 9, 8), TEXT_DIM)
	var sw_dis: ImageTexture = _icon(Vector2i(28, 14), Color(0.3, 0.28, 0.3), Color(0.15, 0.14, 0.2), Rect2i(3, 3, 9, 8), Color(0.3, 0.28, 0.3))
	t.set_icon("checked", "CheckButton", sw_on)
	t.set_icon("unchecked", "CheckButton", sw_off)
	t.set_icon("checked_disabled", "CheckButton", sw_dis)
	t.set_icon("unchecked_disabled", "CheckButton", sw_dis)


## A 2 px framed rectangle with an optional filled inner rectangle.
static func _icon(size: Vector2i, border: Color, fill: Color, inner: Rect2i, inner_color: Color) -> ImageTexture:
	var img: Image = Image.create(size.x, size.y, false, Image.FORMAT_RGBA8)
	img.fill(border)
	img.fill_rect(Rect2i(2, 2, size.x - 4, size.y - 4), fill)
	if inner.has_area():
		img.fill_rect(inner, inner_color)
	return ImageTexture.create_from_image(img)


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


## Framed section with a heading; returns the content box.
static func section(parent: Control, heading: String) -> VBoxContainer:
	var pc: PanelContainer = PanelContainer.new()
	pc.add_theme_stylebox_override("panel", box(PANEL_DARK, FRAME_DIM, 2, 8))
	parent.add_child(pc)
	var v: VBoxContainer = VBoxContainer.new()
	pc.add_child(v)
	v.add_child(label(heading, 14, ACCENT))
	return v
