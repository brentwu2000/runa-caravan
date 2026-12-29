class_name PanelActions
extends RefCounted
## Every panel operation as one API call (CLAUDE.md 1: the client sends intents; results
## come back from the server). A successful response is applied to the PanelModel; a
## failure leaves the model untouched so the UI can redraw from it (revert).
##
## Loadout writes need a settlement within the last 60 s (409 SETTLE_REQUIRED): the
## client settles once and retries the write once (a new Idempotency-Key, since the first
## attempt's 409 is stored under the old one).

## A settlement this panel triggered (the strip plays its script).
signal settled(response: Dictionary)
signal busy_changed(busy: bool)
## A loadout write the server accepted, after the model applied it (the new-player guide
## listens): kind "equip" | "stats" | "class" | "map", the request body sent.
signal confirmed(kind: String, request: Dictionary)

var api: ApiClient
var model: PanelModel
var busy: bool = false
## Requests sent by the last write() (tests read it).
var last_attempts: int = 0


func _init(client: ApiClient, panel_model: PanelModel) -> void:
	api = client
	model = panel_model


func refresh_me() -> ApiResponse:
	var r: ApiResponse = await _run("GET", "/me", null, false)
	if r.is_ok():
		model.load_me(r.body())
	return r


func settle() -> ApiResponse:
	var r: ApiResponse = await api.request("POST", "/idle/settle", {})
	if r.is_ok():
		model.apply_settle(r.body())
		settled.emit(r.body())
	return r


# ------------------------------------------------------------------ party

func equip(character_id: String, slot: String, item_id: String) -> ApiResponse:
	var body: Dictionary = {"characterId": character_id, "slot": slot, "itemId": null if item_id.is_empty() else item_id}
	var r: ApiResponse = await _run("POST", "/party/equip", body)
	if r.is_ok():
		model.apply_party(r.body())
		confirmed.emit("equip", body)
	return r


## points: attribute id -> points (> 0).
func allocate(character_id: String, points: Dictionary) -> ApiResponse:
	return await _stats({"action": "allocate", "characterId": character_id, "points": points})


func auto_stats(character_id: String) -> ApiResponse:
	return await _stats({"action": "auto", "characterId": character_id})


func reset_stats(character_id: String) -> ApiResponse:
	return await _stats({"action": "reset", "characterId": character_id})


func set_auto_build(enabled: bool) -> ApiResponse:
	return await _stats({"action": "autoBuild", "enabled": enabled})


func learn_skill(character_id: String, skill_id: String, levels: int = 1) -> ApiResponse:
	return await _skills({"action": "learn", "characterId": character_id, "skillId": skill_id, "levels": levels})


func auto_skills(character_id: String) -> ApiResponse:
	return await _skills({"action": "auto", "characterId": character_id})


func reset_skills(character_id: String) -> ApiResponse:
	return await _skills({"action": "reset", "characterId": character_id})


func set_runes(character_id: String, skill_id: String, rune_ids: Array[String]) -> ApiResponse:
	return await _skills({"action": "runes", "characterId": character_id, "skillId": skill_id, "runeIds": rune_ids})


## Auto-cast order (GDD 4.2): learned active skills, [] = the default bar.
func set_auto_cast(character_id: String, skill_ids: Array[String]) -> ApiResponse:
	return await _skills({"action": "order", "characterId": character_id, "skillIds": skill_ids})


func class_change(character_id: String, class_id: String) -> ApiResponse:
	var body: Dictionary = {"characterId": character_id, "classId": class_id}
	var r: ApiResponse = await _run("POST", "/party/class-change", body)
	if r.is_ok():
		model.apply_party(r.body())
		# the starter weapon comes as ids only (grantedItemIds): fetch the bag from the
		# server so it shows up without waiting for the next GET /me
		if not Js.arr(r.body(), "grantedItemIds").is_empty():
			await refresh_me()
		confirmed.emit("class", body)
	return r


# ------------------------------------------------------------------ items

func identify(item_id: String, pay_with: String = "gold") -> ApiResponse:
	return await _item("/items/identify", {"itemId": item_id, "payWith": pay_with})


func refine(item_id: String, guard: bool) -> ApiResponse:
	return await _item("/items/refine", {"itemId": item_id, "guard": guard})


func reforge(item_id: String, affix_index: int) -> ApiResponse:
	return await _item("/items/reforge", {"itemId": item_id, "affixIndex": affix_index})


