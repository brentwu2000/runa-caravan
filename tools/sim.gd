extends SceneTree
## Headless balance simulator. Writes JSON to user://sim/ and prints a summary.
## godot --headless --path . -s tools/sim.gd -- --party=blade_guard,arcanist,ranger
##     --map=wheatfield_1 --hours=1 --seed=42 --level=1 --gear=white --seeds=1
## With --seeds=N runs seeds seed .. seed+N-1 and reports medians.

const GEAR_FILE: String = "res://tools/sim_gear.json"


func _initialize() -> void:
	var args: Dictionary[String, String] = {
		"party": "blade_guard,arcanist,ranger", "map": "wheatfield_1", "hours": "1",
		"seed": "42", "level": "1", "gear": "white", "seeds": "1",
	}
	for a: String in OS.get_cmdline_user_args():
		if a.begins_with("--") and a.contains("="):
			var kv: PackedStringArray = a.substr(2).split("=", true, 1)
			if not args.has(kv[0]):
				printerr("sim: unknown option --%s" % kv[0])
				quit(2)
				return
			args[kv[0]] = kv[1]
	var db: GameDb = GameDb.load_dir("res://data")
	if not db.errors.is_empty():
		for e: String in db.errors:
			printerr(e)
		quit(1)
		return
	if not db.has_record("map", args["map"]):
		printerr("sim: unknown map '%s'" % args["map"])
		quit(2)
		return
	var party: Array[String] = []
	for id: String in args["party"].split(",", false):
		if not db.has_record("class", id):
			printerr("sim: unknown class '%s'" % id)
			quit(2)
			return
		party.append(id)
	var presets: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(GEAR_FILE))
	if not presets.has(args["gear"]):
		printerr("sim: unknown gear '%s' (white|blue|yellow)" % args["gear"])
		quit(2)
		return
	var cap: int = Character.level_cap(db)
	if not args["hours"].is_valid_float() or args["hours"].to_float() <= 0.0:
		printerr("sim: --hours must be a number > 0")
		quit(2)
		return
	for k: String in ["seed", "level", "seeds"]:
		if not args[k].is_valid_int():
			printerr("sim: --%s must be an integer" % k)
			quit(2)
			return
	if args["level"].to_int() < 1 or args["level"].to_int() > cap:
		printerr("sim: --level must be 1..%d" % cap)
		quit(2)
		return
	if args["seeds"].to_int() < 1:
		printerr("sim: --seeds must be >= 1")
		quit(2)
		return
	var base_seed: int = args["seed"].to_int()
	var n: int = args["seeds"].to_int()
	var runs: Array[Dictionary] = []
	var started: int = Time.get_ticks_msec()
	for i: int in n:
		runs.append(SimRunner.run(db, {
			"party": party, "map": args["map"], "hours": args["hours"].to_float(),
			"seed": base_seed + i, "level": args["level"].to_int(), "gear": args["gear"],
		}, presets))
	var elapsed: float = (Time.get_ticks_msec() - started) / 1000.0
	var median: Dictionary = _median(runs)
	var out: Dictionary = {"args": args, "runs": runs, "median": median,
			"wallSeconds": elapsed}
	DirAccess.make_dir_recursive_absolute("user://sim")
	var path: String = "user://sim/sim_%s_%s_lv%s_h%s_s%d_n%d_%s.json" % [args["map"],
			args["gear"], args["level"], args["hours"], base_seed, n,
			args["party"].replace(",", "-")]
	var f: FileAccess = FileAccess.open(path, FileAccess.WRITE)
	f.store_string(JSON.stringify(out, "  ", false))
	f.close()
	_print_table(args, runs, median, elapsed)
	print("json: %s" % ProjectSettings.globalize_path(path))
	quit(0)


func _median(runs: Array[Dictionary]) -> Dictionary:
	var keys: Array[String] = ["kills", "xp", "gold", "deaths", "wipes"]
	var out: Dictionary = {}
	for k: String in keys:
		var vals: Array[float] = []
		for r: Dictionary in runs:
			var ph: Dictionary = r["perHour"]
			vals.append(type_convert(ph[k], TYPE_FLOAT))
		vals.sort()
		var m: int = vals.size() / 2
		out[k] = vals[m] if vals.size() % 2 == 1 else (vals[m - 1] + vals[m]) / 2.0
	return out


func _print_table(args: Dictionary, runs: Array[Dictionary], median: Dictionary,
		elapsed: float) -> void:
	print("sim map=%s party=%s level=%s gear=%s hours=%s seeds=%d (%.1fs)" % [
		args["map"], args["party"], args["level"], args["gear"], args["hours"], runs.size(),
		elapsed])
	print("%-8s %10s %10s %10s %7s %6s %-12s %s" % ["seed", "kills/h", "xp/h", "gold/h",
			"death/h", "wipe", "endLv", "stuck"])
	for r: Dictionary in runs:
		var ph: Dictionary = r["perHour"]
		var tot: Dictionary = r["totals"]
		print("%-8d %10.0f %10.0f %10.0f %7.2f %6d %-12s %s" % [r["seed"], ph["kills"],
				ph["xp"], ph["gold"], ph["deaths"], tot["wipes"], str(r["endLevels"]),
				JSON.stringify(tot["stuck"])])
	print("%-8s %10.0f %10.0f %10.0f %7.2f %6.2f" % ["median", median["kills"],
			median["xp"], median["gold"], median["deaths"], median["wipes"]])
	for r: Dictionary in runs:
		var d: Dictionary = r["drops"]
		print("seed %d drops %s cards %d runes %d ore %d legendaries %s first-legendary %ss first-card %ss" % [
				r["seed"], JSON.stringify(d["byRarity"]), d["cards"], d["runes"], d["materials"],
				JSON.stringify(d["legendaries"]), d["firstLegendarySec"], d["firstCardSec"]])
