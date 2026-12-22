extends SceneTree
## Client lint. Usage: godot --headless --path client -s tools/lint.gd
## Scans .gd files under scripts/ and tools/ (except the lint itself).

const SCAN_DIRS: Array[String] = ["res://scripts", "res://tools"]
const EXCLUDE: Array[String] = [
	"res://tools/lint.gd",
	"res://tools/lint_rules.gd",
]


func _initialize() -> void:
	var rules: LintRules = LintRules.new()
	var problems: Array[String] = []
	var count: int = 0
	for d: String in SCAN_DIRS:
		for path: String in FileWalk.list_files(d, ["gd"]):
			if EXCLUDE.has(path):
				continue
			count += 1
			var restricted: bool = LintRules.is_restricted(path)
			var lines: PackedStringArray = FileAccess.get_file_as_string(path).split("\n")
			for i: int in lines.size():
				for msg: String in rules.check_line(lines[i], restricted):
					problems.append("  %s:%d  %s" % [path, i + 1, msg])
	if problems.is_empty():
		print("lint: OK (%d files)" % count)
		quit(0)
		return
	printerr("lint: %d problem(s):" % problems.size())
	for p: String in problems:
		printerr(p)
	quit(1)
