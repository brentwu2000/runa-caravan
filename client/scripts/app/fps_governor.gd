class_name FpsGovernor
extends RefCounted
## Frame-rate policy (CLAUDE.md rule 8): 30 FPS while the window can be seen, 5 FPS when
## it cannot be drawn (minimized; on macOS also fully covered: Godot reports the window's
## occlusion state through Window.can_draw()), while the strip is hidden, or while the
## presentation is paused. Godot 4.7 has no API for "another program is fullscreen" on
## Windows; that check is a later native hook (see DECISIONS).

const ACTIVE_FPS: int = 30
const BACKGROUND_FPS: int = 5


static func target_fps(can_draw: bool, visible: bool, paused: bool) -> int:
	if not can_draw or not visible or paused:
		return BACKGROUND_FPS
	return ACTIVE_FPS
