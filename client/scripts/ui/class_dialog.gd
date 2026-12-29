class_name ClassDialog
extends AcceptDialog
## Class change dialog (equipment page, M18; promotion M20): one card per class the member can
## change into (name, role, description, weapon types, starter weapon, active / passive skills
## from the exported data), each with its own button. A base-class member sees its advanced
## classes as a promotion (title 晉升, the class path, "+N 技能點", the skills it keeps); the
## equipment page asks for confirmation before sending it. A class locked by the demo build
## (ui.json content.lockedGates) shows "試玩版尚未開放"; a member below the unlock level sees
## the level it needs; with /me `promotable` a class the server does not list is blocked.
## Display only: the server checks everything again.

## Logical size: fits a 1280 x 720 screen at UI scale 1 with room for the title bar.
const SIZE: Vector2i = Vector2i(1180, 600)

## Emitted with the class id when a card's 轉職 / 晉升 button is pressed.
signal class_chosen(class_id: String)

var grid: GridContainer
## The class path and what a promotion keeps (above the cards).
var path_label: Label
## class id -> its card's button (tests and acceptance runs read it).
var buttons: Dictionary = {}
## class id -> its card (PanelContainer).
var cards: Dictionary = {}
## Whether the open dialog offers advanced classes (a promotion).
var promotion: bool = false


func _init() -> void:
	title = "選擇職業"
	ok_button_text = "關閉"
	var v: VBoxContainer = VBoxContainer.new()
	v.add_theme_constant_override("separation", 6)
	add_child(v)
	path_label = UiTheme.label("", 13, UiTheme.TEXT_DIM)
	path_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	path_label.custom_minimum_size = Vector2(SIZE.x - 40, 0)
	v.add_child(path_label)
	var scroll: ScrollContainer = ScrollContainer.new()
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	scroll.custom_minimum_size = Vector2(SIZE.x - 24, SIZE.y - 110)
	v.add_child(scroll)
	grid = GridContainer.new()
	grid.columns = 3
	grid.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	grid.add_theme_constant_override("h_separation", 8)
	grid.add_theme_constant_override("v_separation", 8)
	scroll.add_child(grid)


## Fills the cards for `member` (CharacterDto) and highlights `focus_id` (may be "").
func fill(member: Dictionary, names: ClientData, art: ArtLibrary, focus_id: String = "") -> void:
	for c: Node in grid.get_children():
		grid.remove_child(c)
		c.queue_free()
	buttons.clear()
	cards.clear()
	var level: int = Js.i(member, "level")
	var cls: String = Js.s(member, "classId")
	var next: Array[Dictionary] = PanelModel.next_classes(cls, names)
	promotion = not next.is_empty() and PanelModel.is_promotion(cls, Js.s(next[0], "id"), names)
	title = "%s — %s Lv %d" % ["晉升進階職業" if promotion else "選擇職業", names.name_of("classes", cls), level]
	path_label.text = path_text(cls, next, names)
	grid.columns = clampi(next.size(), 1, 3)
	for c: Dictionary in next:
		var card: Dictionary = PanelModel.class_card(Js.s(c, "id"), names)
		grid.add_child(_card(card, member, art, Js.s(card, "id") == focus_id, next.size()))


## "職業路線：見習生 → 劍衛 → 血怒戰士／盾誓者" and, for a promotion, what it keeps.
static func path_text(class_id: String, next: Array[Dictionary], names: ClientData) -> String:
	var chain: Array[String] = PanelModel.class_chain(class_id, names)
	chain.reverse()
	var parts: Array[String] = []
	for id: String in chain:
		parts.append(names.name_of("classes", id))
	var opts: Array[String] = []
	for c: Dictionary in next:
		opts.append(Js.s(c, "name", Js.s(c, "id")))
	var text: String = "職業路線：" + " → ".join(parts)
	if opts.is_empty():
		return text + "（已是最高階職業）"
	text += " → " + "／".join(opts)
	if not next.is_empty() and PanelModel.is_promotion(class_id, Js.s(next[0], "id"), names):
		text += "\n晉升會保留等級、經驗、屬性點、已學技能、符文與裝備，並開放新職業的技能與額外技能點。"
	return text


