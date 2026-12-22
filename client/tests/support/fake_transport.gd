class_name FakeTransport
extends ApiTransport
## Test double: answers from `routes` ("METHOD /path" -> Array of responses, consumed in
## order; the last one repeats) and records every call.

var calls: Array[Dictionary] = []
var routes: Dictionary = {}
## When true every request fails like a dead server (connection refused).
var down: bool = false


func on(method_path: String, responses: Array[ApiResponse]) -> void:
	routes[method_path] = responses


static func ok(body: Dictionary, code: int = 200) -> ApiResponse:
	return ApiResponse.from_http(code, JSON.stringify(body))


static func err(code: int, error_code: String, extra_headers: PackedStringArray = PackedStringArray()) -> ApiResponse:
	return ApiResponse.from_http(code, JSON.stringify({"error": {"code": error_code, "message": error_code.to_lower()}}), extra_headers)


func send(method: String, url: String, headers: PackedStringArray, body: String) -> ApiResponse:
	var path: String = url.substr(url.find("/v1") + 3) if url.contains("/v1") else url
	calls.append({"method": method, "path": path, "headers": headers, "body": body})
	if down:
		return ApiResponse.network_error("connection refused")
	var key: String = "%s %s" % [method, path]
	if not routes.has(key):
		return ApiResponse.from_http(404, "")
	var list: Array[ApiResponse] = routes[key]
	if list.size() > 1:
		return list.pop_front()
	return list[0]


func header(call_index: int, name: String) -> String:
	var h: PackedStringArray = calls[call_index]["headers"]
	for line: String in h:
		if line.to_lower().begins_with(name.to_lower() + ":"):
			return line.substr(line.find(":") + 1).strip_edges()
	return ""


func paths() -> Array[String]:
	var out: Array[String] = []
	for c: Dictionary in calls:
		out.append("%s %s" % [c["method"], c["path"]])
	return out
