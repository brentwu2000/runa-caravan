class_name ApiClient
extends RefCounted
## REST client (ARCHITECTURE 3 and 8): JSON bodies, bearer token, a fresh Idempotency-Key
## (UUID) per write, one retry on transport failure (GET, or a write with the same key),
## and a token refresh + retry when the server answers TOKEN_EXPIRED.

signal tokens_changed
## The answer of the refresh under way (see refresh()).
signal refreshed(r: ApiResponse)

var base_url: String
var transport: ApiTransport
var access_token: String = ""
var refresh_token: String = ""
## Requests sent (including retries); tests read it.
var sent_count: int = 0
var _refreshing: bool = false


func _init(t: ApiTransport, url: String) -> void:
	transport = t
	base_url = url.trim_suffix("/")


func has_session() -> bool:
	return not access_token.is_empty()


func clear_tokens() -> void:
	access_token = ""
	refresh_token = ""
	tokens_changed.emit()


## Applies a TokenResponse body. Returns false when it has no access token.
func apply_tokens(body: Dictionary) -> bool:
	var access: String = Js.s(body, "accessToken")
	if access.is_empty():
		return false
	access_token = access
	refresh_token = Js.s(body, "refreshToken", refresh_token)
	tokens_changed.emit()
	return true


func login_guest(guest_id: String) -> ApiResponse:
	var body: Dictionary = {}
	if not guest_id.is_empty():
		body["guestId"] = guest_id
	var r: ApiResponse = await request("POST", "/auth/guest", body, false)
	if r.is_ok() and not apply_tokens(r.body()):
		r.error_code = ApiResponse.BAD_RESPONSE
	return r


## Exchanges the refresh token. Clears both tokens when the server rejects it.
## Single flight: a call while one is under way waits for it and gets its answer. Two
## requests whose tokens expired together (the 30 s settle and a panel action) would
## otherwise both present the same refresh token; the server rotates it on the first and
## treats the second as reuse (theft), revoking the session (UNAUTHORIZED).
func refresh() -> ApiResponse:
	if _refreshing:
		var shared: ApiResponse = await refreshed
		return shared
	if refresh_token.is_empty():
		var none: ApiResponse = ApiResponse.from_http(401, "")
		none.error_code = "NO_REFRESH_TOKEN"
		return none
	_refreshing = true
	var r: ApiResponse = await request("POST", "/auth/refresh", {"refreshToken": refresh_token}, false)
	if r.is_ok():
		apply_tokens(r.body())
	elif not r.is_unreachable():
		clear_tokens()
	_refreshing = false
	refreshed.emit(r)
	return r


func request(method: String, path: String, body: Variant = null, auth: bool = true) -> ApiResponse:
	var key: String = "" if method == "GET" else Uuid.v4()
	var sent_with: String = access_token
	var r: ApiResponse = await _send(method, path, body, key, auth)
	if r.status == 0:
		sent_with = access_token
		r = await _send(method, path, body, key, auth)
	if auth and r.error_code == "TOKEN_EXPIRED":
		if access_token != sent_with and not access_token.is_empty() and not _refreshing:
			# refreshed by another request meanwhile: just send again with the new token
			r = await _send(method, path, body, key, auth)
		elif not refresh_token.is_empty() or _refreshing:
			var rr: ApiResponse = await refresh()
			if rr.is_ok():
				r = await _send(method, path, body, key, auth)
	return r


func build_headers(key: String, auth: bool) -> PackedStringArray:
	var h: PackedStringArray = PackedStringArray(["Accept: application/json", "Content-Type: application/json"])
	if auth and not access_token.is_empty():
		h.append("Authorization: Bearer %s" % access_token)
	if not key.is_empty():
		h.append("Idempotency-Key: %s" % key)
	return h


func _send(method: String, path: String, body: Variant, key: String, auth: bool) -> ApiResponse:
	sent_count += 1
	# Fastify rejects an empty body with a JSON content type: writes always send an object.
	var text: String = ""
	if method != "GET":
		text = JSON.stringify(body if body != null else {})
	var r: ApiResponse = await transport.send(method, base_url + path, build_headers(key, auth), text)
	return r
