class_name GuildAcceptance
extends Node
## ROADMAP M11 client acceptance, one instance per guest account (dev server up):
##   godot --path client -- --acceptance=m11 --session=ga --role=a
##   godot --path client -- --acceptance=m11 --session=gb --role=b
## Role a levels through the DEV-ONLY `dev:grant --backdate-hours` + panel settlements
## (founding needs party Lv 20) and gets gold / guild coins from dev:grant, creates a guild
## on the guild page and writes client/reports/m11-a-ready.json. Role b finds it with the
## page's search and applies; a sees the application arrive live (WS guild.update) and
## approves; b donates guild coins; a donates, levels the guild up and upgrades a tech;
## both attack the guild boss and each sees the other's attack move the shared pool live;
## a sends a guild chat message that b receives; a promotes b and b sees the new role.
## Every step goes through the pages' own action methods. Writes
## client/reports/m11-<role>.json and (role a) docs/screenshots/M11-guild.png and
## M11-guildboss.png, then quits (0 = all checks passed).

const WAIT_SEC: float = 180.0

var main: Node
var panel: PanelWindow
var online: Online
var role: String = "a"
var account: String = ""
var repo_root: String = ""
var checks: Array[Dictionary] = []
var facts: Dictionary = {}
var _started: bool = false


func begin(m: Node) -> void:
	main = m
	for arg: String in OS.get_cmdline_user_args():
		if arg.begins_with("--role="):
			role = arg.trim_prefix("--role=")
	repo_root = ProjectSettings.globalize_path("res://").path_join("..").simplify_path()
	var file: String = "user://acceptance11-%s.cfg" % role.validate_filename()
	DirAccess.remove_absolute(ProjectSettings.globalize_path(file))
	Session.machine.store = TokenStore.new(file)
	Session.machine.state_changed.connect(_on_state)
	var o: Variant = main.get("online")
	online = o
	if role == "a":
		DirAccess.remove_absolute(_report_path("m11-a-ready.json"))
		DirAccess.remove_absolute(_report_path("m11-b.json"))


func _on_state(s: SessionMachine.State) -> void:
	if s == SessionMachine.State.ONLINE and not _started:
		_started = true
		_run()


func check(label: String, ok: bool, detail: String = "") -> bool:
	checks.append({"step": label, "ok": ok, "detail": detail})
	print("ACCEPT[%s] %s %s %s" % [role, "PASS" if ok else "FAIL", label, detail])
	return ok


func _frames(n: int = 3) -> void:
	for _i: int in n:
		await get_tree().process_frame


func _wait(sec: float) -> void:
	await get_tree().create_timer(sec).timeout


## Polls `cond` every 0.25 s for up to `sec` seconds.
func _until(cond: Callable, sec: float = WAIT_SEC) -> bool:
	var waited: float = 0.0
	while waited < sec:
		var ok: bool = cond.call()
		if ok:
			return true
		await _wait(0.25)
		waited += 0.25
	var last: bool = cond.call()
	return last


func dev_grant(args: Array[String]) -> void:
	var pnpm: String = OS.get_environment("PNPM_BIN")
	if pnpm.is_empty():
		pnpm = "pnpm"
	var argv: PackedStringArray = PackedStringArray(["-C", repo_root, "--filter", "@rune/server", "-s", "dev:grant", "--account=" + account])
	argv.append_array(PackedStringArray(args))
	var out: Array = []
	var code: int = OS.execute(pnpm, argv, out, true)
	if code != 0:
		print("dev:grant failed (%d): %s" % [code, str(out)])


func _report_path(file: String) -> String:
	var dir: String = ProjectSettings.globalize_path("res://reports")
	DirAccess.make_dir_recursive_absolute(dir)
	return dir.path_join(file)


func _shot(shot_name: String) -> void:
	await _frames(6)
	panel.capture(repo_root.path_join("docs/screenshots/M11-%s.png" % shot_name))


func _member(account_id: String) -> Dictionary:
	for m: Dictionary in Js.dicts(Js.arr(online.guild.guild, "members")):
		if Js.s(m, "accountId") == account_id:
			return m
	return {}


