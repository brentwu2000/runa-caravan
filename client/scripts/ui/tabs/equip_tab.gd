class_name EquipTab
extends PanelTab
## Equipment & attributes: the selected member's slots (equip from the bag / unequip),
## attribute allocation (staged locally per member, sent as one POST /party/stats allocate), auto /
## reset / autoBuild, and class change (POST /party/class-change).

var bar: HBoxContainer
var portrait: TextureRect
var info: Label
var xp_bar: ProgressBar
var class_box: VBoxContainer
## The class change dialog (built on first use).
var class_dialog: ClassDialog = null
## The promotion confirm (M20: what a promotion keeps and gains; built on first use).
var promote_dialog: ConfirmationDialog = null
var _promote_id: String = ""
var slot_grid: GridContainer
var attr_grid: GridContainer
var points_label: Label
## The selected member's derived stats (CharacterDto.derived: the server's numbers).
var stats_grid: GridContainer
var auto_build_btn: CheckButton
## GDD 2.4: today's free respec or this member's gold cost (the server's numbers).
var respec_label: Label
## Staged allocations (UI only until confirmed), per member: character id -> {attribute -> points}.
var drafts: Dictionary = {}
## The selected member's draft (switching members never carries points over).
var staged: Dictionary:
	get:
		return draft_of(panel.selected_member)
var _slot_choice: Dictionary = {}


func _build() -> void:
	var v: VBoxContainer = VBoxContainer.new()
	add_child(v)
	bar = member_bar()
	v.add_child(bar)
	var h: HBoxContainer = HBoxContainer.new()
	h.size_flags_vertical = Control.SIZE_EXPAND_FILL
	v.add_child(h)

	var left: VBoxContainer = VBoxContainer.new()
	left.custom_minimum_size = Vector2(280, 0)
	h.add_child(left)
	var who: VBoxContainer = UiTheme.section(left, "隊員")
	portrait = TextureRect.new()
	portrait.custom_minimum_size = Vector2(96, 96)
	portrait.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	portrait.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	portrait.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	who.add_child(portrait)
	info = UiTheme.label("", 13)
	who.add_child(info)
	xp_bar = ProgressBar.new()
	xp_bar.custom_minimum_size = Vector2(0, 12)
	xp_bar.show_percentage = false
	who.add_child(xp_bar)
	class_box = UiTheme.section(left, "轉職")

	var mid: VBoxContainer = UiTheme.section(h, "裝備欄")
	mid.get_parent().set("size_flags_horizontal", Control.SIZE_EXPAND_FILL)
	slot_grid = GridContainer.new()
	slot_grid.columns = 5
	mid.add_child(slot_grid)
	var stats_title: Label = UiTheme.label("能力值（伺服器計算，不含戰鬥中增益）", 13, UiTheme.ACCENT)
	mid.add_child(stats_title)
	stats_grid = GridContainer.new()
	stats_grid.columns = 8
	stats_grid.add_theme_constant_override("h_separation", 10)
	mid.add_child(stats_grid)

	var right: VBoxContainer = UiTheme.section(h, "屬性配點")
	right.custom_minimum_size = Vector2(300, 0)
	points_label = UiTheme.label("", 13, UiTheme.ACCENT)
	right.add_child(points_label)
	attr_grid = GridContainer.new()
	attr_grid.columns = 5
	right.add_child(attr_grid)
	var r1: HBoxContainer = HBoxContainer.new()
	right.add_child(r1)
	r1.add_child(UiTheme.button("確認配點", func() -> void: confirm_allocation()))
	r1.add_child(UiTheme.button("取消", func() -> void: clear_staged()))
	var r2: HBoxContainer = HBoxContainer.new()
	right.add_child(r2)
	r2.add_child(UiTheme.button("自動配點", func() -> void: auto_allocate()))
	r2.add_child(UiTheme.button("洗點", func() -> void: reset_attributes()))
	respec_label = UiTheme.label("", 11, UiTheme.TEXT_DIM)
	respec_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	right.add_child(respec_label)
	auto_build_btn = CheckButton.new()
	auto_build_btn.text = "升級時自動配點與學技能"
	auto_build_btn.toggled.connect(func(on: bool) -> void: set_auto_build(on))
	right.add_child(auto_build_btn)


