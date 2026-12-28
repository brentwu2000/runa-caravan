class_name WindowTracker
extends RefCounted
## Keeps every OS window under a tree (popup menus, tooltips, the panel, the journal, the
## audio settings, dialogs), wherever it sits: a MenuButton's PopupMenu is the button's
## child, a tooltip is the viewport's. `has_open()` tells the frame-rate policy that a
## window answering input is showing (FpsGovernor ACTIVE).

## A window with this meta set to true only shows something (the onboarding card): it counts
## as open only while the pointer is over it (HOVER_META, kept by the window) or it has the
## focus, so a card left on screen does not hold the strip at the full frame rate.
const PASSIVE_META: StringName = &"fps_passive"
const HOVER_META: StringName = &"fps_hover"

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
	var passive: bool = win.get_meta(PASSIVE_META, false) == true
	var hovered: bool = win.get_meta(HOVER_META, false) == true
	return passive and not hovered and not win.has_focus()
