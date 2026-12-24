extends GdUnitTestSuite
## The new-player guide's state machine (OnboardingModel, M13): steps 3-5 advance only on
## writes the server accepted (PanelActions.confirmed), never on state arriving through
## /me or a settlement; hints from /me snapshots; skip, skip step, restart, persistence.

const PATH: String = "user://test_onboarding.cfg"
const ACC: String = "00000000-0000-4000-8000-0000000000ff"
const OTHER: String = "00000000-0000-4000-8000-0000000000ee"


func before_test() -> void:
	DirAccess.remove_absolute(ProjectSettings.globalize_path(PATH))


func after_test() -> void:
	DirAccess.remove_absolute(ProjectSettings.globalize_path(PATH))


func _fresh_me() -> Dictionary:
	var me: Dictionary = PanelFixture.me()
	_set_player(me, "mapId", "wheatfield_1")
	_set_player(me, "autoBuild", true)
	me["party"] = [
		PanelFixture.member(PanelFixture.C0, 0, "recruit", 1, []),
		PanelFixture.member(PanelFixture.C1, 1, "recruit", 1, []),
	]
	return me


func _set_player(me: Dictionary, key: String, value: Variant) -> void:
	var p: Dictionary = me["player"]
	p[key] = value


func _member(me: Dictionary, i: int) -> Dictionary:
	var party: Array = me["party"]
	var c: Dictionary = party[i]
	return c


func _snap(me: Dictionary) -> Dictionary:
	return OnboardingModel.snapshot_from_me(me)


func _equipped(me: Dictionary, item_id: String) -> Dictionary:
	var out: Dictionary = me.duplicate(true)
	_member(out, 0)["equipment"] = [PanelFixture.item(item_id, "boots_1", "boots", "common", "equipped", PanelFixture.C0)]
	return out


func _equip_req(item_id: Variant) -> Dictionary:
	return {"characterId": PanelFixture.C0, "slot": "boots", "itemId": item_id}


func _model() -> OnboardingModel:
	var g: OnboardingModel = OnboardingModel.new(PATH)
	g.load_account(ACC)
	g.observe(_snap(_fresh_me()))
	return g


func _to_step(s: int) -> OnboardingModel:
	var g: OnboardingModel = _model()
	if s >= OnboardingModel.Step.OPEN_PANEL:
		g.acknowledge()
	if s >= OnboardingModel.Step.EQUIP:
		g.set_panel_open(true, true)
	if s >= OnboardingModel.Step.ATTRIBUTES:
		g.action_confirmed("equip", _equip_req(PanelFixture.BOOTS))
	if s >= OnboardingModel.Step.MAP_OR_CLASS:
		g.action_confirmed("stats", {"action": "autoBuild", "enabled": true})
	return g


func test_new_account_starts_at_welcome_and_waits_for_next() -> void:
	var g: OnboardingModel = _model()
	assert_bool(g.active()).is_true()
	assert_int(g.step).is_equal(OnboardingModel.Step.WELCOME)
	assert_str(g.title()).is_equal("新手引導 1 / 5：歡迎來到符文旅團")
	# neither the panel nor later steps' writes pass the welcome
	g.set_panel_open(true, true)
	g.action_confirmed("equip", _equip_req(PanelFixture.BOOTS))
	g.skip_step()
	assert_int(g.step).is_equal(OnboardingModel.Step.WELCOME)


func test_open_panel_needs_the_loaded_panel() -> void:
	var g: OnboardingModel = _model()
	g.acknowledge()
	assert_int(g.step).is_equal(OnboardingModel.Step.OPEN_PANEL)
	g.set_panel_open(true, false)
	assert_int(g.step).is_equal(OnboardingModel.Step.OPEN_PANEL)
	g.set_panel_open(true, true)
	assert_int(g.step).is_equal(OnboardingModel.Step.EQUIP)
	assert_str(g.tab()).is_equal("bag")


func test_panel_already_open_skips_straight_past_step_2() -> void:
	var g: OnboardingModel = _model()
	g.set_panel_open(true, true)
	g.acknowledge()
	assert_int(g.step).is_equal(OnboardingModel.Step.EQUIP)


