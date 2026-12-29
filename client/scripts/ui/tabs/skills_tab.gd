class_name SkillsTab
extends PanelTab
## Skills & runes: the class-chain skill tree (learn / auto / reset), rune sockets of the
## learned active skills (drag a rune from the right onto a socket; right-click clears),
## and the auto-cast order (GDD 4.2: up / down / remove / add, sent as POST /party/skills
## order; a failure redraws the server's bar).

var bar: HBoxContainer
var tree_box: VBoxContainer
var rune_box: VBoxContainer
var order_box: VBoxContainer
var points_label: Label
## GDD 2.4: today's free respec or this member's gold cost (the server's numbers).
var respec_label: Label


func _build() -> void:
	var v: VBoxContainer = VBoxContainer.new()
	add_child(v)
	bar = member_bar()
	v.add_child(bar)
	var h: HBoxContainer = HBoxContainer.new()
	h.size_flags_vertical = Control.SIZE_EXPAND_FILL
	v.add_child(h)

	var tree_sec: VBoxContainer = UiTheme.section(h, "技能樹")
	tree_sec.get_parent().set("size_flags_horizontal", Control.SIZE_EXPAND_FILL)
	tree_sec.size_flags_vertical = Control.SIZE_EXPAND_FILL
	var top: HBoxContainer = HBoxContainer.new()
	tree_sec.add_child(top)
	points_label = UiTheme.label("", 13, UiTheme.ACCENT)
	points_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	top.add_child(points_label)
	top.add_child(UiTheme.button("自動學習", func() -> void: auto_learn()))
	top.add_child(UiTheme.button("洗技能點", func() -> void: reset_skills()))
	respec_label = UiTheme.label("", 11, UiTheme.TEXT_DIM)
	tree_sec.add_child(respec_label)
	var scroll: ScrollContainer = ScrollContainer.new()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	tree_sec.add_child(scroll)
	tree_box = VBoxContainer.new()
	tree_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(tree_box)

	var right: VBoxContainer = VBoxContainer.new()
	right.custom_minimum_size = Vector2(330, 0)
	h.add_child(right)
	rune_box = UiTheme.section(right, "符文（拖曳到技能的符文孔）")
	order_box = UiTheme.section(right, "自動施放順序")


func refresh() -> void:
	fill_member_bar(bar)
	var m: Dictionary = selected()
	var names: ClientData = panel.names
	points_label.text = "可用技能點 %d" % Js.i(m, "skillPoints")
	respec_label.text = panel.model.respec_hint(panel.selected_member)
	clear(tree_box)
	var learned: Dictionary = Js.dict(m, "skills")
	var runes_of: Dictionary = Js.dict(m, "skillRunes")
	var skills: Array[Dictionary] = PanelModel.class_skills(Js.s(m, "classId"), names)
	if skills.is_empty():
		tree_box.add_child(UiTheme.label("見習生沒有技能：Lv 10 轉職後開放技能樹。", 13, UiTheme.TEXT_DIM))
	var cls: String = Js.s(m, "classId")
	var group: String = ""
	for sk: Dictionary in PanelModel.skills_by_class(cls, names):
		if Js.s(sk, "classId") != group:
			group = Js.s(sk, "classId")
			tree_box.add_child(_group_header(group, cls, names))
		var id: String = Js.s(sk, "id")
		var lv: int = Js.i(learned, id)
		var row: PanelContainer = PanelContainer.new()
		row.add_theme_stylebox_override("panel", UiTheme.box(UiTheme.PANEL, UiTheme.FRAME_DIM if lv == 0 else UiTheme.FRAME, 1, 4))
		tree_box.add_child(row)
		var line: HBoxContainer = HBoxContainer.new()
		row.add_child(line)
		var kind: String = "主動" if Js.s(sk, "kind") == "active" else "被動"
		var name_l: Label = UiTheme.label("%s〔%s〕" % [Js.s(sk, "name"), kind], 13, UiTheme.TEXT if lv > 0 else UiTheme.TEXT_DIM)
		name_l.custom_minimum_size = Vector2(170, 0)
		name_l.tooltip_text = Js.s(sk, "description")
		line.add_child(name_l)
		line.add_child(UiTheme.label("Lv %d / %d" % [lv, Js.i(sk, "maxLevel")], 13))
		var sid: String = id
		var learn: Button = UiTheme.button("學習 +1", func() -> void: learn_skill(sid))
		learn.disabled = lv >= Js.i(sk, "maxLevel") or Js.i(m, "skillPoints") <= 0
		line.add_child(learn)
		var slots: int = PanelModel.rune_slots(sk)
		var cur: Array[String] = Js.strings(Js.arr(runes_of, id))
		for i: int in slots:
			var rid: String = cur[i] if i < cur.size() else ""
			var slot: RuneSlot = RuneSlot.new()
			slot.setup(id, i, rid, "空符文孔" if rid.is_empty() else names.name_of("runes", rid), lv > 0)
			slot.rune_dropped.connect(_on_drop.bind(slot))
			slot.clear_requested.connect(clear_rune)
			line.add_child(slot)
	var next: Array[Dictionary] = PanelModel.next_classes(cls, names)
	if not skills.is_empty() and not next.is_empty() and PanelModel.is_promotion(cls, Js.s(next[0], "id"), names):
		var opts: Array[String] = []
		for c: Dictionary in next:
			opts.append(Js.s(c, "name"))
		var gated: bool = true
		for c: Dictionary in next:
			gated = gated and PanelModel.class_gated(Js.s(c, "id"), names)
		var text: String = "進階職業（%s）：試玩版尚未開放。" % "、".join(opts) if gated else "Lv %d 可晉升為%s：保留以上技能，另開放新職業的技能與額外技能點。" % [Js.i(next[0], "unlockLevel"), "或".join(opts)]
		var hint: Label = UiTheme.label(text, 12, UiTheme.TEXT_DIM)
		hint.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		tree_box.add_child(hint)
	_draw_runes()
	_draw_order(m)


