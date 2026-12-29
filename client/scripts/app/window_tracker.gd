class_name WindowTracker
extends RefCounted
## Keeps every OS window under a tree (popup menus, tooltips, the panel, the journal, the
## audio settings, dialogs), wherever it sits: a MenuButton's PopupMenu is the button's
## child, a tooltip is the viewport's. `has_open()` tells the frame-rate policy that a
## window answering input is showing (FpsGovernor ACTIVE).

## A window with this meta set to true only shows something (the onboarding card, the
## offline journal that pops up on launch): it counts
## as open only while the pointer is over it (HOVER_META, kept by the window) or it has the
## focus after the player pressed a key or button in it (INPUT_META), so a card left on
## screen does not hold the strip at the full frame rate. The OS hands a freshly shown window
## the focus on its own (launch makes the app active), which is not the player using it.
const PASSIVE_META: StringName = &"fps_passive"
const HOVER_META: StringName = &"fps_hover"
const INPUT_META: StringName = &"fps_input"
## A window with this meta set to true (the management panel) answers input only while the
## player is at it: it counts as open while it has the focus or the pointer is over it
## (HOVER_META). Left open behind another program it no longer holds the strip at the full
## frame rate (its dialogs, menus and tooltips are windows of their own and still count).
const FOCUS_META: StringName = &"fps_focus_gated"

var windows: Array[Window] = []
var _ignore: Window = null


## Tracks the windows under `root` now and every window added to `tree` later.
func watch(tree: SceneTree, root: Node, ignore: Window = null) -> void:
	_ignore = ignore
	tree.node_added.connect(track)
	track_under(root)


func track(n: Node) -> void:
	var win: Window = n as Window
	if win == null or win == _ignore or windows.has(win):
		return
	windows.append(win)
	win.tree_exiting.connect(func() -> void: windows.erase(win))
	# popups the engine or a control makes on its own (OptionButton / MenuButton lists, the
	# strip menu, tooltips) are their own viewports: give them the pixel theme and Nearest
	if win is Popup:
		UiTheme.apply(win)


func track_under(n: Node) -> void:
	track(n)
	for c: Node in n.get_children(true):
		track_under(c)


func has_open() -> bool:
	for win: Window in windows:
		if is_instance_valid(win) and win.visible and not is_idle_passive(win):
			return true
	return false


static func is_idle_passive(win: Window) -> bool:
	if win.get_meta(FOCUS_META, false) == true:
		return win.get_meta(HOVER_META, false) != true and not win.has_focus()
	var passive: bool = win.get_meta(PASSIVE_META, false) == true
	var hovered: bool = win.get_meta(HOVER_META, false) == true
	var used: bool = win.get_meta(INPUT_META, false) == true and win.has_focus()
	return passive and not hovered and not used


## Marks `win` passive (PASSIVE_META) and keeps HOVER_META in step with the pointer.
static func make_passive(win: Window) -> void:
	win.set_meta(PASSIVE_META, true)
	win.mouse_entered.connect(func() -> void: win.set_meta(HOVER_META, true))
	win.mouse_exited.connect(func() -> void: win.set_meta(HOVER_META, false))
	win.window_input.connect(func(e: InputEvent) -> void:
		if (e is InputEventKey or e is InputEventMouseButton) and e.is_pressed():
			win.set_meta(INPUT_META, true))
	win.focus_exited.connect(func() -> void: win.set_meta(INPUT_META, false))


## Marks `win` focus-gated (FOCUS_META) and keeps HOVER_META in step with the pointer.
static func make_focus_gated(win: Window) -> void:
	win.set_meta(FOCUS_META, true)
	win.mouse_entered.connect(func() -> void: win.set_meta(HOVER_META, true))
	win.mouse_exited.connect(func() -> void: win.set_meta(HOVER_META, false))
