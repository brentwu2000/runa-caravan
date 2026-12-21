extends SceneTree
## Custom lint. Usage: godot --headless --path . -s tools/lint.gd
## Scans .gd files under scripts/ and tools/ (except rng.gd and the lint itself).

const SCAN_DIRS: Array[String] = ["res://scripts", "res://tools"]
const EXCLUDE: Array[String] = [
	"res://scripts/core/rng.gd",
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
			var is_core: bool = path.begins_with("res://scripts/core/")
			var lines: PackedStringArray = FileAccess.get_file_as_string(path).split("\n")
			for i: int in lines.size():
				for msg: String in rules.check_line(lines[i], is_core):
					problems.append("  %s:%d  %s" % [path, i + 1, msg])
	if problems.is_empty():
		print("lint: OK (%d files)" % count)
		quit(0)
		return
	printerr("lint: %d problem(s):" % problems.size())
	for p: String in problems:
		printerr(p)
	quit(1)
