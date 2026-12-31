class_name ScriptQueue
extends RefCounted
## Schedules settle event scripts (GDD 11.3) on a local millisecond clock. A script that
## arrives while the previous one is still playing starts where the previous one ends,
## so playback continues without a gap or a cut. If the backlog grows past MAX_BACKLOG_MS
## (e.g. after a stall), the unplayed events are dropped and the new script starts now.

const MAX_BACKLOG_MS: int = 45000
## "Nothing pending" for next_at / next_unplanned_at.
const NEVER_MS: int = 0x7fffffffffffffff

## Pending events, each a copy of the script event plus "at" (absolute ms).
var _pending: Array[Dictionary] = []
var _end_ms: int = 0
## Bumped whenever events are added or dropped (enqueue / clear): lets a reader cache.
var revision: int = 0
## Bumped when unplayed events are dropped (a backlog past MAX_BACKLOG_MS, clear()).
var drops: int = 0


## Queues `script` (events with tMs). `duration_ms` is the script's window length; the
## next script starts after max(duration, last event). Returns the start time.
func enqueue(script: Array, duration_ms: int, now_ms: int) -> int:
	var start: int = maxi(now_ms, _end_ms)
	if start - now_ms > MAX_BACKLOG_MS:
		_pending.clear()
		drops += 1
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
	revision += 1
	_end_ms = start + maxi(duration_ms, last + 1 if not events.is_empty() else 0)
	return start


## Removes and returns the events due at `now_ms`, in time order.
func pop_due(now_ms: int) -> Array[Dictionary]:
	var due: Array[Dictionary] = []
	while not _pending.is_empty() and Js.i(_pending[0], "at") <= now_ms:
		due.append(_pending.pop_front())
	return due


## Time of the first pending event (none: the largest int).
func next_at() -> int:
	return Js.i(_pending[0], "at") if not _pending.is_empty() else NEVER_MS


## Time of the first event not marked "_planned" (no event: the largest int).
func next_unplanned_at() -> int:
	for ev: Dictionary in _pending:
		if not ev.has("_planned"):
			return Js.i(ev, "at")
	return NEVER_MS


## The pending events in time order (the live list: read only).
func pending_events() -> Array[Dictionary]:
	return _pending


## Events due within `lead_ms` of `now_ms` that the stage has not planned yet (it marks
## them "_planned"): lets a walk start before the hit it leads to (M23). They stay queued
## and still come out of pop_due at their time.
func peek_ahead(now_ms: int, lead_ms: int) -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	for ev: Dictionary in _pending:
		if Js.i(ev, "at") > now_ms + lead_ms:
			break
		if not ev.has("_planned"):
			out.append(ev)
	return out


func pending_count() -> int:
	return _pending.size()


## When the queued scripts finish playing.
func end_ms() -> int:
	return _end_ms


func is_idle(now_ms: int) -> bool:
	return _pending.is_empty() and now_ms >= _end_ms


func clear() -> void:
	if not _pending.is_empty():
		drops += 1
	_pending.clear()
	revision += 1
	_end_ms = 0
