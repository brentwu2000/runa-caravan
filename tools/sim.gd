extends SceneTree
## Headless balance simulator (implemented in M3). M0 stub: echoes arguments.
## Usage: godot --headless --path . -s tools/sim.gd -- --map=wheatfield_1 --hours=1 --seed=42


func _initialize() -> void:
	var args: Dictionary[String, String] = {
		"party": "blade_guard,arcanist,ranger",
		"map": "wheatfield_1",
		"hours": "1",
		"seed": "42",
	}
	for a: String in OS.get_cmdline_user_args():
		if a.begins_with("--") and a.contains("="):
			var kv: PackedStringArray = a.substr(2).split("=", true, 1)
			args[kv[0]] = kv[1]
	print("sim (stub, implemented in M3): ", JSON.stringify(args))
	quit(0)
