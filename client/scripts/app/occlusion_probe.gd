class_name OcclusionProbe
extends RefCounted
## Windows-only "is the strip covered?" probe (CLAUDE.md rule 8; docs/plans/windows-occlusion.md).
## On Windows Godot's Window.can_draw() only reports minimized, so a strip covered by another
## program's window, or by a fullscreen program in the foreground, would keep running at
## 6 / 12 / 30 FPS. Once a second the probe samples 3 points inside the handle (always inside
## the window region: on Windows the region is the whole window, HitRegion; WindowFromPoint
## would skip parts outside it). DisplayServer.get_window_at_screen_position() returns one of our own window ids,
## or INVALID_WINDOW_ID when another program's window is on top at that point. All 3 points
## covered on OCCLUDED_AFTER probes in a row -> occluded (5 FPS); any point of ours -> seen
## again at once. The pointer over the strip or an open game window (panel, journal,
## settings, menu) means the player is using it: never occluded then.
## macOS keeps using its native occlusion state through can_draw(); its
## get_window_at_screen_position does not look at the z-order, so the probe is off there.

const PROBE_MS: int = 1000
const OCCLUDED_AFTER: int = 2
## Probe points stay this many logical px inside the handle's edges.
const INSET: float = 4.0

## Callable(screen_point: Vector2i) -> int window id (DisplayServer.get_window_at_screen_position).
var sampler: Callable
var occluded: bool = false
var _streak: int = 0
var _next_at_ms: int = 0


func _init(sample_fn: Callable = Callable()) -> void:
	sampler = sample_fn if sample_fn.is_valid() else DisplayServer.get_window_at_screen_position


static func enabled_on(os_name: String) -> bool:
	return os_name == "Windows"


## The handle area in window-local logical px: the strip's right end (HANDLE_WIDTH, full
## height); the mini window's top bar while it is click-through, the whole window otherwise.
static func handle_rect(logical_size: Vector2, strip: bool, mini_click_through: bool) -> Rect2:
	if strip:
		return Rect2(logical_size.x - WindowModes.HANDLE_WIDTH, 0, WindowModes.HANDLE_WIDTH, logical_size.y)
	if mini_click_through:
		return Rect2(0, 0, logical_size.x, WindowModes.MINI_BAR)
	return Rect2(Vector2.ZERO, logical_size)


## Centre, inset top-left and inset bottom-right of `handle` in screen px.
static func probe_points(window_pos: Vector2i, handle: Rect2, ui_scale: float) -> Array[Vector2i]:
	var inner: Rect2 = handle.grow(-INSET)
	var out: Array[Vector2i] = []
	for p: Vector2 in [inner.get_center(), inner.position, inner.end]:
		out.append(window_pos + Vector2i((p * ui_scale).round()))
	return out


## A sample would be taken by update() now (main.gd builds the probe points only then).
func is_due(now_ms: int, in_use: bool) -> bool:
	return not in_use and now_ms >= _next_at_ms


## Call every frame. `in_use`: hovered or a game window is open (never occluded, debounce
## restarts). Samples at most once per PROBE_MS; returns the current occluded state.
func update(now_ms: int, points: Array[Vector2i], in_use: bool) -> bool:
	if in_use:
		reset()
		return occluded
	if now_ms < _next_at_ms:
		return occluded
	_next_at_ms = now_ms + PROBE_MS
	var covered: bool = not points.is_empty()
	for p: Vector2i in points:
		var id: int = sampler.call(p)
		if id != DisplayServer.INVALID_WINDOW_ID:
			covered = false
			break
	if covered:
		_streak += 1
	else:
		_streak = 0
	occluded = _streak >= OCCLUDED_AFTER
	return occluded


## Seen again now (pointer entered, on-top toggled, mode / layout changed); the next frame
## probes again.
func reset() -> void:
	occluded = false
	_streak = 0
	_next_at_ms = 0
