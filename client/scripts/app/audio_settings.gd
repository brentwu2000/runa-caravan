class_name AudioSettings
extends RefCounted
## Local audio preferences (M14), kept in user://audio.cfg: volume 0..1 and a mute flag
## for the Master / SFX / BGM buses, plus the two music switches. A taskbar game should
## be quiet by default: idle music is OFF, the short MVP fight track is ON, and every
## level starts well below full scale.

const DEFAULT_PATH: String = "user://audio.cfg"
const BUSES: Array[String] = ["Master", "SFX", "BGM"]
const DEFAULT_VOLUME: Dictionary = {"Master": 0.8, "SFX": 0.6, "BGM": 0.35}

var volume: Dictionary = DEFAULT_VOLUME.duplicate()
var muted: Dictionary = {"Master": false, "SFX": false, "BGM": false}
## Calm loop while the strip idles.
var idle_music: bool = false
## Fight loop during an MVP / guild boss playback.
var fight_music: bool = true
var path: String = DEFAULT_PATH


static func load_from(p: String = DEFAULT_PATH) -> AudioSettings:
	var s: AudioSettings = AudioSettings.new()
	s.path = p
	var cfg: ConfigFile = ConfigFile.new()
	if cfg.load(p) != OK:
		return s
	for bus: String in BUSES:
		var v: Variant = cfg.get_value("volume", bus, s.volume[bus])
		if v is float or v is int:
			var f: float = v
			s.volume[bus] = clampf(f, 0.0, 1.0)
		s.muted[bus] = cfg.get_value("mute", bus, false) == true
	s.idle_music = cfg.get_value("music", "idle", s.idle_music) == true
	s.fight_music = cfg.get_value("music", "fight", s.fight_music) == true
	return s


func save() -> Error:
	var cfg: ConfigFile = ConfigFile.new()
	for bus: String in BUSES:
		cfg.set_value("volume", bus, get_volume(bus))
		cfg.set_value("mute", bus, is_muted(bus))
	cfg.set_value("music", "idle", idle_music)
	cfg.set_value("music", "fight", fight_music)
	return cfg.save(path)


func set_volume(bus: String, v: float) -> void:
	if BUSES.has(bus):
		volume[bus] = clampf(v, 0.0, 1.0)


func set_muted(bus: String, on: bool) -> void:
	if BUSES.has(bus):
		muted[bus] = on


func get_volume(bus: String) -> float:
	var v: float = volume.get(bus, 0.0)
	return v


func is_muted(bus: String) -> bool:
	return muted.get(bus, false) == true


## Bus gain in dB (silent at 0).
func volume_db(bus: String) -> float:
	var v: float = get_volume(bus)
	return -80.0 if v <= 0.001 else linear_to_db(v)
