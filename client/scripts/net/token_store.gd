class_name TokenStore
extends RefCounted
## Login credentials in user:// (not game state: ARCHITECTURE 8 keeps no game state locally).
## Guest id identifies the dev guest account; the refresh token avoids a new login.

var path: String


func _init(p: String = "user://session.cfg") -> void:
	path = p


func load_values() -> Dictionary:
	var cfg: ConfigFile = ConfigFile.new()
	if cfg.load(path) != OK:
		return {"guestId": "", "refreshToken": ""}
	return {
		"guestId": str(cfg.get_value("auth", "guest_id", "")),
		"refreshToken": str(cfg.get_value("auth", "refresh_token", "")),
	}


func save_values(guest_id: String, refresh_token: String) -> void:
	var cfg: ConfigFile = ConfigFile.new()
	cfg.set_value("auth", "guest_id", guest_id)
	cfg.set_value("auth", "refresh_token", refresh_token)
	var err: Error = cfg.save(path)
	if err != OK:
		push_warning("could not save %s (%s)" % [path, error_string(err)])
