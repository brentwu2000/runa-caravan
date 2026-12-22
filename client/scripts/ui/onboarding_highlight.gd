class_name OnboardingHighlight
extends Control
## A pulsing frame around the controls (and panel tab titles) the current guide step
## points at (M13). A full-rect overlay that ignores the mouse. It does not redraw every
## frame (low-processor mode): only when a target rect moves, or at the 4 Hz pulse.

const COLOR: Color = Color("ffd24a")
const PAD: float = 3.0
const PULSE_MS: float = 900.0
## Pulse redraw period (4 Hz).
const TICK_SEC: float = 0.25

var targets: Array[Control] = []
## Tab titles to frame: indices of `tabs`.
var tab_indices: Array[int] = []
var tabs: TabContainer = null
var _drawn: Array[Rect2] = []
var _tick: float = 0.0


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


func _process(delta: float) -> void:
	if visible and needs_redraw(delta):
		queue_redraw()


## Whether `delta` more seconds call for a redraw: the pulse tick or a moved target.
func needs_redraw(delta: float) -> bool:
	_tick += delta
	if _tick >= TICK_SEC or rects() != _drawn:
		_tick = 0.0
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
