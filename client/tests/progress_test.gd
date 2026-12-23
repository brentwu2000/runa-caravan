extends GdUnitTestSuite
## Playtest fixes (2026-12-23): ProgressModel (unspent badge, next goal, retreat notice,
## MVP outcome), MvpModel ranking of open windows, per-member journal level lines.

const PATH: String = "user://test_progress.cfg"

var names: ClientData


func before() -> void:
	names = ClientData.load_default()


func after_test() -> void:
	DirAccess.remove_absolute(ProjectSettings.globalize_path(PATH))


func _m(slot: int, cls: String, level: int, attr: int, skill: int) -> Dictionary:
	return {"id": "c%d" % slot, "slot": slot, "classId": cls, "level": level, "attributePoints": attr, "skillPoints": skill}


func _state(level: int, party: Array[Dictionary], unlocked: Array[String], map_id: String, auto: bool) -> Dictionary:
	return {"level": level, "gold": 0, "party": party, "unlockedMaps": unlocked, "mapId": map_id, "autoBuild": auto}


func test_badge_only_when_auto_is_off_and_points_are_left() -> void:
	var party: Array[Dictionary] = [_m(0, "blade_guard", 15, 40, 0), _m(1, "arcanist", 15, 0, 40)]
	var off: Dictionary = _state(15, party, ["wheatfield_1"], "wheatfield_1", false)
	assert_str(ProgressModel.badge_text(off)).is_equal("未配點")
	assert_bool(ProgressModel.attr_pending(off)).is_true()
	assert_bool(ProgressModel.skill_pending(off)).is_true()
	assert_str(ProgressModel.badge_tooltip(off, names)).contains("劍衛 Lv 15：屬性 40、技能 0")
	var on: Dictionary = _state(15, party, ["wheatfield_1"], "wheatfield_1", true)
	assert_str(ProgressModel.badge_text(on)).is_empty()
	var spent: Array[Dictionary] = [_m(0, "blade_guard", 15, 0, 0)]
	assert_str(ProgressModel.badge_text(_state(15, spent, [], "", false))).is_empty()


func test_next_goal_walks_points_class_maps_then_the_demo_mvp() -> void:
	var w: Array[String] = ["wheatfield_1"]
	# points first
	var s: Dictionary = _state(3, [_m(0, "recruit", 3, 2, 0)], w, "wheatfield_1", false)
	assert_str(ProgressModel.next_goal(s, names, [])).contains("分配隊員的屬性")
	# nothing to do on the first map: the next unlock
	s = _state(3, [_m(0, "recruit", 3, 0, 0)], w, "wheatfield_1", true)
	assert_str(ProgressModel.next_goal(s, names, [])).is_equal("下一個目標：旅團 Lv 5 解鎖「蒲公英丘」")
	# a newly unlocked map not visited yet
	s = _state(6, [_m(0, "recruit", 6, 0, 0)], ["wheatfield_1", "wheatfield_2"], "wheatfield_1", true)
	assert_str(ProgressModel.next_goal(s, names, [])).contains("前往新解鎖的「蒲公英丘」")
	# Lv 10 recruit: class change
	s = _state(10, [_m(0, "recruit", 10, 0, 0)], ["wheatfield_1", "wheatfield_2", "wheatfield_3"], "wheatfield_3", true)
	assert_str(ProgressModel.next_goal(s, names, [])).contains("轉職")
	# the cellar comes with its MVP in the unlock line
	s = _state(12, [_m(0, "blade_guard", 12, 0, 0)], ["wheatfield_1", "wheatfield_2", "wheatfield_3"], "wheatfield_3", true)
	assert_str(ProgressModel.next_goal(s, names, [])).is_equal("下一個目標：旅團 Lv 13 解鎖「廢棄磨坊地窖」（MVP「磨坊之主．大麻糬」出沒）")
	# cellar open: defeat the demo MVP, until it is recorded as defeated
	var cellar: Array[String] = ["wheatfield_1", "wheatfield_2", "wheatfield_3", "wheatfield_cellar"]
	s = _state(14, [_m(0, "blade_guard", 14, 0, 0)], cellar, "wheatfield_cellar", true)
	assert_str(ProgressModel.next_goal(s, names, [])).starts_with("下一個目標：擊敗 MVP「磨坊之主．大麻糬」")
	assert_str(ProgressModel.next_goal(s, names, ["great_mochi"])).contains("發光苔蘚林")
	assert_dict(ProgressModel.demo_mvp(names)).is_equal({"mapId": "wheatfield_cellar", "mvpId": "great_mochi"})


