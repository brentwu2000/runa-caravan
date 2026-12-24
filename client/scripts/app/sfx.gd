extends Node
## Autoload `Sfx`: sound effects and background music (M14). Presentation only: a sound
## never decides or reveals a game result before the server's answer / the playback does.
##
## Effects: `Sfx.play("refine_success")`. Each name maps to CC0 files under
## res://assets/audio/ (credits in client/assets/audio/CREDITS.md); a name whose files are
## missing falls back to a short tone synthesized in code (TONES). Frequent strip sounds
## are rate limited (SfxThrottle) and skipped while the strip is in the background.
##
## Music: two players on the BGM bus crossfade between "idle" (off by default: a taskbar
## game) and "fight" (an MVP / guild boss playback, `fight_for(ms)`). Both pause while the
## strip runs in the background (hidden, covered, paused: FpsGovernor's 5 FPS state).
##
## Buses Master / SFX / BGM are created here; levels and mutes come from AudioSettings
## (user://audio.cfg). No per-frame work: everything runs on calls, timers and fade tweens.

## name -> res:// files (several = rotated in turn, no randomness).
const FILES: Dictionary = {
	"click": ["res://assets/audio/kenney_interface/click.ogg"],
	"error": ["res://assets/audio/kenney_interface/error.ogg"],
	"drop": ["res://assets/audio/kenney_interface/drop.ogg"],
	"ui_open": ["res://assets/audio/kenney_interface/ui_open.ogg"],
	"notify": ["res://assets/audio/kenney_interface/notify.ogg"],
	"identify": ["res://assets/audio/ninja_adventure/sfx/identify.wav"],
	"refine_success": ["res://assets/audio/ninja_adventure/sfx/refine_success.wav"],
	"refine_fail": ["res://assets/audio/ninja_adventure/sfx/refine_fail.wav"],
	"hit": [
		"res://assets/audio/ninja_adventure/sfx/hit_1.wav",
		"res://assets/audio/ninja_adventure/sfx/hit_2.wav",
		"res://assets/audio/ninja_adventure/sfx/hit_3.wav",
	],
	"crit": ["res://assets/audio/ninja_adventure/sfx/crit.wav"],
	"kill": ["res://assets/audio/ninja_adventure/sfx/kill.wav"],
	"coin": ["res://assets/audio/ninja_adventure/sfx/coin.wav"],
	"card_drop": ["res://assets/audio/ninja_adventure/sfx/card_drop.wav"],
	"level_up": ["res://assets/audio/ninja_adventure/sfx/level_up.wav"],
	"mvp_spawn": ["res://assets/audio/ninja_adventure/sfx/mvp_spawn.wav"],
	"mvp_win": ["res://assets/audio/ninja_adventure/sfx/mvp_win.wav"],
	"mvp_lose": ["res://assets/audio/ninja_adventure/sfx/mvp_lose.wav"],
}
const MUSIC: Dictionary = {
	"idle": "res://assets/audio/ninja_adventure/music/bgm_idle.ogg",
	"fight": "res://assets/audio/ninja_adventure/music/bgm_fight.ogg",
}
## Per-sound trim (dB) on top of the SFX bus: the frequent strip sounds stay soft.
const GAIN_DB: Dictionary = {
	"hit": -14.0, "crit": -10.0, "kill": -11.0, "coin": -10.0, "drop": -8.0,
	"click": -8.0, "notify": -8.0, "ui_open": -6.0,
}
const DEFAULT_GAIN_DB: float = -4.0
## Strip sounds that are skipped while the strip is in the background.
const AMBIENT: Array[String] = ["hit", "crit", "kill", "coin", "drop"]
## Boss playback jingles: the playback runs on the strip, so they are skipped in the
## background too (a hidden / covered strip makes no fight sounds).
const PLAYBACK: Array[String] = ["mvp_spawn", "mvp_win", "mvp_lose"]
const MUSIC_GAIN_DB: float = -6.0
const SILENT_DB: float = -60.0
const FADE_S: float = 1.2
const POOL: int = 4
const PLAYED_CAP: int = 512
const PLAYED_KEEP: int = 256

