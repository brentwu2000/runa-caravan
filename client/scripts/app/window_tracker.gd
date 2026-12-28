class_name WindowTracker
extends RefCounted
## Keeps every OS window under a tree (popup menus, tooltips, the panel, the journal, the
## audio settings, dialogs), wherever it sits: a MenuButton's PopupMenu is the button's
## child, a tooltip is the viewport's. `has_open()` tells the frame-rate policy that a
## window answering input is showing (FpsGovernor ACTIVE).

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
		if is_instance_valid(win) and win.visible:
			return true
	return false
