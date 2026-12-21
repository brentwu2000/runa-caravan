class_name FileWalk
extends RefCounted
## Recursively lists files under res:// directories for the command-line tools.

const SKIP_DIRS: Array[String] = [".godot", ".git", "addons", "reports"]


static func list_files(root: String, extensions: Array[String] = []) -> Array[String]:
	var out: Array[String] = []
	_walk(root, extensions, out)
	out.sort()
	return out


static func _walk(dir_path: String, extensions: Array[String], out: Array[String]) -> void:
	var dir: DirAccess = DirAccess.open(dir_path)
	if dir == null:
		return
	for sub: String in dir.get_directories():
		if SKIP_DIRS.has(sub):
			continue
		_walk(dir_path.path_join(sub), extensions, out)
	for file_name: String in dir.get_files():
		if extensions.is_empty() or extensions.has(file_name.get_extension()):
			out.append(dir_path.path_join(file_name))
