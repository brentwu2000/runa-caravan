extends Control
## Client entry (scenes/main.tscn). Builds the strip / mini views around one Stage, runs
## the session (guest login -> /me -> settle every 30 s; offline retry every 10 s), and
## owns the window mode, tray menu and frame-rate policy (GDD 12, CLAUDE.md 5 / 8).
##
## Command line (after `--`): --mode=strip|mini, --capture=<png path>,
## --capture-after=<s>[,<s>...] (saves the window image at each time — later ones get a
## -2, -3 suffix — then quits; an open journal window is saved as <name>-journal.png),
## --env=<name>, --open-panel (opens the management panel once /me is loaded),
## --acceptance=m9 (runs PanelAcceptance: a fresh guest account driven through the panel;
## see scripts/app/panel_acceptance.gd), --acceptance=m10 (OnlineAcceptance, with
## --session=<name> per instance), --acceptance=m11 (GuildAcceptance, two instances),
## --acceptance=m12 (MarketAcceptance, two instances with --role=a|b),
## --acceptance=m13 (OnboardingAcceptance: the 5-step guide with a fresh guest),
## --acceptance=m18 (M18Acceptance: the three new classes and the turret on a fresh guest),
## --acceptance=m19 (M19Acceptance: region 3 maps, a settle on redsand_1, the sand whale),
## --acceptance=m20 (M20Acceptance: Lv 50 promotion of the three members, the advanced skill
## tree, a settle with the promoted party, the hero gallery),
## --acceptance=m21 (M21Acceptance: region 4 maps, a settle on fogharbor_1, the angler),
## --acceptance=m22 (M22Acceptance: region 5 maps, a settle on skylibrary_1, the codex),
## --acceptance=m25 (M25Acceptance: region 6 maps, a settle on frostfang_1, the king),
## --acceptance=m23 (M23Acceptance: a settle on skylibrary_1 with hit / charge cues played
## on the strip: no box overlaps, whole texels, engagement, a charger past the front row),
## --session=<name> (own login file, see session.gd), --open-audio (opens the audio
## settings window; a capture also saves it as <name>-audio.png).
##
## Windows are NOT always on top by default (2026-12-31): 設定 → 視窗置頂 (or the menu's
## check item) turns it on for the strip / mini and every game window (WindowSettings,
## user://window.cfg).
##
## M14 audio: the stage's script events cue Sfx through StageCueQueue; MVP / guild boss
## playbacks switch the music to the fight track; the 5 FPS state pauses music.
##
## M13: the new-player guide (Onboarding) runs for every account until finished or
## skipped; the menu's "新手引導" restarts it. Other acceptance runs and captures turn it off.
##
## M10: once the session is online the WebSocket starts (Ws autoload); Online wires MVP,
## chat and the system-announcement marquee. Losing only the WebSocket keeps the strip
## "online" (REST decides that) and just marks the live link as down.

enum MenuId { STRIP, MINI, PANEL, PAUSE, QUIT, GUIDE, AUDIO, MUSIC, ON_TOP }

const BAND_COLOR: Color = Color(0.08, 0.07, 0.11, 0.55)
const CAPTURE_BACKDROP: Color = Color("3b4a5c")

var art: ArtLibrary
var data: ClientData
var mode: WindowModes.Mode = WindowModes.Mode.STRIP
var paused: bool = false
var mini_opacity: float = 1.0
var mini_click_through: bool = false
var ui_scale: float = 1.0

var _stage: Stage
var _band: ColorRect
## Ground tiles of the current map (bg/<map background> in the art manifest), behind the stage.
var _ground: TextureRect
var _ground_map: String = ""
var _ground_lane: Rect2 = Rect2()
var _hud: PanelContainer
var _level_label: Label
var _gold_label: Label
var _net_icon: TextureRect
var _net_label: Label
var _menu: MenuButton
var _mini_bar: HBoxContainer
var _opacity_btn: Button
var _through_btn: CheckButton
var _tray: StatusIndicator = null
var _stage_party_ids: Array[String] = []
var _panel: PanelWindow = null
var _me: Dictionary = {}
var _capture_path: String = ""
var _capture_times: Array[int] = []
var _capture_index: int = 0
var _fps: int = 0
## `--perf-log`: every PERF_LOG_MS print loop iterations / drawn frames / fps (dev runs).
var _perf_log: bool = false
## ACTIVE frames per reason since the last perf line (hover, marquee, window:<name>, ...).
var _perf_reasons: Dictionary = {}
## The mouse is over the strip / mini window (input answers at full rate).
var _hovered: bool = false
## Windows only: is the strip's handle covered by another program (OcclusionProbe)? null elsewhere.
var _occlusion: OcclusionProbe = null
## Windows only (HitRegion): the whole window is the region and only the handle area counts as hover.
var _win_hit: bool = false
## Probe points in screen px, refilled only when a probe is due (OcclusionProbe.is_due).
var _probe_pts: Array[Vector2i] = []
## OS windows under the strip (popups, tooltips, panel...).
var _windows: WindowTracker = WindowTracker.new()
var _perf_at_ms: int = 0
var _perf_frames: int = 0
var _perf_drawn: int = 0
const PERF_LOG_MS: int = 10000
var _perf_busy_s: float = 0.0
var _perf_busy_draws: int = 0
var _perf_last_drawn: int = 0
var _open_panel_on_me: bool = false
var _acceptance: String = ""
var _open_audio: bool = false
var _audio_window: AudioSettingsWindow = null
## user://window.cfg: the "視窗置頂" flag (off by default).
var window_settings: WindowSettings = null
## Gold last shown on the HUD (-1 = none yet): a rise plays the coin sound.
var _shown_gold: int = -1
var online: Online
var onboarding: Onboarding = null
var _mvp_row: HBoxContainer
var _mvp_label: Label
var _mvp_btn: Button
var _marquee_clip: Control
var _marquee_label: Label
var _flash_tween: Tween = null
## Marketplace toast (M12): a static notice on the strip, hidden at this local ms.
var _toast: PanelContainer
var _toast_label: Label
var _toast_until_ms: int = 0
const TOAST_MS: int = 8000
var _hud_box: StyleBoxFlat
var _session_state: SessionMachine.State = SessionMachine.State.STOPPED
var _mvp_tick: int = -1
## A failed MVP challenge's message stays on the MVP line until this local monotonic ms.
var _mvp_error_until_ms: int = 0
const MVP_ERROR_SHOW_MS: int = 5000
## Playtest fixes (2026-12-23): progress state from /me + settlements + the open panel
## (ProgressModel), the unspent-points badge, the next-goal hint, retreat notices.
var _progress: Dictionary = {}
var _account_id: String = ""
var _defeated: Array[String] = []
var _goal_text: String = ""
var _retreat_key: String = ""
var _badge_label: Label
var _bag_full_noted: bool = false
## The last settlement retreat, handed to a panel opened later (its map hint).
var _last_retreat: Dictionary = {}
## Strip notices wait until this local ms (an MVP playback and its result banner).
var _toast_block_until_ms: int = 0
var _toasts: ToastQueue = ToastQueue.new()
## Priority of the toast on screen (ToastQueue), put back with it when a playback hides it.
var _toast_priority: int = ToastQueue.ROUTINE
var _toast_kind: String = ""
## Stored items the last settlement's full-bag rule destroyed (journal line).
var _last_destroyed: int = 0
## Notices of the last /me (GET /me `notices`) for a journal opened right after it.
var _notice_lines: Array[String] = []
var _notice_lines_ms: int = 0
## A journal opened within this many ms of the /me lists that /me's notices too.
const NOTICE_JOURNAL_MS: int = 30000
## MVP card screenshots (GDD 10), taken this long into the result banner.
const MVP_CARD_SHOT_DIR: String = "user://screenshots"
const MVP_CARD_SHOT_MS: int = 1200
## Opaque: the stage's float texts ("魂卡！", level-ups) rise behind the toast and must
## not show through it.
const HUD_BG: Color = Color(0.1, 0.08, 0.065, 0.88)
const TOAST_OK: Color = Color("8fdc6a")
const MVP_LABEL_COLOR: Color = Color("ffd24a")
const TOAST_WARN: Color = Color("ffb35c")
const TOAST_ERROR: Color = Color("ff7a6b")
## The stage's MVP result banner is gone by script end + this (stage.gd timings); the
## strip's own notes come after it, never on top of it.
const STAGE_RESULT_MS: int = Stage.MVP_END_DELAY_MS + Stage.BANNER_MS + Stage.BANNER_FADE_MS + 100


