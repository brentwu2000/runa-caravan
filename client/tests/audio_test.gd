extends GdUnitTestSuite
## M14 audio: rate limits, settings persistence, file / tone fallback, stage cues, the
## background state and the music track choice.

const CFG: String = "user://audio-test.cfg"


func after_test() -> void:
	DirAccess.remove_absolute(ProjectSettings.globalize_path(CFG))
	Sfx.set_files(Sfx.FILES.duplicate(true))
	Sfx.set_background(false)
	Sfx.throttle = SfxThrottle.new()


func test_throttle_caps_frequent_sounds_per_window() -> void:
	var t: SfxThrottle = SfxThrottle.new()
	var passed: int = 0
	for i: int in 20:
		if t.allow("hit", 1000 + i * 10):
			passed += 1
	assert_int(passed).is_equal(3)
	# the window slides: a second later hits play again
	assert_bool(t.allow("hit", 2100)).is_true()
	# names without a limit always pass
	for i: int in 10:
		assert_bool(t.allow("refine_success", 1000)).is_true()
	assert_bool(t.allow("coin", 0)).is_true()
	assert_bool(t.allow("coin", 1000)).is_false()
	assert_bool(t.allow("coin", 1600)).is_true()


func test_settings_defaults_are_quiet_and_persist() -> void:
	var s: AudioSettings = AudioSettings.load_from(CFG)
	assert_bool(s.idle_music).is_false()
	assert_bool(s.fight_music).is_true()
	assert_float(s.get_volume("BGM")).is_less(0.5)
	s.set_volume("SFX", 0.25)
	s.set_volume("Master", 3.0)  # clamped
	s.set_muted("BGM", true)
	s.idle_music = true
	assert_int(s.save()).is_equal(OK)
	var r: AudioSettings = AudioSettings.load_from(CFG)
	assert_float(r.get_volume("SFX")).is_equal_approx(0.25, 0.001)
	assert_float(r.get_volume("Master")).is_equal(1.0)
	assert_bool(r.is_muted("BGM")).is_true()
	assert_bool(r.is_muted("SFX")).is_false()
	assert_bool(r.idle_music).is_true()
	assert_float(r.volume_db("SFX")).is_less(0.0)
	r.set_volume("SFX", 0.0)
	assert_float(r.volume_db("SFX")).is_equal(-80.0)


func test_buses_exist_and_settings_apply_to_them() -> void:
	assert_int(AudioServer.get_bus_index("SFX")).is_greater(0)
	assert_int(AudioServer.get_bus_index("BGM")).is_greater(0)
	var old: AudioSettings = Sfx.settings
	var s: AudioSettings = AudioSettings.load_from(CFG)
	s.set_muted("SFX", true)
	s.set_volume("BGM", 0.5)
	Sfx.apply_settings(s)
	assert_bool(AudioServer.is_bus_mute(AudioServer.get_bus_index("SFX"))).is_true()
	assert_float(AudioServer.get_bus_volume_db(AudioServer.get_bus_index("BGM"))).is_equal_approx(linear_to_db(0.5), 0.01)
	Sfx.apply_settings(old)


func test_files_are_used_and_missing_files_fall_back_to_tones() -> void:
	for sound: String in Sfx.FILES.keys():
		assert_str(Sfx.source_of(sound)).override_failure_message("no file for " + sound).is_equal("file")
	var f: Dictionary = Sfx.FILES.duplicate(true)
	f["hit"] = ["res://assets/audio/missing/nothing.wav"]
	Sfx.set_files(f)
	assert_str(Sfx.source_of("hit")).is_equal("tone")
	assert_str(Sfx.source_of("no_such_sound")).is_equal("")
	assert_bool(Sfx.play("level_up")).is_true()


func test_background_skips_ambient_sounds_but_not_events() -> void:
	Sfx.set_background(true)
	assert_bool(Sfx.play("hit")).is_false()
	assert_bool(Sfx.play("coin")).is_false()
	assert_bool(Sfx.play("card_drop")).is_true()
	assert_bool(Sfx.play("mvp_spawn")).is_false()
	assert_bool(Sfx.play("mvp_win")).is_false()
	assert_bool(Sfx.music_paused()).is_true()
	Sfx.set_background(false)
	assert_bool(Sfx.play("hit")).is_true()


