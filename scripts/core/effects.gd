class_name Effects
extends RefCounted
## collect_effects (GDD 8): flattens equipment affixes, soul cards, runes,
## passive skills and active buffs into one EffectSet. Attribute-threshold
## passives are added separately by Stats, because they depend on attributes.


static func collect_effects(ch: Character, db: GameDb) -> EffectSet:
	var out: EffectSet = EffectSet.new()
	for slot: String in ch.equipment:
		var item: Dictionary = ch.equipment[slot]
		out.add_all(item.get("effects", []), 1, "item:" + slot)
		var cards: Variant = item.get("cards", [])
		if cards is Array:
			var entries: Array = cards
			for entry: Variant in entries:
				var cid: String = str((entry as Dictionary).get("id", "")) \
						if entry is Dictionary else str(entry)
				out.add_all(CardBook.entry_effects(db, entry), 1, "card:" + cid)
	out.add_all(ch.bonus_effects, 1, "book")
	for skill_id: String in ch.skills:
		var lv: int = ch.skills[skill_id]
		var sk: Dictionary = db.get_skill(skill_id)
		if lv > 0 and sk.get("kind") == "passive":
			out.add_all(sk.get("effects", []), lv, "skill:" + skill_id)
	for buff: Dictionary in ch.buffs:
		var e: Variant = buff.get("effect")
		if e is Dictionary:
			var ed: Dictionary = e
			var lv: int = type_convert(buff.get("level", 1), TYPE_INT)
			out.add(ed, lv, "buff:" + str(buff.get("source", "")))
	for skill_id: String in ch.skill_runes:
		var list: Array = []
		for rid: Variant in ch.skill_runes[skill_id]:
			var rune: Dictionary = db.get_rune(str(rid))
			if not rune.is_empty():
				list.append(rune)
		if not list.is_empty():
			out.skill_runes[skill_id] = list
	return out


## Adds every attribute passive whose threshold the final attributes reach.
## Returns the ids that are active.
static func add_attribute_passives(out: EffectSet, attrs: Dictionary, db: GameDb) -> Array[String]:
	var active: Array[String] = []
	for id: String in db.ids("attribute_passive"):
		var ap: Dictionary = db.get_attribute_passive(id)
		var have: float = type_convert(attrs.get(ap["attribute"], 0.0), TYPE_FLOAT)
		if have >= type_convert(ap["threshold"], TYPE_FLOAT):
			out.add_all(ap.get("effects", []), 1, "threshold:" + id)
			active.append(id)
	return active
