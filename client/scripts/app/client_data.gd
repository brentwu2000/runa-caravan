class_name ClientData
extends RefCounted
## Display-only records from res://data/*.json (written by `pnpm export-client-data`):
## names and art fields, never rates or formulas.

const TABLES: Array[String] = [
	"monsters", "cards", "legendaries", "items", "classes", "maps", "skills", "runes",
	"affixes", "regions", "rarities", "ui", "guild_techs", "card_pages", "summons",
]

var _tables: Dictionary = {}
## Records in file order, per table.
var _rows: Dictionary = {}


static func load_default() -> ClientData:
	var d: ClientData = ClientData.new()
	for t: String in TABLES:
		d.add_table(t, FileAccess.get_file_as_string("res://data/%s.json" % t))
	return d


func add_table(table: String, text: String) -> void:
	var by_id: Dictionary = {}
	var list: Array[Dictionary] = []
	var parsed: Variant = Js.parse(text)
	if parsed is Array:
		var rows: Array = parsed
		for r: Dictionary in Js.dicts(rows):
			by_id[Js.s(r, "id")] = r
			list.append(r)
	_tables[table] = by_id
	_rows[table] = list


func record(table: String, id: String) -> Dictionary:
	return Js.dict(Js.dict(_tables, table), id)


## All records of a table in file order.
func rows(table: String) -> Array[Dictionary]:
	var v: Variant = _rows.get(table, null)
	if v is Array:
		var a: Array = v
		var out: Array[Dictionary] = []
		out.assign(a)
		return out
	return []


## Display name (zh-TW), falling back to the id.
func name_of(table: String, id: String) -> String:
	return Js.s(record(table, id), "name", id)
