class_name PanelWindow
extends Window
## Management panel (GDD 12: 1280x720, its own OS window). Tabs: bag, equipment & stats
## (with class change), skills & runes, soul cards, smithy, NPC shop, maps, MVP, leaderboards, guild,
## guild boss, market, chat (the last six use `online`, the main scene's Online node). Every change goes through
## PanelActions (the API); the pages redraw from PanelModel, so a failed action shows the
## localized error and the page returns to the server's state.

const TAB_NAMES: Array[String] = ["bag", "equip", "skills", "cards", "smithy", "shop", "maps", "mvp", "ranks", "guild", "gboss", "market", "chat"]
const TAB_TITLES: Array[String] = ["背包", "裝備與屬性", "技能與符文", "魂卡", "鍛冶", "商店", "地圖", "MVP", "排行榜", "公會", "公會 Boss", "交易所", "聊天"]

var model: PanelModel
var actions: PanelActions
var names: ClientData
var art: ArtLibrary
## MVP / leaderboard / chat (set before setup(); null in tests without a network).
var online: Online = null
var selected_member: String = ""
## Last status shown (tests and the acceptance run read it).
var status_text: String = ""
var status_ok: bool = true
## MVPs this account defeated (main scene's local record): feeds the "下一個目標" line.
var defeated_mvps: Array[String] = []

var tabs: TabContainer
var pages: Dictionary = {}
var _status: Label
var _header: Label
var goal_label: Label
var _busy_veil: ColorRect
var _refresh_queued: bool = false
## "改名" (GDD 15.1) and its dialog (built on first use).
var rename_button: Button
var name_dialog: NameDialog = null


func setup(api: ApiClient, me: Dictionary, client_data: ClientData, library: ArtLibrary, ui_scale: float) -> void:
	names = client_data
	art = library
	model = PanelModel.from_me(me)
	actions = PanelActions.new(api, model)
	actions.busy_changed.connect(_on_busy)
	model.changed.connect(_queue_refresh)
	if not model.party.is_empty():
		selected_member = Js.s(model.party[0], "id")
	title = "符文旅團 — 管理面板"
	UiTheme.apply(self)
	content_scale_factor = ui_scale
	size = Vector2i(roundi(WindowModes.PANEL_SIZE.x * ui_scale), roundi(WindowModes.PANEL_SIZE.y * ui_scale))
	min_size = size / 2
	always_on_top = WindowSettings.on_top
	transient = false
	wrap_controls = false
	close_requested.connect(queue_free)
	# full frame rate while the player is at the panel (focus or pointer), not while it sits
	# behind another program (WindowTracker)
	WindowTracker.make_focus_gated(self)
	_build()
	if online != null:
		online.market_notice.connect(_on_market_notice)
	refresh_all()
	if not model.loaded:
		_load_me()


func _load_me() -> void:
	var r: ApiResponse = await actions.refresh_me()
	report(r, "")


func _build() -> void:
	var bg: PanelContainer = PanelContainer.new()
	bg.add_theme_stylebox_override("panel", UiTheme.box(UiTheme.BG, UiTheme.WOOD_DARK, 2, 8))
	bg.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(bg)
	var root: VBoxContainer = VBoxContainer.new()
	bg.add_child(root)
	var top: HBoxContainer = HBoxContainer.new()
	root.add_child(top)
	var gold_icon: TextureRect = TextureRect.new()
	gold_icon.texture = art.texture("icon/gold")
	gold_icon.stretch_mode = TextureRect.STRETCH_KEEP_CENTERED
	top.add_child(gold_icon)
	_header = UiTheme.label("", 14)
	_header.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	# the header and the status share the row; both trim (full text in the tooltip) so the
	# "重新整理" button always stays inside 1280 px
	_header.clip_text = true
	_header.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	_header.mouse_filter = Control.MOUSE_FILTER_PASS
	top.add_child(_header)
	_status = UiTheme.label("", 13, UiTheme.OK_COLOR)
	_status.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	_status.custom_minimum_size = Vector2(380, 0)
	_status.clip_text = true
	# a long message keeps its start readable: trimmed on the right with an ellipsis,
	# the full text in the tooltip
	_status.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	_status.mouse_filter = Control.MOUSE_FILTER_PASS
	top.add_child(_status)
	rename_button = UiTheme.button("改名", func() -> void: open_rename())
	top.add_child(rename_button)
	top.add_child(UiTheme.button("重新整理", func() -> void: _load_me()))
	goal_label = UiTheme.label("", 13, UiTheme.ACCENT)
	goal_label.clip_text = true
	goal_label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	root.add_child(goal_label)

	tabs = TabContainer.new()
	tabs.size_flags_vertical = Control.SIZE_EXPAND_FILL
	root.add_child(tabs)
	var scripts: Array[PanelTab] = [
		BagTab.new(), EquipTab.new(), SkillsTab.new(), CardsTab.new(), SmithyTab.new(), ShopTab.new(), MapsTab.new(),
		MvpTab.new(), LeaderboardTab.new(), GuildTab.new(), GuildBossTab.new(), MarketTab.new(), ChatTab.new(),
	]
	for i: int in scripts.size():
		var page: PanelTab = scripts[i]
		page.name = TAB_TITLES[i]
		tabs.add_child(page)
		page.setup(self)
		pages[TAB_NAMES[i]] = page
	# a status belongs to the action and page that produced it: switching pages clears it
	tabs.tab_changed.connect(func(_i: int) -> void:
		show_status("", true)
		Sfx.play("click"))

	_busy_veil = ColorRect.new()
	_busy_veil.color = Color(0, 0, 0, 0.25)
	_busy_veil.set_anchors_preset(Control.PRESET_FULL_RECT)
	_busy_veil.mouse_filter = Control.MOUSE_FILTER_STOP
	_busy_veil.visible = false
	add_child(_busy_veil)


