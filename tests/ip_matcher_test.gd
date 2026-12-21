extends GdUnitTestSuite
## Synthetic terms only: real blocklist words must never appear in the repo.

var matcher: IpMatcher


func before_test() -> void:
	var content: String = "# comment\n\nZorbleck\nGrand Wobble\n測試詞\n"
	matcher = IpMatcher.new(IpMatcher.parse_blocklist(content))


func test_parse_skips_comments_and_blanks() -> void:
	assert_array(matcher.terms).contains_exactly(["Zorbleck", "Grand Wobble", "測試詞"])


func test_ascii_terms_match_whole_words_case_insensitive() -> void:
	assert_array(matcher.match_line("a zorbleck here")).contains_exactly(["Zorbleck"])
	assert_array(matcher.match_line("ZORBLECK")).contains_exactly(["Zorbleck"])
	assert_array(matcher.match_line("Zorblecks")).is_empty()
	assert_array(matcher.match_line("grand   wobble")).contains_exactly(["Grand Wobble"])


func test_identifiers_are_split() -> void:
	assert_array(matcher.match_line("var zorbleck_id: int = 1")).contains_exactly(["Zorbleck"])
	assert_array(matcher.match_line("zorbleckSprite")).contains_exactly(["Zorbleck"])
	assert_array(matcher.match_line("grand_wobble_boss")).contains_exactly(["Grand Wobble"])
	assert_array(matcher.match_line("GrandWobble")).contains_exactly(["Grand Wobble"])
	assert_array(matcher.match_line("zorblecksprite")).is_empty()


func test_cjk_terms_match_as_substrings() -> void:
	assert_array(matcher.match_line("這是測試詞喔")).contains_exactly(["測試詞"])
