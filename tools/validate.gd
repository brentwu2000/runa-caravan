extends SceneTree
## Data validation: schema of every data/*.json plus cross-file references.
## Usage: godot --headless --path . -s tools/validate.gd [-- --data=res://data]


func _initialize() -> void:
	var dir: String = "res://data"
	for a: String in OS.get_cmdline_user_args():
		if a.begins_with("--data="):
			dir = a.trim_prefix("--data=")
	var db: GameDb = GameDb.load_dir(dir)
	if db.errors.is_empty():
		var parts: PackedStringArray = []
		for kind: String in ["region", "class", "skill", "rune", "monster", "map", "card",
				"drop_table", "attribute_passive", "item", "affix", "legendary"]:
			parts.append("%s=%d" % [kind, db.count(kind)])
		print("validate: OK (%s)" % ", ".join(parts))
		quit(0)
		return
	printerr("validate: %d error(s):" % db.errors.size())
	for e: String in db.errors:
		printerr("  " + e)
	quit(1)
