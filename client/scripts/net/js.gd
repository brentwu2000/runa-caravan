class_name Js
extends RefCounted
## Typed accessors for parsed JSON (Variant) under the strict warning settings.
## JSON numbers arrive as float; i() rounds them.


static func parse(text: String) -> Variant:
	if text.is_empty():
		return null
	var json: JSON = JSON.new()
	if json.parse(text) != OK:
		return null
	return json.data


static func f(d: Dictionary, key: String, def: float = 0.0) -> float:
	var v: Variant = d.get(key, def)
	if v is float or v is int:
		var out: float = type_convert(v, TYPE_FLOAT)
		return out
	return def


static func i(d: Dictionary, key: String, def: int = 0) -> int:
	var v: Variant = d.get(key, def)
	if v is float or v is int:
		var out: float = type_convert(v, TYPE_FLOAT)
		return roundi(out)
	return def


static func s(d: Dictionary, key: String, def: String = "") -> String:
	var v: Variant = d.get(key, def)
	if v is String:
		var out: String = v
		return out
	return def


static func b(d: Dictionary, key: String, def: bool = false) -> bool:
	var v: Variant = d.get(key, def)
	if v is bool:
		var out: bool = v
		return out
	return def


static func dict(d: Dictionary, key: String) -> Dictionary:
	var v: Variant = d.get(key, null)
	if v is Dictionary:
		var out: Dictionary = v
		return out
	return {}


static func arr(d: Dictionary, key: String) -> Array:
	var v: Variant = d.get(key, null)
	if v is Array:
		var out: Array = v
		return out
	return []


## Elements of `a` that are dictionaries (others are skipped).
static func dicts(a: Array) -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	for v: Variant in a:
		if v is Dictionary:
			var d: Dictionary = v
			out.append(d)
	return out


static func strings(a: Array) -> Array[String]:
	var out: Array[String] = []
	for v: Variant in a:
		if v is String:
			var t: String = v
			out.append(t)
	return out