func _ready() -> void:
	art = ArtLibrary.load_default()
	data = ClientData.load_default()
	theme = UiTheme.get_theme()
	get_viewport().gui_embed_subwindows = false
	get_viewport().transparent_bg = true
	OS.low_processor_usage_mode = true
	_parse_args()
	window_settings = WindowSettings.load_from()
	WindowSettings.on_top = window_settings.always_on_top
	if OcclusionProbe.enabled_on(OS.get_name()):
		_occlusion = OcclusionProbe.new()
	_win_hit = HitRegion.enabled_on(OS.get_name())
	get_window().mouse_entered.connect(_on_mouse_entered)
	get_window().mouse_exited.connect(func() -> void: _hovered = false)
	# every OS window below the strip (popup menus, tooltips, panel, journal, dialogs),
	# wherever it sits in the tree: an open one runs the loop at full rate (_activity)
	_windows.watch(get_tree(), get_tree().root, get_window())
	_build()
	_build_tray()
	_apply_mode()
	var m: SessionMachine = Session.machine
	m.state_changed.connect(_on_state)
	m.me_loaded.connect(_on_me)
	m.settled.connect(_on_settled)
	m.journal.connect(_on_journal)
	m.failed.connect(func(code: String, msg: String) -> void: print("session: %s %s at %.1fs" % [code, msg, Time.get_ticks_msec() / 1000.0]))
	online = Online.new()
	online.name = "Online"
	add_child(online)
	online.setup(Api.client, Ws.client, m, data)
	online.link_changed.connect(func(_up: bool) -> void: _on_state(_session_state))
	online.mvp_spawned.connect(_on_mvp_spawned)
	online.play_attempt.connect(_on_play_attempt)
	online.play_guild_boss.connect(_on_play_guild_boss)
	online.mvp.changed.connect(_update_mvp_row)
	online.market_notice.connect(func(t: String) -> void: _show_toast(t, TOAST_OK, ToastQueue.NOTICE))
	_on_state(m.state)
	if _open_audio:
		open_audio_settings()
	if _capture_path.is_empty() and (_acceptance.is_empty() or _acceptance == "m13"):
		onboarding = Onboarding.new()
		onboarding.name = "Onboarding"
		onboarding.names = data
		add_child(onboarding)
		onboarding.setup(self, _hud, _menu, ui_scale, "user://onboarding-acceptance.cfg" if _acceptance == "m13" else OnboardingModel.DEFAULT_PATH)
	if _acceptance == "m9":
		var drv: PanelAcceptance = PanelAcceptance.new()
		drv.name = "PanelAcceptance"
		add_child(drv)
		drv.begin(self)
	elif _acceptance == "m10":
		var drv10: OnlineAcceptance = OnlineAcceptance.new()
		drv10.name = "OnlineAcceptance"
		add_child(drv10)
		drv10.begin(self)
	elif _acceptance == "m11":
		var drv11: GuildAcceptance = GuildAcceptance.new()
		drv11.name = "GuildAcceptance"
		add_child(drv11)
		drv11.begin(self)
	elif _acceptance == "m12":
		var drv12: MarketAcceptance = MarketAcceptance.new()
		drv12.name = "MarketAcceptance"
		add_child(drv12)
		drv12.begin(self)
	elif _acceptance == "m13":
		var drv13: OnboardingAcceptance = OnboardingAcceptance.new()
		drv13.name = "OnboardingAcceptance"
		add_child(drv13)
		drv13.begin(self)
	elif _acceptance == "m18":
		var drv18: M18Acceptance = M18Acceptance.new()
		drv18.name = "M18Acceptance"
		add_child(drv18)
		drv18.begin(self)
	elif _acceptance == "m19":
		var drv19: M19Acceptance = M19Acceptance.new()
		drv19.name = "M19Acceptance"
		add_child(drv19)
		drv19.begin(self)
	elif _acceptance == "m20":
		var drv20: M20Acceptance = M20Acceptance.new()
		drv20.name = "M20Acceptance"
		add_child(drv20)
		drv20.begin(self)
	elif _acceptance == "m21":
		var drv21: M21Acceptance = M21Acceptance.new()
		drv21.name = "M21Acceptance"
		add_child(drv21)
		drv21.begin(self)
	elif _acceptance == "m22":
		var drv22: M22Acceptance = M22Acceptance.new()
		drv22.name = "M22Acceptance"
		add_child(drv22)
		drv22.begin(self)
	elif _acceptance == "m25":
		var drv25: M25Acceptance = M25Acceptance.new()
		drv25.name = "M25Acceptance"
		add_child(drv25)
		drv25.begin(self)
	elif _acceptance == "m23":
		var drv23: M23Acceptance = M23Acceptance.new()
		drv23.name = "M23Acceptance"
		add_child(drv23)
		drv23.begin(self)
	Session.start()


func _parse_args() -> void:
	for arg: String in OS.get_cmdline_user_args():
		if arg == "--mode=mini":
			mode = WindowModes.Mode.MINI
		elif arg.begins_with("--capture="):
			_capture_path = arg.trim_prefix("--capture=")
		elif arg == "--open-panel":
			_open_panel_on_me = true
		elif arg == "--open-audio":
			_open_audio = true
		elif arg == "--perf-log":
			_perf_log = true
		elif arg.begins_with("--acceptance="):
			_acceptance = arg.trim_prefix("--acceptance=")
		elif arg.begins_with("--capture-after="):
			for part: String in arg.trim_prefix("--capture-after=").split(","):
				_capture_times.append(roundi(part.to_float() * 1000.0))
	if not _capture_path.is_empty() and _capture_times.is_empty():
		_capture_times.append(10000)


# ------------------------------------------------------------------ building

