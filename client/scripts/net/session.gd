extends Node
## Autoload `Session`: runs SessionMachine on the real clock. Idle until start() is called
## by the main scene (so tests and tools that load autoloads never touch the network).
## `-- --session=<name>` keeps the login in user://session-<name>.cfg instead of
## user://session.cfg (two clients on one machine, each with its own guest account).

var machine: SessionMachine


func _ready() -> void:
	var path: String = "user://session.cfg"
	for arg: String in OS.get_cmdline_user_args():
		if arg.begins_with("--session="):
			path = "user://session-%s.cfg" % arg.trim_prefix("--session=").validate_filename()
	machine = SessionMachine.new(Api.client, TokenStore.new(path), _clock)
	set_process(false)


func start() -> void:
	machine.start()
	set_process(true)


func _process(_delta: float) -> void:
	machine.poll()


func _clock() -> float:
	return Time.get_ticks_msec() / 1000.0
