class_name SfxThrottle
extends RefCounted
## Rate limit for frequent strip sounds (M14): a settle script can hold dozens of kills and
## boss hits a second; at most LIMITS[name] = [count, window ms] of one name play, the rest
## are skipped (presentation only). Names without a limit always pass.

const LIMITS: Dictionary = {
	"hit": [3, 1000],
	"crit": [2, 1000],
	"kill": [2, 1000],
	"coin": [1, 1500],
	"drop": [2, 1000],
	"notify": [1, 1500],
	"click": [8, 1000],
}

## name -> Array[int] of recent play times (ms), oldest first.
var _recent: Dictionary = {}


func allow(sound: String, now_ms: int) -> bool:
	if not LIMITS.has(sound):
		return true
	var lim: Array = LIMITS[sound]
	var count: int = lim[0]
	var window: int = lim[1]
	var times: Array = _recent.get(sound, [])
	while not times.is_empty():
		var t0: int = times[0]
		if now_ms - t0 < window:
			break
		times.pop_front()
	if times.size() >= count:
		_recent[sound] = times
		return false
	times.append(now_ms)
	_recent[sound] = times
	return true