func _build() -> void:
	set_anchors_preset(Control.PRESET_FULL_RECT)
	mouse_filter = Control.MOUSE_FILTER_PASS
	_band = ColorRect.new()
	_band.color = BAND_COLOR
	_band.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_band)
	_ground = TextureRect.new()
	_ground.stretch_mode = TextureRect.STRETCH_TILE
	_ground.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	_ground.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_ground.scale = Vector2(2, 2)
	_ground.visible = false
	add_child(_ground)
	_stage = Stage.new()
	var cues: StageCueQueue = StageCueQueue.new()
	cues.on_cue = Sfx.play
	_stage.queue = cues
	_stage.card_shown.connect(_on_card_shown)
	_stage.setup(art, data)
	add_child(_stage)

	_marquee_clip = Control.new()
	_marquee_clip.clip_contents = true
	_marquee_clip.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_marquee_clip.visible = false
	add_child(_marquee_clip)
	var mbg: ColorRect = ColorRect.new()
	mbg.color = Color(0.06, 0.05, 0.1, 0.7)
	mbg.set_anchors_preset(Control.PRESET_FULL_RECT)
	mbg.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_marquee_clip.add_child(mbg)
	_marquee_label = _small_label("")
	_marquee_label.clip_text = false
	_marquee_label.add_theme_color_override("font_color", Color("ffd24a"))
	_marquee_clip.add_child(_marquee_label)

	_toast = PanelContainer.new()
	_toast.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_toast.add_theme_stylebox_override("panel", UiTheme.toast_box(TOAST_OK))
	_toast.visible = false
	add_child(_toast)
	_toast_label = _small_label("")
	_toast_label.clip_text = true
	_toast_label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	_toast_label.add_theme_color_override("font_color", TOAST_OK)
	_toast.add_child(_toast_label)

	_hud = PanelContainer.new()
	var sb: StyleBoxFlat = StyleBoxFlat.new()
	sb.bg_color = HUD_BG
	sb.border_color = Color(0.85, 0.63, 0.4, 0.9)
	sb.set_border_width_all(1)
	sb.set_corner_radius_all(1)
	sb.corner_detail = 1
	sb.anti_aliasing = false
	sb.set_content_margin_all(4)
	_hud_box = sb
	_hud.add_theme_stylebox_override("panel", sb)
	add_child(_hud)
	var row: HBoxContainer = HBoxContainer.new()
	row.add_theme_constant_override("separation", 4)
	_hud.add_child(row)
	var grip: TextureRect = TextureRect.new()
	grip.texture = art.texture("icon/handle")
	grip.stretch_mode = TextureRect.STRETCH_KEEP_CENTERED
	grip.tooltip_text = "符文旅團"
	row.add_child(grip)
	var col: VBoxContainer = VBoxContainer.new()
	col.add_theme_constant_override("separation", 0)
	col.alignment = BoxContainer.ALIGNMENT_CENTER
	col.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(col)
	var lv_row: HBoxContainer = HBoxContainer.new()
	lv_row.add_theme_constant_override("separation", 3)
	col.add_child(lv_row)
	_level_label = _small_label("Lv —")
	_level_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_level_label.mouse_filter = Control.MOUSE_FILTER_PASS
	lv_row.add_child(_level_label)
	_badge_label = _small_label("")
	_badge_label.clip_text = false
	_badge_label.add_theme_color_override("font_color", Color("1a1420"))
	_badge_label.add_theme_stylebox_override("normal", UiTheme.box(TOAST_WARN, TOAST_WARN, 0, 1))
	_badge_label.add_theme_constant_override("outline_size", 0)
	_badge_label.add_theme_font_size_override("font_size", 10)
	_badge_label.mouse_filter = Control.MOUSE_FILTER_PASS
	_badge_label.visible = false
	lv_row.add_child(_badge_label)
	_gold_label = _small_label("金幣 —")
	col.add_child(_gold_label)
	var net: HBoxContainer = HBoxContainer.new()
	net.add_theme_constant_override("separation", 2)
	col.add_child(net)
	_net_icon = TextureRect.new()
	_net_icon.stretch_mode = TextureRect.STRETCH_KEEP_CENTERED
	net.add_child(_net_icon)
	_net_label = _small_label("")
	_net_label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	_net_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	net.add_child(_net_label)
	_mvp_row = HBoxContainer.new()
	_mvp_row.add_theme_constant_override("separation", 2)
	_mvp_row.visible = false
	col.add_child(_mvp_row)
	_mvp_label = _small_label("")
	_mvp_label.add_theme_color_override("font_color", Color("ffd24a"))
	_mvp_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	# long texts (a challenge error) trim with an ellipsis; the full text is the tooltip,
	# so the button never leaves the HUD
	_mvp_label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	_mvp_label.mouse_filter = Control.MOUSE_FILTER_PASS
	_mvp_row.add_child(_mvp_label)
	_mvp_btn = Button.new()
	_mvp_btn.text = "挑戰"
	_mvp_btn.add_theme_font_size_override("font_size", 10)
	_mvp_btn.tooltip_text = "挑戰目前出現的 MVP（每次出現限 1 次）"
	_mvp_btn.pressed.connect(_on_mvp_button)
	_mvp_row.add_child(_mvp_btn)
	_menu = MenuButton.new()
	_menu.icon = art.texture("icon/menu")
	_menu.tooltip_text = "選單"
	_fill_menu(_menu.get_popup())
	row.add_child(_menu)

	_mini_bar = HBoxContainer.new()
	_mini_bar.add_theme_constant_override("separation", 4)
	add_child(_mini_bar)
	var title: Label = _small_label("符文旅團")
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	title.mouse_filter = Control.MOUSE_FILTER_PASS
	_mini_bar.add_child(title)
	_opacity_btn = Button.new()
	_opacity_btn.flat = true
	_opacity_btn.add_theme_font_size_override("font_size", 10)
	_opacity_btn.tooltip_text = "透明度"
	_opacity_btn.pressed.connect(_cycle_opacity)
	_mini_bar.add_child(_opacity_btn)
	_through_btn = CheckButton.new()
	_through_btn.text = "穿透"
	_through_btn.add_theme_font_size_override("font_size", 10)
	_through_btn.tooltip_text = "點擊穿透（只有上方列可點）"
	_through_btn.toggled.connect(_set_click_through)
	_mini_bar.add_child(_through_btn)


func _small_label(t: String) -> Label:
	var l: Label = Label.new()
	l.text = t
	l.add_theme_font_size_override("font_size", 11)
	l.add_theme_color_override("font_color", Color("f0e6d2"))
	l.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.9))
	l.add_theme_constant_override("outline_size", 3)
	l.clip_text = true
	l.custom_minimum_size = Vector2(0, 0)
	return l


func _fill_menu(p: PopupMenu) -> void:
	p.clear()
	p.add_radio_check_item("工作列條", MenuId.STRIP)
	p.add_radio_check_item("迷你浮窗", MenuId.MINI)
	p.add_item("開啟面板", MenuId.PANEL)
	p.add_item("新手引導", MenuId.GUIDE)
	p.add_check_item("暫停演出", MenuId.PAUSE)
	p.add_check_item("閒置音樂", MenuId.MUSIC)
	p.add_check_item("視窗置頂", MenuId.ON_TOP)
	p.add_item("設定…", MenuId.AUDIO)
	p.add_separator()
	p.add_item("離開", MenuId.QUIT)
	if not p.id_pressed.is_connected(_on_menu):
		p.id_pressed.connect(_on_menu)


func _sync_menu(p: PopupMenu) -> void:
	p.set_item_checked(p.get_item_index(MenuId.STRIP), mode == WindowModes.Mode.STRIP)
	p.set_item_checked(p.get_item_index(MenuId.MINI), mode == WindowModes.Mode.MINI)
	p.set_item_checked(p.get_item_index(MenuId.PAUSE), paused)
	p.set_item_checked(p.get_item_index(MenuId.MUSIC), Sfx.settings != null and Sfx.settings.idle_music)
	p.set_item_checked(p.get_item_index(MenuId.ON_TOP), WindowSettings.on_top)