func test_equip_advances_only_on_an_accepted_equip_write() -> void:
	var g: OnboardingModel = _to_step(OnboardingModel.Step.EQUIP)
	# new equipment that only shows up in /me (or a settlement) is not the player's action
	g.observe(_snap(_equipped(_fresh_me(), PanelFixture.SWORD)))
	assert_int(g.step).is_equal(OnboardingModel.Step.EQUIP)
	# unequipping, or a write of another kind, does not count
	g.action_confirmed("equip", _equip_req(null))
	g.action_confirmed("stats", {"action": "autoBuild", "enabled": false})
	assert_int(g.step).is_equal(OnboardingModel.Step.EQUIP)
	# re-equipping an item that was equipped before counts
	g.action_confirmed("equip", _equip_req(PanelFixture.BOOTS))
	assert_int(g.step).is_equal(OnboardingModel.Step.ATTRIBUTES)


func test_equip_hints_follow_the_bag() -> void:
	var g: OnboardingModel = _to_step(OnboardingModel.Step.EQUIP)
	var me: Dictionary = _fresh_me()
	me["bag"] = []
	g.observe(_snap(me))
	assert_str(g.body()).contains("背包還是空的")
	var hidden: Dictionary = PanelFixture.item(PanelFixture.SWORD, "sword_10", "weapon", "epic", "inventory", null)
	hidden["identified"] = false
	me["bag"] = [hidden]
	g.observe(_snap(me))
	assert_str(g.body()).contains("先選一件按「鑑定（金幣）」")
	me["bag"] = [PanelFixture.item(PanelFixture.BOOTS, "boots_1", "boots", "common", "inventory", null)]
	g.observe(_snap(me))
	assert_str(g.body()).not_contains("鑑定")
	assert_str(g.body()).not_contains("背包還是空的")


func test_attributes_advance_on_stats_writes_not_on_auto_allocation() -> void:
	var g: OnboardingModel = _to_step(OnboardingModel.Step.ATTRIBUTES)
	assert_int(g.step).is_equal(OnboardingModel.Step.ATTRIBUTES)
	# a settlement's automatic allocation / a /me with autoBuild flipped elsewhere
	var me: Dictionary = _fresh_me()
	_member(me, 0)["allocated"] = {"str": 9}
	_set_player(me, "autoBuild", false)
	g.observe(_snap(me))
	assert_int(g.step).is_equal(OnboardingModel.Step.ATTRIBUTES)
	assert_str(g.body()).contains("自動配點：關")
	# a respec alone is not allocating
	g.action_confirmed("stats", {"action": "reset", "characterId": PanelFixture.C0})
	assert_int(g.step).is_equal(OnboardingModel.Step.ATTRIBUTES)
	g.action_confirmed("stats", {"action": "allocate", "characterId": PanelFixture.C0, "points": {"str": 1}})
	assert_int(g.step).is_equal(OnboardingModel.Step.MAP_OR_CLASS)


func test_turning_auto_allocation_off_does_not_finish_step_4() -> void:
	var g: OnboardingModel = _to_step(OnboardingModel.Step.ATTRIBUTES)
	g.action_confirmed("stats", {"action": "autoBuild", "enabled": false})
	assert_int(g.step).is_equal(OnboardingModel.Step.ATTRIBUTES)
	# with auto off and points left, the hint says so
	var me: Dictionary = _fresh_me()
	_set_player(me, "autoBuild", false)
	_member(me, 0)["attributePoints"] = 3
	_member(me, 0)["skillPoints"] = 0
	_member(me, 1)["attributePoints"] = 0
	_member(me, 1)["skillPoints"] = 2
	g.observe(_snap(me))
	assert_bool(g.can_keep_auto()).is_false()
	g.acknowledge()
	assert_int(g.step).is_equal(OnboardingModel.Step.ATTRIBUTES)
	assert_str(g.body()).contains("還有 5 點沒配")
	# turning it back on counts
	g.action_confirmed("stats", {"action": "autoBuild", "enabled": true})
	assert_int(g.step).is_equal(OnboardingModel.Step.MAP_OR_CLASS)


func test_keep_auto_allocation_confirms_step_4() -> void:
	var g: OnboardingModel = _to_step(OnboardingModel.Step.ATTRIBUTES)
	g.observe(_snap(_fresh_me()))
	assert_bool(g.can_keep_auto()).is_true()
	assert_str(g.body()).contains("自動配點：開（建議）")
	g.acknowledge()
	assert_int(g.step).is_equal(OnboardingModel.Step.MAP_OR_CLASS)
	assert_bool(g.can_keep_auto()).is_false()