func refresh() -> void:
	fill_member_bar(bar)
	var m: Dictionary = selected()
	var names: ClientData = panel.names
	var cls: String = Js.s(m, "classId")
	portrait.texture = panel.art.frame("class/" + cls, 0)
	info.text = "%s　Lv %d\n經驗 %d / %d" % [names.name_of("classes", cls), Js.i(m, "level"), Js.i(m, "xp"), Js.i(m, "xpToNext")]
	xp_bar.max_value = maxi(1, Js.i(m, "xpToNext"))
	xp_bar.value = Js.i(m, "xp")
	respec_label.text = panel.model.respec_hint(panel.selected_member)
	_draw_classes(m)
	_draw_slots(m)
	_draw_attributes(m)
	_draw_stats(m)
	auto_build_btn.set_pressed_no_signal(panel.model.auto_build)


func _draw_stats(m: Dictionary) -> void:
	clear(stats_grid)
	var pairs: Array[Array] = PanelModel.stat_pairs(Js.dict(m, "derived"), panel.names)
	if pairs.is_empty():
		stats_grid.add_child(UiTheme.label("（等待伺服器資料）", 12, UiTheme.TEXT_DIM))
		return
	for pair: Array in pairs:
		stats_grid.add_child(UiTheme.label(str(pair[0]), 13, UiTheme.TEXT_DIM))
		var v: Label = UiTheme.label(str(pair[1]), 13)
		v.custom_minimum_size = Vector2(52, 0)
		stats_grid.add_child(v)


func _draw_classes(m: Dictionary) -> void:
	while class_box.get_child_count() > 1:
		var c: Node = class_box.get_child(1)
		class_box.remove_child(c)
		c.queue_free()
	var cls: String = Js.s(m, "classId")
	var next: Array[Dictionary] = PanelModel.next_classes(cls, panel.names)
	if next.is_empty():
		var top: bool = Js.s(panel.names.record("classes", cls), "tier") == "advanced"
		class_box.add_child(UiTheme.label("已晉升為進階職業「%s」。" % panel.names.name_of("classes", cls) if top else "目前沒有可轉的職業。", 12, UiTheme.ACCENT if top else UiTheme.TEXT_DIM))
		return
	var promo: bool = PanelModel.is_promotion(cls, Js.s(next[0], "id"), panel.names)
	# two columns of class buttons; each opens the class dialog on that class (its card
	# shows the skills, weapons and the starter weapon, and has the 轉職 button)
	var grid: GridContainer = GridContainer.new()
	grid.columns = 2
	class_box.add_child(grid)
	for c: Dictionary in next:
		var id: String = Js.s(c, "id")
		var card: Dictionary = PanelModel.class_card(id, panel.names)
		var block: String = PanelModel.member_block_text(m, card)
		# compact: the class name (and its hero icon for a promotion) only; the rest is in the
		# tooltip, so a locked card never widens the 280 px column past a 1280 px screen
		var b: Button = UiTheme.button(Js.s(card, "name"), func() -> void: open_class_dialog(id))
		if promo:
			b.icon = panel.art.frame("class/" + id, 0)
			b.expand_icon = false
		b.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		b.clip_text = true
		b.custom_minimum_size = Vector2(0, 0)
		b.tooltip_text = "%s%s\n%s" % ["晉升：" if promo else "", Js.s(card, "role"), Js.s(card, "description")]
		if Js.b(card, "gated") or not Js.b(card, "enabled", true):
			b.tooltip_text += "\n" + ("試玩版尚未開放" if Js.b(card, "gated") else "未開放")
			if not promo:
				b.text += "（%s）" % ("試玩版" if Js.b(card, "gated") else "未開放")
			b.modulate = Color(1, 1, 1, 0.6)
		elif not block.is_empty():
			# display only: the server still checks the level on the request
			b.tooltip_text += "\n%s（目前 Lv %d）" % [block, Js.i(m, "level")]
		grid.add_child(b)
	if promo:
		var hint_text: String = promotion_hint(m, next, panel.names)
		var hint: Label = UiTheme.label(hint_text, 11, Color("ffd04a") if hint_text.begins_with("可以") else UiTheme.TEXT_DIM)
		hint.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		class_box.add_child(hint)
		return
	class_box.add_child(UiTheme.label("點職業看技能與武器，再按「轉職」。", 11, UiTheme.TEXT_DIM))


