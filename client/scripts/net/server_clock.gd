class_name ServerClock
extends RefCounted
## Server time (epoch ms) estimated from the latest server timestamp plus the local
## monotonic time elapsed since it arrived, so countdowns never depend on the local wall
## clock (which may be wrong or change). Synced from WS hello / pong / mvp.spawn and the
## serverTime of GET /mvp/current.

var synced: bool = false
var _server_ms: int = 0
var _local_ms: int = 0


## `server_ms` was stamped by the server; it arrived at local monotonic `local_ms`.
## `rtt_ms` (a ping round trip) moves the stamp forward by half the trip.
func sync(server_ms: int, local_ms: int, rtt_ms: int = 0) -> void:
	if server_ms <= 0:
		return
	_server_ms = server_ms + roundi(maxi(0, rtt_ms) * 0.5)
	_local_ms = local_ms
	synced = true


func now_ms(local_ms: int) -> int:
	return _server_ms + (local_ms - _local_ms)


## Seconds from now until the server time `target_ms` (negative once it has passed).
func seconds_until(target_ms: int, local_ms: int) -> float:
	return (target_ms - now_ms(local_ms)) / 1000.0


## "m:ss" for a countdown (0:00 once it has passed).
static func mmss(seconds: float) -> String:
	var s: int = maxi(0, ceili(seconds))
	return "%d:%02d" % [floori(s / 60.0), s % 60]
