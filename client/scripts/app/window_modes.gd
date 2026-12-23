class_name WindowModes
extends RefCounted
## Window geometry for the three modes (GDD 12). Pure functions; main.gd applies them.

enum Mode { STRIP, MINI }

const STRIP_HEIGHT: int = 96
## Wide enough for the HUD's longest fixed lines (MVP countdown + button, level + badge).
const HANDLE_WIDTH: int = 160
const MINI_SIZE: Vector2i = Vector2i(320, 180)
const MINI_BAR: int = 22
const PANEL_SIZE: Vector2i = Vector2i(1280, 720)
const MINI_OPACITY_STEPS: Array[float] = [1.0, 0.7, 0.5, 0.3]


## Full width of the usable area (work area: above the Windows taskbar / macOS Dock),
## sitting on its bottom edge.
static func strip_rect(usable: Rect2i, height: int = STRIP_HEIGHT) -> Rect2i:
	return Rect2i(usable.position.x, usable.end.y - height, usable.size.x, height)


## Bottom-right corner of the usable area with a margin.
static func mini_rect(usable: Rect2i, margin: int = 16) -> Rect2i:
	var pos: Vector2i = usable.end - MINI_SIZE - Vector2i(margin, margin)
	return Rect2i(pos, MINI_SIZE)


## The only part of the strip that takes the mouse: the handle at the right end.
static func strip_passthrough(size: Vector2i, handle_w: int = HANDLE_WIDTH) -> PackedVector2Array:
	var x0: float = size.x - handle_w
	return PackedVector2Array([
		Vector2(x0, 0), Vector2(size.x, 0), Vector2(size.x, size.y), Vector2(x0, size.y),
	])


## Mini window: everything clickable, or (click-through on) only its top bar.
static func mini_passthrough(size: Vector2i, click_through: bool) -> PackedVector2Array:
	if not click_through:
		return PackedVector2Array()
	return PackedVector2Array([
		Vector2(0, 0), Vector2(size.x, 0), Vector2(size.x, MINI_BAR), Vector2(0, MINI_BAR),
	])


static func next_opacity(current: float) -> float:
	for i: int in MINI_OPACITY_STEPS.size():
		if is_equal_approx(MINI_OPACITY_STEPS[i], current):
			return MINI_OPACITY_STEPS[(i + 1) % MINI_OPACITY_STEPS.size()]
	return MINI_OPACITY_STEPS[0]
