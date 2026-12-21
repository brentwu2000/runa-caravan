class_name Rng
extends RefCounted
## The only source of randomness in the game (CLAUDE.md rule 3).
## Wraps RandomNumberGenerator so seed and state can be saved and restored.

var _rng: RandomNumberGenerator = RandomNumberGenerator.new()


func _init(seed_value: int = 0) -> void:
	_rng.seed = seed_value


func get_seed() -> int:
	return _rng.seed


## Opaque generator position; store it in saves and restore with set_state().
func get_state() -> int:
	return _rng.state


func set_state(state: int) -> void:
	_rng.state = state


## Uniform float in [0, 1).
func next_float() -> float:
	return _rng.randf()


## Uniform float in [a, b].
func float_range(a: float, b: float) -> float:
	return _rng.randf_range(a, b)


## Uniform integer in [a, b] (both inclusive).
func int_range(a: int, b: int) -> int:
	return _rng.randi_range(a, b)


## True with probability p (p <= 0 never, p >= 1 always).
func chance(p: float) -> bool:
	if p <= 0.0:
		return false
	if p >= 1.0:
		return true
	return next_float() < p


## Uniformly picks one element. Returns null for an empty array.
func pick(arr: Array) -> Variant:
	if arr.is_empty():
		return null
	return arr[int_range(0, arr.size() - 1)]


## Index chosen proportionally to weights (non-positive weights never win).
## Returns -1 if no weight is positive.
func weighted_index(weights: Array[float]) -> int:
	var total: float = 0.0
	for w: float in weights:
		total += maxf(w, 0.0)
	if total <= 0.0:
		return -1
	var r: float = next_float() * total
	var last_positive: int = -1
	for i: int in weights.size():
		var w: float = maxf(weights[i], 0.0)
		if w <= 0.0:
			continue
		last_positive = i
		if r < w:
			return i
		r -= w
	return last_positive


## Picks one item from [{ "weight": number, ... }, ...]. Returns {} if none.
func weighted(items: Array, weight_key: String = "weight") -> Dictionary:
	var weights: Array[float] = []
	for item: Variant in items:
		var w: float = 0.0
		if item is Dictionary:
			var d: Dictionary = item
			var raw: Variant = d.get(weight_key, 0.0)
			if raw is float or raw is int:
				w = type_convert(raw, TYPE_FLOAT)
		weights.append(w)
	var idx: int = weighted_index(weights)
	if idx < 0:
		return {}
	var chosen: Dictionary = items[idx]
	return chosen