func test_settlement_retreat_does_not_finish_step_5() -> void:
	var g: OnboardingModel = _to_step(OnboardingModel.Step.MAP_OR_CLASS)
	assert_str(g.tab()).is_equal("maps")
	# GDD 5.5: the server rewrote mapId (fallback) — arrives via settle / /me only
	var me: Dictionary = _fresh_me()
	_set_player(me, "mapId", "wheatfield_2")
	_member(me, 0)["classId"] = "blade_guard"
	g.observe(_snap(me))
	assert_int(g.step).is_equal(OnboardingModel.Step.MAP_OR_CLASS)
	assert_bool(g.done).is_false()
	g.action_confirmed("map", {"mapId": "wheatfield_2"})
	assert_bool(g.done).is_true()
	assert_bool(g.skipped).is_false()
	assert_bool(g.active()).is_false()
	assert_str(g.title()).is_empty()
	var again: OnboardingModel = OnboardingModel.new(PATH)
	again.load_account(ACC)
	assert_bool(again.done).is_true()
	assert_int(again.step).is_equal(OnboardingModel.Step.DONE)


func test_class_change_finishes_step_5_and_lv10_hint() -> void:
	var g: OnboardingModel = _to_step(OnboardingModel.Step.MAP_OR_CLASS)
	var me: Dictionary = _fresh_me()
	_member(me, 0)["level"] = 10
	g.observe(_snap(me))
	assert_str(g.body()).contains("可以轉職了")
	g.action_confirmed("class", {"characterId": PanelFixture.C0, "classId": "blade_guard"})
	assert_bool(g.done).is_true()


func test_skip_step_passes_only_the_current_step() -> void:
	var g: OnboardingModel = _to_step(OnboardingModel.Step.EQUIP)
	g.skip_step()
	assert_int(g.step).is_equal(OnboardingModel.Step.ATTRIBUTES)
	assert_bool(g.done).is_false()
	g.skip_step()
	g.skip_step()
	assert_bool(g.done).is_true()
	assert_bool(g.skipped).is_false()


func test_skip_is_persisted_per_account_and_restart_reopens() -> void:
	var g: OnboardingModel = _model()
	g.acknowledge()
	g.skip()
	assert_bool(g.done).is_true()
	assert_bool(g.skipped).is_true()
	var same: OnboardingModel = OnboardingModel.new(PATH)
	same.load_account(ACC)
	assert_bool(same.active()).is_false()
	assert_bool(same.skipped).is_true()
	# another account on the same machine still gets the guide
	var other: OnboardingModel = OnboardingModel.new(PATH)
	other.load_account(OTHER)
	assert_bool(other.active()).is_true()
	assert_int(other.step).is_equal(OnboardingModel.Step.WELCOME)
	# the menu re-opens it from step 1
	same.restart()
	assert_bool(same.active()).is_true()
	assert_int(same.step).is_equal(OnboardingModel.Step.WELCOME)
	var reloaded: OnboardingModel = OnboardingModel.new(PATH)
	reloaded.load_account(ACC)
	assert_bool(reloaded.active()).is_true()


func test_progress_resumes_at_the_saved_step() -> void:
	var g: OnboardingModel = _to_step(OnboardingModel.Step.ATTRIBUTES)
	assert_int(g.step).is_equal(OnboardingModel.Step.ATTRIBUTES)
	var again: OnboardingModel = OnboardingModel.new(PATH)
	again.load_account(ACC)
	assert_int(again.step).is_equal(OnboardingModel.Step.ATTRIBUTES)
	again.action_confirmed("stats", {"action": "auto", "characterId": PanelFixture.C0})
	assert_int(again.step).is_equal(OnboardingModel.Step.MAP_OR_CLASS)


func test_no_account_means_inactive_and_no_file() -> void:
	var g: OnboardingModel = OnboardingModel.new(PATH)
	g.observe(_snap(_fresh_me()))
	g.action_confirmed("map", {"mapId": "wheatfield_2"})
	g.skip()
	assert_bool(g.active()).is_false()
	assert_bool(FileAccess.file_exists(PATH)).is_false()


func test_highlight_redraws_only_on_pulse_or_move() -> void:
	var h: OnboardingHighlight = auto_free(OnboardingHighlight.new())
	add_child(h)
	var c: Control = auto_free(Control.new())
	add_child(c)
	c.position = Vector2(10, 10)
	c.size = Vector2(40, 20)
	h.set_targets([c])
	assert_bool(h.visible).is_true()
	h.mark_drawn()
	# the pulse steps on the shared idle clock (3 Hz: ticks at 1000, 1333.3, 1666.7 ms)
	assert_bool(h.needs_redraw(1000)).is_true()
	assert_bool(h.needs_redraw(1100)).is_false()
	assert_bool(h.needs_redraw(1333)).is_false()
	assert_bool(h.needs_redraw(1334)).is_true()
	h.mark_drawn()
	c.position = Vector2(30, 10)
	assert_bool(h.needs_redraw(1340)).is_true()
	h.clear()
	assert_bool(h.visible).is_false()


