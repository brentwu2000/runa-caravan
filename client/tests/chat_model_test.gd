extends GdUnitTestSuite
## ChatModel: history + live merge, clientId ack matching, retry-after cooldown, mute,
## report rules; MarqueeQueue: one announcement at a time, duplicates and backlog.

const ME: String = "00000000-0000-4000-8000-0000000000ff"
const OTHER: String = "00000000-0000-4000-8000-0000000000aa"

var chat: ChatModel


func _msg(id: String, sender: String, text: String, channel: String = "world") -> Dictionary:
	return {"id": id, "channel": channel, "senderId": sender if not sender.is_empty() else null, "senderName": "旅人" if not sender.is_empty() else null, "text": text, "at": 1_800_000_000_000}


func before_test() -> void:
	chat = ChatModel.new()
	chat.my_account_id = ME


func test_history_then_live_without_duplicates() -> void:
	chat.add_message(_msg("m3", OTHER, "live early"))
	chat.load_history("world", [_msg("m1", OTHER, "a"), _msg("m2", ME, "b")])
	assert_bool(chat.add_message(_msg("m2", ME, "b"))).is_false()
	assert_bool(chat.add_message(_msg("m4", OTHER, "c"))).is_true()
	var ids: Array[String] = []
	for m: Dictionary in chat.channel_messages("world"):
		ids.append(Js.s(m, "id"))
	assert_array(ids).is_equal(["m1", "m2", "m3", "m4"])


func test_keeps_the_last_200() -> void:
	for i: int in 205:
		chat.add_message(_msg("id%d" % i, OTHER, "x"))
	var list: Array[Dictionary] = chat.channel_messages("world")
	assert_int(list.size()).is_equal(200)
	assert_str(Js.s(list[0], "id")).is_equal("id5")


func test_ack_matches_the_pending_message_by_client_id() -> void:
	var c1: String = chat.begin_send("world", "  hello ", 1000)
	var c2: String = chat.begin_send("world", "second", 1001)
	assert_str(c1).is_not_equal(c2)
	assert_int(chat.visible_messages("world").size()).is_equal(2)
	assert_bool(Js.b(chat.visible_messages("world")[0], "pending")).is_true()
	assert_str(Js.s(chat.visible_messages("world")[0], "text")).is_equal("hello")
	assert_bool(chat.on_ack({"clientId": c2, "id": "m9", "at": 5})).is_true()
	assert_bool(chat.pending.has(c1)).is_true()
	assert_bool(chat.pending.has(c2)).is_false()
	assert_bool(chat.on_ack({"clientId": "unknown", "id": "m10", "at": 5})).is_false()


func test_own_broadcast_before_ack_replaces_the_pending_line() -> void:
	var c1: String = chat.begin_send("world", "hi", 1000)
	chat.add_message(_msg("m1", ME, "hi"))
	assert_int(chat.visible_messages("world").size()).is_equal(1)
	assert_bool(Js.b(chat.visible_messages("world")[0], "pending")).is_false()
	# the late ack finds nothing left to clear
	assert_bool(chat.on_ack({"clientId": c1, "id": "m1", "at": 1})).is_false()


func test_error_with_retry_after_starts_a_cooldown() -> void:
	var c1: String = chat.begin_send("world", "hi", 10_000)
	assert_bool(chat.on_error({"code": "RATE_LIMITED", "message": "x", "replyTo": "chat.send", "clientId": c1, "retryAfterSec": 3}, 10_000)).is_true()
	assert_bool(chat.pending.is_empty()).is_true()
	assert_str(chat.last_error_code).is_equal("RATE_LIMITED")
	assert_str(chat.last_error).is_equal(ErrorMessages.text("RATE_LIMITED"))
	assert_float(chat.cooldown_left_sec(11_000)).is_equal(2.0)
	assert_str(chat.send_block("world", "again", 12_999, 0)).is_equal("RATE_LIMITED")
	assert_str(chat.send_block("world", "again", 13_000, 0)).is_equal("")
	# errors about something else are not chat's
	assert_bool(chat.on_error({"code": "WS_MESSAGE_INVALID", "replyTo": null}, 0)).is_false()


func test_mute_blocks_until_its_end_in_server_time() -> void:
	chat.on_muted({"until": 2_000_000})
	assert_str(chat.send_block("world", "x", 0, 1_999_999)).is_equal("CHAT_MUTED")
	assert_str(chat.send_block("world", "x", 0, 2_000_000)).is_equal("")
	chat.on_muted({"until": 2_000_000})
	chat.on_ack({"clientId": "c", "id": "m", "at": 1})
	assert_bool(chat.is_muted(1)).is_false()


func test_unmute_push_lifts_the_mute() -> void:
	chat.on_muted({"until": 9_000_000_000_000})
	chat.on_error({"code": "CHAT_MUTED", "replyTo": "chat.send", "clientId": "c1"}, 0)
	assert_str(chat.send_block("world", "x", 0, 1_000)).is_equal("CHAT_MUTED")
	# admin unmute: the server pushes chat.muted {until: null}
	chat.on_muted({"until": null})
	assert_bool(chat.is_muted(1_000)).is_false()
	assert_str(chat.send_block("world", "x", 0, 1_000)).is_equal("")
	assert_str(chat.last_error_code).is_equal("")
	# a mute end already in the past also means unmuted
	chat.on_muted({"until": 500})
	assert_bool(chat.is_muted(1_000)).is_false()


