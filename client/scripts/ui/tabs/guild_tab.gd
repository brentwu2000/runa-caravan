class_name GuildTab
extends PanelTab
## Guild page (GDD 15.3). Without a guild: search / list with apply and withdraw, create a
## guild by name, the own open applications. In a guild: info (level, members, funds),
## donate guild coins or gold, level-up and techs (officers and the leader), the member
## list with the leader's promote / demote / transfer / kick (each asks first), open
## applications with approve / reject (officers and the leader), and leave. Guild and
## player names are user text: plain Labels only. Every result is the server's answer;
## live changes arrive as WS guild.update and refetch through Online.

var body_box: VBoxContainer
var search_input: LineEdit
var name_input: LineEdit
var donate_pick: OptionButton
var donate_amount: SpinBox
## The player chose a donation currency (else it follows what the player owns).
var _donate_picked: bool = false
var confirm_dialog: ConfirmationDialog
## The action waiting for the confirmation dialog.
var _pending_confirm: Callable = Callable()
var _redraw_queued: bool = false
var _page: int = 1
var _searched: bool = false
## Hidden parent of the inputs while the shown view does not use them.
var _holder: Control


func _build() -> void:
	var scroll: ScrollContainer = ScrollContainer.new()
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	add_child(scroll)
	body_box = VBoxContainer.new()
	body_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	body_box.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.add_child(body_box)
	confirm_dialog = ConfirmationDialog.new()
	UiTheme.apply(confirm_dialog)
	confirm_dialog.title = "確認"
	confirm_dialog.ok_button_text = "確定"
	confirm_dialog.cancel_button_text = "取消"
	confirm_dialog.confirmed.connect(func() -> void:
		var c: Callable = _pending_confirm
		_pending_confirm = Callable()
		if c.is_valid():
			c.call())
	add_child(confirm_dialog)
	_holder = Control.new()
	_holder.visible = false
	add_child(_holder)
	# inputs live across redraws (typing is not lost when a guild.update arrives)
	search_input = LineEdit.new()
	search_input.placeholder_text = "公會名稱關鍵字（空白 = 全部）"
	search_input.max_length = 32
	search_input.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	search_input.text_submitted.connect(func(_t: String) -> void: search(1))
	name_input = LineEdit.new()
	name_input.placeholder_text = "公會名稱"
	name_input.max_length = _ui_int("nameMaxLength", 10)
	name_input.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	donate_pick = PanelTab.option(["guildCoin", "gold"], ["公會幣", "金幣"], "guildCoin", func(_v: String) -> void:
		_donate_picked = true
		_donate_step())
	donate_amount = SpinBox.new()
	donate_amount.min_value = 1
	donate_amount.max_value = 1_000_000_000
	donate_amount.value = 100
	donate_amount.custom_minimum_size = Vector2(140, 0)
	for n: Control in [search_input, name_input, donate_pick, donate_amount]:
		_holder.add_child(n)
	if panel.online != null:
		panel.online.guild.changed.connect(_queue_redraw)
	visibility_changed.connect(func() -> void:
		if is_visible_in_tree():
			open())


func _ui_int(key: String, def: int) -> int:
	return Js.i(panel.names.record("ui", "guild"), key, def) if panel.names != null else def


func _donate_step() -> void:
	var gold: bool = _donate_currency() == "gold"
	var step: int = _ui_int("donationGold", 100) if gold else _ui_int("donationGuildCoin", 1)
	donate_amount.step = step
	donate_amount.min_value = step
	donate_amount.value = maxf(step, snappedf(donate_amount.value, step))


func _donate_currency() -> String:
	var v: String = donate_pick.get_item_metadata(donate_pick.selected)
	return v


## Shown: the own guild from the server, then the list when not in one.
func open() -> void:
	if panel.online == null:
		refresh()
		return
	var r: ApiResponse = await panel.online.refresh_guild()
	if not r.is_ok():
		panel.report(r, "")
		return
	if not panel.online.guild.in_guild() and not _searched:
		await search(1)
	refresh()


func search(page: int) -> ApiResponse:
	if panel.online == null:
		return null
	_searched = true
	_page = maxi(1, page)
	var r: ApiResponse = await panel.online.search_guilds(search_input.text, _page)
	if not r.is_ok():
		panel.report(r, "")
	return r


# ------------------------------------------------------------------ actions

