class_name ClientData
extends RefCounted
## Display-only records from res://data/*.json (written by `pnpm export-client-data`):
## names and art fields, never rates or formulas.

var _tables: Dictionary = {}


static func load_default() -> ClientData:
	var d: ClientData = ClientData.new()
	for t: String in ["monsters", "cards", "legendaries", "items", "classes", "maps"]:
		d.add_table(t, FileAccess.get_file_as_string("res://data/%s.json" % t))
	return d


func add_table(table: String, text: String) -> void:
	var by_id: Dictionary = {}
	var parsed: Variant = Js.parse(text)
	if parsed is Array:
		var rows: Array = parsed
		for r: Dictionary in Js.dicts(rows):
			by_id[Js.s(r, "id")] = r
	_tables[table] = by_id


func record(table: String, id: String) -> Dictionary:
	return Js.dict(Js.dict(_tables, table), id)


## Display name (zh-TW), falling back to the id.
func name_of(table: String, id: String) -> String:
	return Js.s(record(table, id), "name", id)
