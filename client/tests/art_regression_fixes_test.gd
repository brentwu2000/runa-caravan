extends GdUnitTestSuite
## Playtest 2026-12-29 (art regression) fixes: dialogs at the host window's UI scale (N2),
## pixel check boxes in popup menus (N3), no repeated guild boss heading without a guild (N4).


func _panel(ui_scale: float) -> PanelWindow:
	var fake: FakeTransport = FakeTransport.new()
	var api: ApiClient = ApiClient.new(fake, "http://test/v1")
	api.access_token = "A"
	var panel: PanelWindow = auto_free(PanelWindow.new())
	panel.visible = false
	add_child(panel)
	panel.setup(api, PanelFixture.me(), ClientData.load_default(), ArtLibrary.load_default(), ui_scale)
	return panel


## N2: a confirmation and the rename dialog are their own OS windows: they take the panel's
## content scale (sharp on a 2x screen) and a minimum size in screen pixels to match.
func test_dialogs_use_the_panel_scale() -> void:
	var panel: PanelWindow = _panel(2.0)
	var bag: BagTab = panel.page("bag")
	bag.ask_confirm("確定？", func() -> void: pass)
	var d: ConfirmationDialog = bag.get("_ask_dialog")
	assert_float(d.content_scale_factor).is_equal(2.0)
	assert_object(d.theme).is_same(UiTheme.get_theme())
	d.hide()
	panel.open_rename()
	assert_float(panel.name_dialog.content_scale_factor).is_equal(2.0)
	panel.name_dialog.hide()
	var market: MarketTab = panel.page("market")
	market.confirm("確定？", func() -> void: pass)
	assert_float(market.confirm_dialog.content_scale_factor).is_equal(2.0)
	market.confirm_dialog.hide()


## N3: check items of a popup menu (the strip menu's 閒置音樂) use the pixel box.
func test_popup_menu_check_icons_are_themed() -> void:
	var t: Theme = UiTheme.get_theme()
	for k: String in ["checked", "unchecked", "radio_checked", "radio_unchecked"]:
		assert_bool(t.has_icon(k, "PopupMenu")).is_true()
	assert_object(t.get_icon("checked", "PopupMenu")).is_not_same(t.get_icon("unchecked", "PopupMenu"))


## N4: without a guild the page's section heading is the only "公會 Boss" (no title row, no
## empty HP bar), and the hint says how to take part.
func test_guild_boss_page_without_guild_has_one_heading() -> void:
	var panel: PanelWindow = _panel(1.0)
	var tab: GuildBossTab = panel.page("gboss")
	tab.refresh()
	assert_bool(tab.head_row.visible).is_false()
	assert_bool(tab.hp_bar.visible).is_false()
	assert_str(tab.total_label.text).is_not_empty()
