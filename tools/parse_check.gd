extends SceneTree
## Compiles every .gd under scripts/ tools/ tests/ so parse and static-typing
## errors fail the check (Godot's --import / --check-only exit 0 on errors).
## Usage: godot --headless --path . -s tools/parse_check.gd

const SCAN_DIRS: Array[String] = ["res://scripts", "res://tools", "res://tests"]


func _initialize() -> void:
	var failed: Array[String] = []
	var count: int = 0
	for d: String in SCAN_DIRS:
		for path: String in FileWalk.list_files(d, ["gd"]):
			count += 1
			var script: GDScript = ResourceLoader.load(path, "GDScript") as GDScript
			if script == null or not script.can_instantiate():
				failed.append(path)
	if failed.is_empty():
		print("parse_check: OK (%d scripts)" % count)
		quit(0)
		return
	printerr("parse_check: %d script(s) failed to compile (see errors above):" % failed.size())
	for f: String in failed:
		printerr("  " + f)
	quit(1)
