extends GdUnitTestSuite

var rules: LintRules = LintRules.new()


func test_global_random_calls_are_flagged() -> void:
	assert_array(rules.check_line("var x: float = randf()", false)).has_size(1)
	assert_array(rules.check_line("randomize()", false)).has_size(1)
	assert_array(rules.check_line("var i: int = randi_range(1, 6)", false)).has_size(1)
	assert_array(rules.check_line("var m: String = list.pick_random()", false)).has_size(1)
	assert_array(rules.check_line("list.shuffle()", false)).has_size(1)
	assert_array(rules.check_line("var y: float = @GlobalScope.randf()", false)).has_size(1)


func test_rng_object_calls_and_comments_are_allowed() -> void:
	assert_array(rules.check_line("var x: float = rng.randf()", false)).is_empty()
	assert_array(rules.check_line("var x: int = 1 # randf() is banned", false)).is_empty()
	assert_array(rules.check_line("var s: String = \"#\" + str(1)", false)).is_empty()


func test_core_restrictions_only_apply_in_core() -> void:
	assert_array(rules.check_line("extends Node2D", true)).has_size(1)
	assert_array(rules.check_line("var t: SceneTree = get_tree()", true)).has_size(1)
	assert_array(rules.check_line("await something", true)).has_size(1)
	assert_array(rules.check_line("var w: int = OS.get_processor_count()", true)).has_size(1)
	assert_array(rules.check_line("extends Node2D", false)).is_empty()
	assert_array(rules.check_line("extends RefCounted", true)).is_empty()
	assert_array(rules.check_line("var e: InputEvent = null", true)).is_empty()
