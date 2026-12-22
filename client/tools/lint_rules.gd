class_name LintRules
extends RefCounted
## Client lint rules (CLAUDE.md "客戶端"): the client never decides game
## results, so random calls are banned in scripts/net/ and scripts/ui/.
## Render code may use randomness for pure visual effects.

## Global RNG calls, bare or via `@GlobalScope.`, and RandomNumberGenerator.
const GLOBAL_RANDOM: String = "((?<![\\w.])|@GlobalScope\\.)(randf|randi|randi_range|randf_range|randfn|randomize)\\s*\\("
const ARRAY_RANDOM: String = "\\.(pick_random|shuffle)\\s*\\("
const RNG_CLASS: String = "\\bRandomNumberGenerator\\b"
## Folders where randomness is forbidden.
const RESTRICTED_DIRS: Array[String] = ["res://scripts/net/", "res://scripts/ui/"]

var _random: Array[RegEx] = []


func _init() -> void:
	for p: String in [GLOBAL_RANDOM, ARRAY_RANDOM, RNG_CLASS]:
		_random.append(RegEx.create_from_string(p))


static func is_restricted(path: String) -> bool:
	for d: String in RESTRICTED_DIRS:
		if path.begins_with(d):
			return true
	return false


## Removes a trailing `#` comment, ignoring `#` inside string literals.
static func strip_comment(line: String) -> String:
	var quote: String = ""
	var i: int = 0
	while i < line.length():
		var ch: String = line[i]
		if quote.is_empty():
			if ch == "#":
				return line.substr(0, i)
			if ch == "\"" or ch == "'":
				quote = ch
		elif ch == "\\":
			i += 1
		elif ch == quote:
			quote = ""
		i += 1
	return line


## Returns human-readable violations for one source line.
func check_line(line: String, restricted: bool) -> Array[String]:
	var out: Array[String] = []
	if not restricted:
		return out
	var code: String = strip_comment(line)
	for re: RegEx in _random:
		var m: RegExMatch = re.search(code)
		if m != null:
			out.append("random '%s' is not allowed here — results come from the server" \
					% m.get_string().strip_edges())
	return out
