extends GdUnitTestSuite

var fake: FakeTransport
var api: ApiClient


func before_test() -> void:
	fake = FakeTransport.new()
	api = ApiClient.new(fake, "http://test/v1")
	api.access_token = "A1"
	api.refresh_token = "R1-refresh-token"


func test_get_has_bearer_and_no_idempotency_key() -> void:
	fake.on("GET /me", [FakeTransport.ok({"x": 1})])
	var r: ApiResponse = await api.request("GET", "/me")
	assert_bool(r.is_ok()).is_true()
	assert_str(fake.header(0, "Authorization")).is_equal("Bearer A1")
	assert_str(fake.header(0, "Idempotency-Key")).is_empty()
	assert_str(str(fake.calls[0]["body"])).is_empty()


func test_writes_get_a_fresh_key_and_a_json_object_body() -> void:
	fake.on("POST /idle/settle", [FakeTransport.ok({})])
	await api.request("POST", "/idle/settle", {})
	await api.request("POST", "/idle/settle", {})
	var k1: String = fake.header(0, "Idempotency-Key")
	var k2: String = fake.header(1, "Idempotency-Key")
	assert_int(k1.length()).is_equal(36)
	assert_str(k2).is_not_equal(k1)
	assert_str(str(fake.calls[0]["body"])).is_equal("{}")


func test_token_expired_refreshes_then_retries_with_same_key() -> void:
	fake.on("POST /idle/settle", [FakeTransport.err(401, "TOKEN_EXPIRED"), FakeTransport.ok({"done": true})])
	fake.on("POST /auth/refresh", [FakeTransport.ok({"accessToken": "A2", "refreshToken": "R2-refresh-token"})])
	var r: ApiResponse = await api.request("POST", "/idle/settle", {})
	assert_bool(r.is_ok()).is_true()
	assert_array(fake.paths()).is_equal(["POST /idle/settle", "POST /auth/refresh", "POST /idle/settle"])
	assert_str(fake.header(2, "Authorization")).is_equal("Bearer A2")
	assert_str(fake.header(2, "Idempotency-Key")).is_equal(fake.header(0, "Idempotency-Key"))
	assert_str(api.refresh_token).is_equal("R2-refresh-token")


func test_rejected_refresh_clears_tokens() -> void:
	fake.on("GET /me", [FakeTransport.err(401, "TOKEN_EXPIRED")])
	fake.on("POST /auth/refresh", [FakeTransport.err(401, "UNAUTHORIZED")])
	var r: ApiResponse = await api.request("GET", "/me")
	assert_str(r.error_code).is_equal("TOKEN_EXPIRED")
	assert_bool(api.has_session()).is_false()
	assert_str(api.refresh_token).is_empty()


func test_network_failure_is_retried_once() -> void:
	fake.down = true
	var r: ApiResponse = await api.request("POST", "/idle/settle", {})
	assert_bool(r.is_unreachable()).is_true()
	assert_int(fake.calls.size()).is_equal(2)
	assert_str(fake.header(1, "Idempotency-Key")).is_equal(fake.header(0, "Idempotency-Key"))


func test_guest_login_stores_tokens() -> void:
	api.clear_tokens()
	fake.on("POST /auth/guest", [FakeTransport.ok({"accessToken": "G", "refreshToken": "GR-refresh-token", "guestId": "g-1"})])
	var r: ApiResponse = await api.login_guest("")
	assert_bool(r.is_ok()).is_true()
	assert_str(api.access_token).is_equal("G")
	assert_str(fake.header(0, "Authorization")).is_empty()
