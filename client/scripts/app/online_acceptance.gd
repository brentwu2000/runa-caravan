class_name OnlineAcceptance
extends Node
## ROADMAP M10 acceptance run, one instance per guest account:
##   godot --path client -- --acceptance=m10 --session=a --role=a
##   godot --path client -- --acceptance=m10 --session=b --role=b
## (dev server up). Each instance: a fresh guest; idle time through the DEV-ONLY
## `dev:grant --backdate-hours=12` + panel settlements, class change and auto skills
## through the panel's own action methods (an MVP needs an unlocked map and a party that
## can win); WebSocket up; then it waits for an MVP spawn, which the operator forces with
## POST /v1/admin/mvp/spawn (the admin token never reaches the client). After the spawn:
## challenge through the MVP page's button method (role b 4 s later), check its own drops
## reached the bag, the first-kill announcement (MVP page and strip marquee), a world chat
## round trip (a sends, b receives and reports; ack matching; the server's retry-after),
## and the leaderboards with the own row highlighted.
## Writes client/reports/m10-<role>.json, screenshots docs/screenshots/M10-*.png (role a:
## mvp, leaderboard, strip-marquee; role b: chat), then quits (0 = all checks passed).

const SPAWN_WAIT_SEC: float = 600.0

var main: Node
var panel: PanelWindow
var online: Online
var role: String = "a"
var account: String = ""
var repo_root: String = ""
var checks: Array[Dictionary] = []
var facts: Dictionary = {}
var _started: bool = false
var _spawn: Dictionary = {}


func begin(m: Node) -> void:
	main = m
	for arg: String in OS.get_cmdline_user_args():
		if arg.begins_with("--role="):
			role = arg.trim_prefix("--role=")
	repo_root = ProjectSettings.globalize_path("res://").path_join("..").simplify_path()
	var file: String = "user://acceptance10-%s.cfg" % role.validate_filename()
	DirAccess.remove_absolute(ProjectSettings.globalize_path(file))
	Session.machine.store = TokenStore.new(file)
	Session.machine.state_changed.connect(_on_state)
	var o: Variant = main.get("online")
	online = o
	online.mvp_spawned.connect(_on_spawn)


func _on_spawn(e: Dictionary) -> void:
	if _spawn.is_empty():
		_spawn = e
		print("ACCEPT[%s] spawn received %s" % [role, Js.s(e, "eventId")])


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


## Panel page (`on_panel`) or the strip window.
func _shot(shot_name: String, on_panel: bool) -> void:
	await _frames(4)
	var path: String = repo_root.path_join("docs/screenshots/M10-%s.png" % shot_name)
	if on_panel:
		panel.capture(path)
	else:
		main.call("_save_window", get_viewport(), path)


