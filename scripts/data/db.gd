class_name GameDb
extends RefCounted
## Read-only game database: loads data/*.json, validates with Schema, checks
## cross-file references, then freezes every record.
##   var db: GameDb = GameDb.load_dir("res://data")
##   if not db.errors.is_empty(): ...

var errors: Array[String] = []
## kind -> (id -> record)
var _tables: Dictionary = {}
## config kind -> config object
var _configs: Dictionary = {}


static func load_dir(dir: String) -> GameDb:
	var db: GameDb = GameDb.new()
	var schema: Schema = Schema.new()
	var files: Dictionary[String, String] = {}
	files.merge(Schema.REQUIRED_FILES)
	files.merge(Schema.OPTIONAL_FILES)
	for file_name: String in files:
		var kind: String = files[file_name]
		var path: String = dir.path_join(file_name)
		if not FileAccess.file_exists(path):
			if Schema.REQUIRED_FILES.has(file_name):
				db.errors.append("%s: missing required data file" % file_name)
			db._tables[kind] = {}
			continue
		var json: JSON = JSON.new()
		if json.parse(FileAccess.get_file_as_string(path)) != OK:
			db.errors.append("%s:%d: JSON parse error: %s"
					% [file_name, json.get_error_line(), json.get_error_message()])
			db._tables[kind] = {}
			continue
		db._tables[kind] = schema.validate_file(file_name, kind, json.data)
	for file_name: String in Schema.CONFIG_FILES:
		var kind: String = Schema.CONFIG_FILES[file_name]
		var path: String = dir.path_join(file_name)
		db._configs[kind] = {}
		if not FileAccess.file_exists(path):
			db.errors.append("%s: missing required data file" % file_name)
			continue
		var json: JSON = JSON.new()
		if json.parse(FileAccess.get_file_as_string(path)) != OK:
			db.errors.append("%s:%d: JSON parse error: %s"
					% [file_name, json.get_error_line(), json.get_error_message()])
			continue
		db._configs[kind] = schema.validate_config(file_name, kind, json.data)
	schema.check_references(db._tables)
	schema.check_config_references(db._configs, db._tables)
	db.errors.append_array(schema.errors)
	for kind: String in db._tables:
		_freeze(db._tables[kind])
	for kind: String in db._configs:
		_freeze(db._configs[kind])
	return db


static func _freeze(v: Variant) -> void:
	if v is Dictionary:
		var d: Dictionary = v
		for k: Variant in d:
			_freeze(d[k])
		d.make_read_only()
	elif v is Array:
		var a: Array = v
		for x: Variant in a:
			_freeze(x)
		a.make_read_only()


func get_record(kind: String, id: String) -> Dictionary:
	var table: Dictionary = _tables.get(kind, {})
	return table.get(id, {})


func has_record(kind: String, id: String) -> bool:
	var table: Dictionary = _tables.get(kind, {})
	return table.has(id)


func ids(kind: String) -> Array[String]:
	var out: Array[String] = []
	var table: Dictionary = _tables.get(kind, {})
	for id: String in table:
		out.append(id)
	return out


func count(kind: String) -> int:
	var table: Dictionary = _tables.get(kind, {})
	return table.size()


func get_region(id: String) -> Dictionary: return get_record("region", id)
func get_class_def(id: String) -> Dictionary: return get_record("class", id)
func get_skill(id: String) -> Dictionary: return get_record("skill", id)
func get_rune(id: String) -> Dictionary: return get_record("rune", id)
func get_monster(id: String) -> Dictionary: return get_record("monster", id)
func get_map(id: String) -> Dictionary: return get_record("map", id)
func get_card(id: String) -> Dictionary: return get_record("card", id)
func get_drop_table(id: String) -> Dictionary: return get_record("drop_table", id)
func get_item(id: String) -> Dictionary: return get_record("item", id)
func get_affix(id: String) -> Dictionary: return get_record("affix", id)
func get_legendary(id: String) -> Dictionary: return get_record("legendary", id)
func get_attribute_passive(id: String) -> Dictionary: return get_record("attribute_passive", id)


## Single-object config (e.g. "progression"); empty if missing.
func get_config(kind: String) -> Dictionary:
	return _configs.get(kind, {})


func progression() -> Dictionary:
	return get_config("progression")


## Skills of one class, in data-file order.
func skills_for_class(class_id: String) -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	var table: Dictionary = _tables.get("skill", {})
	for id: String in table:
		var s: Dictionary = table[id]
		if s.get("classId") == class_id:
			out.append(s)
	return out
