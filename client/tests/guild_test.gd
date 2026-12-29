extends GdUnitTestSuite
## M11 client: GuildModel (roles -> actions, guild.update -> refetch, pool view, tech rows
## from client data), Online's guild REST / WS glue over fakes, the guild pages in the
## panel, and the zh-TW messages of the guild error codes.

const ME: String = "00000000-0000-4000-8000-0000000000ff"
const B: String = "00000000-0000-4000-8000-0000000000bb"
const C: String = "00000000-0000-4000-8000-0000000000cc"
const GID: String = "00000000-0000-4000-8000-00000000099a"


static func detail(role: String) -> Dictionary:
	return {
		"id": GID, "name": "<b>星砂</b>旅團", "level": 1, "memberCount": 3, "memberCap": 28,
		"leaderName": "我自己", "createdAt": 1, "funds": 1200, "maxLevel": 3, "nextLevelCost": 3000,
		"techs": {"caravan_lore": 1},
		"members": [
			{"accountId": ME, "displayName": "我自己", "role": role, "level": 25, "contribution": 900, "joinedAt": 1},
			{"accountId": B, "displayName": "乙", "role": "officer", "level": 21, "contribution": 300, "joinedAt": 2},
			{"accountId": C, "displayName": "丙", "role": "member", "level": 20, "contribution": 0, "joinedAt": 3},
		],
		"myRole": role,
		"applications": [{"accountId": "00000000-0000-4000-8000-0000000000dd", "displayName": "丁", "level": 22, "at": 4}] if role != "member" else [],
	}


static func boss_status() -> Dictionary:
	return {
		"guildId": GID, "serverTime": 1_000_000, "weekResetsAt": 1_000_000 + 3 * 86_400_000 + 3_600_000,
		"dayResetsAt": 1_000_000 + 3_661_000, "attemptsPerDay": 3, "attemptsLeft": 2,
		"pool": {"week": "2026-W52", "stage": 0, "enhanced": false, "poolMax": 5_000_000, "poolRemaining": 4_000_000, "totalDamage": 1_000_000},
		"ranking": [{"rank": 1, "accountId": ME, "displayName": "我自己", "damage": 1_000_000, "attempts": 1}],
		"myAttempts": [{"attemptId": "a1", "at": 1, "stage": 0, "damage": 1_000_000, "seconds": 60.0, "defeated": false}],
		"lastReward": null,
	}


# ------------------------------------------------------------------ view model

func test_roles_map_to_allowed_actions() -> void:
	assert_array(GuildModel.allowed_actions("member")).is_equal(["donate", "leave", "attack"])
	assert_array(GuildModel.allowed_actions("officer")).is_equal(["donate", "leave", "attack", "level_up", "tech"])
	assert_array(GuildModel.allowed_actions("leader")).is_equal(["donate", "leave", "attack", "level_up", "tech"])
	assert_bool(GuildModel.can("officer", "approve")).is_true()
	assert_bool(GuildModel.can("member", "approve")).is_false()
	assert_bool(GuildModel.can("officer", "kick")).is_false()
	assert_bool(GuildModel.can("", "donate")).is_false()
	var g: Dictionary = detail("leader")
	var members: Array[Dictionary] = Js.dicts(Js.arr(g, "members"))
	# nobody acts on themselves; the leader promotes members, demotes officers
	assert_array(GuildModel.member_actions("leader", ME, members[0])).is_empty()
	assert_array(GuildModel.member_actions("leader", ME, members[1])).is_equal(["demote", "transfer", "kick"])
	assert_array(GuildModel.member_actions("leader", ME, members[2])).is_equal(["promote", "transfer", "kick"])
	assert_array(GuildModel.member_actions("officer", ME, members[2])).is_empty()
	assert_array(GuildModel.member_actions("member", ME, members[1])).is_empty()
	assert_str(GuildModel.role_name("officer")).is_equal("幹部")