func _run() -> void:
	await _wait(0.5)
	var opened: Variant = main.call("open_panel")
	panel = opened
	await _frames()
	var m: PanelModel = panel.model
	account = m.account_id
	facts["account"] = account
	if role == "a":
		for i: int in 6:
			if m.level >= 20:
				break
			dev_grant(["--backdate-hours=12"])
			await panel.actions.settle()
		dev_grant(["--gold=60000", "--material=guildCoin:5000"])
	else:
		dev_grant(["--material=guildCoin:2000"])
	await panel.actions.refresh_me()
	facts["level"] = m.level
	check("resources ready (party level, gold, guild coins)", m.material("guildCoin") > 0 and (role != "a" or (m.level >= 20 and m.gold >= 50000)), "Lv %d, gold %d, guildCoin %d" % [m.level, m.gold, m.material("guildCoin")])
	check("WebSocket hello (live link up)", await _until(func() -> bool: return online.ws_up() and online.my_account_id == account, 15.0))
	var tab: GuildTab = panel.page("guild")
	panel.select_tab("guild")
	await _until(func() -> bool: return online.guild.loaded, 10.0)
	check("guild page: not in a guild yet", not online.guild.in_guild())
	if role == "a":
		await _run_a(tab)
	else:
		await _run_b(tab)
	_finish()


# ------------------------------------------------------------------ role a (founder)