func test_retreat_text_once_per_change() -> void:
	var sm: Dictionary = {"fallback": true, "requestedMapId": "wheatfield_cellar", "mapId": "wheatfield_3"}
	assert_str(ProgressModel.retreat_text(sm, names)).is_equal("「廢棄磨坊地窖」打不過，旅團暫退「風車小徑」掛機（見面板「地圖」頁）")
	# the server's explicit retreat (only on the settlement that retreated), with its reason
	var ex: Dictionary = {"fallback": true, "memberLevels": [], "retreat": {"fromMapId": "wheatfield_cellar", "toMapId": "wheatfield_3", "reason": "burst_death"}}
	assert_str(ProgressModel.retreat_text(ex, names)).contains("（隊員在 2 秒內從滿血被打倒）")
	assert_str(ProgressModel.retreat_key(ex)).is_empty()
	# a newer server without retreat on this settlement: the repeating fallback is not news
	assert_str(ProgressModel.retreat_text({"fallback": true, "memberLevels": [], "requestedMapId": "wheatfield_cellar", "mapId": "wheatfield_3"}, names)).is_empty()
	assert_str(ProgressModel.retreat_key(sm)).is_equal("wheatfield_cellar>wheatfield_3")
	assert_str(ProgressModel.retreat_text({"fallback": false, "requestedMapId": "a", "mapId": "a"}, names)).is_empty()
	assert_str(ProgressModel.retreat_key({"fallback": false})).is_empty()


func test_merge_settle_keeps_auto_build_and_takes_the_new_state() -> void:
	var s: Dictionary = _state(3, [_m(0, "recruit", 3, 0, 0)], ["wheatfield_1"], "wheatfield_1", false)
	var out: Dictionary = ProgressModel.merge_settle(s, {"state": {"level": 5, "gold": 96, "party": [_m(0, "recruit", 5, 2, 0)], "unlockedMaps": ["wheatfield_1", "wheatfield_2"], "mapId": "wheatfield_1"}})
	assert_int(Js.i(out, "level")).is_equal(5)
	assert_int(Js.i(out, "gold")).is_equal(96)
	assert_bool(Js.b(out, "autoBuild")).is_false()
	assert_array(Js.strings(Js.arr(out, "unlockedMaps"))).contains(["wheatfield_2"])
	assert_str(ProgressModel.badge_text(out)).is_equal("未配點")


func test_attempt_outcome_failure_reason_and_demo_clear() -> void:
	var s: Dictionary = _state(15, [_m(0, "blade_guard", 15, 40, 0)], [], "", false)
	var lost: Dictionary = ProgressModel.attempt_outcome({"mvpId": "great_mochi", "killed": false, "wiped": false, "seconds": 180.0}, names, s, false)
	assert_bool(Js.b(lost, "ok")).is_false()
	assert_str(Js.s(lost, "text")).contains("180 秒內沒能擊倒（時間到）")
	assert_str(Js.s(lost, "text")).contains("先分配屬性")
	var wiped: Dictionary = ProgressModel.attempt_outcome({"mvpId": "great_mochi", "killed": false, "wiped": true, "seconds": 61.0}, names, _state(15, [], [], "", true), false)
	assert_str(Js.s(wiped, "text")).contains("隊伍全滅")
	var won: Dictionary = ProgressModel.attempt_outcome({"mvpId": "great_mochi", "killed": true, "seconds": 118.8}, names, s, true)
	assert_bool(Js.b(won, "ok")).is_true()
	assert_str(Js.s(won, "text")).is_equal("擊倒 MVP「磨坊之主．大麻糬」！（118.8 秒）　試玩目標完成，感謝遊玩！")