func test_model_loads_mine_actions_and_leaving() -> void:
	var m: GuildModel = GuildModel.new()
	m.my_account_id = ME
	var seen: Array[int] = [0]
	m.changed.connect(func() -> void: seen[0] += 1)
	m.load_mine({"guild": null, "applications": [{"guildId": GID, "name": "x", "at": 1}]})
	assert_bool(m.loaded).is_true()
	assert_bool(m.in_guild()).is_false()
	assert_bool(m.has_applied(GID)).is_true()
	m.apply_action({"guild": detail("officer"), "state": null})
	assert_str(m.my_role()).is_equal("officer")
	m.load_boss(boss_status())
	assert_bool(m.boss.is_empty()).is_false()
	# a detail without myRole means the caller is out: boss data of that guild goes too
	var out: Dictionary = detail("member")
	out["myRole"] = null
	m.load_detail(out)
	assert_bool(m.in_guild()).is_false()
	assert_bool(m.boss.is_empty()).is_true()
	assert_int(seen[0]).is_equal(4)


func test_guild_update_reasons_pick_the_refetch() -> void:
	assert_array(GuildModel.refetch_for({"guildId": GID, "reason": "boss", "accountId": B}, ME, GID)).is_equal(["boss"])
	assert_array(GuildModel.refetch_for({"guildId": GID, "reason": "boss_settled", "accountId": B}, ME, GID)).is_equal(["boss"])
	assert_array(GuildModel.refetch_for({"guildId": GID, "reason": "donation", "accountId": B}, ME, GID)).is_equal(["guild"])
	assert_array(GuildModel.refetch_for({"guildId": GID, "reason": "application", "accountId": C}, ME, GID)).is_equal(["guild"])
	# about me (approved, rejected, kicked) or another guild: the own membership reloads
	assert_array(GuildModel.refetch_for({"guildId": GID, "reason": "joined", "accountId": ME}, ME, "")).is_equal(["mine"])
	assert_array(GuildModel.refetch_for({"guildId": GID, "reason": "kicked", "accountId": ME}, ME, GID)).is_equal(["mine"])
	assert_array(GuildModel.refetch_for({"guildId": GID, "reason": "disbanded", "accountId": B}, ME, GID)).is_equal(["mine"])
	assert_array(GuildModel.refetch_for({"guildId": GID, "reason": "boss", "accountId": B}, ME, "")).is_empty()


func test_pool_view_attack_text_and_numbers() -> void:
	var v: Dictionary = GuildModel.pool_view(Js.dict(boss_status(), "pool"))
	assert_float(Js.f(v, "pct")).is_equal_approx(0.8, 0.0001)
	assert_str(Js.s(v, "hp")).is_equal("4,000,000 / 5,000,000")
	assert_str(Js.s(v, "stage")).is_equal("一般版")
	assert_str(Js.s(v, "total")).is_equal("本週總傷害 1,000,000")
	var enh: Dictionary = GuildModel.pool_view({"stage": 2, "enhanced": true, "poolMax": 10_000_000, "poolRemaining": 0})
	assert_str(Js.s(enh, "stage")).is_equal("強化版（本週已擊倒 2 次）")
	assert_float(Js.f(enh, "pct")).is_equal(0.0)
	assert_float(Js.f(GuildModel.pool_view({}), "pct")).is_equal(0.0)
	assert_str(GuildModel.attack_text({"damage": 1234567, "seconds": 60.0, "defeated": true})).is_equal("對公會 Boss 造成 1,234,567 傷害（60 秒），擊倒了 Boss！接下來是強化版")
	assert_str(GuildModel.num(999)).is_equal("999")
	assert_str(GuildModel.num(-1000)).is_equal("-1,000")
	assert_str(GuildModel.duration(3661.0)).is_equal("01:01:01")
	assert_str(GuildModel.duration(3 * 86400.0 + 5.0)).is_equal("3 天 00:00:05")
	assert_str(GuildModel.duration(-5.0)).is_equal("00:00:00")
	var names: ClientData = ClientData.load_default()
	var rw: String = GuildModel.reward_text({"week": "2026-W51", "defeats": 1, "damage": 5000, "materials": {"guildCoin": 600}, "runes": []}, names)
	assert_str(rw).is_equal("第 51 週（12/14–12/20）：擊倒 1 次、個人傷害 5,000 → 公會幣 ×600")


