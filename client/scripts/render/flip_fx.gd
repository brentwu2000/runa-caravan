class_name FlipFx
extends RefCounted
## A card-flip on a Control (GDD 9.6 identify): it narrows to its middle line and opens
## again. Presentation only; one short tween, nothing while the control is hidden.

const HALF_SEC: float = 0.12


static func flip(c: Control) -> Tween:
	if c == null or not c.is_visible_in_tree():
		return null
	c.pivot_offset = c.size / 2.0
	c.scale = Vector2.ONE
	var tw: Tween = c.create_tween()
	tw.tween_property(c, "scale:x", 0.0, HALF_SEC).set_trans(Tween.TRANS_SINE).set_ease(Tween.EASE_IN)
	tw.tween_property(c, "scale:x", 1.0, HALF_SEC).set_trans(Tween.TRANS_SINE).set_ease(Tween.EASE_OUT)
	return tw
