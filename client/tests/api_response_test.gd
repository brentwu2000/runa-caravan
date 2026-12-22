extends GdUnitTestSuite


func test_ok_body_is_parsed() -> void:
	var r: ApiResponse = ApiResponse.from_http(200, "{\"a\": 1, \"b\": \"x\"}")
	assert_bool(r.is_ok()).is_true()
	assert_int(Js.i(r.body(), "a")).is_equal(1)
	assert_str(Js.s(r.body(), "b")).is_equal("x")


func test_error_format() -> void:
	var r: ApiResponse = ApiResponse.from_http(400, "{\"error\":{\"code\":\"INVENTORY_FULL\",\"message\":\"背包已滿\"}}")
	assert_bool(r.is_ok()).is_false()
	assert_str(r.error_code).is_equal("INVENTORY_FULL")
	assert_str(r.error_message).is_equal("背包已滿")
	assert_bool(r.is_unreachable()).is_false()


func test_non_json_error_gets_http_code() -> void:
	var r: ApiResponse = ApiResponse.from_http(502, "<html>bad gateway</html>")
	assert_str(r.error_code).is_equal("HTTP_502")
	assert_bool(r.is_unreachable()).is_true()


func test_bad_json_on_success_is_an_error() -> void:
	var r: ApiResponse = ApiResponse.from_http(200, "not json")
	assert_bool(r.is_ok()).is_false()
	assert_str(r.error_code).is_equal(ApiResponse.BAD_RESPONSE)


func test_retry_after_header() -> void:
	var r: ApiResponse = ApiResponse.from_http(429, "{\"error\":{\"code\":\"SETTLE_TOO_SOON\",\"message\":\"x\"}}", PackedStringArray(["Retry-After: 7"]))
	assert_int(r.retry_after_sec).is_equal(7)


func test_network_error_is_unreachable() -> void:
	var r: ApiResponse = ApiResponse.network_error("refused")
	assert_int(r.status).is_equal(0)
	assert_str(r.error_code).is_equal(ApiResponse.NETWORK_ERROR)
	assert_bool(r.is_unreachable()).is_true()


func test_uuid_v4_format() -> void:
	var re: RegEx = RegEx.create_from_string("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
	var a: String = Uuid.v4()
	assert_object(re.search(a)).is_not_null()
	assert_str(Uuid.v4()).is_not_equal(a)