func _run() -> void:
	await _wait(0.5)
	var opened: Variant = main.call("open_panel")
	panel = opened
	await _frames()
	var m: PanelModel = panel.model
	account = m.account_id
	facts["account"] = account
	facts["displayName"] = m.display_name

	# ---- a party that can beat the MVP (idle time + class change + skills, all via API)
	for i: int in 8:
		dev_grant(["--backdate-hours=12"])
		await panel.actions.settle()
	check("idle levels through settlements; MVP map unlocked", m.unlocked_maps.has("wheatfield_cellar"), "Lv %d" % m.level)
	var classes: Array[String] = ["blade_guard", "arcanist", "ranger"]
	var eq: EquipTab = panel.page("equip")
	for i: int in 3:
		var cid: String = Js.s(m.party[i], "id")
		panel.select_member(cid)
		await eq.class_change(classes[i])
		if Js.s(m.party[i], "classId") != classes[i]:
			# the settle-and-retry can meet the 10 s settle limit: wait it out once
			await _wait(10.5)
			dev_grant(["--backdate-hours=0.01"])
			await eq.class_change(classes[i])
		var sr: ApiResponse = await panel.actions.auto_skills(cid)
		if sr.error_code == "SETTLE_REQUIRED" or sr.error_code == "SETTLE_TOO_SOON":
			await _wait(10.5)
			dev_grant(["--backdate-hours=0.01"])
			sr = await panel.actions.auto_skills(cid)
		check("class change + auto skills %d -> %s" % [i, classes[i]], Js.s(m.party[i], "classId") == classes[i] and sr.is_ok(), "%s / %s" % [panel.status_text, sr.error_code])

	# ---- live link
	for _k: int in 40:
		if online.ws_up():
			break
		await _wait(0.25)
	check("WebSocket hello (live link up)", online.ws_up() and online.my_account_id == account, Ws.client.account_id)
	var dir: String = ProjectSettings.globalize_path("res://reports")
	DirAccess.make_dir_recursive_absolute(dir)
	var ready: FileAccess = FileAccess.open(dir.path_join("m10-%s-ready.json" % role), FileAccess.WRITE)
	if ready != null:
		ready.store_string(JSON.stringify({"account": account}))
		ready.close()
	print("ACCEPT[%s] READY waiting for an MVP spawn" % role)

	# ---- MVP spawn (forced by the operator through the admin route)
	var waited: float = 0.0
	while _spawn.is_empty() and waited < SPAWN_WAIT_SEC:
		await _wait(0.5)
		waited += 0.5
	if not check("mvp.spawn received over WebSocket", not _spawn.is_empty(), Js.s(_spawn, "eventId")):
		_finish()
		return
	var event_id: String = Js.s(_spawn, "eventId")
	facts["eventId"] = event_id
	var left: float = MvpModel.seconds_left(_spawn, online.server_ms())
	check("countdown from server time", left > 500.0 and left <= 600.0, "%.1f s left (%s)" % [left, MvpModel.countdown(_spawn, online.server_ms())])
	for _k: int in 20:
		if Js.b(Js.dict(online.mvp.events, event_id), "canChallenge"):
			break
		await _wait(0.25)
	check("canChallenge from GET /mvp/current", Js.b(Js.dict(online.mvp.events, event_id), "canChallenge"))
	if role != "a":
		await _wait(4.0)
	var mvp_tab: MvpTab = panel.page("mvp")
	panel.select_tab("mvp")
	var bag_before: int = m.bag.size()
	var r: ApiResponse = await mvp_tab.challenge(event_id)
	var att: Dictionary = r.body()
	var drop_ids: Array[String] = []
	for it: Dictionary in Js.dicts(Js.arr(att, "drops") + Js.arr(att, "bonusDrops")):
		drop_ids.append(Js.s(it, "id"))
	facts["killed"] = Js.b(att, "killed")
	facts["firstKill"] = Js.b(att, "firstKill")
	facts["dropIds"] = drop_ids
	facts["seconds"] = Js.f(att, "seconds")
	check("challenge (manual button)", r.is_ok(), "%s %s" % [r.error_code, panel.status_text])
	check("challenge script handed to the strip", not Js.arr(att, "script").is_empty())
	# /me is reloaded after the challenge: the drops are in the bag
	for _k: int in 20:
		if m.bag.size() != bag_before:
			break
		await _wait(0.25)
	await _wait(0.5)
	var in_bag: int = 0
	for id: String in drop_ids:
		if not m.find_item(id).is_empty():
			in_bag += 1
	check("own drops in own bag (after /me reload)", in_bag == drop_ids.size(), "%d drops, %d in bag" % [drop_ids.size(), in_bag])

	# ---- first-kill announcement (WS mvp.firstKill + system channel -> marquee)
	for _k: int in 60:
		if not Js.dict(Js.dict(online.mvp.events, event_id), "firstKill").is_empty():
			break
		await _wait(0.25)
	var fk: Dictionary = Js.dict(Js.dict(online.mvp.events, event_id), "firstKill")
	facts["firstKillName"] = Js.s(fk, "displayName")
	var announced: bool = false
	for t: String in online.mvp.announcements:
		announced = announced or t.contains("全服首殺")
	check("first-kill announcement shown", not fk.is_empty() and announced, "%s / %s" % [Js.s(fk, "displayName"), " | ".join(online.mvp.announcements)])
	await _wait(1.0)
	var sys_fk: bool = false
	for msg: Dictionary in online.chat.channel_messages("system"):
		sys_fk = sys_fk or Js.s(msg, "text").contains("全服首殺")
	check("system channel carries the first kill (strip marquee source)", sys_fk)
	if role == "a":
		await _shot("mvp", true)
		for _k: int in 120:
			if online.marquee.current_text.contains("首殺"):
				break
			await _wait(0.25)
		await _wait(1.5)
		check("strip marquee shows the first kill", online.marquee.current_text.contains("首殺"), online.marquee.current_text)
		await _shot("strip-marquee", false)

	# ---- chat: a sends, b receives and reports
	var chat: ChatTab = panel.page("chat")
	panel.select_tab("chat")
	await chat.load_history("world")
	await chat.load_history("system")
	if role == "a":
		await _wait(1.0)
		chat.input.text = "大家好！MVP 打完了，有人一起嗎？"
		chat.send_current()
		for _k: int in 20:
			if online.chat.pending.is_empty():
				break
			await _wait(0.25)
		await _wait(0.5)
		var mine: bool = false
		for msg: Dictionary in online.chat.channel_messages("world"):
			mine = mine or Js.s(msg, "senderId") == account
		check("chat.send acked (clientId matched) and broadcast back", online.chat.pending.is_empty() and mine and online.chat.last_error.is_empty(), online.chat.last_error)
		chat.input.text = "第二則（太快）"
		chat.send_current()
		await _wait(1.0)
		chat.refresh()
		check("rate limit: error with retryAfterSec -> send button waits", online.chat.cooldown_left_sec(online.local_ms()) > 0.0 and online.chat.last_error_code == "RATE_LIMITED" and chat.send_btn.disabled,
				"%s, %.1f s" % [online.chat.last_error, online.chat.cooldown_left_sec(online.local_ms())])
		await _wait(6.0)
	else:
		var from_a: Dictionary = {}
		for _k: int in 80:
			for msg: Dictionary in online.chat.channel_messages("world"):
				if Js.s(msg, "senderId") != account and Js.s(msg, "text").contains("MVP 打完了"):
					from_a = msg
			if not from_a.is_empty():
				break
			await _wait(0.25)
		check("world message from the other account received", not from_a.is_empty(), Js.s(from_a, "senderName"))
		if not from_a.is_empty():
			check("report button only on others' messages", online.chat.can_report(from_a))
			var rr: ApiResponse = await chat.report_message(Js.s(from_a, "id"), Js.s(from_a, "senderName"))
			check("report (POST /chat/report)", rr.is_ok(), panel.status_text)
		chat.input.text = "收到，恭喜！"
		chat.send_current()
		await _wait(2.0)
		await _shot("chat", true)

	# ---- leaderboards
	var lb: LeaderboardTab = panel.page("ranks")
	panel.select_tab("ranks")
	await lb.open()
	check("level board: own rank", not Js.dict(lb.last_body, "me").is_empty(), LeaderboardView.me_text(lb.last_body))
	await lb.select_board("mvp/great_mochi", "")
	var highlighted: bool = false
	for row: Dictionary in LeaderboardView.rows(lb.last_body, account):
		highlighted = highlighted or Js.b(row, "mine")
	check("MVP weekly board: own row highlighted iff killed", highlighted == Js.b(facts, "killed"), "%s week=%s" % [LeaderboardView.me_text(lb.last_body), Js.s(lb.last_body, "week")])
	check("week picker lists this and earlier weeks", lb.week_pick.item_count == LeaderboardView.WEEKS_SHOWN, lb.current_week)
	if role == "a":
		await _wait(1.0)
		await _shot("leaderboard", true)
	panel.select_tab("mvp")
	var again: ApiResponse = await mvp_tab.challenge(event_id)
	check("second challenge refused (MVP_ALREADY_CHALLENGED, localized)", again.error_code == "MVP_ALREADY_CHALLENGED" and panel.status_text == ErrorMessages.text("MVP_ALREADY_CHALLENGED"), panel.status_text)
	_finish()


func _finish() -> void:
	var failed: int = 0
	for c: Dictionary in checks:
		if not Js.b(c, "ok"):
			failed += 1
	var report: Dictionary = {"role": role, "facts": facts, "checks": checks, "failed": failed}
	var dir: String = ProjectSettings.globalize_path("res://reports")
	DirAccess.make_dir_recursive_absolute(dir)
	var f: FileAccess = FileAccess.open(dir.path_join("m10-%s.json" % role), FileAccess.WRITE)
	if f != null:
		f.store_string(JSON.stringify(report, "  "))
		f.close()
	print("ACCEPTANCE[%s] %s (%d checks, %d failed)" % [role, "OK" if failed == 0 else "FAILED", checks.size(), failed])
	get_tree().quit(0 if failed == 0 else 1)