## The line under the promotion buttons: ready (server `promotable`), demo-locked, or the
## level it opens at.
static func promotion_hint(m: Dictionary, next: Array[Dictionary], names: ClientData) -> String:
	var open: bool = false
	for c: Dictionary in next:
		open = open or not PanelModel.class_gated(Js.s(c, "id"), names)
	if not open:
		return "進階職業：試玩版尚未開放。"
	if not Js.arr(m, "promotable").is_empty():
		return "可以晉升了！點職業看新技能，晉升保留等級與裝備。"
	return "Lv %d 可晉升進階職業（保留等級、裝備與技能，+技能點）。" % Js.i(next[0], "unlockLevel")


## Opens the class dialog for the selected member, `focus_id` highlighted.
func open_class_dialog(focus_id: String = "") -> ClassDialog:
	if class_dialog == null:
		class_dialog = ClassDialog.new()
		class_dialog.class_chosen.connect(func(id: String) -> void:
			class_dialog.hide()
			if PanelModel.is_promotion(Js.s(selected(), "classId"), id, panel.names):
				ask_promotion(id)
			else:
				class_change(id))
		add_child(class_dialog)
	class_dialog.fill(selected(), panel.names, panel.art, focus_id)
	UiTheme.popup_dialog(class_dialog, ClassDialog.SIZE)
	return class_dialog


## Asks before a promotion (M20): what is kept and gained, and that it is final; 確定 sends
## the class change.
func ask_promotion(class_id: String) -> void:
	if promote_dialog == null:
		promote_dialog = ConfirmationDialog.new()
		UiTheme.apply(promote_dialog)
		promote_dialog.title = "確認晉升"
		promote_dialog.ok_button_text = "晉升"
		promote_dialog.cancel_button_text = "再想想"
		promote_dialog.dialog_autowrap = true
		promote_dialog.confirmed.connect(func() -> void:
			var id: String = _promote_id
			_promote_id = ""
			if not id.is_empty():
				class_change(id))
		add_child(promote_dialog)
	_promote_id = class_id
	promote_dialog.dialog_text = PanelModel.promotion_confirm_text(selected(), class_id, panel.names)
	UiTheme.popup_dialog(promote_dialog, Vector2i(620, 240))


## The open promotion confirm's text ("" when closed; tests and acceptance runs).
func pending_promotion_text() -> String:
	return promote_dialog.dialog_text if promote_dialog != null and promote_dialog.visible else ""


## Presses 晉升 on the open promotion confirm and waits for the class change.
func accept_promotion() -> ApiResponse:
	if promote_dialog == null or not promote_dialog.visible or _promote_id.is_empty():
		return null
	var id: String = _promote_id
	_promote_id = ""
	promote_dialog.hide()
	return await class_change(id)


func _draw_slots(m: Dictionary) -> void:
	clear(slot_grid)
	_slot_choice.clear()
	var names: ClientData = panel.names
	var id: String = Js.s(m, "id")
	for slot: String in PanelModel.SLOTS:
		var cur: Dictionary = panel.model.equipped(id, slot)
		var head: HBoxContainer = HBoxContainer.new()
		head.add_theme_constant_override("separation", 4)
		var ic: TextureRect = TextureRect.new()
		ic.custom_minimum_size = Vector2(24, 24)
		ic.stretch_mode = TextureRect.STRETCH_KEEP_CENTERED
		# the equipped item's icon, else the slot's (dimmed) as an empty-slot hint
		ic.texture = panel.art.item_icon({"slot": slot} if cur.is_empty() else cur, names)
		if cur.is_empty():
			ic.modulate = Color(1, 1, 1, 0.35)
		var slot_frame: PanelContainer = PanelContainer.new()
		slot_frame.add_theme_stylebox_override("panel", UiTheme.slot_box(UiTheme.FRAME_DIM if cur.is_empty() else panel.art.rarity_color(Js.s(cur, "rarity")), 0))
		slot_frame.add_child(ic)
		head.add_child(slot_frame)
		head.add_child(UiTheme.label(PanelModel.slot_name(slot), 13, UiTheme.ACCENT))
		slot_grid.add_child(head)
		var cur_label: Label = UiTheme.label("—" if cur.is_empty() else PanelModel.item_title(cur, names), 13)
		cur_label.custom_minimum_size = Vector2(150, 0)
		cur_label.clip_text = true
		if not cur.is_empty():
			cur_label.add_theme_color_override("font_color", panel.art.rarity_color(Js.s(cur, "rarity")))
			cur_label.tooltip_text = "\n".join(PanelModel.item_details(cur, names))
		slot_grid.add_child(cur_label)
		var values: Array[String] = [""]
		var labels: Array[String] = ["（從背包選擇）"]
		for it: Dictionary in panel.model.bag:
			if Js.s(it, "slot") == slot and Js.b(it, "identified", true):
				values.append(Js.s(it, "id"))
				labels.append(PanelModel.item_line(it, names))
		var s: String = slot
		var o: OptionButton = option(values, labels, "", func(v: String) -> void: _slot_choice[s] = v)
		o.custom_minimum_size = Vector2(170, 0)
		o.clip_text = true
		o.disabled = values.size() == 1
		slot_grid.add_child(o)
		var eb: Button = UiTheme.button("裝備", func() -> void: equip_choice(s))
		eb.disabled = values.size() == 1
		slot_grid.add_child(eb)
		var ub: Button = UiTheme.button("卸下", func() -> void: unequip(s))
		ub.disabled = cur.is_empty()
		slot_grid.add_child(ub)


