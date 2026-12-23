class_name ToastQueue
extends RefCounted
## The strip's one-at-a-time notices: every toast waits its turn here (none overwrites the
## one on screen). Lower priority value first; equal priority in arrival order; the same
## text is never queued twice.

## A playback result (MVP / guild boss note): next after the current one.
const RESULT: int = 0
## Player notices (GET /me notices, market WS events): never lost behind routine notes.
const NOTICE: int = 1
## Routine notes (bag full, retreat, next goal).
const ROUTINE: int = 2
## At most this many waiting; past it the oldest routine notes go (notices never do).
const MAX_ITEMS: int = 20

## [{text, color, priority, kind}]
var items: Array[Dictionary] = []


## `kind` ("bag", "retreat", "goal"...): a newer note of the same kind replaces the waiting
## one (only its latest state matters), keeping the queue short.
func push(text: String, color: Color, priority: int = ROUTINE, kind: String = "") -> void:
	if text.is_empty() or has(text):
		return
	if not kind.is_empty():
		for i: int in range(items.size() - 1, -1, -1):
			if Js.s(items[i], "kind") == kind:
				items.remove_at(i)
	var at: int = items.size()
	for i: int in items.size():
		if Js.i(items[i], "priority") > priority:
			at = i
			break
	items.insert(at, {"text": text, "color": color, "priority": priority, "kind": kind})
	_trim()


## Back at the head (a toast taken off the screen by a playback).
func push_front(text: String, color: Color, priority: int = RESULT, kind: String = "") -> void:
	if text.is_empty() or has(text):
		return
	if not kind.is_empty():
		for e: Dictionary in items:
			if Js.s(e, "kind") == kind:
				return  # a newer note of its kind already waits
	items.push_front({"text": text, "color": color, "priority": priority, "kind": kind})
	_trim()


## Over MAX_ITEMS: drop the oldest routine notes (results and notices stay).
func _trim() -> void:
	var i: int = 0
	while items.size() > MAX_ITEMS and i < items.size():
		if Js.i(items[i], "priority") >= ROUTINE:
			items.remove_at(i)
		else:
			i += 1


func has(text: String) -> bool:
	for e: Dictionary in items:
		if Js.s(e, "text") == text:
			return true
	return false


func is_empty() -> bool:
	return items.is_empty()


func size() -> int:
	return items.size()


## The next toast ({} when empty).
func pop() -> Dictionary:
	if items.is_empty():
		return {}
	var e: Dictionary = items.pop_front()
	return e