## Skill rows in the tree (headers and hints left out; tests and acceptance runs).
func skill_row_count() -> int:
	var n: int = 0
	for c: Node in tree_box.get_children():
		if c is PanelContainer:
			n += 1
	return n


## Header texts in the tree, in order (tests and acceptance runs).
func group_headers() -> Array[String]:
	var out: Array[String] = []
	for c: Node in tree_box.get_children():
		var l: Label = c as Label
		if l != null and l.text.contains("的技能"):
			out.append(l.text)
	return out


## "劍衛的技能（繼承）" / "血怒戰士的技能（進階）" above each class's skills in the tree.
func _group_header(group: String, member_class: String, names: ClientData) -> Label:
	var advanced: bool = Js.s(names.record("classes", group), "tier") == "advanced"
	var tag: String = "（進階）" if advanced else ("（繼承）" if group != member_class else "")
	var l: Label = UiTheme.label("%s的技能%s" % [names.name_of("classes", group), tag], 13, Color("ffd04a") if advanced else UiTheme.ACCENT)
	return l


func _draw_runes() -> void:
	while rune_box.get_child_count() > 1:
		var c: Node = rune_box.get_child(1)
		rune_box.remove_child(c)
		c.queue_free()
	var free: Dictionary = panel.model.free_runes()
	var flow: HFlowContainer = HFlowContainer.new()
	rune_box.add_child(flow)
	var any: bool = false
	for r: Dictionary in panel.names.rows("runes"):
		var id: String = Js.s(r, "id")
		var owned: int = Js.i(panel.model.runes, id)
		if owned <= 0:
			continue
		any = true
		var chip: RuneChip = RuneChip.new()
		chip.setup(id, "%s ×%d" % [Js.s(r, "name"), maxi(0, Js.i(free, id))], "%s\n%s" % [Js.s(r, "name"), Js.s(r, "text")])
		if Js.i(free, id) <= 0:
			chip.modulate = Color(1, 1, 1, 0.45)
		flow.add_child(chip)
	if not any:
		rune_box.add_child(UiTheme.label("還沒有符文：精英與 MVP 會掉落。", 12, UiTheme.TEXT_DIM))
	var note: Label = UiTheme.label("同一技能不能插兩個相同符文；互斥符文由伺服器檢查。", 11, UiTheme.TEXT_DIM)
	note.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	rune_box.add_child(note)


