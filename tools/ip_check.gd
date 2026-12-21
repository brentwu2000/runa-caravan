extends SceneTree
## IP blocklist scan. Usage: godot --headless --path . -s tools/ip_check.gd
## Scans scripts/ scenes/ data/ tools/ and art/manifest.json (file contents and
## file names). Exits 1 listing file:line on any hit.

const BLOCKLIST: String = "res://tools/ip_blocklist.txt"
const SCAN_DIRS: Array[String] = ["res://scripts", "res://scenes", "res://data", "res://tools"]
const SCAN_FILES: Array[String] = ["res://art/manifest.json"]


func _initialize() -> void:
	var matcher: IpMatcher = IpMatcher.new(
		IpMatcher.parse_blocklist(FileAccess.get_file_as_string(BLOCKLIST))
	)
	var files: Array[String] = []
	for d: String in SCAN_DIRS:
		files.append_array(FileWalk.list_files(d))
	for f: String in SCAN_FILES:
		if FileAccess.file_exists(f):
			files.append(f)

	var hits: Array[String] = []
	for path: String in files:
		if path == BLOCKLIST:
			continue
		for term: String in matcher.match_line(path.trim_prefix("res://")):
			hits.append("  %s (file name)  [%s]" % [path, term])
		var lines: PackedStringArray = FileAccess.get_file_as_string(path).split("\n")
		for i: int in lines.size():
			for term: String in matcher.match_line(lines[i]):
				hits.append("  %s:%d  [%s]  %s" % [path, i + 1, term, lines[i].strip_edges()])

	if hits.is_empty():
		print("ip_check: OK (%d files)" % files.size())
		quit(0)
		return
	printerr("ip_check: %d blocklisted term(s) found:" % hits.size())
	for h: String in hits:
		printerr(h)
	quit(1)