func test_boss_attack_and_live_update_move_the_pool() -> void:
	var m: GuildModel = GuildModel.new()
	m.my_account_id = ME
	m.load_mine({"guild": detail("member"), "applications": []})
	m.load_boss(boss_status())
	m.apply_attack({"attemptId": "a2", "attemptsLeft": 1, "stage": 0, "damage": 500_000, "seconds": 60.0, "defeated": false,
			"pool": {"week": "2026-W52", "stage": 0, "enhanced": false, "poolMax": 5_000_000, "poolRemaining": 3_500_000, "totalDamage": 1_500_000}})
	assert_int(Js.i(m.boss, "attemptsLeft")).is_equal(1)
	assert_int(Js.arr(m.boss, "myAttempts").size()).is_equal(2)
	assert_int(Js.i(Js.dict(m.boss, "pool"), "poolRemaining")).is_equal(3_500_000)
	m.apply_boss_update({"guildId": GID, "reason": "boss", "accountId": B, "by": B,
			"boss": {"week": "2026-W52", "stage": 1, "enhanced": true, "poolMax": 10_000_000, "poolRemaining": 10_000_000, "totalDamage": 5_000_000, "displayName": "乙", "damage": 3_500_000, "defeated": true}})
	var pool: Dictionary = Js.dict(m.boss, "pool")
	assert_bool(Js.b(pool, "enhanced")).is_true()
	assert_int(Js.i(pool, "poolMax")).is_equal(10_000_000)
	assert_str(m.boss_feed[0]).is_equal("乙 造成 3,500,000 傷害，擊倒了 Boss！")
	# another guild's update is ignored
	m.apply_boss_update({"guildId": "other", "reason": "boss", "boss": {"poolRemaining": 1}})
	assert_int(Js.i(Js.dict(m.boss, "pool"), "poolRemaining")).is_equal(10_000_000)


func test_tech_rows_from_exported_display_data() -> void:
	var rows: Array[Dictionary] = GuildModel.tech_rows(detail("leader"), ClientData.load_default())
	assert_int(rows.size()).is_equal(3)
	assert_str(Js.s(rows[0], "id")).is_equal("caravan_lore")
	assert_str(Js.s(rows[0], "name")).is_equal("旅團見聞")
	assert_int(Js.i(rows[0], "level")).is_equal(1)
	assert_str(Js.s(rows[0], "current")).is_equal("經驗 +2%")
	assert_str(Js.s(rows[0], "next")).is_equal("經驗 +4%")
	assert_int(Js.i(rows[0], "cost")).is_equal(2500)
	assert_bool(Js.b(rows[0], "unlocked")).is_true()
	# guild level 1: the level-2 and level-3 techs stay locked
	assert_bool(Js.b(rows[1], "unlocked")).is_false()
	assert_int(Js.i(rows[2], "unlockLevel")).is_equal(3)
	assert_str(Js.s(rows[1], "current")).is_equal("尚無效果")


func test_every_guild_error_code_has_a_message() -> void:
	for code: String in [
		"GUILD_NOT_FOUND", "GUILD_NAME_INVALID", "GUILD_NAME_TAKEN", "GUILD_LEVEL_TOO_LOW",
		"GUILD_ALREADY_MEMBER", "GUILD_NOT_MEMBER", "GUILD_PERMISSION_DENIED", "GUILD_MEMBER_NOT_FOUND",
		"GUILD_INVALID_TARGET", "GUILD_APPLICATION_EXISTS", "GUILD_APPLICATIONS_LIMIT",
		"GUILD_APPLICATION_NOT_FOUND", "GUILD_FULL", "GUILD_OFFICERS_FULL", "GUILD_LEADER_MUST_TRANSFER",
		"DONATION_AMOUNT_INVALID", "GUILD_NOT_ENOUGH_FUNDS", "GUILD_MAX_LEVEL", "GUILD_TECH_UNKNOWN",
		"GUILD_TECH_LOCKED", "GUILD_TECH_MAX_LEVEL", "GUILD_BOSS_NO_ATTEMPTS", "GUILD_BOSS_WEEK_CLOSED",
	]:
		assert_bool(ErrorMessages.has_code(code)).override_failure_message(code).is_true()
		assert_str(ErrorMessages.text(code)).not_contains(code)