func create(guild_name: String) -> ApiResponse:
	var r: ApiResponse = await panel.online.create_guild(guild_name)
	if r.is_ok():
		panel.model.apply_guild_state(Js.dict(r.body(), "state"))
		name_input.text = ""
	panel.report(r, "公會「%s」建立完成！" % guild_name.strip_edges())
	return r


const APPLIED_TEXT: String = "已送出加入申請"


func apply_to(guild_id: String) -> ApiResponse:
	return await _act(guild_id, "apply", {}, APPLIED_TEXT + "，等待會長或幹部審核")


func withdraw(guild_id: String) -> ApiResponse:
	return await _act(guild_id, "withdraw", {}, "已撤回申請")


func leave() -> ApiResponse:
	var only_me: bool = Js.i(panel.online.guild.guild, "memberCount") <= 1
	return await _act(panel.online.guild.guild_id(), "leave", {}, "公會已解散" if only_me else "已離開公會")


func level_up() -> ApiResponse:
	return await _act(panel.online.guild.guild_id(), "level-up", {}, "公會升級了！")


func upgrade_tech(tech_id: String) -> ApiResponse:
	return await _act(panel.online.guild.guild_id(), "tech", {"techId": tech_id}, "科技「%s」升級了！" % panel.names.name_of("guild_techs", tech_id))


func donate(currency: String, amount: int) -> ApiResponse:
	var r: ApiResponse = await _act(panel.online.guild.guild_id(), "donate", {"currency": currency, "amount": amount},
			"捐獻了 %s %s" % [GuildModel.num(amount), "金幣" if currency == "gold" else "公會幣"])
	return r


## approve / reject / kick / promote / demote / transfer on `account_id`.
func member_action(action: String, account_id: String, who: String) -> ApiResponse:
	var ok: String = ""
	match action:
		"approve":
			ok = "%s 加入了公會" % who
		"reject":
			ok = "已拒絕 %s 的申請" % who
		"kick":
			ok = "已將 %s 移出公會" % who
		"promote":
			ok = "%s 升為幹部" % who
		"demote":
			ok = "%s 改為成員" % who
		"transfer":
			ok = "會長已轉讓給 %s" % who
	return await _act(panel.online.guild.guild_id(), action, {"accountId": account_id}, ok)


func _act(guild_id: String, action: String, body: Dictionary, ok_text: String) -> ApiResponse:
	var r: ApiResponse = await panel.online.guild_action(guild_id, action, body)
	if r.is_ok():
		panel.model.apply_guild_state(Js.dict(r.body(), "state"))
	panel.report(r, ok_text)
	refresh()
	return r


## Asks first (leader actions, leaving); `run` sends the request.
func confirm(text: String, run: Callable) -> void:
	_pending_confirm = run
	confirm_dialog.dialog_text = text
	UiTheme.popup_dialog(confirm_dialog, Vector2i(460, 160))


# ------------------------------------------------------------------ drawing

func _queue_redraw() -> void:
	if _redraw_queued:
		return
	_redraw_queued = true
	refresh.call_deferred()


func refresh() -> void:
	_redraw_queued = false
	if body_box == null:
		return
	for n: Control in [search_input, name_input, donate_pick, donate_amount]:
		_place(_holder, n)
	clear(body_box)
	if panel.online == null:
		body_box.add_child(UiTheme.label("尚未連線。", 13, UiTheme.TEXT_DIM))
		return
	var gm: GuildModel = panel.online.guild
	if not gm.loaded:
		body_box.add_child(UiTheme.label("載入中…", 13, UiTheme.TEXT_DIM))
		return
	if gm.in_guild():
		if panel.status_text.begins_with(APPLIED_TEXT):
			# the application was accepted meanwhile: the old status no longer holds
			panel.show_status("已加入公會「%s」" % Js.s(gm.guild, "name"), true)
		_member_view(gm)
	else:
		_no_guild_view(gm)