func _card(card: Dictionary, member: Dictionary, art: ArtLibrary, focused: bool, count: int) -> PanelContainer:
	var id: String = Js.s(card, "id")
	var block: String = PanelModel.member_block_text(member, card)
	var advanced: bool = Js.s(card, "tier") == "advanced"
	var pc: PanelContainer = PanelContainer.new()
	pc.custom_minimum_size = Vector2((SIZE.x - 60) / float(clampi(count, 1, 3)), 0)
	pc.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	pc.add_theme_stylebox_override("panel", UiTheme.box(UiTheme.PANEL, UiTheme.ACCENT if focused else UiTheme.FRAME_DIM, 2 if focused else 1, 6))
	cards[id] = pc
	var v: VBoxContainer = VBoxContainer.new()
	v.add_theme_constant_override("separation", 4)
	pc.add_child(v)
	var head: HBoxContainer = HBoxContainer.new()
	head.add_theme_constant_override("separation", 8)
	v.add_child(head)
	var portrait: TextureRect = TextureRect.new()
	portrait.custom_minimum_size = Vector2(56, 56)
	portrait.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	portrait.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	portrait.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	if art != null:
		portrait.texture = art.frame("class/" + id, 0)
	if Js.b(card, "gated"):
		portrait.modulate = Color(0.55, 0.55, 0.6, 1)
	head.add_child(portrait)
	var who: VBoxContainer = VBoxContainer.new()
	who.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	head.add_child(who)
	var name_row: HBoxContainer = HBoxContainer.new()
	name_row.add_theme_constant_override("separation", 6)
	who.add_child(name_row)
	name_row.add_child(UiTheme.label(Js.s(card, "name"), 16, UiTheme.TEXT if block.is_empty() else UiTheme.TEXT_DIM))
	if advanced:
		name_row.add_child(_badge("進階", Color("ffd04a")))
	if Js.i(card, "points") > 0:
		name_row.add_child(_badge("+%d 技能點" % Js.i(card, "points"), Color("8fdc6a")))
	who.add_child(UiTheme.label(Js.s(card, "role"), 12, UiTheme.ACCENT))
	var desc: Label = UiTheme.label(Js.s(card, "description"), 12)
	desc.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	desc.custom_minimum_size = Vector2(0, 34)
	v.add_child(desc)
	var gear: String = "武器：%s" % Js.s(card, "weapons")
	if not Js.s(card, "starter").is_empty():
		gear += "　初始武器：%s" % Js.s(card, "starter")
	var gear_l: Label = UiTheme.label(gear, 12, UiTheme.TEXT_DIM)
	gear_l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	v.add_child(gear_l)
	v.add_child(_skill_row("主動", Js.dicts(Js.arr(card, "actives"))))
	v.add_child(_skill_row("被動", Js.dicts(Js.arr(card, "passives"))))
	if advanced and Js.i(card, "inherited") > 0:
		v.add_child(UiTheme.label("保留%s的 %d 個技能（等級不變）" % [Js.s(card, "parentName"), Js.i(card, "inherited")], 12, UiTheme.TEXT_DIM))
	var spacer: Control = Control.new()
	spacer.size_flags_vertical = Control.SIZE_EXPAND_FILL
	v.add_child(spacer)
	var row: HBoxContainer = HBoxContainer.new()
	v.add_child(row)
	var note: Label = UiTheme.label(block, 12, Color("e0804a") if Js.b(card, "gated") else UiTheme.TEXT_DIM)
	note.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(note)
	var b: Button = UiTheme.button("%s為%s" % ["晉升" if advanced else "轉職", Js.s(card, "name")], func() -> void: class_chosen.emit(id))
	b.disabled = not block.is_empty()
	if not block.is_empty():
		b.tooltip_text = block
	row.add_child(b)
	buttons[id] = b
	return pc


## "主動：" and the skill names as chips (hover: the skill's description).
func _skill_row(head: String, skills: Array[Dictionary]) -> HFlowContainer:
	var flow: HFlowContainer = HFlowContainer.new()
	flow.add_theme_constant_override("h_separation", 4)
	flow.add_theme_constant_override("v_separation", 2)
	flow.add_child(UiTheme.label(head + "：", 12, UiTheme.ACCENT))
	for s: Dictionary in skills:
		var chip: PanelContainer = PanelContainer.new()
		chip.add_theme_stylebox_override("panel", UiTheme.box(UiTheme.PANEL, UiTheme.FRAME_DIM, 1, 2))
		chip.tooltip_text = "%s\n%s" % [Js.s(s, "name"), Js.s(s, "description")]
		chip.mouse_filter = Control.MOUSE_FILTER_STOP
		var l: Label = UiTheme.label(Js.s(s, "name"), 12)
		l.mouse_filter = Control.MOUSE_FILTER_IGNORE
		chip.add_child(l)
		flow.add_child(chip)
	return flow


## A small coloured tag next to the class name ("進階", "+10 技能點").
func _badge(text: String, color: Color) -> PanelContainer:
	var pc: PanelContainer = PanelContainer.new()
	pc.add_theme_stylebox_override("panel", UiTheme.box(UiTheme.PANEL, color, 1, 3))
	pc.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	pc.add_child(UiTheme.label(text, 11, color))
	return pc