# ------------------------------------------------------------------ Online glue

var _t: int = 0


func _clock() -> int:
	return _t


func _new_sock() -> WsSocket:
	return FakeWsSocket.new()


func _tok() -> String:
	return "A"


func _online() -> Array:
	var fake: FakeTransport = FakeTransport.new()
	var api: ApiClient = ApiClient.new(fake, "http://test/v1")
	api.access_token = "A"
	var ws: WsClient = WsClient.new("ws://h/v1/ws", _new_sock, _tok, _clock)
	var machine: SessionMachine = SessionMachine.new(api, TokenStore.new("user://test_guild.cfg"), func() -> float: return 0.0)
	var o: Online = auto_free(Online.new())
	o.setup(api, ws, machine, ClientData.load_default(), _clock)
	o.set_account(ME)
	return [o, fake, machine]


func test_guild_update_over_ws_refetches_and_opens_guild_chat() -> void:
	var parts: Array = _online()
	var o: Online = parts[0]
	var fake: FakeTransport = parts[1]
	fake.on("GET /guilds/mine", [FakeTransport.ok({"guild": detail("member"), "applications": []})])
	assert_str(o.chat.send_block("guild", "hi", 0, 0)).is_equal("GUILD_REQUIRED")
	# approved: guild.update about me -> GET /guilds/mine -> in the guild, chat opens
	o.ws.handle_text(JSON.stringify({"type": "guild.update", "data": {"guildId": GID, "reason": "joined", "accountId": ME, "by": B}}))
	await await_millis(30)
	assert_array(fake.paths()).is_equal(["GET /guilds/mine"])
	assert_bool(o.guild.in_guild()).is_true()
	assert_str(o.chat.send_block("guild", "hi", 0, 0)).is_equal("")
	assert_str(o.chat.guild_id).is_equal(GID)
	# someone attacks: the pool moves from the payload, then the status is refetched
	var after: Dictionary = boss_status()
	var after_pool: Dictionary = after["pool"]
	after_pool["poolRemaining"] = 3_000_000
	fake.on("GET /guilds/%s/boss" % GID, [FakeTransport.ok(boss_status()), FakeTransport.ok(after)])
	await o.refresh_guild_boss()
	var seen_pool: Array[int] = []
	o.guild.changed.connect(func() -> void: seen_pool.append(Js.i(Js.dict(o.guild.boss, "pool"), "poolRemaining")))
	o.ws.handle_text(JSON.stringify({"type": "guild.update", "data": {"guildId": GID, "reason": "boss", "accountId": B, "by": B,
			"boss": {"poolRemaining": 3_000_000, "totalDamage": 2_000_000, "displayName": "乙", "damage": 1_000_000, "defeated": false}}}))
	await await_millis(30)
	# the payload moved the bar first; the refetch confirmed it
	assert_int(seen_pool[0]).is_equal(3_000_000)
	assert_int(Js.i(Js.dict(o.guild.boss, "pool"), "poolRemaining")).is_equal(3_000_000)
	assert_str(o.guild.boss_feed[0]).is_equal("乙 造成 1,000,000 傷害")
	assert_array(fake.paths()).is_equal(["GET /guilds/mine", "GET /guilds/%s/boss" % GID, "GET /guilds/%s/boss" % GID])
	# a donation by someone else -> GET /guilds/:id
	fake.on("GET /guilds/%s" % GID, [FakeTransport.ok(detail("member"))])
	o.ws.handle_text(JSON.stringify({"type": "guild.update", "data": {"guildId": GID, "reason": "donation", "accountId": B, "by": B}}))
	await await_millis(30)
	assert_str(fake.paths()[-1]).is_equal("GET /guilds/%s" % GID)
	# weekly rewards: state.invalidate reloads /me and the boss page
	var machine: SessionMachine = parts[2]
	o.ws.handle_text(JSON.stringify({"type": "state.invalidate", "data": {"reason": "guild.bossReward"}}))
	await await_millis(30)
	assert_bool(machine.me_stale).is_true()
	assert_str(fake.paths()[-1]).is_equal("GET /guilds/%s/boss" % GID)


