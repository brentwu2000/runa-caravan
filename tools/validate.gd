extends SceneTree
## Data validation. Usage: godot --headless --path . -s tools/validate.gd
## M0: checks every data/*.json parses. M1 adds schema + foreign-key checks
## via scripts/data/schema.gd.


func _initialize() -> void:
	var errors: Array[String] = []
	var files: Array[String] = FileWalk.list_files("res://data", ["json"])
	for path: String in files:
		var json: JSON = JSON.new()
		var err: Error = json.parse(FileAccess.get_file_as_string(path))
		if err != OK:
			errors.append(
				"  %s:%d  %s" % [path, json.get_error_line(), json.get_error_message()]
			)
	if errors.is_empty():
		print("validate: OK (%d data files; schema checks arrive in M1)" % files.size())
		quit(0)
		return
	printerr("validate: %d error(s):" % errors.size())
	for e: String in errors:
		printerr(e)
	quit(1)