func _no_guild_view(gm: GuildModel) -> void:
	var h: HBoxContainer = HBoxContainer.new()
	h.size_flags_vertical = Control.SIZE_EXPAND_FILL
	body_box.add_child(h)
	var left: VBoxContainer = UiTheme.section(h, "尋找公會")
	left.get_parent().set("size_flags_horizontal", Control.SIZE_EXPAND_FILL)
	var bar: HBoxContainer = HBoxContainer.new()
	left.add_child(bar)
	_place(bar, search_input)
	bar.add_child(UiTheme.button("搜尋", func() -> void: search(1)))
	var rows: Array[Dictionary] = Js.dicts(Js.arr(gm.search, "guilds"))
	if rows.is_empty():
		left.add_child(UiTheme.label("沒有符合的公會。" if _searched else "按「搜尋」列出公會。", 13, UiTheme.TEXT_DIM))
	for g: Dictionary in rows:
		left.add_child(_guild_row(g, gm))
	var total: int = Js.i(gm.search, "total")
	var size: int = maxi(1, Js.i(gm.search, "pageSize", 20))
	var pages: int = maxi(1, ceili(total / float(size)))
	var nav: HBoxContainer = HBoxContainer.new()
	left.add_child(nav)
	var prev: Button = UiTheme.button("上一頁", func() -> void: search(_page - 1))
	prev.disabled = _page <= 1
	nav.add_child(prev)
	nav.add_child(UiTheme.label("第 %d / %d 頁（共 %d 個公會）" % [_page, pages, total], 13, UiTheme.TEXT_DIM))
	var nxt: Button = UiTheme.button("下一頁", func() -> void: search(_page + 1))
	nxt.disabled = _page >= pages
	nav.add_child(nxt)

	var right: VBoxContainer = VBoxContainer.new()
	right.custom_minimum_size = Vector2(430, 0)
	h.add_child(right)
	var mk: VBoxContainer = UiTheme.section(right, "建立公會")
	var hint: Label = UiTheme.label("需要旅團 Lv %d 以上、花費 %s 金幣。名稱 %d–%d 字。" % [
		_ui_int("createMinLevel", 20), GuildModel.num(_ui_int("createCostGold", 50000)),
		_ui_int("nameMinLength", 2), _ui_int("nameMaxLength", 10)], 13, UiTheme.TEXT_DIM)
	hint.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	mk.add_child(hint)
	var cr: HBoxContainer = HBoxContainer.new()
	mk.add_child(cr)
	_place(cr, name_input)
	cr.add_child(UiTheme.button("建立", func() -> void: create(name_input.text)))
	var apps: VBoxContainer = UiTheme.section(right, "我的申請")
	if gm.my_applications.is_empty():
		apps.add_child(UiTheme.label("目前沒有申請中的公會。", 13, UiTheme.TEXT_DIM))
	for a: Dictionary in gm.my_applications:
		var row: HBoxContainer = HBoxContainer.new()
		apps.add_child(row)
		var n: Label = UiTheme.label(Js.s(a, "name"), 14)
		n.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		n.clip_text = true
		row.add_child(n)
		row.add_child(UiTheme.label("審核中", 13, UiTheme.TEXT_DIM))
		var id: String = Js.s(a, "guildId")
		row.add_child(UiTheme.button("撤回", func() -> void: withdraw(id)))


func _guild_row(g: Dictionary, gm: GuildModel) -> PanelContainer:
	var pc: PanelContainer = PanelContainer.new()
	pc.add_theme_stylebox_override("panel", UiTheme.box(UiTheme.PANEL, UiTheme.FRAME_DIM, 1, 6))
	var row: HBoxContainer = HBoxContainer.new()
	pc.add_child(row)
	var n: Label = UiTheme.label(Js.s(g, "name"), 15, UiTheme.ACCENT)
	n.custom_minimum_size = Vector2(180, 0)
	n.clip_text = true
	row.add_child(n)
	row.add_child(UiTheme.label("Lv %d" % Js.i(g, "level"), 14))
	row.add_child(UiTheme.label("成員 %d / %d" % [Js.i(g, "memberCount"), Js.i(g, "memberCap")], 14))
	var lead: Label = UiTheme.label("會長：" + Js.s(g, "leaderName"), 13, UiTheme.TEXT_DIM)
	lead.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	lead.clip_text = true
	row.add_child(lead)
	var id: String = Js.s(g, "id")
	if gm.has_applied(id):
		row.add_child(UiTheme.button("撤回申請", func() -> void: withdraw(id)))
	else:
		var b: Button = UiTheme.button("申請加入", func() -> void: apply_to(id))
		b.disabled = Js.i(g, "memberCount") >= Js.i(g, "memberCap")
		b.tooltip_text = "公會人數已滿" if b.disabled else "送出申請，會長或幹部同意後加入"
		row.add_child(b)
	return pc


