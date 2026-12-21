class_name IpMatcher
extends RefCounted
## Blocklist term matching for tools/ip_check.gd (CLAUDE.md rule 1).
## ASCII-only terms match as whole words; terms with non-ASCII (CJK) match as
## substrings. Case-insensitive. snake_case / camelCase identifiers are split
## before matching so ids like `foo_bar` or `fooBar` cannot hide a term.

var terms: Array[String] = []
var _regexes: Array[RegEx] = []
var _camel: RegEx = RegEx.create_from_string("([a-z0-9])([A-Z])")


static func parse_blocklist(content: String) -> Array[String]:
	var out: Array[String] = []
	for raw: String in content.split("\n"):
		var line: String = raw.strip_edges()
		if line.is_empty() or line.begins_with("#"):
			continue
		out.append(line)
	return out


static func is_ascii(s: String) -> bool:
	for i: int in s.length():
		if s.unicode_at(i) > 127:
			return false
	return true


static func escape_regex(s: String) -> String:
	var special: String = "\\.^$|?*+()[]{}"
	var out: String = ""
	for i: int in s.length():
		var ch: String = s[i]
		out += ("\\" + ch) if special.contains(ch) else ch
	return out


func _init(blocklist_terms: Array[String]) -> void:
	terms = blocklist_terms
	var ws: RegEx = RegEx.create_from_string("\\s+")
	for term: String in terms:
		var body: String = ws.sub(escape_regex(term), "\\s+", true)
		var pattern: String = "(?i)" + body
		if is_ascii(term):
			pattern = "(?i)(?<![A-Za-z0-9])" + body + "(?![A-Za-z0-9])"
		_regexes.append(RegEx.create_from_string(pattern))


func split_identifiers(line: String) -> String:
	return _camel.sub(line, "$1 $2", true).replace("_", " ")


## Returns the blocklist terms found in one line of text.
func match_line(line: String) -> Array[String]:
	var found: Array[String] = []
	var split: String = split_identifiers(line)
	for i: int in _regexes.size():
		var re: RegEx = _regexes[i]
		if re.search(line) != null or re.search(split) != null:
			found.append(terms[i])
	return found