func test_defeated_record_round_trip() -> void:
	assert_array(ProgressModel.load_defeated("acc", PATH)).is_empty()
	ProgressModel.save_defeated("acc", ["great_mochi"], PATH)
	assert_array(ProgressModel.load_defeated("acc", PATH)).is_equal(["great_mochi"])
	assert_array(ProgressModel.load_defeated("other", PATH)).is_empty()


func test_mvp_strip_prefers_a_challengeable_event_and_hides_locked_maps() -> void:
	var m: MvpModel = MvpModel.new(names)
	m.load_current({"events": [
		{"eventId": "boss", "mvpId": "ancient_mossking", "mapId": "mossgrove_hollow", "closesAt": 500, "canChallenge": false, "myAttempt": null},
		{"eventId": "mochi", "mvpId": "great_mochi", "mapId": "wheatfield_cellar", "closesAt": 900, "canChallenge": true, "myAttempt": null},
	]})
	var unlocked: Array[String] = ["wheatfield_1", "wheatfield_cellar"]
	assert_str(Js.s(m.active(100, unlocked), "eventId")).is_equal("mochi")
	assert_str(Js.s(m.active(100), "eventId")).is_equal("mochi")
	var ranked: Array[Dictionary] = m.ranked_events(100, unlocked)
	assert_str(Js.s(ranked[1], "eventId")).is_equal("boss")
	assert_str(m.lock_reason(ranked[1], unlocked)).is_equal("地圖「樹洞迷宮」未解鎖，旅團 Lv 25 起")
	# only the locked one left: nothing on the strip
	m.events.erase("mochi")
	assert_bool(m.active(100, unlocked).is_empty()).is_true()
	# the client does not know the unlocks yet: shown (the server decides the button)
	assert_str(Js.s(m.active(100), "eventId")).is_equal("boss")


func test_journal_levels_per_member_and_merged_legendaries() -> void:
	var party: Array[Dictionary] = [_m(1, "arcanist", 29, 0, 0), _m(0, "blade_guard", 29, 0, 0), _m(2, "ranger", 29, 0, 0)]
	var summary: Dictionary = {
		"dtSec": 28800.0, "kills": 100, "xp": 4917252, "xpByMember": [1, 2, 3], "gold": 288699,
		"levelUps": 39, "levelsGained": [13, 13, 13], "legendaries": ["frost_bloom", "frost_bloom"],
		"items": {"legendary": {"dropped": 2, "kept": 2, "salvaged": 0, "sold": 0}},
	}
	var lines: Array[String] = JournalFormat.lines(summary, null, party)
	assert_str(lines[1]).contains("經驗 +4917252（全隊合計）")
	assert_str(lines[2]).is_equal("3 位隊員各升 13 級（Lv 16 → 29）")
	assert_str(lines[3]).is_equal("★ 傳說：frost_bloom ×2")
	assert_int(lines.size()).is_equal(4)
	summary["levelsGained"] = [13, 0, 12]
	party[2]["level"] = 28
	assert_str(JournalFormat.level_line(summary, names, party)).is_equal("升級：劍衛 +13（Lv 16 → 29）、遊獵者 +12（Lv 16 → 28）")
	assert_str(JournalFormat.level_line(summary)).is_equal("升級：隊員 1 +13、隊員 3 +12")
	assert_str(JournalFormat.level_line({"levelUps": 2})).is_equal("升級 2 次")
	var ml: Dictionary = {"memberLevels": [{"from": 16, "to": 29}, {"from": 16, "to": 29}, {"from": 16, "to": 29}]}
	assert_str(JournalFormat.level_line(ml)).is_equal("3 位隊員各升 13 級（Lv 16 → 29）")
	ml["memberLevels"] = [{"from": 16, "to": 29}, {"from": 16, "to": 16}, {"from": 15, "to": 28}]
	assert_str(JournalFormat.level_line(ml, names, party)).is_equal("升級：劍衛 +13（Lv 16 → 29）、遊獵者 +13（Lv 15 → 28）")