func add_socket(item_id: String) -> ApiResponse:
	return await _item("/items/socket", {"action": "addSocket", "itemId": item_id})


func insert_card(item_id: String, card_id: String, gold_card: bool) -> ApiResponse:
	return await _item("/items/socket", {"action": "insertCard", "itemId": item_id, "cardId": card_id, "gold": gold_card})


func salvage(item_ids: Array[String]) -> ApiResponse:
	var r: ApiResponse = await _run("POST", "/items/salvage", {"itemIds": item_ids})
	if r.is_ok():
		model.apply_salvage(r.body())
	return r


func save_filter(rules: Array) -> ApiResponse:
	var r: ApiResponse = await _run("PUT", "/items/filter", {"rules": rules})
	if r.is_ok():
		model.apply_filter(r.body())
	return r


## Soul pliers (GDD 10): the bag item is destroyed and its cards return to the pool.
func extract_cards(item_id: String) -> ApiResponse:
	var r: ApiResponse = await _run("POST", "/items/extract-cards", {"itemId": item_id}, false)
	if r.is_ok():
		model.apply_extract(r.body())
	return r


# ------------------------------------------------------------------ NPC shop (M13)

## GET /shop: catalogue with today's remaining counts (read-only: the model does not change).
func shop_catalogue() -> ApiResponse:
	return await _run("GET", "/shop", null, false)


func shop_buy(item_id: String, quantity: int) -> ApiResponse:
	var r: ApiResponse = await _run("POST", "/shop/buy", {"itemId": item_id, "quantity": quantity}, false)
	if r.is_ok():
		model.apply_shop_buy(r.body())
	return r


func fuse(card_id: String) -> ApiResponse:
	var r: ApiResponse = await _run("POST", "/cards/fuse", {"cardId": card_id})
	if r.is_ok():
		model.apply_cards(r.body())
	return r


## Quick compare (GDD 9.6): read-only, the model does not change.
func preview(character_id: String, item_id: String) -> ApiResponse:
	return await _run("POST", "/sim/preview", {"characterId": character_id, "itemId": item_id})


## GDD 6.5 "go to the MVP when it appears" (a preference: no settle needed).
func set_mvp_auto_go(enabled: bool) -> ApiResponse:
	var r: ApiResponse = await _run("POST", "/idle/mvp-auto", {"enabled": enabled}, false)
	if r.is_ok():
		model.apply_mvp_auto(r.body())
	return r


func change_map(map_id: String) -> ApiResponse:
	var body: Dictionary = {"mapId": map_id}
	var r: ApiResponse = await _run("POST", "/idle/map", body)
	if r.is_ok():
		model.apply_map(r.body())
		confirmed.emit("map", body)
	return r


## GDD 15.1 rename (no settle needed).
func change_name(display_name: String) -> ApiResponse:
	var r: ApiResponse = await _run("PATCH", "/me/name", {"displayName": display_name}, false)
	if r.is_ok():
		model.apply_display_name(r.body())
	return r


# ------------------------------------------------------------------ plumbing

func _stats(body: Dictionary) -> ApiResponse:
	var r: ApiResponse = await _run("POST", "/party/stats", body)
	if r.is_ok():
		model.apply_respec(r.body())
		model.apply_stats(r.body())
		confirmed.emit("stats", body)
	return r


func _skills(body: Dictionary) -> ApiResponse:
	var r: ApiResponse = await _run("POST", "/party/skills", body)
	if r.is_ok():
		model.apply_respec(r.body())
		model.apply_party(r.body())
	return r


func _item(path: String, body: Dictionary) -> ApiResponse:
	var r: ApiResponse = await _run("POST", path, body)
	if r.is_ok():
		model.apply_item(r.body())
	return r


## One write with the settle-and-retry-once rule; `busy` is set for its duration.
func _run(method: String, path: String, body: Variant, retry_settle: bool = true) -> ApiResponse:
	_set_busy(true)
	last_attempts = 1
	var r: ApiResponse = await api.request(method, path, body)
	if retry_settle and r.error_code == "SETTLE_REQUIRED":
		var s: ApiResponse = await settle()
		# SETTLE_TOO_SOON: someone (the 30 s loop) settled moments ago, which is enough
		if s.is_ok() or s.error_code == "SETTLE_TOO_SOON":
			last_attempts = 2
			r = await api.request(method, path, body)
	_set_busy(false)
	return r


func _set_busy(b: bool) -> void:
	if busy == b:
		return
	busy = b
	busy_changed.emit(b)
