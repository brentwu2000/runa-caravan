class_name UiTheme
extends RefCounted
## Shared minimal theme: a SystemFont with CJK fallbacks (CLAUDE.md 5: no font files are
## bundled or downloaded). M9 grows this into the full pixel theme.

const FONT_NAMES: PackedStringArray = [
	"Microsoft JhengHei UI", "Microsoft JhengHei", "PingFang TC", "Heiti TC",
	"Noto Sans CJK TC", "Noto Sans TC", "Source Han Sans TC", "sans-serif",
]

static var _theme: Theme = null


static func get_theme() -> Theme:
	if _theme != null:
		return _theme
	var f: SystemFont = SystemFont.new()
	f.font_names = FONT_NAMES
	f.antialiasing = TextServer.FONT_ANTIALIASING_GRAY
	f.hinting = TextServer.HINTING_NORMAL
	_theme = Theme.new()
	_theme.default_font = f
	_theme.default_font_size = 12
	return _theme