func _draw_attributes(m: Dictionary) -> void:
	clear(attr_grid)
	var avail: int = Js.i(m, "attributePoints")
	points_label.text = "可用點數 %d（已暫配 %d）" % [avail, _staged_total()]
	var alloc: Dictionary = Js.dict(m, "allocated")
	for a: String in PanelModel.ATTRIBUTES:
		var attr: String = a
		attr_grid.add_child(UiTheme.label(str(PanelModel.ATTRIBUTE_NAMES[a]), 13))
		attr_grid.add_child(UiTheme.label("%d" % Js.i(alloc, a), 13))
		var st: int = Js.i(staged, a)
		attr_grid.add_child(UiTheme.label("+%d" % st if st > 0 else "", 13, UiTheme.OK_COLOR))
		var minus: Button = UiTheme.button("−", func() -> void: stage(attr, -1))
		minus.disabled = st <= 0
		attr_grid.add_child(minus)
		var plus: Button = UiTheme.button("+", func() -> void: stage(attr, 1))
		plus.disabled = _staged_total() >= avail
		attr_grid.add_child(plus)


func draft_of(character_id: String) -> Dictionary:
	if not drafts.has(character_id):
		drafts[character_id] = {}
	var d: Dictionary = drafts[character_id]
	return d


func _staged_total() -> int:
	var n: int = 0
	for k: String in staged.keys():
		n += Js.i(staged, k)
	return n


# ------------------------------------------------------------------ actions

## Stages points locally (never above the server's unspent count); nothing is sent yet.
func stage(attr: String, delta: int) -> void:
	var avail: int = Js.i(selected(), "attributePoints")
	var cur: int = Js.i(staged, attr)
	var next: int = clampi(cur + delta, 0, cur + maxi(0, avail - _staged_total()))
	if next == 0:
		staged.erase(attr)
	else:
		staged[attr] = next
	refresh()


func clear_staged() -> void:
	staged.clear()
	refresh()


func confirm_allocation() -> void:
	# the member is fixed before the await: a member switch meanwhile changes nothing
	var cid: String = panel.selected_member
	var pts: Dictionary = draft_of(cid).duplicate()
	if pts.is_empty():
		return
	var r: ApiResponse = await panel.actions.allocate(cid, pts)
	drafts.erase(cid)  # applied, or reverted to the server's numbers
	panel.report(r, "配點完成")


func auto_allocate() -> void:
	staged.clear()
	panel.report(await panel.actions.auto_stats(panel.selected_member), "已自動配點")


## Free while today's free respec lasts; a paid one asks first with the server's price.
func reset_attributes() -> void:
	var cid: String = panel.selected_member
	var cost: int = panel.model.respec_cost(cid)
	if cost > 0:
		ask_confirm(ConfirmText.paid_respec(member_text(selected()), "屬性點", cost), func() -> void: _reset_attributes(cid))
		return
	await _reset_attributes(cid)


func _reset_attributes(cid: String) -> void:
	drafts.erase(cid)
	var r: ApiResponse = await panel.actions.reset_stats(cid)
	var fee: int = Js.i(r.body(), "feeGold")
	panel.report(r, "洗點完成（使用今日免費次數）" if fee == 0 else "洗點完成（花費 %s 金幣）" % GuildModel.num(fee))


