extends Node
## Autoload `Sfx`: short tones synthesized in code (CLAUDE.md 2: no downloaded sounds).
## `Sfx.play("refine_success")`; unknown names, `enabled = false` or a missing audio
## device make it a no-op. Presentation only — never tied to a game result it decides.

## name -> [[frequency Hz, duration s], ...] played in sequence.
const TONES: Dictionary = {
	"refine_success": [[523.25, 0.07], [659.25, 0.07], [783.99, 0.07], [1046.5, 0.16]],
	"refine_fail": [[311.13, 0.12], [233.08, 0.22]],
	"identify": [[880.0, 0.05], [1174.66, 0.1]],
	"click": [[1200.0, 0.025]],
	"error": [[196.0, 0.15]],
}
const MIX_RATE: int = 22050
const VOLUME: float = 0.18

var enabled: bool = true
## Names played so far (tests and the acceptance run read it).
var played: Array[String] = []

var _streams: Dictionary = {}
var _player: AudioStreamPlayer


func _ready() -> void:
	_player = AudioStreamPlayer.new()
	_player.volume_db = -6.0
	add_child(_player)


func play(sound: String) -> void:
	played.append(sound)
	if not enabled or not TONES.has(sound) or _player == null:
		return
	if not _streams.has(sound):
		var notes: Array = TONES[sound]
		_streams[sound] = _synth(notes)
	var s: AudioStreamWAV = _streams[sound]
	_player.stream = s
	_player.play()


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
