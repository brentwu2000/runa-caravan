class_name ScriptQueue
extends RefCounted
## Schedules settle event scripts (GDD 11.3) on a local millisecond clock. A script that
## arrives while the previous one is still playing starts where the previous one ends,
## so playback continues without a gap or a cut. If the backlog grows past MAX_BACKLOG_MS
## (e.g. after a stall), the unplayed events are dropped and the new script starts now.

const MAX_BACKLOG_MS: int = 45000

## Pending events, each a copy of the script event plus "at" (absolute ms).
var _pending: Array[Dictionary] = []
var _end_ms: int = 0


## Queues `script` (events with tMs). `duration_ms` is the script's window length; the
## next script starts after max(duration, last event). Returns the start time.
func enqueue(script: Array, duration_ms: int, now_ms: int) -> int:
	var start: int = maxi(now_ms, _end_ms)
	if start - now_ms > MAX_BACKLOG_MS:
		_pending.clear()
		start = now_ms
	var events: Array[Dictionary] = Js.dicts(script)
	events.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return Js.i(a, "tMs") < Js.i(b, "tMs"))
	var last: int = 0
	for e: Dictionary in events:
		var ev: Dictionary = e.duplicate()
		var t: int = maxi(0, Js.i(e, "tMs"))
		ev["at"] = start + t
		last = maxi(last, t)
		_pending.append(ev)
	_end_ms = start + maxi(duration_ms, last + 1 if not events.is_empty() else 0)
	return start


## Removes and returns the events due at `now_ms`, in time order.
func pop_due(now_ms: int) -> Array[Dictionary]:
	var due: Array[Dictionary] = []
	while not _pending.is_empty() and Js.i(_pending[0], "at") <= now_ms:
		due.append(_pending.pop_front())
	return due


func pending_count() -> int:
	return _pending.size()


## When the queued scripts finish playing.
func end_ms() -> int:
	return _end_ms


func is_idle(now_ms: int) -> bool:
	return _pending.is_empty() and now_ms >= _end_ms


func clear() -> void:
	_pending.clear()
	_end_ms = 0
