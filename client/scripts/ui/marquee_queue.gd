class_name MarqueeQueue
extends RefCounted
## The strip's system-announcement marquee (GDD 15.5: the strip shows only system channel
## announcements). Announcements play one at a time, each long enough to scroll across;
## duplicates (same message id) are ignored and a long backlog keeps only the newest.

const MAX_QUEUED: int = 6
const MIN_SHOW_MS: int = 8000
const MS_PER_CHAR: int = 220
## Announcement ids remembered for de-duplication (oldest forgotten first).
const MAX_SEEN: int = 500

var current_id: String = ""
var current_text: String = ""
var _queue: Array[Dictionary] = []
var _seen: Dictionary = {}
var _seen_order: Array[String] = []
var _started_ms: int = 0
var _until_ms: int = 0


## Queues an announcement; false for a duplicate id.
func push(id: String, text: String) -> bool:
	if text.strip_edges().is_empty() or (not id.is_empty() and _seen.has(id)):
		return false
	if not id.is_empty():
		_seen[id] = true
		_seen_order.append(id)
		while _seen_order.size() > MAX_SEEN:
			_seen.erase(_seen_order.pop_front())
	_queue.append({"id": id, "text": text})
	while _queue.size() > MAX_QUEUED:
		_queue.pop_front()
	return true


## Advances to the next announcement when the current one is done; returns the text to
## show ("" = nothing).
func update(now_ms: int) -> String:
	if now_ms >= _until_ms:
		if _queue.is_empty():
			current_id = ""
			current_text = ""
		else:
			var next: Dictionary = _queue.pop_front()
			current_id = Js.s(next, "id")
			current_text = Js.s(next, "text")
			_started_ms = now_ms
			_until_ms = now_ms + duration_ms(current_text)
	return current_text


## 0..1 through the current announcement (drives the scroll position).
func progress(now_ms: int) -> float:
	if current_text.is_empty() or _until_ms <= _started_ms:
		return 0.0
	return clampf(float(now_ms - _started_ms) / float(_until_ms - _started_ms), 0.0, 1.0)


func queued() -> int:
	return _queue.size()


## Number of announcement ids remembered for de-duplication (at most MAX_SEEN).
func seen_count() -> int:
	return _seen_order.size()


static func duration_ms(text: String) -> int:
	return maxi(MIN_SHOW_MS, text.length() * MS_PER_CHAR + 4000)