## System tray via StatusIndicator (Godot 4.3+; Windows and macOS). The strip's menu
## button offers the same items, so platforms without a tray lose nothing.
func _build_tray() -> void:
	if not DisplayServer.has_feature(DisplayServer.FEATURE_STATUS_INDICATOR):
		print("tray: StatusIndicator not supported here; using the strip menu button")
		return
	var popup: PopupMenu = PopupMenu.new()
	_fill_menu(popup)
	add_child(popup)
	var si: StatusIndicator = StatusIndicator.new()
	si.icon = art.texture("icon/app")
	si.tooltip = "符文旅團"
	add_child(si)
	si.menu = si.get_path_to(popup)
	_tray = si


# ------------------------------------------------------------------ modes

func _apply_mode() -> void:
	var w: Window = get_window()
	var screen: int = w.current_screen
	ui_scale = maxf(1.0, DisplayServer.screen_get_scale(screen))
	var usable: Rect2i = DisplayServer.screen_get_usable_rect(screen)
	w.borderless = true
	w.always_on_top = WindowSettings.on_top
	w.transparent = true
	w.unresizable = true
	w.content_scale_factor = ui_scale
	var rect: Rect2i
	if mode == WindowModes.Mode.STRIP:
		var logical: Rect2i = Rect2i(usable.position, Vector2i(roundi(usable.size.x / ui_scale), roundi(usable.size.y / ui_scale)))
		var r: Rect2i = WindowModes.strip_rect(logical)
		rect = Rect2i(usable.position.x, usable.end.y - roundi(r.size.y * ui_scale), usable.size.x, roundi(r.size.y * ui_scale))
	else:
		var px_size: Vector2i = Vector2i(roundi(WindowModes.MINI_SIZE.x * ui_scale), roundi(WindowModes.MINI_SIZE.y * ui_scale))
		var margin: int = roundi(16 * ui_scale)
		rect = Rect2i(usable.end - px_size - Vector2i(margin, margin), px_size)
	w.size = rect.size
	w.position = rect.position
	_layout(Vector2(rect.size) / ui_scale)
	_update_passthrough()
	if _occlusion != null:
		_occlusion.reset()
	for p: PopupMenu in _menus():
		_sync_menu(p)


func _layout(view: Vector2) -> void:
	# the root Control follows the window through its full-rect anchors
	var strip: bool = mode == WindowModes.Mode.STRIP
	_mini_bar.visible = not strip
	modulate.a = 1.0 if strip else mini_opacity
	if strip:
		var hw: float = WindowModes.HANDLE_WIDTH
		_band.position = Vector2(0, view.y - 30)
		_band.size = Vector2(view.x - hw, 30)
		_hud.position = Vector2(view.x - hw, 4)
		_hud.size = Vector2(hw - 2, view.y - 8)
		_stage.configure(Rect2(0, 0, view.x - hw - 8, view.y), 2.0)
		_place_ground(Rect2(0, 0, view.x - hw - 8, view.y))
		_marquee_clip.position = Vector2(0, 0)
		_marquee_clip.size = Vector2(view.x - hw - 8, 16)
		_toast.position = Vector2(4, 18)
		_toast.size = Vector2(minf(560, view.x - hw - 16), 18)
	else:
		var bar: float = WindowModes.MINI_BAR
		_mini_bar.position = Vector2(4, 0)
		_mini_bar.size = Vector2(view.x - 8, bar)
		_band.position = Vector2(0, 0)
		_band.size = view
		_band.color = Color(0.08, 0.07, 0.11, 0.8)
		_hud.position = Vector2(view.x - 112, bar + 2)
		_hud.size = Vector2(110, 64)
		_stage.configure(Rect2(0, bar, view.x, view.y - bar - 6), 2.0)
		_place_ground(Rect2(0, bar, view.x, view.y - bar - 6))
		_marquee_clip.position = Vector2(0, bar)
		_marquee_clip.size = Vector2(view.x, 16)
		_toast.position = Vector2(4, bar + 18)
		_toast.size = Vector2(view.x - 124, 18)
		_opacity_btn.text = "%d%%" % roundi(mini_opacity * 100)
	if strip:
		_band.color = BAND_COLOR


## Ground strip along the bottom of the stage lane (texture height x2, tiled sideways).
func _place_ground(lane: Rect2) -> void:
	_ground_lane = lane
	var h: float = 32.0
	if _ground.texture != null:
		h = _ground.texture.get_height()
	_ground.size = Vector2(ceilf(lane.size.x / 2.0), h)
	_ground.position = Vector2(lane.position.x, lane.end.y - h * 2.0).round()


## Shows the current map's ground tiles (display only; maps without art keep the plain band).
func _update_ground(map_id: String) -> void:
	if map_id == _ground_map:
		return
	_ground_map = map_id
	var key: String = "bg/" + Js.s(data.record("maps", map_id), "background")
	_ground.visible = art.has(key)
	if _ground.visible:
		_ground.texture = art.texture(key)
		_place_ground(_ground_lane)


func _update_passthrough() -> void:
	if _win_hit:
		get_window().mouse_passthrough_polygon = HitRegion.polygon()
		return
	var w: Window = get_window()
	var poly: PackedVector2Array
	if mode == WindowModes.Mode.STRIP:
		poly = WindowModes.strip_passthrough(Vector2i(roundi(w.size.x / ui_scale), roundi(w.size.y / ui_scale)))
	else:
		poly = WindowModes.mini_passthrough(WindowModes.MINI_SIZE, mini_click_through)
	var scaled: PackedVector2Array = PackedVector2Array()
	for v: Vector2 in poly:
		scaled.append(v * ui_scale)
	w.mouse_passthrough_polygon = scaled


## Windows only (HitRegion): the OS reports the pointer anywhere over the window, so hover
## follows the pointer events and counts only over the handle area.
func _input(event: InputEvent) -> void:
	if not _win_hit or not (event is InputEventMouseMotion):
		return
	var over: bool = HitRegion.hovers(get_local_mouse_position(), size, mode == WindowModes.Mode.STRIP, mini_click_through)
	if over and not _hovered:
		_hover_start()
	elif not over:
		_hovered = false


func _set_mode(m: WindowModes.Mode) -> void:
	mode = m
	_apply_mode()


func _cycle_opacity() -> void:
	mini_opacity = WindowModes.next_opacity(mini_opacity)
	_layout(size)


func _set_click_through(on: bool) -> void:
	mini_click_through = on
	_update_passthrough()


func _gui_input(event: InputEvent) -> void:
	# mini window: drag it from anywhere that is not a button
	if mode != WindowModes.Mode.MINI:
		return
	var mb: InputEventMouseButton = event as InputEventMouseButton
	if mb != null and mb.pressed and mb.button_index == MOUSE_BUTTON_LEFT:
		# click-through: only the bar drags (on Windows the stage is not click-through, so a
		# click there must not start a drag)
		if mini_click_through and mb.position.y >= WindowModes.MINI_BAR:
			return
		get_window().start_drag()


func _menus() -> Array[PopupMenu]:
	var out: Array[PopupMenu] = [_menu.get_popup()]
	if _tray != null:
		var p: PopupMenu = _tray.get_node_or_null(_tray.menu) as PopupMenu
		if p != null:
			out.append(p)
	return out