func test_seen_ids_are_bounded_fifo() -> void:
	for i: int in ChatModel.MAX_SEEN + 50:
		chat.add_message(_msg("s%d" % i, OTHER, "x"))
	assert_int(chat.seen_count()).is_equal(ChatModel.MAX_SEEN)
	# the newest ids are still de-duplicated
	assert_bool(chat.add_message(_msg("s%d" % (ChatModel.MAX_SEEN + 49), OTHER, "x"))).is_false()
	# the oldest were forgotten (they also fell out of the 200-message window)
	assert_bool(chat.add_message(_msg("s0", OTHER, "x"))).is_true()
	assert_int(chat.seen_count()).is_equal(ChatModel.MAX_SEEN)


func test_channel_and_text_blocks() -> void:
	assert_str(chat.send_block("system", "x", 0, 0)).is_equal("CHAT_CHANNEL_READ_ONLY")
	assert_str(chat.send_block("guild", "x", 0, 0)).is_equal("GUILD_REQUIRED")
	assert_str(chat.send_block("world", "   ", 0, 0)).is_equal("CHAT_TEXT_INVALID")
	assert_str(chat.send_block("world", "字".repeat(201), 0, 0)).is_equal("CHAT_TEXT_INVALID")
	assert_str(chat.send_block("world", "字".repeat(200), 0, 0)).is_equal("")


func test_unanswered_sends_expire() -> void:
	chat.begin_send("world", "lost", 1000)
	chat.expire_pending(1000 + ChatModel.ACK_TIMEOUT_MS)
	assert_int(chat.pending.size()).is_equal(1)
	chat.expire_pending(1001 + ChatModel.ACK_TIMEOUT_MS)
	assert_bool(chat.pending.is_empty()).is_true()
	assert_str(chat.last_error_code).is_equal("CHAT_NO_ACK")


func test_report_only_others_player_messages() -> void:
	assert_bool(chat.can_report(_msg("1", OTHER, "x"))).is_true()
	assert_bool(chat.can_report(_msg("2", ME, "x"))).is_false()
	assert_bool(chat.can_report(_msg("3", "", "公告", "system"))).is_false()


func test_line_format_is_plain_text() -> void:
	var m: Dictionary = _msg("1", OTHER, "[b]hi[/b]")
	m["at"] = 0
	assert_str(ChatModel.line(m)).is_equal("旅人：[b]hi[/b]")
	assert_str(ChatModel.line({"channel": "system", "senderId": null, "text": "MVP!", "at": 0})).is_equal("【系統】MVP!")
	# 2027-01-11 04:00:00 UTC -> 12:00 in UTC+8
	var at: Dictionary = _msg("2", OTHER, "x")
	at["at"] = Time.get_unix_time_from_datetime_string("2027-01-11T04:00:00") * 1000
	assert_str(ChatModel.line(at)).starts_with("[12:00] ")


# ------------------------------------------------------------------ marquee

func test_marquee_plays_one_at_a_time() -> void:
	var q: MarqueeQueue = MarqueeQueue.new()
	assert_str(q.update(0)).is_equal("")
	assert_bool(q.push("a", "第一則")).is_true()
	assert_bool(q.push("b", "第二則")).is_true()
	assert_bool(q.push("a", "第一則")).is_false()
	assert_bool(q.push("", "  ")).is_false()
	assert_str(q.update(100)).is_equal("第一則")
	var d: int = MarqueeQueue.duration_ms("第一則")
	assert_int(d).is_equal(MarqueeQueue.MIN_SHOW_MS)
	assert_str(q.update(100 + d - 1)).is_equal("第一則")
	assert_float(q.progress(100 + d / 2)).is_equal_approx(0.5, 0.01)
	assert_str(q.update(100 + d)).is_equal("第二則")
	assert_str(q.update(100 + d * 3)).is_equal("")


func test_marquee_long_text_stays_longer_and_backlog_is_capped() -> void:
	var long_text: String = "公".repeat(100)
	assert_int(MarqueeQueue.duration_ms(long_text)).is_equal(100 * MarqueeQueue.MS_PER_CHAR + 4000)
	var q: MarqueeQueue = MarqueeQueue.new()
	for i: int in 10:
		q.push("id%d" % i, "公告 %d" % i)
	assert_int(q.queued()).is_equal(MarqueeQueue.MAX_QUEUED)
	assert_str(q.update(0)).is_equal("公告 4")


func test_marquee_seen_ids_are_bounded_fifo() -> void:
	var q: MarqueeQueue = MarqueeQueue.new()
	for i: int in MarqueeQueue.MAX_SEEN + 20:
		q.push("id%d" % i, "公告")
	assert_int(q.seen_count()).is_equal(MarqueeQueue.MAX_SEEN)
	assert_bool(q.push("id%d" % (MarqueeQueue.MAX_SEEN + 19), "公告")).is_false()
	assert_bool(q.push("id0", "公告")).is_true()
	assert_int(q.seen_count()).is_equal(MarqueeQueue.MAX_SEEN)
