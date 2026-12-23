extends GdUnitTestSuite


func _base() -> ConfigFile:
	var c: ConfigFile = ConfigFile.new()
	c.set_value("env", "current", "dev")
	c.set_value("env", "exported", "staging")
	c.set_value("dev", "server_url", "http://127.0.0.1:3000/v1")
	c.set_value("dev", "ws_url", "ws://127.0.0.1:3000/v1/ws")
	c.set_value("dev", "ws_enabled", true)
	c.set_value("staging", "server_url", "https://staging.example/v1")
	c.set_value("staging", "ws_url", "wss://staging.example/v1/ws")
	c.set_value("staging", "ws_enabled", true)
	c.set_value("prod", "server_url", "https://prod.example/v1")
	return c


func test_dev_run_uses_current() -> void:
	var e: EnvConfig = EnvConfig.resolve(_base(), null, false, PackedStringArray())
	assert_str(e.name).is_equal("dev")
	assert_str(e.server_url).is_equal("http://127.0.0.1:3000/v1")
	assert_bool(e.ws_enabled).is_true()


func test_exported_build_defaults_to_staging() -> void:
	var e: EnvConfig = EnvConfig.resolve(_base(), null, true, PackedStringArray())
	assert_str(e.name).is_equal("staging")
	assert_str(e.ws_url).is_equal("wss://staging.example/v1/ws")


func test_override_file_selects_env_and_urls() -> void:
	var o: ConfigFile = ConfigFile.new()
	o.set_value("env", "current", "prod")
	var e: EnvConfig = EnvConfig.resolve(_base(), o, true, PackedStringArray())
	assert_str(e.server_url).is_equal("https://prod.example/v1")
	o.set_value("server", "server_url", "https://vps.example/v1")
	o.set_value("server", "ws_url", "wss://vps.example/v1/ws")
	e = EnvConfig.resolve(_base(), o, true, PackedStringArray())
	assert_str(e.server_url).is_equal("https://vps.example/v1")
	assert_str(e.ws_url).is_equal("wss://vps.example/v1/ws")


func test_cmdline_env_wins() -> void:
	var o: ConfigFile = ConfigFile.new()
	o.set_value("env", "current", "prod")
	var e: EnvConfig = EnvConfig.resolve(_base(), o, true, PackedStringArray(["--env=dev"]))
	assert_str(e.name).is_equal("dev")
	assert_str(e.server_url).is_equal("http://127.0.0.1:3000/v1")