func _on_menu(id: int) -> void:
	match id:
		MenuId.STRIP:
			_set_mode(WindowModes.Mode.STRIP)
		MenuId.MINI:
			_set_mode(WindowModes.Mode.MINI)
		MenuId.PANEL:
			_open_panel()
		MenuId.GUIDE:
			if onboarding != null:
				onboarding.restart()
		MenuId.PAUSE:
			paused = not paused
			_stage.paused = paused
			_stage.visible = not paused
			for p: PopupMenu in _menus():
				_sync_menu(p)
		MenuId.MUSIC:
			var s: AudioSettings = Sfx.settings
			s.idle_music = not s.idle_music
			s.save()
			_apply_audio(s)
		MenuId.ON_TOP:
			window_settings.always_on_top = not window_settings.always_on_top
			window_settings.save()
			_apply_window_settings(window_settings)
		MenuId.AUDIO:
			open_audio_settings()
		MenuId.QUIT:
			get_tree().quit()


## The audio settings window (one at a time).
func open_audio_settings() -> AudioSettingsWindow:
	if _audio_window != null and is_instance_valid(_audio_window):
		_audio_window.grab_focus()
		return _audio_window
	_audio_window = AudioSettingsWindow.new()
	_audio_window.setup(Sfx.settings, ui_scale, _apply_audio, window_settings, _apply_window_settings)
	add_child(_audio_window)
	Sfx.play("ui_open")
	_show_centered(_audio_window)
	return _audio_window


## "視窗置頂" on / off, live: the strip / mini and every open game window (panel, journal,
## settings, guide card); later ones read WindowSettings.on_top when they are built.
func _apply_window_settings(s: WindowSettings) -> void:
	window_settings = s
	WindowSettings.apply_to(get_window(), s.always_on_top)
	if _occlusion != null:
		_occlusion.reset()
	if _audio_window != null and is_instance_valid(_audio_window) and _audio_window.on_top_box != null:
		_audio_window.on_top_box.set_pressed_no_signal(s.always_on_top)
	for p: PopupMenu in _menus():
		_sync_menu(p)


func _apply_audio(s: AudioSettings) -> void:
	Sfx.apply_settings(s)
	for p: PopupMenu in _menus():
		_sync_menu(p)


func _open_panel() -> PanelWindow:
	if _panel != null and is_instance_valid(_panel):
		_panel.grab_focus()
		return _panel
	_panel = PanelWindow.new()
	_panel.online = online
	Sfx.play("ui_open")
	add_child(_panel)
	_panel.defeated_mvps = _defeated.duplicate()
	_panel.setup(Api.client, _me, data, art, ui_scale)
	_panel.model.last_retreat = _last_retreat.duplicate(true)
	_panel.actions.settled.connect(_on_panel_settled)
	_panel.model.changed.connect(_on_panel_model_changed)
	_show_centered(_panel)
	if onboarding != null:
		onboarding.on_panel_opened(_panel)
	# the startup /me is older than the strip's settlements: always reload on open
	if _panel.model.loaded:
		_panel.reload()
	return _panel


## The panel's model is the newest server state while it is open (writes, settlements).
func _on_panel_model_changed() -> void:
	if _panel == null or not is_instance_valid(_panel) or not _panel.model.loaded:
		return
	_progress = ProgressModel.state_from_panel(_panel.model)
	_last_retreat = _panel.model.last_retreat.duplicate(true)
	_refresh_progress()


func open_panel() -> PanelWindow:
	return _open_panel()


## A settlement the panel ran (settle-and-retry): numbers and the strip's script.
func _on_panel_settled(response: Dictionary) -> void:
	_show_settled(response)


# ------------------------------------------------------------------ session

func _on_state(s: SessionMachine.State) -> void:
	if s != _session_state:
		print("net: %s at %.1fs" % [SessionMachine.State.keys()[s], Time.get_ticks_msec() / 1000.0])
	_session_state = s
	_net_icon.modulate = Color.WHITE
	_net_icon.tooltip_text = ""
	match s:
		SessionMachine.State.ONLINE:
			# REST decides online / offline; a lost WebSocket alone is a subtle mark
			Ws.start()
			_net_icon.texture = art.texture("icon/online")
			_net_label.text = "線上"
			if Ws.enabled() and online != null and not online.ws_up():
				_net_icon.modulate = Color(1, 1, 1, 0.45)
				_net_label.text = "線上·即時中斷"
				_net_icon.tooltip_text = "即時連線（MVP、聊天）中斷，正在重新連線；結算照常"
		SessionMachine.State.OFFLINE:
			_net_icon.texture = art.texture("icon/offline")
			_net_label.text = "離線中"
		SessionMachine.State.DEMO_FULL:
			_net_icon.texture = art.texture("icon/offline")
			_net_label.text = "試玩額滿"
			_net_icon.tooltip_text = ErrorMessages.text("DEMO_FULL")
		_:
			_net_icon.texture = art.texture("icon/offline")
			_net_label.text = "連線中…"


func _on_me(me: Dictionary) -> void:
	_me = me
	var acc: String = Js.s(Js.dict(me, "account"), "id")
	online.set_account(acc)
	online.on_me(me)
	if acc != _account_id:
		_account_id = acc
		_defeated = ProgressModel.load_defeated(acc)
	_show_notices(online.take_notices(me))
	var player: Dictionary = Js.dict(me, "player")
	_show_numbers(Js.i(player, "level"), Js.i(player, "gold"))
	_set_party(Js.arr(me, "party"))
	_progress = ProgressModel.state_from_me(me)
	_refresh_progress()
	if onboarding != null:
		onboarding.on_me(me)
	if _panel != null and is_instance_valid(_panel):
		_panel.on_me(me)
	elif _open_panel_on_me:
		_open_panel_on_me = false
		_open_panel()


func _on_settled(response: Dictionary) -> void:
	if _panel != null and is_instance_valid(_panel):
		_panel.on_settled(response)
	_show_settled(response)


func _show_settled(response: Dictionary) -> void:
	var st: Dictionary = Js.dict(response, "state")
	_show_numbers(Js.i(st, "level"), Js.i(st, "gold"))
	var party: Array = Js.arr(st, "party")
	if not party.is_empty():
		_set_party(party)
	_stage.enqueue_settle(response)
	if not _progress.is_empty():
		_progress = ProgressModel.merge_settle(_progress, response)
	_note_retreat(Js.dict(response, "summary"))
	var sm: Dictionary = Js.dict(response, "summary")
	_note_bag(Js.arr(st, "destroyedItemIds").size(), Js.i(sm, "bagFullSalvaged", -1) if sm.has("bagFullSalvaged") else -1)
	_refresh_progress()


## Full bag (server's bagCount / bagCapacity, full-bag salvage in destroyedItemIds): a strip
## notice when it becomes full or the rule destroyed stored items; the journal says it too.
func _note_bag(destroyed: int, salvaged: int = -1) -> void:
	_last_destroyed = destroyed
	var text: String = ProgressModel.bag_full_text(Js.i(_progress, "bagCount"), Js.i(_progress, "bagCapacity"), destroyed, salvaged)
	# once per full episode: until the bag is below capacity again (the journal still
	# lists every offline settlement's line)
	var full: bool = not text.is_empty()
	if full and not _bag_full_noted:
		_show_toast(text, TOAST_WARN, ToastQueue.ROUTINE, "bag")
	var cap: int = Js.i(_progress, "bagCapacity")
	var at_cap: bool = cap > 0 and Js.i(_progress, "bagCount") >= cap
	_bag_full_noted = at_cap or (full and cap <= 0)