func test_played_log_is_capped() -> void:
	for i: int in Sfx.PLAYED_CAP + 10:
		Sfx.play("refine_fail")
	assert_int(Sfx.played.size()).is_less_equal(Sfx.PLAYED_CAP)
	assert_str(Sfx.played.back()).is_equal("refine_fail")


func test_stage_cues_map_events_and_skip_late_ones() -> void:
	assert_str(StageCueQueue.sound_for({"kind": "kill"})).is_equal("kill")
	assert_str(StageCueQueue.sound_for({"kind": "bossHp"})).is_equal("hit")
	assert_str(StageCueQueue.sound_for({"kind": "card"})).is_equal("card_drop")
	assert_str(StageCueQueue.sound_for({"kind": "levelUp"})).is_equal("level_up")
	assert_str(StageCueQueue.sound_for({"kind": "drop", "rarity": "common"})).is_equal("")
	assert_str(StageCueQueue.sound_for({"kind": "drop", "rarity": "epic"})).is_equal("drop")
	assert_str(StageCueQueue.sound_for({"kind": "spawn"})).is_equal("")
	var q: StageCueQueue = StageCueQueue.new()
	var got: Array[String] = []
	q.on_cue = func(s: String) -> void: got.append(s)
	q.enqueue([{"tMs": 0, "kind": "kill"}, {"tMs": 100, "kind": "card"}, {"tMs": 5000, "kind": "levelUp"}], 6000, 1000)
	q.pop_due(1050)  # the kill on time
	q.pop_due(3000)  # the card popped 1.9 s late (stage held): silent
	q.pop_due(6000)  # level-up on time
	assert_array(got).is_equal(["kill", "level_up"])


func test_music_follows_settings_and_fight_window() -> void:
	var old: AudioSettings = Sfx.settings
	var s: AudioSettings = AudioSettings.load_from(CFG)
	Sfx.apply_settings(s)
	assert_str(Sfx.wanted_track()).is_equal("")
	s.idle_music = true
	Sfx.apply_settings(s)
	assert_str(Sfx.current_track()).is_equal("idle")
	assert_bool(Sfx.music_playing()).is_true()
	Sfx.fight_for(60000)
	assert_str(Sfx.current_track()).is_equal("fight")
	s.fight_music = false
	Sfx.apply_settings(s)
	assert_str(Sfx.current_track()).is_equal("idle")
	Sfx._fight_until_ms = 0
	Sfx.apply_settings(old)
	assert_str(Sfx.current_track()).is_equal("")


func test_music_streams_loop() -> void:
	for track: String in Sfx.MUSIC.keys():
		var st: AudioStreamOggVorbis = load(str(Sfx.MUSIC[track])) as AudioStreamOggVorbis
		assert_object(st).is_not_null()
		assert_bool(st.loop).override_failure_message(track + " does not loop").is_true()


func test_audio_window_saves_changes() -> void:
	var s: AudioSettings = AudioSettings.load_from(CFG)
	var applied: Array[AudioSettings] = []
	var w: AudioSettingsWindow = AudioSettingsWindow.new()
	w.setup(s, 1.0, func(x: AudioSettings) -> void: applied.append(x))
	add_child(w)
	var before: float = AudioSettings.load_from(CFG).get_volume("SFX")
	var sl: HSlider = w.sliders["SFX"]
	sl.value = 40
	sl.value = 45
	# slider steps apply at once but are not written on every step
	assert_int(applied.size()).is_equal(2)
	assert_bool(w.dirty).is_true()
	assert_float(AudioSettings.load_from(CFG).get_volume("SFX")).is_equal_approx(before, 0.001)
	sl.drag_ended.emit(true)
	assert_bool(w.dirty).is_false()
	assert_float(AudioSettings.load_from(CFG).get_volume("SFX")).is_equal_approx(0.45, 0.001)
	var idle: CheckBox = w.idle_box
	idle.button_pressed = true
	assert_int(applied.size()).is_equal(3)
	var r: AudioSettings = AudioSettings.load_from(CFG)
	assert_bool(r.idle_music).is_true()
	# a pending step is saved when the window goes away
	sl.value = 60
	w.free()
	assert_float(AudioSettings.load_from(CFG).get_volume("SFX")).is_equal_approx(0.6, 0.001)
