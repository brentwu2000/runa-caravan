class_name GuildModel
extends RefCounted
## Guild and guild boss cache (GDD 15.3) for the panel's guild pages: the own guild
## (GuildDetailDto from GET /guilds/mine, GET /guilds/:id or any guild write), the own open
## applications, the last search page, the guild boss status and the last attack. Which
## buttons a role sees is a convenience; every permission, cost and result is the server's
## (a refused action shows its error code and the page redraws from this cache).

signal changed

const ROLE_NAMES: Dictionary = {"leader": "會長", "officer": "幹部", "member": "成員"}
const ROLE_RANK: Dictionary = {"member": 0, "officer": 1, "leader": 2}
## Guild-wide actions and the lowest role that may send them (ARCHITECTURE 3).
const ACTION_MIN_ROLE: Dictionary = {
	"donate": "member", "leave": "member", "attack": "member",
	"approve": "officer", "reject": "officer", "level_up": "officer", "tech": "officer",
	"kick": "leader", "promote": "leader", "demote": "leader", "transfer": "leader",
}
## guild.update reasons that change the guild page (members, funds, level, techs).
const DETAIL_REASONS: Array[String] = [
	"application", "application_withdrawn", "joined", "rejected", "left", "kicked", "role",
	"leader", "donation", "level", "tech",
]

## GuildDetailDto of the own guild; {} = not in a guild.
var guild: Dictionary = {}
## The caller's open applications [{guildId, name, at}].
var my_applications: Array[Dictionary] = []
## Last GET /guilds page (GuildListResponse).
var search: Dictionary = {}
## GuildBossStatusResponse of the own guild ({} until loaded).
var boss: Dictionary = {}
## GuildBossLeaderboardResponse (this week).
var board: Dictionary = {}
## The last POST /boss/attack answer.
var last_attack: Dictionary = {}
## Last boss attacks of other members seen over WS, newest first ("甲 造成 12,345 傷害").
var boss_feed: Array[String] = []
var loaded: bool = false
var my_account_id: String = ""


func in_guild() -> bool:
	return not guild.is_empty()


func guild_id() -> String:
	return Js.s(guild, "id")


func my_role() -> String:
	return Js.s(guild, "myRole")


## GET /guilds/mine {guild, applications}.
func load_mine(body: Dictionary) -> void:
	_set_guild(Js.dict(body, "guild"))
	my_applications = Js.dicts(Js.arr(body, "applications"))
	loaded = true
	changed.emit()


## GET /guilds/:id of the own guild.
func load_detail(detail: Dictionary) -> void:
	if Js.s(detail, "myRole").is_empty():
		# no longer a member (kicked / left elsewhere)
		_set_guild({})
	else:
		_set_guild(detail)
	changed.emit()


## A guild write's GuildActionResponse: `guild` is the guild as the caller now sees it,
## null once the caller is not a member (left, kicked, an application sent).
func apply_action(body: Dictionary) -> void:
	_set_guild(Js.dict(body, "guild"))
	changed.emit()


func load_search(body: Dictionary) -> void:
	search = body.duplicate(true)
	changed.emit()


func load_boss(body: Dictionary) -> void:
	if Js.s(body, "guildId") != guild_id():
		return
	boss = body.duplicate(true)
	changed.emit()


func load_board(body: Dictionary) -> void:
	board = body.duplicate(true)
	changed.emit()


## POST /guilds/:id/boss/attack: the pool, attempts left and the attempt join the status
## (the next GET replaces them with the server's full view).
func apply_attack(body: Dictionary) -> void:
	last_attack = body.duplicate(true)
	if boss.is_empty():
		changed.emit()
		return
	boss["pool"] = Js.dict(body, "pool").duplicate(true)
	boss["attemptsLeft"] = Js.i(body, "attemptsLeft")
	var mine: Array = Js.arr(boss, "myAttempts").duplicate(true)
	mine.append({
		"attemptId": Js.s(body, "attemptId"), "at": 0, "stage": Js.i(body, "stage"),
		"damage": Js.i(body, "damage"), "seconds": Js.f(body, "seconds"), "defeated": Js.b(body, "defeated"),
	})
	boss["myAttempts"] = mine
	changed.emit()