## GDD 5.5: the server moved the party back along the unlock chain. Shown once per change
## (each 30 s settlement repeats the fallback while it lasts).
func _note_retreat(summary: Dictionary) -> void:
	if summary.is_empty():
		return
	var key: String = ProgressModel.retreat_key(summary)
	var explicit: bool = not Js.dict(summary, "retreat").is_empty()
	if not explicit and key == _retreat_key:
		return
	_retreat_key = key
	var rt: Dictionary = Js.dict(summary, "retreat")
	if not rt.is_empty():
		_last_retreat = rt.duplicate(true)
	var text: String = ProgressModel.retreat_text(summary, data)
	if not text.is_empty():
		print("retreat: %s" % key)
		_show_toast(text, TOAST_WARN, ToastQueue.ROUTINE, "retreat")


## Badge (unspent points, automatic allocation off) and next goal from _progress.
func _refresh_progress() -> void:
	if _progress.is_empty():
		return
	_update_ground(Js.s(_progress, "mapId"))
	var badge: String = ProgressModel.badge_text(_progress)
	_badge_label.visible = not badge.is_empty()
	_badge_label.text = badge
	_badge_label.tooltip_text = ProgressModel.badge_tooltip(_progress, data) if not badge.is_empty() else ""
	var goal: String = ProgressModel.next_goal(_progress, data, _defeated)
	_level_label.tooltip_text = goal
	if goal != _goal_text:
		# a new goal is announced once on the strip (also right after login)
		_goal_text = goal
		if not goal.is_empty() and _capture_path.is_empty():
			_show_toast(goal, TOAST_OK, ToastQueue.ROUTINE, "goal")

func _on_journal(summary: Dictionary) -> void:
	var j: JournalWindow = JournalWindow.new()
	add_child(j)
	Sfx.play("ui_open")
	var bag: Dictionary = {"count": Js.i(_progress, "bagCount"), "capacity": Js.i(_progress, "bagCapacity"), "destroyed": _last_destroyed}
	var notes: Array[String] = []
	if Time.get_ticks_msec() - _notice_lines_ms <= NOTICE_JOURNAL_MS:
		notes = _notice_lines.duplicate()
	_notice_lines.clear()
	j.show_summary(summary, data, ui_scale, Js.dicts(Js.arr(_progress, "party")), bag, notes)
	_show_centered(j)


## Separate OS windows (not popups: with 視窗置頂 on, an always-on-top parent cannot have
## transient children).
func _show_centered(w: Window) -> void:
	var usable: Rect2i = DisplayServer.screen_get_usable_rect(get_window().current_screen)
	w.position = usable.position + (usable.size - w.size) / 2
	w.show()


func _show_numbers(level: int, gold: int) -> void:
	_level_label.text = "旅團 Lv %d" % level
	_gold_label.text = "金幣 %s" % GuildModel.num(gold)
	if _shown_gold >= 0 and gold > _shown_gold:
		Sfx.play("coin")
	_shown_gold = gold


func _set_party(party: Array) -> void:
	var members: Array[Dictionary] = Js.dicts(party)
	members.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return Js.i(a, "slot") < Js.i(b, "slot"))
	var ids: Array[String] = []
	for c: Dictionary in members:
		ids.append(Js.s(c, "classId"))
	if ids != _stage_party_ids:
		_stage_party_ids = ids
		_stage.set_party(ids)


# ------------------------------------------------------------------ MVP / marquee (M10)

## GDD 12: an MVP spawn flashes the strip (no popup, no sound).
func _on_mvp_spawned(_event: Dictionary) -> void:
	_update_mvp_row()
	_flash_strip(6)


## GDD 10: a soul card drop flashes the whole strip gold (shorter than an MVP spawn).
func _on_card_shown(_monster_id: String) -> void:
	_flash_strip(2)


## The strip's HUD and band pulse gold `times` times (one tween; a new flash replaces it).
func _flash_strip(times: int) -> void:
	if _flash_tween != null and _flash_tween.is_valid():
		_flash_tween.kill()
	var base: Color = HUD_BG
	var hot: Color = Color(0.75, 0.5, 0.08, 0.95)
	_flash_tween = create_tween()
	for _k: int in times:
		_flash_tween.tween_property(_hud_box, "bg_color", hot, 0.35)
		_flash_tween.parallel().tween_property(_band, "color", Color(0.75, 0.5, 0.08, 0.55), 0.35)
		_flash_tween.tween_property(_hud_box, "bg_color", base, 0.35)
		_flash_tween.parallel().tween_property(_band, "color", BAND_COLOR if mode == WindowModes.Mode.STRIP else Color(0.08, 0.07, 0.11, 0.8), 0.35)


func _on_play_attempt(attempt: Dictionary) -> void:
	var mvp: MvpModel = online.mvp
	var title: String = "MVP 挑戰：「%s」%s" % [mvp.monster(Js.s(attempt, "mvpId")), "（自動前往）" if Js.b(attempt, "auto") else ""]
	_stage.play_mvp(attempt, title, mvp.result_text(attempt))
	_update_mvp_row()
	var demo: String = Js.s(ProgressModel.demo_mvp(data), "mvpId")
	var id: String = Js.s(attempt, "mvpId")
	var first_clear: bool = Js.b(attempt, "killed") and id == demo and not _defeated.has(id)
	var outcome: Dictionary = ProgressModel.attempt_outcome(attempt, data, _progress, first_clear)
	mvp.outcomes[Js.s(attempt, "eventId")] = outcome
	# nothing on the strip may give the result away before the playback reveals it: the
	# defeated record (next goal) and the note wait until the stage's MVP window ends
	# (script end + the stage's result banner)
	var window_ms: int = _block_toasts_for(attempt)
	get_tree().create_timer(window_ms / 1000.0).timeout.connect(_reveal_attempt.bind(attempt, outcome))
	_fight_audio(window_ms, "mvp_win" if Js.b(attempt, "killed") else "mvp_lose")
	if not Js.arr(attempt, "cards").is_empty() and _capture_path.is_empty() \
			and ProgressModel.mark_card_shot(_account_id, Js.s(attempt, "eventId")):
		# GDD 10: an MVP card is kept as a screenshot, taken while the result banner shows
		var at_ms: int = window_ms - STAGE_RESULT_MS + Stage.MVP_END_DELAY_MS + MVP_CARD_SHOT_MS
		get_tree().create_timer(at_ms / 1000.0).timeout.connect(_save_mvp_card_shot.bind(attempt))


## After the playback: record a defeat, refresh the goal, and add what the stage's
## result banner does not say (demo complete; why the fight was lost and what to do).
func _reveal_attempt(attempt: Dictionary, outcome: Dictionary) -> void:
	var id: String = Js.s(attempt, "mvpId")
	if Js.b(attempt, "killed") and not _defeated.has(id):
		_defeated.append(id)
		ProgressModel.save_defeated(_account_id, _defeated)
		if _panel != null and is_instance_valid(_panel):
			_panel.defeated_mvps = _defeated.duplicate()
			_panel.refresh_all()
	var note: String = Js.s(outcome, "note")
	if not note.is_empty():
		# the result first, then whatever waited behind the banner; if another playback
		# started meanwhile, its block stands and the note waits at the head of the queue
		var color: Color = TOAST_OK if Js.b(outcome, "ok") else TOAST_ERROR
		_toasts.push(note, color, ToastQueue.RESULT)
		_pump_toasts()
	_refresh_progress()