func _run_a(tab: GuildTab) -> void:
	var m: PanelModel = panel.model
	var gold_before: int = m.gold
	var gname: String = "星砂%s" % account.substr(0, 4)
	tab.name_input.text = gname
	var r: ApiResponse = await tab.create(tab.name_input.text)
	check("create guild (POST /guilds)", r.is_ok() and online.guild.my_role() == "leader", "%s %s" % [r.error_code, panel.status_text])
	if not r.is_ok():
		return
	check("founding cost came from the server's state", m.gold < gold_before, "%d -> %d" % [gold_before, m.gold])
	var gid: String = online.guild.guild_id()
	facts["guildId"] = gid
	facts["guildName"] = gname
	var f: FileAccess = FileAccess.open(_report_path("m11-a-ready.json"), FileAccess.WRITE)
	f.store_string(JSON.stringify({"account": account, "guildId": gid, "name": gname}))
	f.close()
	print("ACCEPT[a] READY guild %s" % gid)

	# ---- b applies: the application arrives over WS guild.update (no polling here)
	var got_app: bool = await _until(func() -> bool: return not Js.arr(online.guild.guild, "applications").is_empty())
	check("application arrives live (guild.update application)", got_app)
	if not got_app:
		return
	var app: Dictionary = Js.dicts(Js.arr(online.guild.guild, "applications"))[0]
	var b_id: String = Js.s(app, "accountId")
	facts["b"] = b_id
	var ar: ApiResponse = await tab.member_action("approve", b_id, Js.s(app, "displayName"))
	check("approve (officer+ action)", ar.is_ok() and not _member(b_id).is_empty(), panel.status_text)

	# ---- donations, level-up, tech
	var dr: ApiResponse = await tab.donate("guildCoin", 3000)
	check("donate 3000 guild coins", dr.is_ok() and Js.i(online.guild.guild, "funds") >= 3000, "funds %d, own coins %d" % [Js.i(online.guild.guild, "funds"), m.material("guildCoin")])
	var b_donated: bool = await _until(func() -> bool: return Js.i(_member(b_id), "contribution") > 0)
	check("b's donation shows live (guild.update donation)", b_donated, "b contribution %d, funds %d" % [Js.i(_member(b_id), "contribution"), Js.i(online.guild.guild, "funds")])
	var lr: ApiResponse = await tab.level_up()
	check("level-up with funds", lr.is_ok() and Js.i(online.guild.guild, "level") == 2, "%s Lv %d cap %d" % [panel.status_text, Js.i(online.guild.guild, "level"), Js.i(online.guild.guild, "memberCap")])
	var tr: ApiResponse = await tab.upgrade_tech("caravan_lore")
	check("tech upgrade (caravan_lore -> 1)", tr.is_ok() and Js.i(Js.dict(online.guild.guild, "techs"), "caravan_lore") == 1, panel.status_text)
	var locked: ApiResponse = await tab.upgrade_tech("sturdy_wagons")
	check("locked tech refused with zh-TW message", locked.error_code == "GUILD_TECH_LOCKED" and panel.status_text == ErrorMessages.text("GUILD_TECH_LOCKED"), panel.status_text)
	var pr: ApiResponse = await tab.member_action("promote", b_id, Js.s(_member(b_id), "displayName"))
	check("promote b to officer", pr.is_ok() and Js.s(_member(b_id), "role") == "officer", panel.status_text)
	await _wait(0.5)
	await _shot("guild")

	# ---- guild boss: own attack, then b's attack moves the pool live
	var boss: GuildBossTab = panel.page("gboss")
	panel.select_tab("gboss")
	await _until(func() -> bool: return not online.guild.boss.is_empty(), 10.0)
	var before: int = Js.i(Js.dict(online.guild.boss, "pool"), "poolRemaining")
	var att: ApiResponse = await boss.attack()
	var ab: Dictionary = att.body() if att.is_ok() else {}
	check("attack the guild boss (script handed to the strip)", att.is_ok() and not Js.arr(ab, "script").is_empty(), "%s damage %d" % [att.error_code, Js.i(ab, "damage")])
	check("pool after own attack = before - damage", Js.i(Js.dict(ab, "pool"), "poolRemaining") == before - Js.i(ab, "damage"), "%d -> %d" % [before, Js.i(Js.dict(ab, "pool"), "poolRemaining")])
	facts["aDamage"] = Js.i(ab, "damage")
	var after_mine: int = Js.i(Js.dict(ab, "pool"), "totalDamage")
	var b_hit: bool = await _until(func() -> bool: return not online.guild.boss_feed.is_empty() and Js.i(Js.dict(online.guild.boss, "pool"), "totalDamage") > after_mine)
	check("b's attack moves the shared pool live (guild.update boss)", b_hit, "%s / total %d" % [" | ".join(online.guild.boss_feed), Js.i(Js.dict(online.guild.boss, "pool"), "totalDamage")])
	await _until(func() -> bool: return Js.arr(online.guild.boss, "ranking").size() >= 2, 10.0)
	var rank_sum: int = 0
	for row: Dictionary in Js.dicts(Js.arr(online.guild.boss, "ranking")):
		rank_sum += Js.i(row, "damage")
	check("in-guild ranking sums to the pool's total damage", rank_sum == Js.i(Js.dict(online.guild.boss, "pool"), "totalDamage") and Js.arr(online.guild.boss, "ranking").size() == 2, "%d vs %d" % [rank_sum, Js.i(Js.dict(online.guild.boss, "pool"), "totalDamage")])
	check("attempts left from the server", Js.i(online.guild.boss, "attemptsLeft") == Js.i(online.guild.boss, "attemptsPerDay") - 1, boss.attempts_label.text)
	await _wait(1.0)
	await _shot("guildboss")

	# ---- guild chat a -> b
	var chat: ChatTab = panel.page("chat")
	panel.select_tab("chat")
	await chat.select_channel("guild")
	check("guild chat channel open for members", not chat.channel_buttons[1].disabled and chat.input.editable)
	chat.input.text = "公會的大家好！Boss 一起打吧"
	chat.send_current()
	var acked: bool = await _until(func() -> bool: return online.chat.pending.is_empty() and not online.chat.channel_messages("guild").is_empty(), 10.0)
	check("guild chat message acked and broadcast back", acked and online.chat.last_error.is_empty(), online.chat.last_error)
	# give b time to read it before the run ends
	await _until(func() -> bool: return FileAccess.file_exists(_report_path("m11-b.json")), 60.0)


# ------------------------------------------------------------------ role b (applicant)