func test_attack_plays_the_script_and_kicked_leaves_the_guild() -> void:
	var parts: Array = _online()
	var o: Online = parts[0]
	var fake: FakeTransport = parts[1]
	o.guild.load_mine({"guild": detail("member"), "applications": []})
	o.guild.load_boss(boss_status())
	var played: Array[Dictionary] = []
	o.play_guild_boss.connect(func(a: Dictionary) -> void: played.append(a))
	var attack: Dictionary = {"attemptId": "a2", "guildId": GID, "day": "2026-12-22", "attemptsLeft": 1, "stage": 0, "enhanced": false,
			"damage": 42, "seconds": 60.0, "defeated": false, "deaths": 0, "wiped": false,
			"pool": {"week": "2026-W52", "stage": 0, "enhanced": false, "poolMax": 5_000_000, "poolRemaining": 3_999_958, "totalDamage": 1_000_042},
			"script": [{"tMs": 0, "kind": "spawn", "monsterId": "hollow_warden"}], "state": {"stateVersion": 9}}
	fake.on("POST /guilds/%s/boss/attack" % GID, [FakeTransport.ok(attack), FakeTransport.err(409, "GUILD_BOSS_NO_ATTEMPTS")])
	fake.on("GET /guilds/%s/boss" % GID, [FakeTransport.ok(boss_status())])
	var r: ApiResponse = await o.attack_guild_boss()
	assert_bool(r.is_ok()).is_true()
	assert_int(played.size()).is_equal(1)
	assert_int(Js.i(Js.dict(o.guild.last_attack, "pool"), "poolRemaining")).is_equal(3_999_958)
	var again: ApiResponse = await o.attack_guild_boss()
	assert_str(again.error_code).is_equal("GUILD_BOSS_NO_ATTEMPTS")
	assert_int(played.size()).is_equal(1)
	# kicked: guild.update about me -> GET /guilds/mine says no guild -> chat closes
	fake.on("GET /guilds/mine", [FakeTransport.ok({"guild": null, "applications": []})])
	o.ws.handle_text(JSON.stringify({"type": "guild.update", "data": {"guildId": GID, "reason": "kicked", "accountId": ME, "by": B}}))
	await await_millis(30)
	assert_bool(o.guild.in_guild()).is_false()
	assert_str(o.chat.send_block("guild", "hi", 0, 0)).is_equal("GUILD_REQUIRED")


func test_write_sends_intent_and_reloads_mine_when_not_a_member() -> void:
	var parts: Array = _online()
	var o: Online = parts[0]
	var fake: FakeTransport = parts[1]
	o.guild.load_mine({"guild": null, "applications": []})
	fake.on("POST /guilds/%s/apply" % GID, [FakeTransport.ok({"guild": null, "state": null})])
	fake.on("GET /guilds/mine", [FakeTransport.ok({"guild": null, "applications": [{"guildId": GID, "name": "星砂", "at": 1}]})])
	var r: ApiResponse = await o.guild_action(GID, "apply")
	assert_bool(r.is_ok()).is_true()
	assert_array(fake.paths()).is_equal(["POST /guilds/%s/apply" % GID, "GET /guilds/mine"])
	assert_bool(o.guild.has_applied(GID)).is_true()
	assert_str(fake.header(0, "Idempotency-Key")).is_not_empty()


# ------------------------------------------------------------------ panel pages

