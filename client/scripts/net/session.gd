extends Node
## Autoload `Session`: runs SessionMachine on the real clock. Idle until start() is called
## by the main scene (so tests and tools that load autoloads never touch the network).

var machine: SessionMachine


func _ready() -> void:
	machine = SessionMachine.new(Api.client, TokenStore.new(), _clock)
	set_process(false)


func start() -> void:
	machine.start()
	set_process(true)


func _process(_delta: float) -> void:
	machine.poll()


func _clock() -> float:
	return Time.get_ticks_msec() / 1000.0
