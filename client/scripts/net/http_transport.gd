class_name HttpTransport
extends ApiTransport
## ApiTransport over HTTPRequest nodes (one per request, freed afterwards).

var timeout_sec: float = 10.0
var _host: Node


func _init(host: Node) -> void:
	_host = host


func send(method: String, url: String, headers: PackedStringArray, body: String) -> ApiResponse:
	var req: HTTPRequest = HTTPRequest.new()
	req.timeout = timeout_sec
	req.use_threads = false
	_host.add_child(req)
	var m: HTTPClient.Method = HTTPClient.METHOD_GET
	match method:
		"POST":
			m = HTTPClient.METHOD_POST
		"PUT":
			m = HTTPClient.METHOD_PUT
		"PATCH":
			m = HTTPClient.METHOD_PATCH
		"DELETE":
			m = HTTPClient.METHOD_DELETE
	var err: Error = req.request(url, headers, m, body)
	if err != OK:
		req.queue_free()
		return ApiResponse.network_error("request failed to start (%s)" % error_string(err))
	var res: Array = await req.request_completed
	req.queue_free()
	var result: int = res[0]
	var code: int = res[1]
	var hdrs: PackedStringArray = res[2]
	var raw: PackedByteArray = res[3]
	if result != HTTPRequest.RESULT_SUCCESS:
		return ApiResponse.network_error("http result %d" % result)
	return ApiResponse.from_http(code, raw.get_string_from_utf8(), hdrs)
