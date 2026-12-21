class_name LintRules
extends RefCounted
## Custom lint rules for CLAUDE.md rules 2 and 3. Used by tools/lint.gd.

## Global RNG calls, bare or via `@GlobalScope.` (method calls on an object,
## e.g. `rng.randf()`, are allowed).
const GLOBAL_RANDOM: String = "((?<![\\w.])|@GlobalScope\\.)(randf|randi|randi_range|randf_range|randomize)\\s*\\("
## Array helpers that use the global RNG.
const ARRAY_RANDOM: String = "\\.(pick_random|shuffle)\\s*\\("
## Forbidden inside scripts/core/ (must stay headless, RefCounted-only).
const CORE_FORBIDDEN: Array[String] = [
	"\\bextends\\s+Node",
	"\\bget_tree\\b",
	"\\bInput\\.",
	"\\bDisplayServer\\.",
	"\\bOS\\.",
	"\\bEngine\\.",
	"\\bawait\\b",
]

var _random: Array[RegEx] = []
var _core: Array[RegEx] = []


func _init() -> void:
	_random.append(RegEx.create_from_string(GLOBAL_RANDOM))
	_random.append(RegEx.create_from_string(ARRAY_RANDOM))
	for p: String in CORE_FORBIDDEN:
		_core.append(RegEx.create_from_string(p))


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
func check_line(line: String, is_core: bool) -> Array[String]:
	var code: String = strip_comment(line)
	var out: Array[String] = []
	for re: RegEx in _random:
		var m: RegExMatch = re.search(code)
		if m != null:
			out.append("global random call '%s' — use scripts/core/rng.gd" % m.get_string().strip_edges())
	if is_core:
		for re: RegEx in _core:
			var m: RegExMatch = re.search(code)
			if m != null:
				out.append("'%s' is not allowed in scripts/core/" % m.get_string())
	return out