## Fallback tones: name -> [[frequency Hz, duration s], ...] played in sequence.
const TONES: Dictionary = {
	"refine_success": [[523.25, 0.07], [659.25, 0.07], [783.99, 0.07], [1046.5, 0.16]],
	"refine_fail": [[311.13, 0.12], [233.08, 0.22]],
	"identify": [[880.0, 0.05], [1174.66, 0.1]],
	"click": [[1200.0, 0.025]],
	"error": [[196.0, 0.15]],
	"hit": [[220.0, 0.03]],
	"crit": [[330.0, 0.03], [440.0, 0.05]],
	"kill": [[392.0, 0.04], [261.63, 0.06]],
	"coin": [[987.77, 0.04], [1318.51, 0.08]],
	"drop": [[659.25, 0.05], [880.0, 0.07]],
	"card_drop": [[783.99, 0.08], [987.77, 0.08], [1567.98, 0.2]],
	"level_up": [[523.25, 0.06], [783.99, 0.06], [1046.5, 0.18]],
	"mvp_spawn": [[440.0, 0.1], [440.0, 0.1], [587.33, 0.2]],
	"mvp_win": [[523.25, 0.1], [659.25, 0.1], [783.99, 0.1], [1046.5, 0.3]],
	"mvp_lose": [[392.0, 0.15], [311.13, 0.15], [246.94, 0.3]],
	"ui_open": [[659.25, 0.03], [987.77, 0.04]],
	"notify": [[880.0, 0.05], [1318.51, 0.07]],
}
const MIX_RATE: int = 22050
const VOLUME: float = 0.18

var enabled: bool = true
## Names that passed the background / rate checks, newest last (tests and acceptance runs
## read it; trimmed past PLAYED_CAP).
var played: Array[String] = []
## The strip is hidden / covered / paused (FpsGovernor's 5 FPS state).
var background: bool = false
var settings: AudioSettings
var throttle: SfxThrottle = SfxThrottle.new()
## Effect files in use (tests swap it to check the fallback).
var files: Dictionary = FILES.duplicate(true)

## name -> Array of AudioStream; name -> "file" | "tone".
var _streams: Dictionary = {}
var _source: Dictionary = {}
var _rot: Dictionary = {}
var _players: Array[AudioStreamPlayer] = []
var _next: int = 0
var _music: Array[AudioStreamPlayer] = []
var _music_cur: int = 0
var _track: String = ""
var _fight_until_ms: int = 0
var _fade: Tween = null


func _ready() -> void:
	ensure_buses()
	for i: int in POOL:
		var p: AudioStreamPlayer = AudioStreamPlayer.new()
		p.bus = "SFX"
		add_child(p)
		_players.append(p)
	for i: int in 2:
		var m: AudioStreamPlayer = AudioStreamPlayer.new()
		m.bus = "BGM"
		m.volume_db = SILENT_DB
		add_child(m)
		_music.append(m)
	apply_settings(AudioSettings.load_from())


static func ensure_buses() -> void:
	for bus: String in ["SFX", "BGM"]:
		if AudioServer.get_bus_index(bus) >= 0:
			continue
		AudioServer.add_bus()
		var i: int = AudioServer.bus_count - 1
		AudioServer.set_bus_name(i, bus)
		AudioServer.set_bus_send(i, "Master")


## Applies bus levels / mutes and the music switches (does not save).
func apply_settings(s: AudioSettings) -> void:
	settings = s
	for bus: String in AudioSettings.BUSES:
		var i: int = AudioServer.get_bus_index(bus)
		if i < 0:
			continue
		AudioServer.set_bus_volume_db(i, s.volume_db(bus))
		AudioServer.set_bus_mute(i, s.is_muted(bus))
	_refresh_music()


## Plays an effect; false when it was skipped (background, rate limit, disabled, unknown).
func play(sound: String) -> bool:
	if background and (AMBIENT.has(sound) or PLAYBACK.has(sound)):
		return false
	if not throttle.allow(sound, Time.get_ticks_msec()):
		return false
	played.append(sound)
	if played.size() > PLAYED_CAP:
		played = played.slice(played.size() - PLAYED_KEEP)
	if not enabled or _players.is_empty():
		return false
	var stream: AudioStream = _next_stream(sound)
	if stream == null:
		return false
	var p: AudioStreamPlayer = _free_player()
	if p == null:
		if AMBIENT.has(sound):
			return false  # never cut a jingle for a hit
		p = _players[_next]
		_next = (_next + 1) % _players.size()
	p.stream = stream
	var gain: float = GAIN_DB.get(sound, DEFAULT_GAIN_DB)
	p.volume_db = gain
	p.play()
	return true


## "file", "tone" or "" (unknown name): where `sound` comes from.
func source_of(sound: String) -> String:
	_load(sound)
	return str(_source.get(sound, ""))


func set_files(f: Dictionary) -> void:
	files = f
	_streams.clear()
	_source.clear()


func _free_player() -> AudioStreamPlayer:
	for p: AudioStreamPlayer in _players:
		if not p.playing:
			return p
	return null


