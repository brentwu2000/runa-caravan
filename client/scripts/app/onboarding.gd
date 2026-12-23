class_name Onboarding
extends Node
## Runs the new-player guide (M13) for the main scene: feeds OnboardingModel with the
## panel's accepted writes (PanelActions.confirmed) and, for hints, the server state
## (SessionMachine's /me, the open panel's PanelModel), shows the
## OnboardingWindow card and frames the step's controls on the strip and in the panel.
## Nothing here touches the idle loop or sends a request.

var model: OnboardingModel
## Exported display data (the step 3 "equippable" hint); null = no deferral.
var names: ClientData = null
var window: OnboardingWindow = null
var strip_highlight: OnboardingHighlight
var panel: PanelWindow = null
var _panel_highlight: OnboardingHighlight = null
var _hud: Control
var _menu: Control
var _ui_scale: float = 1.0
## The step the card was last placed for (the player may move it within a step).
var _placed_step: int = 0


func setup(host: Control, hud: Control, menu: Control, ui_scale: float, file_path: String = OnboardingModel.DEFAULT_PATH) -> void:
	_hud = hud
	_menu = menu
	_ui_scale = ui_scale
	model = OnboardingModel.new(file_path)
	model.changed.connect(_refresh)
	strip_highlight = OnboardingHighlight.new()
	strip_highlight.name = "OnboardingHighlight"
	host.add_child(strip_highlight)
	strip_highlight.clear()


## GET /me arrived (login, reload): the account's progress, then the state.
func on_me(me: Dictionary) -> void:
	var id: String = Js.s(Js.dict(me, "account"), "id")
	if id != model.account_id:
		model.load_account(id)
	model.observe(OnboardingModel.snapshot_from_me(me, names))
	_refresh()


func on_panel_opened(p: PanelWindow) -> void:
	if panel == p:
		return
	panel = p
	_panel_highlight = OnboardingHighlight.new()
	_panel_highlight.name = "OnboardingHighlight"
	p.add_child(_panel_highlight)
	p.model.changed.connect(_on_panel_model)
	p.actions.confirmed.connect(model.action_confirmed)
	p.tree_exiting.connect(_on_panel_closed.bind(p))
	model.set_panel_open(true, p.model.loaded)
	if p.model.loaded:
		model.observe(OnboardingModel.snapshot_from_panel(p.model, names))
	_refresh()


func _on_panel_model() -> void:
	if panel == null or not is_instance_valid(panel):
		return
	model.set_panel_open(true, panel.model.loaded)
	model.observe(OnboardingModel.snapshot_from_panel(panel.model, names))
	_refresh()


func _on_panel_closed(p: PanelWindow) -> void:
	if panel != p:
		return
	panel = null
	_panel_highlight = null
	model.set_panel_open(false)
	_refresh()


## The menu's "新手引導".
func restart() -> void:
	model.restart()
	if panel != null and is_instance_valid(panel):
		model.set_panel_open(true, panel.model.loaded)
	_refresh()


func next() -> void:
	model.acknowledge()


func skip() -> void:
	model.skip()


func skip_step() -> void:
	model.skip_step()


func _focused_window() -> Window:
	if panel != null and is_instance_valid(panel) and panel.has_focus():
		return panel
	var w: Window = get_window()
	return w if w.has_focus() else null


func _refresh() -> void:
	if not model.active():
		_close_window()
		strip_highlight.clear()
		if _panel_highlight != null and is_instance_valid(_panel_highlight):
			_panel_highlight.clear()
		return
	_ensure_window()
	window.show_step(model)
	if _placed_step != model.step:
		_placed_step = model.step
		_place_window()
	_highlight()


func _ensure_window() -> void:
	if window != null and is_instance_valid(window):
		return
	window = OnboardingWindow.new()
	window.name = "OnboardingWindow"
	add_child(window)
	window.setup(_ui_scale)
	window.next_pressed.connect(next)
	window.skip_pressed.connect(skip)
	window.skip_step_pressed.connect(skip_step)
	# show without taking the keyboard focus from the window the player is using
	var focused: Window = _focused_window()
	window.show()
	if focused != null:
		focused.grab_focus()


func _close_window() -> void:
	if window != null and is_instance_valid(window):
		window.queue_free()
	window = null
	_placed_step = 0


## Steps on the strip: just above the strip's right end; panel steps: the screen's
## top-right corner (the OS title bar lets the player move it).
func _place_window() -> void:
	var main_win: Window = get_window()
	var usable: Rect2i = DisplayServer.screen_get_usable_rect(main_win.current_screen)
	var margin: int = roundi(8 * _ui_scale)
	var pos: Vector2i
	if model.tab().is_empty():
		pos = Vector2i(usable.end.x - window.size.x - margin, main_win.position.y - window.size.y - margin * 4)
	else:
		pos = Vector2i(usable.end.x - window.size.x - margin, usable.position.y + margin * 4)
	pos.y = maxi(usable.position.y, pos.y)
	window.position = pos


func _highlight() -> void:
	var strip_targets: Array[Control] = []
	match model.step:
		OnboardingModel.Step.WELCOME:
			strip_targets = [_hud]
		OnboardingModel.Step.OPEN_PANEL:
			if not model.panel_open:
				strip_targets = [_menu]
	strip_highlight.set_targets(strip_targets)
	if _panel_highlight == null or not is_instance_valid(_panel_highlight) or panel == null:
		return
	var t: String = model.tab()
	if t.is_empty():
		_panel_highlight.clear()
		return
	var controls: Array[Control] = []
	var tabs: Array[int] = [PanelWindow.TAB_NAMES.find(t)]
	match model.step:
		OnboardingModel.Step.EQUIP:
			var bag: BagTab = panel.page("bag")
			controls = [bag.list]
		OnboardingModel.Step.ATTRIBUTES:
			var eq: EquipTab = panel.page("equip")
			controls = [eq.auto_build_btn, eq.attr_grid]
		OnboardingModel.Step.MAP_OR_CLASS:
			var maps: MapsTab = panel.page("maps")
			controls = [maps.rows_box]
			# the class-change box only when someone can change class (one framed tab
			# otherwise: a second frame left on "裝備與屬性" read as step 4 still open)
			if ProgressModel.class_change_ready(ProgressModel.state_from_panel(panel.model), panel.names):
				var eq5: EquipTab = panel.page("equip")
				controls.append(eq5.class_box)
				tabs.append(PanelWindow.TAB_NAMES.find("equip"))
	_panel_highlight.set_targets(controls, panel.tabs, tabs)
