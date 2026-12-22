class_name EnvConfig
extends RefCounted
## Reads res://config/env.cfg (ARCHITECTURE 8). `-- --env=<name>` overrides [env] current.

const PATH: String = "res://config/env.cfg"

var name: String = "dev"
var server_url: String = "http://127.0.0.1:3000/v1"
var ws_url: String = ""
var ws_enabled: bool = false


static func load_default() -> EnvConfig:
	var e: EnvConfig = EnvConfig.new()
	var cfg: ConfigFile = ConfigFile.new()
	if cfg.load(PATH) != OK:
		push_warning("env.cfg missing; using %s" % e.server_url)
		return e
	var current: String = str(cfg.get_value("env", "current", "dev"))
	for arg: String in OS.get_cmdline_user_args():
		if arg.begins_with("--env="):
			current = arg.trim_prefix("--env=")
	e.name = current
	e.server_url = str(cfg.get_value(current, "server_url", e.server_url))
	e.ws_url = str(cfg.get_value(current, "ws_url", ""))
	var enabled: Variant = cfg.get_value(current, "ws_enabled", false)
	e.ws_enabled = enabled is bool and enabled == true
	return e