func _panel(role: String) -> Array:
	var parts: Array = _online()
	var o: Online = parts[0]
	var fake: FakeTransport = parts[1]
	var panel: PanelWindow = auto_free(PanelWindow.new())
	panel.visible = false
	panel.online = o
	add_child(panel)
	panel.setup(o.api, PanelFixture.me(), ClientData.load_default(), ArtLibrary.load_default(), 1.0)
	o.guild.load_mine({"guild": detail(role), "applications": []})
	o.guild.load_boss(boss_status())
	panel.refresh_all()
	return [panel, o, fake]


func _buttons(n: Node, out: Array[String]) -> Array[String]:
	if n is Button:
		var b: Button = n
		out.append(b.text)
	for c: Node in n.get_children():
		_buttons(c, out)
	return out


func test_leader_page_shows_role_actions_and_member_page_does_not() -> void:
	var lp: Array = _panel("leader")
	var panel: PanelWindow = lp[0]
	var tab: GuildTab = panel.page("guild")
	var texts: Array[String] = _buttons(tab.body_box, [])
	for t: String in ["升級公會", "捐獻", "升幹部", "降成員", "轉讓", "踢出", "同意", "拒絕", "升級"]:
		assert_bool(texts.has(t)).override_failure_message("leader page lacks " + t).is_true()
	var mp: Array = _panel("member")
	var mpanel: PanelWindow = mp[0]
	var mtab: GuildTab = mpanel.page("guild")
	var mtexts: Array[String] = _buttons(mtab.body_box, [])
	for t: String in ["升級公會", "升幹部", "踢出", "同意", "升級"]:
		assert_bool(mtexts.has(t)).override_failure_message("member page shows " + t).is_false()
	assert_bool(mtexts.has("捐獻")).is_true()


func test_failed_donate_shows_message_and_keeps_gold() -> void:
	var lp: Array = _panel("member")
	var panel: PanelWindow = lp[0]
	var fake: FakeTransport = lp[2]
	fake.on("POST /guilds/%s/donate" % GID, [FakeTransport.err(400, "DONATION_AMOUNT_INVALID")])
	var tab: GuildTab = panel.page("guild")
	await tab.donate("gold", 150)
	assert_bool(panel.status_ok).is_false()
	assert_str(panel.status_text).is_equal(ErrorMessages.text("DONATION_AMOUNT_INVALID"))
	assert_int(panel.model.gold).is_equal(5000)
	var body_text: String = fake.calls[-1]["body"]
	var body: Dictionary = Js.parse(body_text)
	assert_str(Js.s(body, "currency")).is_equal("gold")
	assert_int(Js.i(body, "amount")).is_equal(150)
	# success: gold and materials come from the answer's state
	fake.on("POST /guilds/%s/donate" % GID, [FakeTransport.ok({"guild": detail("member"), "state": {"stateVersion": 8, "gold": 4800, "materials": {"refine_ore": 4}}})])
	await tab.donate("gold", 200)
	assert_bool(panel.status_ok).is_true()
	assert_int(panel.model.gold).is_equal(4800)


func test_boss_page_shows_pool_attempts_and_countdowns() -> void:
	var lp: Array = _panel("member")
	var panel: PanelWindow = lp[0]
	var o: Online = lp[1]
	o.ws.clock.sync(1_000_000, _t)
	var tab: GuildBossTab = panel.page("gboss")
	tab.refresh()
	assert_float(tab.hp_bar.value).is_equal_approx(0.8, 0.0001)
	assert_bool(tab.head_row.visible and tab.hp_bar.visible).is_true()
	assert_str(tab.hp_label.text).is_equal("4,000,000 / 5,000,000")
	assert_str(tab.attempts_label.text).is_equal("今日剩餘 2 / 3 次")
	assert_bool(tab.attack_btn.disabled).is_false()
	assert_str(tab.reset_label.text).contains("01:01:01")
	assert_str(tab.reset_label.text).contains("3 天 01:00:00")
	assert_str(tab.title_label.text).contains(ClientData.load_default().name_of("monsters", "hollow_warden"))
	o.guild.boss["attemptsLeft"] = 0
	tab.refresh()
	assert_bool(tab.attack_btn.disabled).is_true()