func _member_view(gm: GuildModel) -> void:
	var g: Dictionary = gm.guild
	var role: String = gm.my_role()
	var h: HBoxContainer = HBoxContainer.new()
	body_box.add_child(h)
	var left: VBoxContainer = VBoxContainer.new()
	left.custom_minimum_size = Vector2(500, 0)
	h.add_child(left)

	var info: VBoxContainer = UiTheme.section(left, "公會資訊")
	var title: Label = UiTheme.label(Js.s(g, "name"), 20, UiTheme.ACCENT)
	title.clip_text = true
	info.add_child(title)
	var next_cost: Variant = g.get("nextLevelCost", null)
	info.add_child(UiTheme.label("等級 %d / %d　成員 %d / %d　會長：%s" % [
		Js.i(g, "level"), Js.i(g, "maxLevel"), Js.i(g, "memberCount"), Js.i(g, "memberCap"), Js.s(g, "leaderName")], 14))
	info.add_child(UiTheme.label("公會資金 %s　升級需要 %s" % [
		GuildModel.num(Js.i(g, "funds")), "已達最高等級" if next_cost == null else GuildModel.num(Js.i(g, "nextLevelCost"))], 14))
	info.add_child(UiTheme.label("我的職位：%s　我的貢獻：%s" % [GuildModel.role_name(role), GuildModel.num(_my_contribution(g, gm.my_account_id))], 14))
	var btns: HBoxContainer = HBoxContainer.new()
	info.add_child(btns)
	if GuildModel.can(role, "level_up"):
		var lv: Button = UiTheme.button("升級公會", func() -> void: level_up())
		var short: int = Js.i(g, "nextLevelCost") - Js.i(g, "funds") if next_cost != null else 0
		lv.disabled = next_cost == null or short > 0
		lv.tooltip_text = "資金不足：還差 %s（成員捐獻可增加資金）" % GuildModel.num(short) if short > 0 else "用公會資金升級：人數上限 +1、解鎖科技"
		btns.add_child(lv)
	var leave_text: String = "解散公會" if role == "leader" and Js.i(g, "memberCount") <= 1 else "離開公會"
	var lb: Button = UiTheme.button(leave_text, func() -> void:
		confirm("確定要%s嗎？" % leave_text, func() -> void: leave()))
	if role == "leader" and Js.i(g, "memberCount") > 1:
		lb.disabled = true
		lb.tooltip_text = "會長要先轉讓會長才能離開"
	btns.add_child(lb)

	var don: VBoxContainer = UiTheme.section(left, "捐獻")
	var dh: HBoxContainer = HBoxContainer.new()
	don.add_child(dh)
	# default to a currency the player owns (until the player picks one)
	if not _donate_picked:
		var coins: int = panel.model.material("guildCoin")
		donate_pick.select(0 if coins > 0 or panel.model.gold <= 0 else 1)
	_place(dh, donate_pick)
	_place(dh, donate_amount)
	dh.add_child(UiTheme.button("捐獻", func() -> void: donate(_donate_currency(), roundi(donate_amount.value))))
	_donate_step()
	var dn: Label = UiTheme.label("持有：公會幣 %s、金幣 %s。公會幣 %d = 1 資金，金幣 %d = 1 資金；捐獻也算個人貢獻。" % [
		GuildModel.num(panel.model.material("guildCoin")), GuildModel.num(panel.model.gold),
		_ui_int("donationGuildCoin", 1), _ui_int("donationGold", 100)], 12, UiTheme.TEXT_DIM)
	dn.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	don.add_child(dn)

	var tech: VBoxContainer = UiTheme.section(left, "公會科技（全員加成）")
	for t: Dictionary in GuildModel.tech_rows(g, panel.names):
		tech.add_child(_tech_row(t, role))

	var right: VBoxContainer = VBoxContainer.new()
	right.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	h.add_child(right)
	var mem: VBoxContainer = UiTheme.section(right, "成員（%d）" % Js.i(g, "memberCount"))
	for m: Dictionary in Js.dicts(Js.arr(g, "members")):
		mem.add_child(_member_row(m, role, gm.my_account_id))
	if GuildModel.can(role, "approve"):
		var apps: VBoxContainer = UiTheme.section(right, "加入申請")
		var list: Array[Dictionary] = Js.dicts(Js.arr(g, "applications"))
		if list.is_empty():
			apps.add_child(UiTheme.label("目前沒有申請。", 13, UiTheme.TEXT_DIM))
		for a: Dictionary in list:
			apps.add_child(_application_row(a))


