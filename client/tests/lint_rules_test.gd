extends GdUnitTestSuite

var rules: LintRules = LintRules.new()


func test_random_banned_in_net_and_ui() -> void:
	assert_array(rules.check_line("var x: float = randf()", true)).has_size(1)
	assert_array(rules.check_line("randomize()", true)).has_size(1)
	assert_array(rules.check_line("var i: int = randi_range(1, 6)", true)).has_size(1)
	assert_array(rules.check_line("var m: String = list.pick_random()", true)).has_size(1)
	assert_array(rules.check_line("list.shuffle()", true)).has_size(1)
	assert_array(rules.check_line("var y: float = @GlobalScope.randf()", true)).has_size(1)
	assert_array(rules.check_line("var r: RandomNumberGenerator = null", true)).has_size(1)


func test_comments_and_strings_ignored() -> void:
	assert_array(rules.check_line("var x: int = 1 # randf() is banned", true)).is_empty()
	assert_array(rules.check_line("var s: String = \"#\" + str(1)", true)).is_empty()


func test_render_may_use_random() -> void:
	assert_array(rules.check_line("var x: float = randf()", false)).is_empty()


func test_restricted_dirs() -> void:
	assert_bool(LintRules.is_restricted("res://scripts/net/api.gd")).is_true()
	assert_bool(LintRules.is_restricted("res://scripts/ui/panel.gd")).is_true()
	assert_bool(LintRules.is_restricted("res://scripts/render/fx.gd")).is_false()
