class_name EnvConfig
extends RefCounted
## Reads res://config/env.cfg (ARCHITECTURE 8). Which section is used:
##   1. [env] current (editor / dev runs), or [env] exported in exported builds
##      (feature tag "template"; defaults to "staging");
##   2. [env] current in `server.cfg` next to the exported executable;
##   3. `-- --env=<name>` on the command line.
## `server.cfg` may also set [server] server_url / ws_url / ws_enabled, which win over
## the chosen section, so a build can be pointed at a host without re-exporting
## (docs/ops/CLIENT_EXPORT.md).

const PATH: String = "res://config/env.cfg"
const OVERRIDE_FILE: String = "server.cfg"

var name: String = "dev"
var server_url: String = "http://127.0.0.1:3000/v1"
var ws_url: String = ""
var ws_enabled: bool = false


static func load_default() -> EnvConfig:
	var cfg: ConfigFile = ConfigFile.new()
	if cfg.load(PATH) != OK:
		var e: EnvConfig = EnvConfig.new()
		push_warning("env.cfg missing; using %s" % e.server_url)
		return e
	var exported: bool = OS.has_feature("template")
	var override: ConfigFile = null
	if exported:
		var p: String = OS.get_executable_path().get_base_dir().path_join(OVERRIDE_FILE)
		if FileAccess.file_exists(p):
			override = ConfigFile.new()
			if override.load(p) != OK:
				push_warning("%s unreadable; ignored" % p)
				override = null
	return resolve(cfg, override, exported, OS.get_cmdline_user_args())


## Pure selection logic (tested in tests/env_config_test.gd).
static func resolve(cfg: ConfigFile, override: ConfigFile, exported: bool, args: PackedStringArray) -> EnvConfig:
	var e: EnvConfig = EnvConfig.new()
	var current: String = str(cfg.get_value("env", "current", "dev"))
	if exported:
		current = str(cfg.get_value("env", "exported", "staging"))
	if override != null:
		current = str(override.get_value("env", "current", current))
	for arg: String in args:
		if arg.begins_with("--env="):
			current = arg.trim_prefix("--env=")
	e.name = current
	e.server_url = str(cfg.get_value(current, "server_url", e.server_url))
	e.ws_url = str(cfg.get_value(current, "ws_url", ""))
	var enabled: Variant = cfg.get_value(current, "ws_enabled", false)
	if override != null:
		e.server_url = str(override.get_value("server", "server_url", e.server_url))
		e.ws_url = str(override.get_value("server", "ws_url", e.ws_url))
		enabled = override.get_value("server", "ws_enabled", enabled)
	e.ws_enabled = enabled is bool and enabled == true
	return e