## A guild boss attack plays like an MVP attempt: the boss comes from the script's spawn.
func _on_play_guild_boss(attack: Dictionary) -> void:
	var a: Dictionary = attack.duplicate(true)
	var boss: String = ""
	for e: Dictionary in Js.dicts(Js.arr(attack, "script")):
		if Js.s(e, "kind") == "spawn":
			boss = Js.s(e, "monsterId")
			break
	a["mvpId"] = boss
	var title: String = "公會 Boss：「%s」%s" % [data.name_of("monsters", boss), "（強化版）" if Js.b(attack, "enhanced") else ""]
	var window_ms: int = _block_toasts_for(attack)  # the guild boss result has no deferred reveal
	_stage.play_mvp(a, title, GuildModel.attack_text(attack))
	var end_sound: String = "mvp_win" if Js.b(attack, "defeated") else ("mvp_lose" if Js.b(attack, "wiped") else "notify")
	_fight_audio(window_ms, end_sound)


## A boss playback's audio: the spawn alert now, the fight music for the playback, and
## the result jingle when the stage's result banner comes up (never earlier: the outcome
## is revealed by the playback, GDD 10).
## A strip in the background (hidden, covered, paused) plays none of these: Sfx skips the
## jingles there, and the end sound is checked again when it falls due.
func _fight_audio(window_ms: int, end_sound: String) -> void:
	Sfx.play("mvp_spawn")
	var banner_ms: int = window_ms - STAGE_RESULT_MS + Stage.MVP_END_DELAY_MS
	Sfx.fight_for(banner_ms)
	get_tree().create_timer(maxi(0, banner_ms) / 1000.0).timeout.connect(func() -> void:
		if not Sfx.background:
			Sfx.play(end_sound))


## Strip notices wait until a playback's script and result banner have ended; a later
## playback only ever extends the block. Returns the playback window in ms.
func _block_toasts_for(playback: Dictionary) -> int:
	var last_ms: int = 0
	for e: Dictionary in Js.dicts(Js.arr(playback, "script")):
		last_ms = maxi(last_ms, Js.i(e, "tMs"))
	var window_ms: int = last_ms + STAGE_RESULT_MS
	_toast_block_until_ms = maxi(_toast_block_until_ms, Time.get_ticks_msec() + window_ms)
	# a notice already up would sit over the fight and its result: it waits too
	if _toast.visible:
		_toast.visible = false
		_toasts.push_front(_toast_label.text, _toast_label.get_theme_color("font_color"), _toast_priority, _toast_kind)
	return window_ms


func _unlocked() -> Array[String]:
	return Js.strings(Js.arr(_progress, "unlockedMaps"))


func _on_mvp_button() -> void:
	var ev: Dictionary = online.mvp.active(online.server_ms(), _unlocked())
	if ev.is_empty():
		return
	_mvp_btn.disabled = true
	var r: ApiResponse = await online.challenge(Js.s(ev, "eventId"))
	if not r.is_ok():
		_mvp_error_until_ms = Time.get_ticks_msec() + MVP_ERROR_SHOW_MS
		_mvp_label.text = ErrorMessages.text(r.error_code)
		_mvp_label.tooltip_text = _mvp_label.text
		_mvp_label.add_theme_color_override("font_color", TOAST_ERROR)
	else:
		_mvp_error_until_ms = 0
	_update_mvp_row()


## The HUD's MVP line: countdown of the open window (server time) and the button.
func _update_mvp_row() -> void:
	if online == null:
		return
	# an MVP on a locked map is not shown on the strip (the MVP page lists it, with why)
	var ev: Dictionary = online.mvp.active(online.server_ms(), _unlocked())
	_mvp_row.visible = not ev.is_empty()
	if ev.is_empty():
		return
	var done: bool = not Js.dict(ev, "myAttempt").is_empty()
	_mvp_btn.visible = not done
	if Time.get_ticks_msec() < _mvp_error_until_ms:
		# keep the challenge error readable; the button may be pressed again
		_mvp_btn.disabled = not Js.b(ev, "canChallenge")
		return
	# only touch what changed: a theme override set every tick redraws the strip twice a second
	if _mvp_label.get_theme_color("font_color") != MVP_LABEL_COLOR:
		_mvp_label.add_theme_color_override("font_color", MVP_LABEL_COLOR)
	_mvp_label.text = "MVP %s%s" % [MvpModel.countdown(ev, online.server_ms()), " 已挑戰" if done else ""]
	var tip: String = "「%s」出現在「%s」" % [online.mvp.monster(Js.s(ev, "mvpId")), online.mvp.map_name(Js.s(ev, "mapId"))]
	if _mvp_label.tooltip_text != tip:
		_mvp_label.tooltip_text = tip
	_mvp_btn.visible = not done
	_mvp_btn.disabled = not Js.b(ev, "canChallenge")


## M12: a marketplace notice (own listing sold / expired) shows on the strip for a few
## seconds (a fixed toast, not the scrolling marquee; the full text is in the tooltip and
## the market page).
func _show_toast(text: String, color: Color = TOAST_OK, priority: int = ToastQueue.ROUTINE, kind: String = "") -> void:
	# one at a time: nothing overwrites the toast on screen; during an MVP playback (until
	# its result banner is gone) everything waits; notices go before routine notes
	_toasts.push(text, color, priority, kind)
	_pump_toasts()


## Notices of a /me answer (login / refresh): one strip toast each, in turn, and kept for
## the offline journal that may follow.
func _show_notices(texts: Array[String]) -> void:
	if texts.is_empty():
		return
	if Time.get_ticks_msec() - _notice_lines_ms > NOTICE_JOURNAL_MS:
		_notice_lines.clear()
	_notice_lines.append_array(texts)
	_notice_lines_ms = Time.get_ticks_msec()
	for t: String in texts:
		_toasts.push(t, TOAST_OK, ToastQueue.NOTICE)
	_pump_toasts()


## Shows the next queued toast when the strip has none up and no playback blocks it.
func _pump_toasts() -> void:
	var now: int = Time.get_ticks_msec()
	if _toast.visible and now >= _toast_until_ms:
		_toast.visible = false
	if _toast.visible or _toasts.is_empty() or now < _toast_block_until_ms:
		return
	var e: Dictionary = _toasts.pop()
	var c: Color = e["color"]
	_toast_priority = Js.i(e, "priority")
	_toast_kind = Js.s(e, "kind")
	_put_toast(Js.s(e, "text"), c)


func _put_toast(text: String, color: Color) -> void:
	_toast_label.add_theme_color_override("font_color", color)
	_toast.add_theme_stylebox_override("panel", UiTheme.toast_box(color))
	_toast_label.text = text
	_toast.tooltip_text = text
	_toast.visible = true
	Sfx.play("notify")
	_toast_until_ms = Time.get_ticks_msec() + TOAST_MS


func _update_marquee() -> void:
	var now: int = Time.get_ticks_msec()
	var text: String = online.marquee.update(now)
	_marquee_clip.visible = not text.is_empty()
	if text.is_empty():
		return
	if _marquee_label.text != text:
		_marquee_label.text = text
		_marquee_label.size = Vector2(_marquee_label.get_minimum_size().x, 16)
	var w: float = _marquee_clip.size.x
	var travel: float = w + _marquee_label.size.x
	_marquee_label.position = Vector2(roundf(w - travel * online.marquee.progress(now)), 0)


# ------------------------------------------------------------------ frame loop