# ------------------------------------------------------------------ step 3 deferral

func _class_gear_me() -> Dictionary:
	# a recruit party whose bag only has class gear (a shield and a quiver)
	var me: Dictionary = _fresh_me()
	me["bag"] = [
		PanelFixture.item("00000000-0000-4000-8000-00000000b001", "shield_1", "offhand", "magic", "inventory", null),
		PanelFixture.item("00000000-0000-4000-8000-00000000b002", "quiver_1", "offhand", "magic", "inventory", null),
	]
	return me


func test_class_gear_is_unusable_for_recruits_and_usable_after_class_change() -> void:
	var names: ClientData = ClientData.load_default()
	var shield: Dictionary = {"baseId": "shield_1", "slot": "offhand"}
	assert_bool(PanelModel.class_can_use(names, "recruit", shield)).is_false()
	assert_bool(PanelModel.class_can_use(names, "blade_guard", shield)).is_true()
	assert_bool(PanelModel.class_can_use(names, "recruit", {"baseId": "boots_1", "slot": "boots"})).is_true()
	assert_bool(PanelModel.class_can_use(names, "recruit", {"baseId": "sword_1", "slot": "weapon"})).is_true()
	var snap: Dictionary = OnboardingModel.snapshot_from_me(_class_gear_me(), names)
	assert_int(Js.i(Js.dict(snap, "gear"), "equippable")).is_equal(0)
	assert_bool(OnboardingModel.nothing_equippable(snap)).is_true()
	# without names the count is unknown: never a deferral
	assert_bool(OnboardingModel.nothing_equippable(OnboardingModel.snapshot_from_me(_class_gear_me()))).is_false()


func test_equip_step_defers_until_after_step_5_then_returns() -> void:
	var names: ClientData = ClientData.load_default()
	var g: OnboardingModel = _model()
	g.acknowledge()
	g.set_panel_open(true, true)
	assert_int(g.step).is_equal(OnboardingModel.Step.EQUIP)
	g.observe(OnboardingModel.snapshot_from_me(_class_gear_me(), names))
	assert_int(g.step).is_equal(OnboardingModel.Step.ATTRIBUTES)
	assert_bool(g.equip_deferred).is_true()
	assert_str(g.body()).contains("先略過")
	# the deferral is remembered
	var g2: OnboardingModel = OnboardingModel.new(PATH)
	g2.load_account(ACC)
	assert_bool(g2.equip_deferred).is_true()
	g.action_confirmed("stats", {"action": "auto"})
	assert_int(g.step).is_equal(OnboardingModel.Step.MAP_OR_CLASS)
	g.action_confirmed("class", {"classId": "blade_guard"})
	# back to step 3 (not done yet); an unusable bag now only shows the hint there
	assert_int(g.step).is_equal(OnboardingModel.Step.EQUIP)
	assert_bool(g.done).is_false()
	g.observe(OnboardingModel.snapshot_from_me(_class_gear_me(), names))
	assert_int(g.step).is_equal(OnboardingModel.Step.EQUIP)
	assert_str(g.body()).contains(OnboardingModel.DEFERRED_HINT)
	# equipping finishes the guide
	g.action_confirmed("equip", _equip_req(PanelFixture.BOOTS))
	assert_bool(g.done).is_true()


func test_equip_step_waits_while_some_gear_fits() -> void:
	var names: ClientData = ClientData.load_default()
	var g: OnboardingModel = _model()
	g.acknowledge()
	g.set_panel_open(true, true)
	var me: Dictionary = _class_gear_me()
	var bag: Array = me["bag"]
	bag.append(PanelFixture.item("00000000-0000-4000-8000-00000000b003", "boots_1", "boots", "magic", "inventory", null))
	g.observe(OnboardingModel.snapshot_from_me(me, names))
	assert_int(g.step).is_equal(OnboardingModel.Step.EQUIP)
	assert_bool(g.equip_deferred).is_false()
	# an empty bag waits too
	me["bag"] = []
	g.observe(OnboardingModel.snapshot_from_me(me, names))
	assert_int(g.step).is_equal(OnboardingModel.Step.EQUIP)
	# skipping step 3 normally still goes 3 -> 4 -> 5 -> done
	g.skip_step()
	g.skip_step()
	g.skip_step()
	assert_bool(g.done).is_true()
