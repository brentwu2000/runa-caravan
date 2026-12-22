class_name Combatant
extends RefCounted
## One unit on the battle line (party member or monster). Plain state; the
## rules live in Combat.

const PARTY: int = 0
const MONSTER: int = 1

var uid: int = 0
var side: int = PARTY
var record_id: String = ""
var level: int = 1
var tier: String = "normal"
var race: String = ""
var element: String = "none"
var size: String = "medium"
var row: String = "front"
var damage_type: String = "physical"
var ranged: bool = false
var x: float = 0.0

var stats: Dictionary[String, float] = {}
var economy: Dictionary[String, float] = {}
var effects: EffectSet = EffectSet.new()
var hp: float = 0.0
var mp: float = 0.0
var shield: float = 0.0
var alive: bool = true
var revive_at: float = -1.0
var expire_at: float = -1.0
var is_summon: bool = false
var has_conditional: bool = false
var low_hp_state: bool = false

## Seconds until the next action (attack or skill); 0 = ready.
var next_action: float = 0.0
var target_uid: int = -1
## skill id -> seconds left
var cooldowns: Dictionary[String, float] = {}
## Active skill ids in auto-cast order (party only).
var skill_bar: Array[String] = []
## status id -> {"stacks": int, "remaining": float, "power": float, "value": float}
var statuses: Dictionary[String, Dictionary] = {}
var disabled_for: float = 0.0
## {"effect", "level", "source", "remainingSec"}
var buffs: Array[Dictionary] = []
## trigger key -> seconds left / occurrence count / fired flag
var trigger_cd: Dictionary[String, float] = {}
var trigger_count: Dictionary[String, int] = {}
var hp_below_fired: Dictionary[String, bool] = {}
var last_full_hp_time: float = 0.0
## Died within the burst window after being at full hp (cleared on revive).
var burst_death: bool = false

## Party only.
var character: Character = null
var plan_class: String = ""
## Monster only: the data record.
var record: Dictionary = {}


func max_hp() -> float:
	return stats.get("maxHp", 1.0)


func max_mp() -> float:
	return stats.get("maxMp", 0.0)


func stat(key: String) -> float:
	return stats.get(key, 0.0)


func hp_frac() -> float:
	return hp / maxf(1.0, max_hp())


func has_status(id: String) -> bool:
	return statuses.has(id)


func status_ids() -> Array[String]:
	var out: Array[String] = []
	for k: String in statuses:
		out.append(k)
	return out


## Filter view for damageVs (race / element / size / tier / status).
func filter_view() -> Dictionary:
	return {"race": race, "element": element, "size": size, "tier": tier,
			"status": status_ids()}
