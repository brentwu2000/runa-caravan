class_name Character
extends RefCounted
## One party member's progression state: level / xp, attribute points, class,
## learned skills, rune slots, equipment and active buffs. Pure data plus rule
## checks; numbers come from data/progression.json and classes / skills.
## Mutating methods return "" on success or an error code (stable, English).
##
## Equipment (until M4 defines items) is slot -> {
##   "atk", "matk", "def", "mdef": float, "refine": int,
##   "effects": Array[Effect], "cards": Array[card id] }.

var level: int = 1
var xp: int = 0
var class_id: String = ""
## attribute -> points spent on it (on top of progression.startingAttribute).
var allocated: Dictionary[String, int] = {}
## skill id -> learned level.
var skills: Dictionary[String, int] = {}
## skill id -> rune ids slotted into it.
var skill_runes: Dictionary[String, Array] = {}
var equipment: Dictionary[String, Dictionary] = {}
## {"effect": Effect, "level": int, "source": String, "remainingSec": float}
var buffs: Array[Dictionary] = []
## Account-wide permanent effects (card-book region pages); set by the owner.
var bonus_effects: Array[Dictionary] = []


static func create(db: GameDb) -> Character:
	var ch: Character = Character.new()
	ch.class_id = db.progression().get("starterClassId", "")
	for a: String in Schema.ATTRIBUTES:
		ch.allocated[a] = 0
	return ch


# ---------------------------------------------------------------- level / xp


static func xp_to_next(db: GameDb, lv: int) -> int:
	var curve: Dictionary = db.progression().get("xpCurve", {})
	var base: float = type_convert(curve.get("base", 0.0), TYPE_FLOAT)
	var expo: float = type_convert(curve.get("exponent", 1.0), TYPE_FLOAT)
	return floori(base * pow(float(lv), expo))


static func level_cap(db: GameDb) -> int:
	return type_convert(db.progression().get("levelCap", 1), TYPE_INT)


## Adds xp and levels up as many times as it covers. At the cap xp stays 0.
## Returns the number of levels gained.
func add_xp(db: GameDb, amount: int) -> int:
	var cap: int = level_cap(db)
	if level >= cap or amount <= 0:
		return 0
	xp += amount
	var gained: int = 0
	while level < cap and xp >= xp_to_next(db, level):
		xp -= xp_to_next(db, level)
		level += 1
		gained += 1
	if level >= cap:
		xp = 0
	return gained


# ---------------------------------------------------------------- attributes


func base_attribute(db: GameDb, attr: String) -> int:
	var start: int = type_convert(db.progression().get("startingAttribute", 0), TYPE_INT)
	return start + allocated.get(attr, 0)


func attribute_points_total(db: GameDb) -> int:
	var per: int = type_convert(db.progression().get("attributePointsPerLevel", 0), TYPE_INT)
	return (level - 1) * per


func attribute_points_spent() -> int:
	var n: int = 0
	for a: String in allocated:
		n += allocated[a]
	return n


func unspent_attribute_points(db: GameDb) -> int:
	return attribute_points_total(db) - attribute_points_spent()


func allocate(db: GameDb, attr: String, points: int = 1) -> String:
	if not Schema.ATTRIBUTES.has(attr):
		return "unknown_attribute"
	if points <= 0:
		return "invalid_amount"
	if points > unspent_attribute_points(db):
		return "not_enough_points"
	allocated[attr] = allocated.get(attr, 0) + points
	return ""


## Spends every unspent point following the class's autoAllocate ratios: each
## point goes to the attribute furthest below its target share (ties: attribute
## order str, agi, vit, int, dex, luk). Returns points spent.
func auto_allocate(db: GameDb) -> int:
	var ratios: Dictionary = db.get_class_def(class_id).get("autoAllocate", {})
	if ratios.is_empty():
		return 0
	var spent: int = 0
	while unspent_attribute_points(db) > 0:
		var total: float = attribute_points_spent() + 1.0
		var best: String = ""
		var best_gap: float = -INF
		for a: String in Schema.ATTRIBUTES:
			var r: float = type_convert(ratios.get(a, 0.0), TYPE_FLOAT)
			if r <= 0.0:
				continue
			var have: int = allocated.get(a, 0)
			var gap: float = r * total - have
			if gap > best_gap + 0.000001:
				best_gap = gap
				best = a
		allocated[best] = allocated.get(best, 0) + 1
		spent += 1
	return spent


## Returns every allocated attribute point (respec; cost is charged by the caller).
func reset_attributes() -> void:
	for a: String in Schema.ATTRIBUTES:
		allocated[a] = 0


# ---------------------------------------------------------------- class


## Current class followed by its ancestors (via parentId).
func class_chain(db: GameDb) -> Array[String]:
	var out: Array[String] = []
	var cur: String = class_id
	while cur != "" and not out.has(cur):
		out.append(cur)
		cur = db.get_class_def(cur).get("parentId", "")
	return out


func can_promote(db: GameDb, target_id: String) -> String:
	var target: Dictionary = db.get_class_def(target_id)
	if target.is_empty():
		return "unknown_class"
	if not target.get("enabled", false):
		return "class_disabled"
	if target.get("parentId", "") != class_id:
		return "not_next_class"
	if level < type_convert(target.get("unlockLevel", 1), TYPE_INT):
		return "level_too_low"
	return ""