func _run_b(tab: GuildTab) -> void:
	var m: PanelModel = panel.model
	var ready: bool = await _until(func() -> bool: return FileAccess.file_exists(_report_path("m11-a-ready.json")), 600.0)
	if not check("founder's guild is ready", ready):
		return
	var info: Dictionary = Js.parse(FileAccess.get_file_as_string(_report_path("m11-a-ready.json")))
	var gid: String = Js.s(info, "guildId")
	facts["guildId"] = gid
	tab.search_input.text = Js.s(info, "name")
	await tab.search(1)
	var found: bool = false
	for g: Dictionary in Js.dicts(Js.arr(online.guild.search, "guilds")):
		found = found or Js.s(g, "id") == gid
	check("search finds the guild (GET /guilds?q=)", found, "%d result(s)" % Js.i(online.guild.search, "total"))
	var ar: ApiResponse = await tab.apply_to(gid)
	check("apply (listed under my applications)", ar.is_ok() and online.guild.has_applied(gid), panel.status_text)
	var dup: ApiResponse = await tab.apply_to(gid)
	# a may approve the first application before this one lands: ALREADY_MEMBER is fine too
	var dup_code: String = dup.error_code
	check("second application refused with zh-TW message", (dup_code == "GUILD_APPLICATION_EXISTS" or dup_code == "GUILD_ALREADY_MEMBER") and panel.status_text == ErrorMessages.text(dup_code), panel.status_text)
	var joined: bool = await _until(func() -> bool: return online.guild.in_guild())
	check("approval arrives live (guild.update joined -> member view)", joined and online.guild.my_role() == "member", online.guild.my_role())
	if not joined:
		return
	var chat: ChatTab = panel.page("chat")
	chat.refresh()
	check("guild chat tab enabled after joining", not chat.channel_buttons[1].disabled)
	var coins: int = m.material("guildCoin")
	var dr: ApiResponse = await tab.donate("guildCoin", 1000)
	check("donate 1000 guild coins (own coins from the server's state)", dr.is_ok() and m.material("guildCoin") == coins - 1000 and Js.i(_member(account), "contribution") == 1000, "%d -> %d" % [coins, m.material("guildCoin")])
	var teched: bool = await _until(func() -> bool: return Js.i(Js.dict(online.guild.guild, "techs"), "caravan_lore") >= 1 and Js.i(online.guild.guild, "level") >= 2)
	check("a's level-up and tech show live (guild.update level / tech)", teched, "Lv %d techs %s" % [Js.i(online.guild.guild, "level"), str(Js.dict(online.guild.guild, "techs"))])

	# ---- guild boss: a's attack first (seen live), then own attack
	var boss: GuildBossTab = panel.page("gboss")
	panel.select_tab("gboss")
	await _until(func() -> bool: return not online.guild.boss.is_empty(), 10.0)
	var a_hit: bool = await _until(func() -> bool: return not online.guild.boss_feed.is_empty())
	check("a's attack moves the shared pool live (guild.update boss)", a_hit and Js.i(Js.dict(online.guild.boss, "pool"), "totalDamage") > 0, " | ".join(online.guild.boss_feed))
	var before: int = Js.i(Js.dict(online.guild.boss, "pool"), "poolRemaining")
	var att: ApiResponse = await boss.attack()
	var ab: Dictionary = att.body() if att.is_ok() else {}
	check("attack the guild boss", att.is_ok() and not Js.arr(ab, "script").is_empty(), "%s damage %d" % [att.error_code, Js.i(ab, "damage")])
	check("shared pool: b's attack starts from a's remaining", Js.i(Js.dict(ab, "pool"), "poolRemaining") == before - Js.i(ab, "damage"), "%d -> %d" % [before, Js.i(Js.dict(ab, "pool"), "poolRemaining")])
	facts["bDamage"] = Js.i(ab, "damage")

	# ---- guild chat from a, then the promotion
	var from_a: bool = await _until(func() -> bool:
		for msg: Dictionary in online.chat.channel_messages("guild"):
			if Js.s(msg, "senderId") != account and Js.s(msg, "text").contains("公會的大家好"):
				return true
		return false)
	check("guild chat message from a received", from_a)
	var promoted: bool = await _until(func() -> bool: return online.guild.my_role() == "officer")
	check("promotion shows live (guild.update role)", promoted, online.guild.my_role())
	panel.select_tab("chat")
	await chat.select_channel("guild")
	await _wait(1.0)
	await _shot_b()


func _shot_b() -> void:
	await _frames(6)
	panel.capture(repo_root.path_join("docs/screenshots/M11-guildchat.png"))


func _finish() -> void:
	var failed: int = 0
	for c: Dictionary in checks:
		if not Js.b(c, "ok"):
			failed += 1
	var report: Dictionary = {"role": role, "facts": facts, "checks": checks, "failed": failed}
	var f: FileAccess = FileAccess.open(_report_path("m11-%s.json" % role), FileAccess.WRITE)
	if f != null:
		f.store_string(JSON.stringify(report, "  "))
		f.close()
	print("ACCEPTANCE[%s] %s (%d checks, %d failed)" % [role, "OK" if failed == 0 else "FAILED", checks.size(), failed])
	get_tree().quit(0 if failed == 0 else 1)
