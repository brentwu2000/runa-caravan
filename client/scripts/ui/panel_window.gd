class_name PanelWindow
extends Window
## Management panel (GDD 12: 1280x720, its own OS window). Tabs: bag, equipment & stats
## (with class change), skills & runes, soul cards, smithy, maps, MVP, leaderboards, guild,
## guild boss, market, chat (the last six use `online`, the main scene's Online node). Every change goes through
## PanelActions (the API); the pages redraw from PanelModel, so a failed action shows the
## localized error and the page returns to the server's state.

const TAB_NAMES: Array[String] = ["bag", "equip", "skills", "cards", "smithy", "maps", "mvp", "ranks", "guild", "gboss", "market", "chat"]
const TAB_TITLES: Array[String] = ["背包", "裝備與屬性", "技能與符文", "魂卡", "鍛冶", "地圖", "MVP", "排行榜", "公會", "公會 Boss", "交易所", "聊天"]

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

var tabs: TabContainer
var pages: Dictionary = {}
var _status: Label
var _header: Label
var _busy_veil: ColorRect
var _refresh_queued: bool = false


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
	theme = UiTheme.get_theme()
	content_scale_factor = ui_scale
	size = Vector2i(roundi(WindowModes.PANEL_SIZE.x * ui_scale), roundi(WindowModes.PANEL_SIZE.y * ui_scale))
	min_size = size / 2
	transient = false
	wrap_controls = false
	close_requested.connect(queue_free)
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
	bg.add_theme_stylebox_override("panel", UiTheme.box(UiTheme.BG, UiTheme.FRAME, 2, 8))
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
	top.add_child(_header)
	_status = UiTheme.label("", 13, UiTheme.OK_COLOR)
	_status.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	_status.custom_minimum_size = Vector2(420, 0)
	_status.clip_text = true
	# a long message keeps its start readable: trimmed on the right with an ellipsis,
	# the full text in the tooltip
	_status.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	_status.mouse_filter = Control.MOUSE_FILTER_PASS
	top.add_child(_status)
	top.add_child(UiTheme.button("重新整理", func() -> void: _load_me()))

	tabs = TabContainer.new()
	tabs.size_flags_vertical = Control.SIZE_EXPAND_FILL
	root.add_child(tabs)
	var scripts: Array[PanelTab] = [
		BagTab.new(), EquipTab.new(), SkillsTab.new(), CardsTab.new(), SmithyTab.new(), MapsTab.new(),
		MvpTab.new(), LeaderboardTab.new(), GuildTab.new(), GuildBossTab.new(), MarketTab.new(), ChatTab.new(),
	]
	for i: int in scripts.size():
		var page: PanelTab = scripts[i]
		page.name = TAB_TITLES[i]
		tabs.add_child(page)
		page.setup(self)
		pages[TAB_NAMES[i]] = page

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


func show_status(text: String, ok: bool) -> void:
	status_text = text
	status_ok = ok
	_status.text = text
	_status.tooltip_text = text
	_status.add_theme_color_override("font_color", UiTheme.OK_COLOR if ok else UiTheme.ERROR_COLOR)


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
	_header.text = "%s　旅團 Lv %d　金幣 %d　精煉礦 %d　地圖：%s　背包 %d / %d" % [
		model.display_name, model.level, model.gold, ore,
		names.name_of("maps", model.map_id), model.bag.size(), model.bag_capacity,
	]
	for k: String in pages.keys():
		var p: PanelTab = pages[k]
		p.refresh()


func _queue_refresh() -> void:
	if _refresh_queued:
		return
	_refresh_queued = true
	refresh_all.call_deferred()


func _on_busy(b: bool) -> void:
	_busy_veil.visible = b


## Saves this window's image (screenshots for docs).
func capture(path: String) -> Error:
	var img: Image = get_texture().get_image()
	img.convert(Image.FORMAT_RGBA8)
	var err: Error = img.save_png(path)
	print("capture: %s (%s) %dx%d" % [path, error_string(err), img.get_width(), img.get_height()])
	return err
