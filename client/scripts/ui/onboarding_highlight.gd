class_name OnboardingHighlight
extends Control
## A pulsing frame around the controls (and panel tab titles) the current guide step
## points at (M13). A full-rect overlay that ignores the mouse. It does not redraw every
## frame (low-processor mode): only when a target rect moves, or when the pulse steps.
## The pulse steps on the strip's shared idle clock (FpsGovernor.IDLE_ANIM_FPS, aligned
## to whole ticks), so its redraws fall on the same frames as the sprites' idle loops.

const COLOR: Color = Color("ffd24a")
const PAD: float = 3.0
const PULSE_MS: float = 900.0

var targets: Array[Control] = []
## Tab titles to frame: indices of `tabs`.
var tab_indices: Array[int] = []
var tabs: TabContainer = null
var _drawn: Array[Rect2] = []
var _tick_index: int = -1


func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	set_anchors_preset(Control.PRESET_FULL_RECT)
	z_index = 100


func set_targets(controls: Array[Control], tab_container: TabContainer = null, indices: Array[int] = []) -> void:
	targets = controls
	tabs = tab_container
	tab_indices = indices
	visible = not targets.is_empty() or not tab_indices.is_empty()
	queue_redraw()


func clear() -> void:
	set_targets([])


func _process(_delta: float) -> void:
	if visible and needs_redraw(Time.get_ticks_msec()):
		queue_redraw()


## Whether the frame at local time `now_ms` calls for a redraw: a new pulse step on the
## shared idle clock, or a moved target.
func needs_redraw(now_ms: int) -> bool:
	var k: int = FpsGovernor.idle_tick(now_ms)
	if k != _tick_index or rects() != _drawn:
		_tick_index = k
		return true
	return false


## What _draw() framed last.
func mark_drawn() -> void:
	_drawn = rects()


## Rects to frame in this overlay's coordinates.
func rects() -> Array[Rect2]:
	var out: Array[Rect2] = []
	var origin: Vector2 = get_global_rect().position
	for c: Control in targets:
		if is_instance_valid(c) and c.is_visible_in_tree():
			var r: Rect2 = c.get_global_rect()
			out.append(Rect2(r.position - origin, r.size))
	if tabs != null and is_instance_valid(tabs) and tabs.is_visible_in_tree():
		var bar: TabBar = tabs.get_tab_bar()
		for i: int in tab_indices:
			if i >= 0 and i < bar.tab_count:
				var r: Rect2 = bar.get_tab_rect(i)
				out.append(Rect2(bar.get_global_rect().position + r.position - origin, r.size))
	return out


func _draw() -> void:
	var phase: float = fmod(float(Time.get_ticks_msec()), PULSE_MS * 2.0) / (PULSE_MS * 2.0)
	var a: float = 0.55 + 0.45 * absf(1.0 - 2.0 * phase)
	var c: Color = Color(COLOR, a)
	mark_drawn()
	for r: Rect2 in _drawn:
		draw_rect(r.grow(PAD), c, false, 2.0)
		draw_rect(r.grow(PAD + 2.0), Color(0, 0, 0, a * 0.6), false, 1.0)