## Moves a kept input under `parent` (the inputs survive redraws).
func _place(parent: Node, n: Node) -> void:
	if n.get_parent() == parent:
		return
	if n.get_parent() != null:
		n.get_parent().remove_child(n)
	parent.add_child(n)


func _my_contribution(g: Dictionary, me: String) -> int:
	for m: Dictionary in Js.dicts(Js.arr(g, "members")):
		if Js.s(m, "accountId") == me:
			return Js.i(m, "contribution")
	return 0


func _tech_row(t: Dictionary, role: String) -> HBoxContainer:
	var row: HBoxContainer = HBoxContainer.new()
	var v: VBoxContainer = VBoxContainer.new()
	v.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(v)
	var unlocked: bool = Js.b(t, "unlocked")
	v.add_child(UiTheme.label("%s　Lv %d / %d" % [Js.s(t, "name"), Js.i(t, "level"), Js.i(t, "maxLevel")], 14, UiTheme.TEXT if unlocked else UiTheme.TEXT_DIM))
	var detail: String = "目前：%s" % Js.s(t, "current")
	if not unlocked:
		detail = "公會 Lv %d 解鎖" % Js.i(t, "unlockLevel")
	elif not Js.b(t, "maxed"):
		detail += "　下一級：%s（%s 資金）" % [Js.s(t, "next"), GuildModel.num(Js.i(t, "cost"))]
	else:
		detail += "　已達最高等級"
	v.add_child(UiTheme.label(detail, 12, UiTheme.TEXT_DIM))
	if GuildModel.can(role, "tech"):
		var id: String = Js.s(t, "id")
		var b: Button = UiTheme.button("升級", func() -> void: upgrade_tech(id))
		b.disabled = not unlocked or Js.b(t, "maxed")
		row.add_child(b)
	return row


func _member_row(m: Dictionary, role: String, me: String) -> HBoxContainer:
	var row: HBoxContainer = HBoxContainer.new()
	var mine: bool = Js.s(m, "accountId") == me
	var r: String = Js.s(m, "role")
	var tag: Label = UiTheme.label(GuildModel.role_name(r), 13, UiTheme.ACCENT if r != "member" else UiTheme.TEXT_DIM)
	tag.custom_minimum_size = Vector2(44, 0)
	row.add_child(tag)
	var n: Label = UiTheme.label(Js.s(m, "displayName") + ("（我）" if mine else ""), 14, Color("bfe3ff") if mine else UiTheme.TEXT)
	n.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	n.clip_text = true
	row.add_child(n)
	row.add_child(UiTheme.label("Lv %d　貢獻 %s" % [Js.i(m, "level"), GuildModel.num(Js.i(m, "contribution"))], 13, UiTheme.TEXT_DIM))
	var id: String = Js.s(m, "accountId")
	var who: String = Js.s(m, "displayName")
	for a: String in GuildModel.member_actions(role, me, m):
		var action: String = a
		var text: String = {"promote": "升幹部", "demote": "降成員", "transfer": "轉讓", "kick": "踢出"}[a]
		var ask: String = {
			"promote": "把 %s 升為幹部？", "demote": "把 %s 降為成員？",
			"transfer": "把會長轉讓給 %s？轉讓後你會成為一般成員。", "kick": "把 %s 移出公會？",
		}[a] % who
		var b: Button = UiTheme.button(text, func() -> void:
			confirm(ask, func() -> void: member_action(action, id, who)))
		b.add_theme_font_size_override("font_size", 12)
		row.add_child(b)
	return row


func _application_row(a: Dictionary) -> HBoxContainer:
	var row: HBoxContainer = HBoxContainer.new()
	var n: Label = UiTheme.label(Js.s(a, "displayName"), 14)
	n.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	n.clip_text = true
	row.add_child(n)
	row.add_child(UiTheme.label("Lv %d" % Js.i(a, "level"), 13, UiTheme.TEXT_DIM))
	var id: String = Js.s(a, "accountId")
	var who: String = Js.s(a, "displayName")
	row.add_child(UiTheme.button("同意", func() -> void: member_action("approve", id, who)))
	row.add_child(UiTheme.button("拒絕", func() -> void: member_action("reject", id, who)))
	return row