func page(tab_name: String) -> PanelTab:
	var p: PanelTab = pages.get(tab_name, null)
	return p


func select_tab(tab_name: String) -> void:
	tabs.current_tab = maxi(0, TAB_NAMES.find(tab_name))


func select_member(character_id: String) -> void:
	selected_member = character_id
	refresh_all()


## Shows the outcome of an action. Failures show the localized message for the error
## code and redraw every page from the (unchanged) model: the optimistic UI reverts.
func report(r: ApiResponse, ok_text: String) -> bool:
	if r.is_ok():
		if not ok_text.is_empty():
			show_status(ok_text, true)
		refresh_all()
		return true
	show_status(ErrorMessages.text(r.error_code), false)
	Sfx.play("error")
	refresh_all()
	return false


## `tip`: a longer explanation for the tooltip (default: the text itself).
func show_status(text: String, ok: bool, tip: String = "") -> void:
	status_text = text
	status_ok = ok
	_status.text = text
	_status.tooltip_text = tip if not tip.is_empty() else text
	_status.add_theme_color_override("font_color", UiTheme.OK_COLOR if ok else UiTheme.ERROR_COLOR)


## GET /me again (opening the panel: the strip's settlements may be newer than the /me
## the panel was built from).
func reload() -> void:
	await _load_me()


## A marketplace notice (own listing sold / expired) while the panel is open: shown in
## the status line; the market page keeps the list.
func _on_market_notice(text: String) -> void:
	show_status(text, true)
	Sfx.play("identify")


## A settlement of the 30 s loop (SessionMachine) arrived.
func on_settled(response: Dictionary) -> void:
	model.apply_settle(response)


func on_me(me: Dictionary) -> void:
	model.load_me(me)


func refresh_all() -> void:
	_refresh_queued = false
	if model.member(selected_member).is_empty() and not model.party.is_empty():
		selected_member = Js.s(model.party[0], "id")
	var ore: int = model.material("refine_ore")
	_header.text = "%s　旅團 Lv %d　金幣 %s　精煉礦 %s　地圖：%s　背包 %d / %d" % [
		model.display_name, model.level, GuildModel.num(model.gold), GuildModel.num(ore),
		names.name_of("maps", model.map_id), model.bag.size(), model.bag_capacity,
	]
	_header.tooltip_text = _header.text
	rename_button.text = "改名" if model.name_chosen or not model.loaded else "改名（首次免費）"
	rename_button.tooltip_text = "設定你的顯示名稱（2–12 字，每 30 天可改一次）"
	_refresh_badges()
	for k: String in pages.keys():
		var p: PanelTab = pages[k]
		p.refresh()


## Opens the rename dialog (the first rename away from the automatic name is free).
func open_rename() -> void:
	if name_dialog == null:
		name_dialog = NameDialog.new()
		if online != null:
			name_dialog.server_ms = func() -> int: return online.server_ms()
		add_child(name_dialog)
		name_dialog.setup(actions, names)
		name_dialog.name_changed.connect(func(n: String) -> void: show_status("已改名為「%s」" % n, true))
	name_dialog.refresh()
	UiTheme.popup_dialog(name_dialog)


## Unspent points (automatic allocation off): a mark on the two tabs and the goal line.
func _refresh_badges() -> void:
	var st: Dictionary = ProgressModel.state_from_panel(model)
	var marks: Dictionary = {"equip": ProgressModel.attr_pending(st), "skills": ProgressModel.skill_pending(st)}
	for k: String in marks.keys():
		var i: int = TAB_NAMES.find(k)
		var on: bool = marks[k]
		tabs.set_tab_title(i, TAB_TITLES[i] + (" ●" if on else ""))
		tabs.set_tab_tooltip(i, "還有未分配的點數" if on else "")
	goal_label.text = ProgressModel.next_goal(st, names, defeated_mvps) if model.loaded else ""
	goal_label.tooltip_text = goal_label.text


func _queue_refresh() -> void:
	if _refresh_queued:
		return
	_refresh_queued = true
	refresh_all.call_deferred()


func _on_busy(b: bool) -> void:
	_busy_veil.visible = b
	# a new action starts: the previous action's message no longer applies
	if b:
		show_status("", true)


## Saves this window's image (screenshots for docs).
func capture(path: String) -> Error:
	var img: Image = get_texture().get_image()
	img.convert(Image.FORMAT_RGBA8)
	var err: Error = img.save_png(path)
	print("capture: %s (%s) %dx%d" % [path, error_string(err), img.get_width(), img.get_height()])
	return err