func promote(db: GameDb, target_id: String) -> String:
	var err: String = can_promote(db, target_id)
	if err == "":
		class_id = target_id
	return err


# ---------------------------------------------------------------- skills


func skill_points_total(db: GameDb) -> int:
	var prog: Dictionary = db.progression()
	var start: int = type_convert(prog.get("skillPointStartLevel", 2), TYPE_INT)
	var per: int = type_convert(prog.get("skillPointsPerLevel", 1), TYPE_INT)
	return maxi(0, level - start + 1) * per


func skill_points_spent() -> int:
	var n: int = 0
	for s: String in skills:
		n += skills[s]
	return n


func unspent_skill_points(db: GameDb) -> int:
	return skill_points_total(db) - skill_points_spent()


func skill_level(skill_id: String) -> int:
	return skills.get(skill_id, 0)


func can_learn(db: GameDb, skill_id: String) -> String:
	var sk: Dictionary = db.get_skill(skill_id)
	if sk.is_empty():
		return "unknown_skill"
	if not class_chain(db).has(sk.get("classId", "")):
		return "wrong_class"
	if skill_level(skill_id) >= type_convert(sk.get("maxLevel", 1), TYPE_INT):
		return "max_level"
	if unspent_skill_points(db) <= 0:
		return "not_enough_points"
	var reqs: Variant = sk.get("requires", [])
	if reqs is Array:
		var list: Array = reqs
		for r: Variant in list:
			var req: Dictionary = r
			if skill_level(str(req.get("skillId", ""))) < type_convert(req.get("level", 1), TYPE_INT):
				return "requires_not_met"
	return ""


## Raises a skill by one level.
func learn_skill(db: GameDb, skill_id: String) -> String:
	var err: String = can_learn(db, skill_id)
	if err == "":
		skills[skill_id] = skill_level(skill_id) + 1
	return err


func reset_skills() -> void:
	skills.clear()
	skill_runes.clear()


## Replaces the runes slotted into a learned active skill.
func set_runes(db: GameDb, skill_id: String, rune_ids: Array[String]) -> String:
	var sk: Dictionary = db.get_skill(skill_id)
	if sk.is_empty():
		return "unknown_skill"
	if sk.get("kind") != "active":
		return "not_active_skill"
	if skill_level(skill_id) <= 0:
		return "skill_not_learned"
	if rune_ids.size() > type_convert(sk.get("runeSlots", 2), TYPE_INT):
		return "too_many_runes"
	for i: int in rune_ids.size():
		var rune: Dictionary = db.get_rune(rune_ids[i])
		if rune.is_empty():
			return "unknown_rune"
		if rune_ids.find(rune_ids[i]) != i:
			return "duplicate_rune"
		var applies: Variant = rune.get("appliesTo", [])
		if applies is Array:
			var targets: Array = applies
			if not targets.is_empty() and not targets.has(sk.get("target")):
				return "rune_not_applicable"
		var excl: Variant = rune.get("exclusiveWith", [])
		if excl is Array:
			var others: Array = excl
			for other: String in rune_ids:
				if others.has(other):
					return "runes_exclusive"
	skill_runes[skill_id] = rune_ids.duplicate()
	return ""


## Learnable skills of the class chain (ancestors first), in data order.
func class_skills(db: GameDb) -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	var chain: Array[String] = class_chain(db)
	chain.reverse()
	for cid: String in chain:
		out.append_array(db.skills_for_class(cid))
	return out


## Spends every skill point: each point raises the learnable skill with the
## lowest level (ties: data order). Returns points spent.
func auto_learn_skills(db: GameDb) -> int:
	var spent: int = 0
	var candidates: Array[Dictionary] = class_skills(db)
	while unspent_skill_points(db) > 0:
		var best: String = ""
		var best_lv: int = 1 << 30
		for sk: Dictionary in candidates:
			var id: String = sk["id"]
			if can_learn(db, id) == "" and skill_level(id) < best_lv:
				best_lv = skill_level(id)
				best = id
		if best == "":
			break
		learn_skill(db, best)
		spent += 1
	return spent


## Auto-cast bar (GDD 4.2): the first `limit` learned active skills, data order.
func skill_bar(db: GameDb, limit: int) -> Array[String]:
	var out: Array[String] = []
	for sk: Dictionary in class_skills(db):
		if out.size() >= limit:
			break
		if sk.get("kind") == "active" and skill_level(str(sk["id"])) > 0:
			out.append(sk["id"])
	return out


## Deep copy (for what-if runs such as the quick gear compare).
func clone() -> Character:
	var c: Character = Character.new()
	c.level = level
	c.xp = xp
	c.class_id = class_id
	c.allocated = allocated.duplicate()
	c.skills = skills.duplicate()
	for k: String in skill_runes:
		c.skill_runes[k] = skill_runes[k].duplicate()
	for slot: String in equipment:
		c.equipment[slot] = equipment[slot].duplicate(true)
	for b: Dictionary in buffs:
		c.buffs.append(b.duplicate(true))
	c.bonus_effects = bonus_effects.duplicate(true)
	return c