## WS guild.update reason "boss": `boss` carries the pool after someone's attempt, so the
## bar moves at once (the ranking comes with the refetch).
func apply_boss_update(data: Dictionary) -> void:
	var b: Dictionary = Js.dict(data, "boss")
	if b.is_empty() or Js.s(data, "guildId") != guild_id():
		return
	if not boss.is_empty():
		var pool: Dictionary = Js.dict(boss, "pool").duplicate(true)
		for k: String in ["week", "stage", "enhanced", "poolMax", "poolRemaining", "totalDamage"]:
			if b.has(k):
				pool[k] = b[k]
		boss["pool"] = pool
	if Js.s(data, "accountId") != my_account_id:
		boss_feed.push_front("%s 造成 %s 傷害%s" % [Js.s(b, "displayName", "成員"), num(Js.i(b, "damage")), "，擊倒了 Boss！" if Js.b(b, "defeated") else ""])
		while boss_feed.size() > 6:
			boss_feed.pop_back()
	changed.emit()


func has_applied(id: String) -> bool:
	for a: Dictionary in my_applications:
		if Js.s(a, "guildId") == id:
			return true
	return false


func _set_guild(g: Dictionary) -> void:
	var old: String = guild_id()
	guild = g.duplicate(true)
	if guild_id() != old:
		boss = {}
		last_attack = {}
		boss_feed.clear()


# ------------------------------------------------------------------ view helpers

## Whether `role` may send `action` (buttons only; the server checks again).
static func can(role: String, action: String) -> bool:
	if not ROLE_RANK.has(role) or not ACTION_MIN_ROLE.has(action):
		return false
	var need: String = ACTION_MIN_ROLE[action]
	var have: int = ROLE_RANK[role]
	var min_rank: int = ROLE_RANK[need]
	return have >= min_rank


## Guild-wide actions `role` sees, in ACTION_MIN_ROLE order.
static func allowed_actions(role: String) -> Array[String]:
	var out: Array[String] = []
	for a: String in ACTION_MIN_ROLE.keys():
		if can(role, a) and not a in ["kick", "promote", "demote", "transfer", "approve", "reject"]:
			out.append(a)
	return out


## Buttons on one member row for the caller (`role`, `me`): the leader may kick, promote a
## member, demote an officer and transfer the leadership; nobody acts on themselves.
static func member_actions(role: String, me: String, member: Dictionary) -> Array[String]:
	var out: Array[String] = []
	if Js.s(member, "accountId") == me or Js.s(member, "role") == "leader":
		return out
	if can(role, "promote") and Js.s(member, "role") == "member":
		out.append("promote")
	if can(role, "demote") and Js.s(member, "role") == "officer":
		out.append("demote")
	if can(role, "transfer"):
		out.append("transfer")
	if can(role, "kick"):
		out.append("kick")
	return out


static func role_name(role: String) -> String:
	return str(ROLE_NAMES.get(role, role))


## What a guild.update asks this client to reload: "mine" (own membership may have
## changed: GET /guilds/mine), "guild" (GET /guilds/:id), "boss" (GET boss status).
static func refetch_for(data: Dictionary, me: String, current_guild: String) -> Array[String]:
	var reason: String = Js.s(data, "reason")
	var gid: String = Js.s(data, "guildId")
	if reason == "boss" or reason == "boss_settled":
		return ["boss"] if gid == current_guild else []
	if reason == "disbanded" or Js.s(data, "accountId") == me or gid != current_guild:
		return ["mine"]
	if reason in DETAIL_REASONS:
		return ["guild"]
	return []


## Tech rows for the page: names, levels and the next level's cost and text from
## client/data/guild_techs.json (display only), the level from the guild.
static func tech_rows(g: Dictionary, names: ClientData) -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	if names == null:
		return out
	var levels: Dictionary = Js.dict(g, "techs")
	var glevel: int = Js.i(g, "level")
	for t: Dictionary in names.rows("guild_techs"):
		var id: String = Js.s(t, "id")
		var lv: int = Js.i(levels, id)
		var max_lv: int = Js.i(t, "maxLevel")
		var defs: Array[Dictionary] = Js.dicts(Js.arr(t, "levels"))
		var cur_text: String = Js.s(defs[lv - 1], "text") if lv > 0 and lv <= defs.size() else "尚無效果"
		var next: Dictionary = defs[lv] if lv < defs.size() else {}
		var unlocked: bool = glevel >= Js.i(t, "unlockLevel")
		out.append({
			"id": id, "name": Js.s(t, "name", id), "level": lv, "maxLevel": max_lv,
			"current": cur_text, "next": Js.s(next, "text"), "cost": Js.i(next, "cost"),
			"unlocked": unlocked, "unlockLevel": Js.i(t, "unlockLevel"), "maxed": lv >= max_lv,
		})
	return out


