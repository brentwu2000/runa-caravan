class_name ApiResponse
extends RefCounted
## One REST result. Errors follow ARCHITECTURE 3:
## `{ "error": { "code": "UPPER_SNAKE", "message": "..." } }`.
## Transport failures (no connection, timeout) have status 0 and code NETWORK_ERROR.

const NETWORK_ERROR: String = "NETWORK_ERROR"
const BAD_RESPONSE: String = "BAD_RESPONSE"

var status: int = 0
## Parsed JSON body of a 2xx response.
var data: Variant = null
var error_code: String = ""
var error_message: String = ""
## Optional `error.details` object of an error body (e.g. an allowed price range); {} if none.
var error_details: Dictionary = {}
## Seconds from a Retry-After header (0 = none).
var retry_after_sec: int = 0


func is_ok() -> bool:
	return status >= 200 and status < 300 and error_code.is_empty()


## The server could not be reached (or a proxy says it is down): the client goes offline.
func is_unreachable() -> bool:
	return status == 0 or status == 502 or status == 503 or status == 504


## The body as a dictionary ({} when it is not one).
func body() -> Dictionary:
	if data is Dictionary:
		var d: Dictionary = data
		return d
	return {}


static func network_error(message: String) -> ApiResponse:
	var r: ApiResponse = ApiResponse.new()
	r.status = 0
	r.error_code = NETWORK_ERROR
	r.error_message = message
	return r


## Builds a response from an HTTP status, body text and raw "Name: value" headers.
static func from_http(code: int, text: String, headers: PackedStringArray = PackedStringArray()) -> ApiResponse:
	var r: ApiResponse = ApiResponse.new()
	r.status = code
	for h: String in headers:
		if h.to_lower().begins_with("retry-after:"):
			r.retry_after_sec = h.substr(h.find(":") + 1).strip_edges().to_int()
	var parsed: Variant = Js.parse(text)
	if code >= 200 and code < 300:
		if parsed == null and not text.strip_edges().is_empty():
			r.error_code = BAD_RESPONSE
			r.error_message = "response is not JSON"
		r.data = parsed
		return r
	var err: Dictionary = {}
	if parsed is Dictionary:
		var top: Dictionary = parsed
		err = Js.dict(top, "error")
	r.error_code = Js.s(err, "code", "HTTP_%d" % code)
	r.error_message = Js.s(err, "message", "HTTP %d" % code)
	r.error_details = Js.dict(err, "details")
	return r
