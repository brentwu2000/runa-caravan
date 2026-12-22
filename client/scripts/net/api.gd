extends Node
## Autoload `Api`: the shared ApiClient over HTTPRequest (ARCHITECTURE 8).

var env: EnvConfig
var client: ApiClient


func _init() -> void:
	env = EnvConfig.load_default()
	client = ApiClient.new(HttpTransport.new(self), env.server_url)
