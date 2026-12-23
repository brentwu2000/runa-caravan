extends GdUnitTestSuite
## Stage hold (panel open) vs MVP playback: a fight started while held keeps its script
## (the spawn at tMs 0 is not dropped when the hold is released).

var stage: Stage


func before_test() -> void:
	stage = auto_free(Stage.new())
	stage.setup(ArtLibrary.load_default(), ClientData.load_default())
	add_child(stage)
	stage.configure(Rect2(0, 0, 800, 96), 2.0)


func _attempt() -> Dictionary:
	return {"mvpId": "great_mochi", "script": [{"tMs": 0, "kind": "spawn", "monsterId": "great_mochi"}, {"tMs": 5000, "kind": "bossHp", "hpPct": 0.5}]}


func test_mvp_started_while_held_keeps_its_script() -> void:
	stage.set_held(true)
	assert_int(stage.process_mode).is_equal(Node.PROCESS_MODE_DISABLED)
	stage.play_mvp(_attempt(), "MVP", "結果")
	assert_int(stage.process_mode).is_equal(Node.PROCESS_MODE_INHERIT)
	var queued: int = stage.queue.pending_count()
	assert_int(queued).is_equal(3)
	# the main loop's next set_held(false) must not drop the due spawn
	stage.set_held(false)
	assert_int(stage.queue.pending_count()).is_equal(queued)
	# and the panel cannot hold the strip during the fight
	stage.set_held(true)
	assert_int(stage.process_mode).is_equal(Node.PROCESS_MODE_INHERIT)
	assert_bool(stage.is_playing_mvp()).is_true()


func test_release_without_mvp_drops_stale_events() -> void:
	stage.set_held(true)
	stage.queue.enqueue([{"tMs": 0, "kind": "kill", "monsterId": "x"}], 1000, Time.get_ticks_msec() - 5000)
	stage.set_held(false)
	assert_int(stage.queue.pending_count()).is_equal(0)
