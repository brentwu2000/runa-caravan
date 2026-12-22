class_name ApiTransport
extends RefCounted
## Sends one HTTP request. HttpTransport does it for real; tests substitute a fake.
## Callers always `await` send(): implementations may be coroutines.


func send(_method: String, _url: String, _headers: PackedStringArray, _body: String) -> ApiResponse:
	return ApiResponse.network_error("no transport")