func _next_stream(sound: String) -> AudioStream:
	_load(sound)
	var list: Array = _streams.get(sound, [])
	if list.is_empty():
		return null
	var k: int = _rot.get(sound, 0)
	_rot[sound] = (k + 1) % list.size()
	return list[k % list.size()]


func _load(sound: String) -> void:
	if _streams.has(sound):
		return
	var list: Array = []
	for path: String in files.get(sound, []):
		if ResourceLoader.exists(path):
			var s: AudioStream = load(path) as AudioStream
			if s != null:
				list.append(s)
	if not list.is_empty():
		_source[sound] = "file"
	elif TONES.has(sound):
		var notes: Array = TONES[sound]
		list.append(_synth(notes))
		_source[sound] = "tone"
	_streams[sound] = list


# ------------------------------------------------------------------ music

## Strip in the background (5 FPS): music pauses, ambient effects are skipped.
func set_background(on: bool) -> void:
	if on == background:
		return
	background = on
	_refresh_music()


## An MVP / guild boss playback of `ms`: the fight track until it ends (a later playback
## only extends it), then back to idle (or silence).
func fight_for(ms: int) -> void:
	_fight_until_ms = maxi(_fight_until_ms, Time.get_ticks_msec() + ms)
	_refresh_music()
	if is_inside_tree():
		get_tree().create_timer(ms / 1000.0 + 0.05).timeout.connect(_refresh_music)


## The track that should play now: "fight", "idle" or "".
func wanted_track() -> String:
	if settings == null:
		return ""
	if settings.fight_music and Time.get_ticks_msec() < _fight_until_ms:
		return "fight"
	return "idle" if settings.idle_music else ""


func current_track() -> String:
	return _track


func music_paused() -> bool:
	return background


## The current music player is running (also true while paused in the background).
func music_playing() -> bool:
	if _track.is_empty() or _music.is_empty():
		return false
	var m: AudioStreamPlayer = _music[_music_cur]
	return m.playing or m.stream_paused


func _refresh_music() -> void:
	if _music.is_empty():
		return
	var want: String = wanted_track()
	if want != _track:
		_track = want
		_crossfade(want)
	for m: AudioStreamPlayer in _music:
		m.stream_paused = background


func _crossfade(want: String) -> void:
	if _fade != null and _fade.is_valid():
		_fade.kill()
	_fade = create_tween().set_parallel(true)
	var nxt: AudioStreamPlayer = null
	if not want.is_empty():
		var stream: AudioStream = _music_stream(want)
		if stream != null:
			_music_cur = 1 - _music_cur
			nxt = _music[_music_cur]
			nxt.stop()
			nxt.stream = stream
			nxt.volume_db = SILENT_DB
			nxt.play()
			_fade.tween_property(nxt, "volume_db", MUSIC_GAIN_DB, FADE_S)
	var fading: Array[AudioStreamPlayer] = []
	for m: AudioStreamPlayer in _music:
		if m != nxt and (m.playing or m.stream_paused):
			fading.append(m)
			_fade.tween_property(m, "volume_db", SILENT_DB, FADE_S)
	if fading.is_empty() and nxt == null:
		_fade.kill()
		return
	_fade.chain().tween_callback(func() -> void:
		for m: AudioStreamPlayer in fading:
			m.stop()
			m.stream = null)


func _music_stream(track: String) -> AudioStream:
	var path: String = str(MUSIC.get(track, ""))
	if path.is_empty() or not ResourceLoader.exists(path):
		return null
	var s: AudioStream = load(path) as AudioStream
	var ogg: AudioStreamOggVorbis = s as AudioStreamOggVorbis
	if ogg != null:
		ogg.loop = true  # also set in the .import file
	return s


## Square-ish tones with a short attack / release so they read as 8-bit blips.
static func _synth(notes: Array) -> AudioStreamWAV:
	var data: PackedByteArray = PackedByteArray()
	for n: Array in notes:
		var freq: float = n[0]
		var dur: float = n[1]
		var count: int = roundi(dur * MIX_RATE)
		for i: int in count:
			var t: float = float(i) / MIX_RATE
			var env: float = minf(1.0, minf(t / 0.005, (dur - t) / 0.02))
			var wave: float = 1.0 if fmod(t * freq, 1.0) < 0.5 else -1.0
			var v: int = clampi(roundi(wave * env * VOLUME * 32767.0), -32768, 32767)
			data.append(v & 0xff)
			data.append((v >> 8) & 0xff)
	var w: AudioStreamWAV = AudioStreamWAV.new()
	w.format = AudioStreamWAV.FORMAT_16_BITS
	w.mix_rate = MIX_RATE
	w.stereo = false
	w.data = data
	return w