func _draw_order(m: Dictionary) -> void:
	while order_box.get_child_count() > 1:
		var c: Node = order_box.get_child(1)
		order_box.remove_child(c)
		c.queue_free()
	var names: ClientData = panel.names
	var order: Array[String] = PanelModel.auto_cast_order(m)
	var off: Array[String] = PanelModel.off_bar_skills(m, names)
	var slots: int = PanelModel.auto_cast_slots(names)
	if order.is_empty() and off.is_empty():
		order_box.add_child(UiTheme.label("尚未學會主動技能。", 12, UiTheme.TEXT_DIM))
		return
	for i: int in order.size():
		var idx: int = i
		var row: HBoxContainer = HBoxContainer.new()
		order_box.add_child(row)
		var l: Label = UiTheme.label("%d. %s" % [i + 1, names.name_of("skills", order[i])], 13)
		l.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(l)
		var up: Button = UiTheme.button("↑", func() -> void: move_skill(idx, -1))
		up.disabled = i == 0
		row.add_child(up)
		var down: Button = UiTheme.button("↓", func() -> void: move_skill(idx, 1))
		down.disabled = i == order.size() - 1
		row.add_child(down)
		row.add_child(UiTheme.button("移除", func() -> void: remove_from_bar(idx)))
	for id: String in off:
		var sid: String = id
		var row: HBoxContainer = HBoxContainer.new()
		order_box.add_child(row)
		var l: Label = UiTheme.label("－ %s（不施放）" % names.name_of("skills", id), 13, UiTheme.TEXT_DIM)
		l.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(l)
		var add: Button = UiTheme.button("加入", func() -> void: add_to_bar(sid))
		add.disabled = order.size() >= slots
		row.add_child(add)
	var bottom: HBoxContainer = HBoxContainer.new()
	order_box.add_child(bottom)
	bottom.add_child(UiTheme.button("恢復預設", func() -> void: set_order([])))
	var note: Label = UiTheme.label("最多 %d 個，由上而下判斷：冷卻好、MP 足夠就施放。" % slots, 11, UiTheme.TEXT_DIM)
	note.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	order_box.add_child(note)


# ------------------------------------------------------------------ actions

func learn_skill(skill_id: String) -> void:
	panel.report(await panel.actions.learn_skill(panel.selected_member, skill_id), "學會 %s" % panel.names.name_of("skills", skill_id))


func auto_learn() -> void:
	panel.report(await panel.actions.auto_skills(panel.selected_member), "已自動學習技能")


## Free while today's free respec lasts; a paid one asks first with the server's price.
func reset_skills() -> void:
	var cid: String = panel.selected_member
	var cost: int = panel.model.respec_cost(cid)
	if cost > 0:
		var m: Dictionary = selected()
		var who: String = "%s Lv %d" % [panel.names.name_of("classes", Js.s(m, "classId")), Js.i(m, "level")]
		ask_confirm(ConfirmText.paid_respec(who, "技能點", cost), func() -> void: _reset_skills(cid))
		return
	await _reset_skills(cid)


func _reset_skills(cid: String) -> void:
	var r: ApiResponse = await panel.actions.reset_skills(cid)
	var fee: int = Js.i(r.body(), "feeGold")
	panel.report(r, "技能點已重置（使用今日免費次數）" if fee == 0 else "技能點已重置（花費 %s 金幣）" % GuildModel.num(fee))


func _on_drop(skill_id: String, index: int, rune_id: String, slot: RuneSlot) -> void:
	slot.show_pending(panel.names.name_of("runes", rune_id))
	await drop_rune(skill_id, index, rune_id)


## Puts `rune_id` into socket `index` of the skill (replacing what is there) and sends the
## skill's whole rune list; the page redraw shows the server's answer.
func drop_rune(skill_id: String, index: int, rune_id: String) -> void:
	var cur: Array[String] = Js.strings(Js.arr(Js.dict(selected(), "skillRunes"), skill_id))
	if index < cur.size():
		cur[index] = rune_id
	else:
		cur.append(rune_id)
	panel.report(await panel.actions.set_runes(panel.selected_member, skill_id, cur), "已插入符文 %s" % panel.names.name_of("runes", rune_id))


func clear_rune(skill_id: String, index: int) -> void:
	var cur: Array[String] = Js.strings(Js.arr(Js.dict(selected(), "skillRunes"), skill_id))
	if index < cur.size():
		cur.remove_at(index)
	panel.report(await panel.actions.set_runes(panel.selected_member, skill_id, cur), "已移除符文")


func move_skill(index: int, delta: int) -> void:
	var order: Array[String] = PanelModel.auto_cast_order(selected())
	var next: Array[String] = PanelModel.moved(order, index, delta)
	if next != order:
		await set_order(next)


func remove_from_bar(index: int) -> void:
	var order: Array[String] = PanelModel.auto_cast_order(selected())
	if index < 0 or index >= order.size():
		return
	order.remove_at(index)
	if order.is_empty():
		# [] means "default bar" on the server; an empty bar is not a choice
		panel.show_status("自動施放欄至少要留一個技能", false)
		return
	await set_order(order)


func add_to_bar(skill_id: String) -> void:
	var order: Array[String] = PanelModel.auto_cast_order(selected())
	order.append(skill_id)
	await set_order(order)


## Sends the whole bar ([] = default order); the page redraws from the server's answer.
func set_order(order: Array[String]) -> void:
	var r: ApiResponse = await panel.actions.set_auto_cast(panel.selected_member, order)
	panel.report(r, "已恢復預設施放順序" if order.is_empty() else "已更新自動施放順序")