func _process(delta: float) -> void:
	var w: Window = get_window()
	var activity: FpsGovernor.Activity = _activity()
	var drawable: bool = _can_draw()
	var target: int = FpsGovernor.target_fps(drawable, w.visible, paused, activity)
	if _perf_log:
		_perf_note(delta, activity)
		if _occlusion != null and _occlusion.occluded:
			_perf_reason("occluded")
	if target != _fps:
		_fps = target
		Engine.max_fps = target
	Sfx.set_background(FpsGovernor.is_background(drawable, w.visible, paused))
	_stage.set_held(_panel != null and is_instance_valid(_panel))
	if online != null:
		_update_marquee()
		_pump_toasts()
		# the countdown changes on the shared idle tick, i.e. on a frame the idle loops
		# redraw anyway (never a redraw of its own)
		var tick: int = FpsGovernor.idle_tick(Time.get_ticks_msec())
		if tick != _mvp_tick:
			_mvp_tick = tick
			_update_mvp_row()
	if _perf_log:
		_log_perf()
	if not _capture_path.is_empty() and _capture_index < _capture_times.size() \
			and Time.get_ticks_msec() >= _capture_times[_capture_index]:
		_capture_index += 1
		_capture()


## How much is moving on the strip right now (FpsGovernor.Activity): input and headline
## moments (mouse over the window, an open UI window such as the panel / journal / audio
## settings / a popup menu, an MVP or guild boss playback, the gold flash, the marquee)
## run at full rate; units walking or shots flying on the strip (Stage.is_moving: its 12 Hz
## motion step) and any other running tween are a burst. Decoration fades, damage numbers
## and sparks (Stage.has_hard_tween / its sampled decoration) run at whatever rate the
## strip is at and never hold BURST on their own.
func _activity() -> FpsGovernor.Activity:
	if _hovered or _marquee_clip.visible or _stage.is_playing_mvp() \
			or (_flash_tween != null and _flash_tween.is_running()) or _windows.has_open():
		if _perf_log:
			_perf_reason(_active_reason())
		return FpsGovernor.Activity.ACTIVE
	if _stage.is_moving() or _stage.has_hard_tween(get_tree().get_processed_tweens()):
		return FpsGovernor.Activity.BURST
	return FpsGovernor.Activity.CALM


## The OS reports the pointer over the strip: answer at full rate from this frame on
## (the calm loop would otherwise wait for the next poll to notice).
func _on_mouse_entered() -> void:
	if _win_hit:
		return  # _input decides (handle area only)
	_hover_start()


func _hover_start() -> void:
	_hovered = true
	if _occlusion != null:
		_occlusion.reset()
	if _fps != FpsGovernor.ACTIVE_FPS and not FpsGovernor.is_background(_can_draw(), get_window().visible, paused):
		_fps = FpsGovernor.ACTIVE_FPS
		Engine.max_fps = _fps


## The strip can be seen: Window.can_draw() (minimized; on macOS also fully covered) and,
## on Windows, the handle probe (OcclusionProbe: covered by another program / a fullscreen
## program in front). Probes at most once a second.
func _can_draw() -> bool:
	var w: Window = get_window()
	if not w.can_draw():
		return false
	if _occlusion == null:
		return true
	var now: int = Time.get_ticks_msec()
	var in_use: bool = _hovered or _windows.has_open()
	if _occlusion.is_due(now, in_use):
		var handle: Rect2 = OcclusionProbe.handle_rect(Vector2(w.size) / ui_scale, mode == WindowModes.Mode.STRIP, mini_click_through)
		_probe_pts = OcclusionProbe.probe_points(w.position, handle, ui_scale)
	return not _occlusion.update(now, _probe_pts, in_use)


## Why the strip is ACTIVE (perf log only): the first reason that holds.
func _active_reason() -> String:
	if _hovered:
		return "hover"
	if _marquee_clip.visible:
		return "marquee"
	if _stage.is_playing_mvp():
		return "mvp"
	if _flash_tween != null and _flash_tween.is_running():
		return "flash"
	for win: Window in _windows.windows:
		if is_instance_valid(win) and win.visible and not WindowTracker.is_idle_passive(win):
			return "window:%s" % (win.name if win.title.is_empty() else win.title)
	return "?"


func _perf_reason(reason: String) -> void:
	var n: int = Js.i(_perf_reasons, reason, 0)
	_perf_reasons[reason] = n + 1


func _perf_note(delta: float, activity: FpsGovernor.Activity) -> void:
	var d: int = Engine.get_frames_drawn()
	if activity != FpsGovernor.Activity.CALM:
		_perf_busy_s += delta
		_perf_busy_draws += d - _perf_last_drawn
	_perf_last_drawn = d


## Titles of the OS windows showing besides the strip (perf log only).
func _visible_window_names() -> Array[String]:
	var out: Array[String] = []
	for win: Window in _windows.windows:
		if is_instance_valid(win) and win.visible:
			out.append(win.name if win.title.is_empty() else win.title)
	return out


func _log_perf() -> void:
	var now: int = Time.get_ticks_msec()
	if now - _perf_at_ms < PERF_LOG_MS:
		return
	var frames: int = Engine.get_process_frames()
	var drawn: int = Engine.get_frames_drawn()
	if _perf_at_ms > 0:
		var sec: float = (now - _perf_at_ms) / 1000.0
		print("perf: %.1f loops/s %.1f draws/s (%.1f in bursts) busy=%d%% fps_cap=%d active=%s windows=%s" % [(frames - _perf_frames) / sec, (drawn - _perf_drawn) / sec, _perf_busy_draws / sec, roundi(_perf_busy_s * 100.0 / sec), Engine.max_fps, JSON.stringify(_perf_reasons), JSON.stringify(_visible_window_names())])
	_perf_reasons = {}
	_perf_busy_s = 0.0
	_perf_busy_draws = 0
	_perf_at_ms = now
	_perf_frames = frames
	_perf_drawn = drawn


func _capture() -> void:
	var path: String = _capture_path
	if not path.is_absolute_path():
		path = ProjectSettings.globalize_path("res://").path_join(path)
	if _capture_index > 1:
		path = "%s-%d.png" % [path.trim_suffix(".png"), _capture_index]
	var err: Error = _save_window(get_viewport(), path)
	for c: Node in get_children():
		var j: JournalWindow = c as JournalWindow
		if j != null:
			_save_window(j, "%s-journal.png" % path.trim_suffix(".png"))
		var aw: AudioSettingsWindow = c as AudioSettingsWindow
		if aw != null:
			_save_window(aw, "%s-audio.png" % path.trim_suffix(".png"))
	if _capture_index >= _capture_times.size():
		get_tree().quit(0 if err == OK else 1)


## user://screenshots/mvp_card_<mvpId>_<local time>.png of the strip (one PNG, no UI).
func _save_mvp_card_shot(attempt: Dictionary) -> String:
	var dir: String = ProjectSettings.globalize_path(MVP_CARD_SHOT_DIR)
	DirAccess.make_dir_recursive_absolute(dir)
	var stamp: String = Time.get_datetime_string_from_system().replace(":", "").replace("-", "").replace("T", "_")
	var path: String = dir.path_join("mvp_card_%s_%s.png" % [Js.s(attempt, "mvpId").validate_filename(), stamp])
	return path if _save_window(get_viewport(), path) == OK else ""


func _save_window(vp: Viewport, path: String) -> Error:
	var img: Image = vp.get_texture().get_image()
	img.convert(Image.FORMAT_RGBA8)
	# the window is transparent: put it on a desktop-like backdrop so the PNG is readable
	var out: Image = Image.create(img.get_width(), img.get_height(), false, Image.FORMAT_RGBA8)
	out.fill(CAPTURE_BACKDROP)
	out.blend_rect(img, Rect2i(Vector2i.ZERO, img.get_size()), Vector2i.ZERO)
	var err: Error = out.save_png(path)
	print("capture: %s (%s) %dx%d net=%s" % [path, error_string(err), out.get_width(), out.get_height(), _net_label.text])
	return err
