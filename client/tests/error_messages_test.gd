extends GdUnitTestSuite
## Error code -> zh-TW message table (ARCHITECTURE 3).

## Every code the server throws (AppError in apps/server, core character errors upper-cased).
const SERVER_CODES: Array[String] = [
	"ACCOUNT_BANNED", "ALREADY_IDENTIFIED", "BAD_AFFIX_INDEX", "BAD_REQUEST", "CARD_NOT_OWNED",
	"CARD_WRONG_SLOT", "CHARACTER_NOT_FOUND", "CLASS_CANNOT_USE", "IDEMPOTENCY_IN_PROGRESS",
	"IDEMPOTENCY_KEY_INVALID", "IDEMPOTENCY_KEY_MISMATCH", "IDEMPOTENCY_KEY_REQUIRED", "INTERNAL_ERROR",
	"INVALID_REFRESH_TOKEN", "INVENTORY_FULL", "ITEM_NOT_FOUND", "ITEM_NOT_IN_INVENTORY",
	"ITEM_UNIDENTIFIED", "MAP_LOCKED", "MAX_SOCKETS", "NOTHING_TO_RESET", "NOT_ENOUGH_CARDS",
	"NOT_ENOUGH_GOLD", "NOT_ENOUGH_MATERIALS", "NOT_ENOUGH_POINTS", "NOT_FOUND", "NO_AFFIX_AVAILABLE",
	"NO_FREE_SOCKET", "PAYLOAD_TOO_LARGE", "PLAYER_NOT_FOUND", "RARITY_TOO_LOW", "RATE_LIMITED",
	"REFINE_MAX_LEVEL", "REFORGE_LOCKED", "REFRESH_TOKEN_REUSED", "RUNE_NOT_OWNED", "SETTLE_REQUIRED",
	"SETTLE_TOO_SOON", "SKILL_MAX_LEVEL", "SLOT_EMPTY", "STEAM_TICKET_INVALID", "STEAM_UNAVAILABLE",
	"TOKEN_EXPIRED", "UNAUTHORIZED", "UNKNOWN_AFFIX", "UNKNOWN_CARD", "UNKNOWN_CLASS", "UNKNOWN_MAP",
	"UNSUPPORTED_MEDIA_TYPE", "VALIDATION_ERROR", "WRONG_SLOT",
	"UNKNOWN_ATTRIBUTE", "INVALID_AMOUNT", "CLASS_DISABLED", "NOT_NEXT_CLASS", "LEVEL_TOO_LOW",
	"UNKNOWN_SKILL", "WRONG_CLASS", "REQUIRES_NOT_MET", "NOT_ACTIVE_SKILL", "SKILL_NOT_LEARNED",
	"TOO_MANY_RUNES", "UNKNOWN_RUNE", "DUPLICATE_RUNE", "RUNE_NOT_APPLICABLE", "RUNES_EXCLUSIVE",
	"DUPLICATE_SKILL", "TOO_MANY_SKILLS",
	"NETWORK_ERROR", "BAD_RESPONSE",
]


func test_every_server_code_has_a_message() -> void:
	var missing: Array[String] = []
	for c: String in SERVER_CODES:
		if not ErrorMessages.has_code(c):
			missing.append(c)
	assert_array(missing).is_empty()


func test_known_codes_are_localized() -> void:
	assert_str(ErrorMessages.text("INVENTORY_FULL")).is_equal("背包已滿")
	assert_str(ErrorMessages.text("MAP_LOCKED")).is_equal("這張地圖還沒解鎖")
	assert_str(ErrorMessages.text("NOT_ENOUGH_GOLD")).is_equal("金幣不足")


func test_unknown_codes_fall_back_with_the_code() -> void:
	assert_str(ErrorMessages.text("SOMETHING_NEW")).is_equal("操作失敗（SOMETHING_NEW）")
	assert_str(ErrorMessages.text("HTTP_500")).is_equal("伺服器回應錯誤（500）")


func test_messages_are_chinese_not_codes() -> void:
	for k: String in ErrorMessages.TABLE.keys():
		var m: String = ErrorMessages.TABLE[k]
		assert_bool(m.is_empty()).is_false()
		assert_bool(m.contains("_")).is_false()
