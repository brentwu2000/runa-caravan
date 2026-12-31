class_name FpsGovernor
extends RefCounted
## Frame-rate policy (CLAUDE.md rule 8): at most 30 FPS while the window can be seen, 5 FPS
## when it cannot be drawn (minimized; on macOS also fully covered: Godot reports the
## window's occlusion state through Window.can_draw()), while the strip is hidden, or while
## the presentation is paused. On Windows can_draw() only reports minimized: main.gd adds
## OcclusionProbe (handle covered by another program / a fullscreen program in front).
##
## A visible strip runs at one of three rates (2026-12-24, strip idle CPU < 2%: on macOS a
## redraw of the strip costs ~3 ms of CPU, an empty loop ~0.5 ms):
##   ACTIVE 30  input or a headline moment: mouse over the window, an open UI window, an
##              MVP / guild boss playback, the gold flash, the scrolling marquee;
##   BURST  12  routine combat decoration (spawns, hits, damage numbers, drop beams,
##              card flips: any running tween), back to CALM when it ends;
##   CALM    6  only the idle loops step, all on one shared IDLE_ANIM_FPS clock (and the
##              HUD's countdown / guide pulse on the same ticks): ~3 redraws a second.

enum Activity { CALM, BURST, ACTIVE }

const ACTIVE_FPS: int = 30
const BURST_FPS: int = 12
const CALM_FPS: int = 6
const BACKGROUND_FPS: int = 5
## Idle loops of every actor (party and monsters) step on this one shared clock.
const IDLE_ANIM_FPS: float = 3.0


## The strip cannot be seen or is paused: music pauses, ambient sounds are skipped.
static func is_background(can_draw: bool, visible: bool, paused: bool) -> bool:
	return not can_draw or not visible or paused


static func target_fps(can_draw: bool, visible: bool, paused: bool, activity: Activity = Activity.ACTIVE) -> int:
	if is_background(can_draw, visible, paused):
		return BACKGROUND_FPS
	match activity:
		Activity.CALM:
			return CALM_FPS
		Activity.BURST:
			return BURST_FPS
	return ACTIVE_FPS


## Index of the shared idle-clock tick at local time `now_ms` (changes IDLE_ANIM_FPS times
## a second, on whole multiples of its period).
static func idle_tick(now_ms: int) -> int:
	return floori(now_ms * IDLE_ANIM_FPS / 1000.0)
