class_name StageCueQueue
extends ScriptQueue
## The strip's ScriptQueue with sound cues (M14): every event the Stage plays on time also
## names a sound for `on_cue`. Events popped late (the stage was held while the panel was
## open; set_held drops them) stay silent. Cues follow the playback, which follows the
## server's script, so a sound never runs ahead of what the strip shows.

## An event popped more than this after its time is a dropped one, not a played one.
const LATE_MS: int = 400
## Rarities whose drop beam gets a sound (common items stay quiet: there are many).
const LOUD_DROPS: Array[String] = ["magic", "rare", "epic", "legendary", "mythic", "ancient"]

## Called with a sound name (Sfx.play).
var on_cue: Callable = Callable()


func pop_due(now_ms: int) -> Array[Dictionary]:
	var due: Array[Dictionary] = super(now_ms)
	if not on_cue.is_valid():
		return due
	for ev: Dictionary in due:
		if now_ms - Js.i(ev, "at") > LATE_MS:
			continue
		var s: String = sound_for(ev)
		if not s.is_empty():
			on_cue.call(s)
	return due


## Script event -> sound name ("" = none).
static func sound_for(ev: Dictionary) -> String:
	match Js.s(ev, "kind"):
		"kill":
			return "kill"
		"bossHp":
			return "hit"
		"reaction":
			return "crit"
		"drop":
			return "drop" if LOUD_DROPS.has(Js.s(ev, "rarity", "common")) else ""
		"card":
			return "card_drop"
		"levelUp":
			return "level_up"
	return ""