## Pool bar view: {pct, hp, stage} from a GuildBossPoolDto.
static func pool_view(pool: Dictionary) -> Dictionary:
	var max_hp: int = Js.i(pool, "poolMax")
	var left: int = Js.i(pool, "poolRemaining")
	var stage: int = Js.i(pool, "stage")
	var stage_text: String = "一般版" if stage <= 0 else "強化版（本週已擊倒 %d 次）" % stage
	return {
		"pct": clampf(float(left) / float(max_hp), 0.0, 1.0) if max_hp > 0 else 0.0,
		"hp": "%s / %s" % [num(left), num(max_hp)],
		"stage": stage_text,
		"enhanced": Js.b(pool, "enhanced"),
		"total": "本週總傷害 %s" % num(Js.i(pool, "totalDamage")),
	}


static func attack_text(a: Dictionary) -> String:
	var t: String = "對公會 Boss 造成 %s 傷害（%.0f 秒）" % [num(Js.i(a, "damage")), Js.f(a, "seconds")]
	if Js.b(a, "defeated"):
		t += "，擊倒了 Boss！接下來是強化版"
	elif Js.b(a, "wiped"):
		t += "，隊伍全滅"
	return t


## Weekly reward line from GuildBossStatusResponse.lastReward ("" when none).
static func reward_text(r: Dictionary, names: ClientData) -> String:
	if r.is_empty():
		return ""
	var parts: Array[String] = []
	var mats: Dictionary = Js.dict(r, "materials")
	for k: String in mats.keys():
		parts.append("%s ×%d" % [str(PanelModel.MATERIAL_NAMES.get(k, k)), Js.i(mats, k)])
	# one entry per rune kind ("符文：連發 ×2"), in first-seen order
	var rune_count: Dictionary = {}
	var rune_order: Array[String] = []
	for rid: String in Js.strings(Js.arr(r, "runes")):
		if not rune_count.has(rid):
			rune_order.append(rid)
		rune_count[rid] = Js.i(rune_count, rid) + 1
	for rid: String in rune_order:
		var n: int = Js.i(rune_count, rid)
		parts.append("符文：%s%s" % [names.name_of("runes", rid) if names != null else rid, " ×%d" % n if n > 1 else ""])
	return "%s：擊倒 %d 次、個人傷害 %s → %s" % [week_text(Js.s(r, "week")), Js.i(r, "defeats"), num(Js.i(r, "damage")), "、".join(parts) if not parts.is_empty() else "（無）"]


## Countdown text: "3 天 04:05:06" / "04:05:06" (0 once passed).
static func duration(seconds: float) -> String:
	var s: int = maxi(0, ceili(seconds))
	var d: int = floori(s / 86400.0)
	var hms: String = "%02d:%02d:%02d" % [floori((s % 86400) / 3600.0), floori((s % 3600) / 60.0), s % 60]
	return "%d 天 %s" % [d, hms] if d > 0 else hms


## 1234567 -> "1,234,567".
## An ISO week id ("2026-W51", the server's week keys) for display:
## "第 51 週（12/14–12/20）"; anything else is returned as it is.
static func week_text(week: String) -> String:
	var parts: PackedStringArray = week.split("-W")
	if parts.size() != 2 or not parts[0].is_valid_int() or not parts[1].is_valid_int():
		return week
	var year: int = parts[0].to_int()
	var w: int = parts[1].to_int()
	var jan4: int = Time.get_unix_time_from_datetime_dict({"year": year, "month": 1, "day": 4, "hour": 0, "minute": 0, "second": 0})
	var wd: int = Js.i(Time.get_datetime_dict_from_unix_time(jan4), "weekday")
	var monday: int = jan4 - ((wd + 6) % 7) * 86400 + (w - 1) * 7 * 86400
	var a: Dictionary = Time.get_datetime_dict_from_unix_time(monday)
	var b: Dictionary = Time.get_datetime_dict_from_unix_time(monday + 6 * 86400)
	return "第 %d 週（%d/%d–%d/%d）" % [w, Js.i(a, "month"), Js.i(a, "day"), Js.i(b, "month"), Js.i(b, "day")]


static func num(n: int) -> String:
	var s: String = str(absi(n))
	var out: String = ""
	while s.length() > 3:
		out = "," + s.substr(s.length() - 3) + out
		s = s.substr(0, s.length() - 3)
	return ("-" if n < 0 else "") + s + out
