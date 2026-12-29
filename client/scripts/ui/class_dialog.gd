class_name ClassDialog
extends AcceptDialog
## Class change dialog (equipment page, M18): one card per class the member can change into
## (name, role, description, weapon types, starter weapon, active / passive skills from the
## exported data), each with its own "轉職" button. A class locked by the demo build
## (ui.json content.lockedGates) shows "試玩版尚未開放"; a member below the unlock level
## sees the level it needs. Display only: the server checks everything again.

## Logical size: fits a 1280 x 720 screen at UI scale 1 with room for the title bar.
const SIZE: Vector2i = Vector2i(1180, 600)

## Emitted with the class id when a card's 轉職 button is pressed.
signal class_chosen(class_id: String)

var grid: GridContainer
## class id -> its card's 轉職 button (tests and acceptance runs read it).
var buttons: Dictionary = {}
## class id -> its card (PanelContainer).
var cards: Dictionary = {}


func _init() -> void:
	title = "選擇職業"
	ok_button_text = "關閉"
	var scroll: ScrollContainer = ScrollContainer.new()
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	scroll.custom_minimum_size = Vector2(SIZE.x - 24, SIZE.y - 70)
	add_child(scroll)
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
	title = "選擇職業 — %s Lv %d" % [names.name_of("classes", Js.s(member, "classId")), level]
	for c: Dictionary in PanelModel.next_classes(Js.s(member, "classId"), names):
		var card: Dictionary = PanelModel.class_card(Js.s(c, "id"), names)
		grid.add_child(_card(card, level, art, Js.s(card, "id") == focus_id))


func _card(card: Dictionary, level: int, art: ArtLibrary, focused: bool) -> PanelContainer:
	var id: String = Js.s(card, "id")
	var block: String = PanelModel.class_block_text(card, level)
	var pc: PanelContainer = PanelContainer.new()
	pc.custom_minimum_size = Vector2((SIZE.x - 60) / 3.0, 0)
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
	who.add_child(UiTheme.label(Js.s(card, "name"), 16, UiTheme.TEXT if block.is_empty() else UiTheme.TEXT_DIM))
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
	var spacer: Control = Control.new()
	spacer.size_flags_vertical = Control.SIZE_EXPAND_FILL
	v.add_child(spacer)
	var row: HBoxContainer = HBoxContainer.new()
	v.add_child(row)
	var note: Label = UiTheme.label(block, 12, Color("e0804a") if Js.b(card, "gated") else UiTheme.TEXT_DIM)
	note.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(note)
	var b: Button = UiTheme.button("轉職為%s" % Js.s(card, "name"), func() -> void: class_chosen.emit(id))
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