## "秘術師 Lv 12" for dialogs.
func member_text(m: Dictionary) -> String:
	return "%s Lv %d" % [panel.names.name_of("classes", Js.s(m, "classId")), Js.i(m, "level")]


func set_auto_build(on: bool) -> void:
	panel.report(await panel.actions.set_auto_build(on), "已%s自動配點" % ("開啟" if on else "關閉"))


func class_change(class_id: String) -> ApiResponse:
	var from_id: String = Js.s(selected(), "classId")
	var r: ApiResponse = await panel.actions.class_change(panel.selected_member, class_id)
	if r.error_code == "INVENTORY_FULL":
		# the class starter weapon (and unusable gear) must fit in the bag
		panel.report(r, "")
		panel.show_status(class_change_bag_text(r.error_details), false)
		return r
	var moved: int = Js.arr(r.body(), "unequippedItemIds").size()
	var granted: int = Js.arr(r.body(), "grantedItemIds").size()
	var cname: String = panel.names.name_of("classes", class_id)
	if not r.is_ok():
		panel.report(r, "")
		return r
	panel.report(r, "")
	if PanelModel.is_promotion(from_id, class_id, panel.names):
		var pts: int = Js.i(panel.names.record("classes", class_id), "promotionSkillPoints")
		var p: Dictionary = promotion_text(cname, pts, panel.model.auto_build)
		panel.show_status(Js.s(p, "short"), true, Js.s(p, "full"))
		return r
	var t: Dictionary = class_change_text(cname, granted, moved, Js.b(r.body(), "pointsReset"), panel.model.auto_build)
	panel.show_status(Js.s(t, "short"), true, Js.s(t, "full"))
	return r


## The class change result: {short: the status line (fits it), full: the tooltip}.
static func class_change_text(class_name_text: String, granted: int, moved: int, points_reset: bool, auto_build: bool) -> Dictionary:
	var short: Array[String] = []
	var full: Array[String] = []
	if granted > 0:
		short.append("得初始武器")
		full.append("獲得職業初始武器（已放入背包）")
	if moved > 0:
		short.append("%d 件回背包" % moved)
		full.append("新職業不能用的 %d 件裝備已卸下回背包" % moved)
	if points_reset:
		short.append("點數已重配" if auto_build else "點數已重置")
		full.append("屬性與技能點已重置" + ("，並依新職業自動分配" if auto_build else "，請重新分配"))
	var head: String = "已轉職為%s" % class_name_text
	return {
		"short": head + ("" if short.is_empty() else "（%s）" % "、".join(short)),
		"full": head + ("" if full.is_empty() else "：\n" + "\n".join(full)),
	}


## The promotion result (M20): {short: the status line, full: the tooltip}.
static func promotion_text(class_name_text: String, points: int, auto_build: bool) -> Dictionary:
	var gain: String = "+%d 技能點" % points if points > 0 else ""
	var short: String = "已晉升為%s" % class_name_text + ("（%s）" % gain if not gain.is_empty() else "")
	var full: Array[String] = ["已晉升為%s：等級、屬性、技能與裝備都保留" % class_name_text]
	if not gain.is_empty():
		full.append("獲得 %s" % gain + ("，已自動學習新技能" if auto_build else "，到「技能」頁學習新技能"))
	return {"short": short, "full": "\n".join(full)}


## INVENTORY_FULL on a class change: how many slots to free (error details when the
## server sends them, else 1).
static func class_change_bag_text(details: Dictionary) -> String:
	var n: int = 0
	for k: String in ["needSlots", "needed", "slots", "need"]:
		n = maxi(n, Js.i(details, k))
	if details.has("free") and details.has("required"):
		n = maxi(n, Js.i(details, "required") - Js.i(details, "free"))
	return "背包已滿：請先清出 %d 格再轉職（放職業初始武器）" % maxi(1, n)


func equip_choice(slot: String) -> void:
	var item_id: String = Js.s(_slot_choice, slot)
	if item_id.is_empty():
		panel.show_status(ErrorMessages.text("NO_SELECTION"), false)
		return
	await equip_item(slot, item_id)


func equip_item(slot: String, item_id: String) -> void:
	panel.report(await panel.actions.equip(panel.selected_member, slot, item_id), "已裝備")


func unequip(slot: String) -> void:
	panel.report(await panel.actions.equip(panel.selected_member, slot, ""), "已卸下")
