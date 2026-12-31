class_name HitRegion
extends RefCounted
## Windows interim for the strip / mini window (docs/plans/windows-click-through.md).
## Godot 4.7 implements Window.mouse_passthrough_polygon on Windows with SetWindowRgn: the
## part of the window outside the polygon is not drawn at all (class reference;
## platform/windows/display_server_windows.cpp _update_window_mouse_passthrough), so the
## handle-only polygon used on macOS would leave only the handle visible.
## WINDOW_FLAG_MOUSE_PASSTHROUGH there is WM_NCHITTEST -> HTTRANSPARENT, which only hands
## the click to windows of the same thread, never to the desktop or another program.
## So on Windows the region is the whole window (everything drawn) and the strip is not
## click-through; the mini window's click-through toggle has no effect there either.
## "Hovered" (ACTIVE frame rate, occlusion probe off) counts only over the handle area,
## so a pointer resting on the stage does not hold 30 FPS.


static func enabled_on(os_name: String) -> bool:
	return os_name == "Windows"


## Window region in physical px for Windows: always the whole window (empty polygon).
static func polygon() -> PackedVector2Array:
	return PackedVector2Array()


## The pointer (window-local logical px) counts as hovering the strip: inside the handle area
## (OcclusionProbe.handle_rect: strip right end; mini bar while click-through; whole mini window
## otherwise).
static func hovers(local: Vector2, logical: Vector2, strip: bool, mini_click_through: bool) -> bool:
	return OcclusionProbe.handle_rect(logical, strip, mini_click_through).has_point(local)
