class_name MarketAcceptance
extends Node
## ROADMAP M12 client acceptance, one instance per guest account (dev server up):
##   godot --path client -- --acceptance=m12 --session=ma --role=a
##   godot --path client -- --acceptance=m12 --session=mb --role=b
## Role a (seller) meets the listing conditions through the DEV-ONLY
## `dev:grant --backdate-hours` + panel settlements (party Lv 20, 10 h of play time) and
## gets a magic sword, a rare pair of boots, an epic sword and refine ore from dev:grant.
## From the bag page it lists the sword (quote with the entered price -> the server's fee
## and net on the form and in the confirmation -> list) and writes
## client/reports/m12-a-ready.json. Role b (buyer, gold from dev:grant) searches with the
## page's filters, opens the listing, buys it after the confirmation and finds the sword in
## its bag; a second buy is refused with the zh-TW message. a receives market.sold over WS
## (toast + notice) and the net in gold, then lists and cancels the boots, lists refine ore
## (left open), and the epic sword is refused by the quote (form disabled) and by POST /list
## with the zh-TW message. Every step goes
## through the market page's own methods. Writes client/reports/m12-<role>.json and
## docs/screenshots/M12-market.png (b) / M12-mylistings.png (a); quits 0 = all passed.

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
## Fee / net the server quoted on the form for the last listed price.
var _quoted_fee: Dictionary = {}


func begin(m: Node) -> void:
	main = m
	for arg: String in OS.get_cmdline_user_args():
		if arg.begins_with("--role="):
			role = arg.trim_prefix("--role=")
	repo_root = ProjectSettings.globalize_path("res://").path_join("..").simplify_path()
	var file: String = "user://acceptance12-%s.cfg" % role.validate_filename()
	DirAccess.remove_absolute(ProjectSettings.globalize_path(file))
	Session.machine.store = TokenStore.new(file)
	Session.machine.state_changed.connect(_on_state)
	var o: Variant = main.get("online")
	online = o
	if role == "a":
		DirAccess.remove_absolute(_report_path("m12-a-ready.json"))
		DirAccess.remove_absolute(_report_path("m12-b.json"))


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


## Runs the dev-only grant script; returns the created item ids (input order).
func dev_grant(args: Array[String]) -> Array[String]:
	var pnpm: String = OS.get_environment("PNPM_BIN")
	if pnpm.is_empty():
		pnpm = "pnpm"
	var argv: PackedStringArray = PackedStringArray(["-C", repo_root, "--filter", "@rune/server", "-s", "dev:grant", "--account=" + account])
	argv.append_array(PackedStringArray(args))
	var out: Array = []
	var code: int = OS.execute(pnpm, argv, out, true)
	if code != 0:
		print("dev:grant failed (%d): %s" % [code, str(out)])
		return []
	var text: String = str(out[0]) if not out.is_empty() else ""
	for line: String in text.split("\n"):
		var parsed: Variant = Js.parse(line.strip_edges())
		if parsed is Dictionary:
			var d: Dictionary = parsed
			return Js.strings(Js.arr(d, "itemIds"))
	return []


## Salvages bag items (never those in `keep`) until at least `free` slots are open.
func _make_room(keep: Array[String], free: int = 2) -> void:
	var m: PanelModel = panel.model
	var over: int = m.bag.size() + free - m.bag_capacity
	if over <= 0:
		return
	var ids: Array[String] = []
	for it: Dictionary in m.bag:
		var id: String = Js.s(it, "id")
		if not keep.has(id) and ids.size() < over:
			ids.append(id)
	var r: ApiResponse = await panel.actions.salvage(ids)
	print("salvage %d items for room: %s" % [ids.size(), r.error_code if not r.is_ok() else "ok"])


func _report_path(file: String) -> String:
	var dir: String = ProjectSettings.globalize_path("res://reports")
	DirAccess.make_dir_recursive_absolute(dir)
	return dir.path_join(file)


func _shot(shot_name: String) -> void:
	await _frames(6)
	panel.capture(repo_root.path_join("docs/screenshots/M12-%s.png" % shot_name))


func _mine(listing_id: String) -> Dictionary:
	for l: Dictionary in online.market.my_listings():
		if Js.s(l, "id") == listing_id:
			return l
	return {}


func _run() -> void:
	await _wait(0.5)
	var opened: Variant = main.call("open_panel")
	panel = opened
	await _frames()
	account = panel.model.account_id
	facts["account"] = account
	check("WebSocket hello (live link up)", await _until(func() -> bool: return online.ws_up() and online.my_account_id == account, 15.0))
	if role == "a":
		await _run_a()
	else:
		await _run_b()
	_finish()


# ------------------------------------------------------------------ role a (seller)

## Lists the goods currently picked on the market page's form at the quote's minimum x
## `mult` (inside the server's range). Returns the POST /market/list answer.
func _list_picked(tab: MarketTab, mult: int) -> ApiResponse:
	var q: ApiResponse = await tab.fetch_quote()
	if not q.is_ok():
		check("quote %s" % tab.list_goods, false, q.error_code)
		return q
	var lo: int = Js.i(q.body(), "minPrice")
	var hi: int = Js.i(q.body(), "maxPrice")
	tab.price_spin.value = clampi(lo * mult, lo, hi)
	var price: int = roundi(tab.price_spin.value)
	# the typed price is quoted again after the debounce: fee / net on the form are the server's
	var key: String = MarketModel.quote_key_of(tab.source, tab.list_goods, roundi(tab.quantity_spin.value) if tab.source != "item" else 1)
	var requoted: bool = await _until(func() -> bool: return not online.market.quoted_fee(price).is_empty() and online.market.has_quote(key), 10.0)
	var fee: Dictionary = online.market.quoted_fee(price)
	_quoted_fee = fee.duplicate()
	check("form shows the server's fee / net for %s gold (%s)" % [GuildModel.num(price), tab.list_goods.left(8)],
			requoted and tab.quote_label.text.contains("手續費 %s，實收 %s 金幣" % [GuildModel.num(Js.i(fee, "fee")), GuildModel.num(Js.i(fee, "net"))]),
			tab.quote_label.text.replace("\n", " / "))
	await tab.ask_list()
	var asked: bool = tab.confirm_dialog.visible and tab.confirm_dialog.dialog_text.contains(GuildModel.num(price)) and tab.confirm_dialog.dialog_text.contains("實收 %s" % GuildModel.num(Js.i(fee, "net")))
	check("list asks first with the price, fee and net (%s)" % tab.list_goods.left(8), asked, tab.confirm_dialog.dialog_text.replace("\n", " "))
	tab.confirm_dialog.hide()
	return await tab.list_now(roundi(tab.price_spin.value))


func _run_a() -> void:
	var m: PanelModel = panel.model
	for i: int in 6:
		if m.level >= 20:
			break
		dev_grant(["--backdate-hours=12"])
		await panel.actions.settle()
	var ids: Array[String] = dev_grant(["--item=sword_20:magic:20", "--item=boots_12:rare:15", "--item=sword_25:epic:25", "--material=refine_ore:100"])
	await panel.actions.refresh_me()
	check("dev:grant items (magic sword, rare boots, epic sword)", ids.size() == 3, str(ids))
	if ids.size() != 3:
		return
	var tab: MarketTab = panel.page("market")
	panel.select_tab("market")
	await tab.refresh_mine()
	var mk: MarketModel = online.market
	check("listing conditions from the server (Lv %d, %s h played)" % [m.level, MarketModel.num_text(Js.f(mk.mine, "playHours"))], mk.can_list(), mk.conditions_text())

	# ---- list the magic sword from the bag page
	var bag: BagTab = panel.page("bag")
	panel.select_tab("bag")
	bag.select_items([ids[0]])
	bag.list_selected()
	await _frames()
	check("bag -> market listing form with the item", panel.tabs.current_tab == PanelWindow.TAB_NAMES.find("market") and tab.view == "list" and tab.list_goods == ids[0])
	var r: ApiResponse = await _list_picked(tab, 3)
	var listing: Dictionary = Js.dict(r.body(), "listing") if r.is_ok() else {}
	var lid: String = Js.s(listing, "id")
	check("list the magic sword (POST /market/list)", r.is_ok() and m.find_item(ids[0]).is_empty() and not _mine(lid).is_empty(),
			"%s %s" % [r.error_code, panel.status_text])
	if not r.is_ok():
		return
	check("the form's quoted fee / net equal the listing's", not _quoted_fee.is_empty() and Js.i(_quoted_fee, "fee") == Js.i(listing, "fee") and Js.i(_quoted_fee, "net") == Js.i(listing, "net"), "%s vs %d / %d" % [str(_quoted_fee), Js.i(listing, "fee"), Js.i(listing, "net")])
	check("fee and net shown come from the server's listing", panel.status_text.contains(GuildModel.num(Js.i(listing, "fee"))) and panel.status_text.contains(GuildModel.num(Js.i(listing, "net"))), panel.status_text)
	var gold_listed: int = m.gold
	facts["listing"] = listing.duplicate(true)
	var f: FileAccess = FileAccess.open(_report_path("m12-a-ready.json"), FileAccess.WRITE)
	f.store_string(JSON.stringify({"account": account, "listingId": lid, "baseId": "sword_20", "price": Js.i(listing, "price")}))
	f.close()
	print("ACCEPT[a] READY listing %s" % lid)

	# ---- b buys: market.sold arrives over WS (toast, notice), gold += net after /me
	var sold: bool = await _until(func() -> bool:
		return not mk.notices.is_empty() and Js.s(mk.notices[0], "listingId") == lid and Js.s(mk.notices[0], "kind") == "sold")
	var notice: String = Js.s(mk.notices[0], "text") if not mk.notices.is_empty() else ""
	check("sold notice arrives live (WS market.sold)", sold, notice)
	var toast: Variant = main.get("_toast")
	var toast_box: Control = toast
	check("toast on the strip and the panel's status line", toast_box != null and toast_box.visible and panel.status_text == notice, panel.status_text)
	var net: int = Js.i(listing, "net")
	# the strip's settlements keep adding kill gold meanwhile: at least the net arrived
	var paid: bool = await _until(func() -> bool: return m.gold >= gold_listed + net, 30.0)
	check("seller gold += net (state.invalidate -> /me)", paid, "%d -> %d (net %d)" % [gold_listed, m.gold, net])
	var closed: bool = await _until(func() -> bool: return Js.s(_mine(lid), "status") == "sold", 15.0)
	check("my listings: the sword is sold", closed, MarketModel.status_text(_mine(lid), online.server_ms(), true))

	# ---- list the boots and cancel them
	tab.prepare_item(ids[1])
	var r2: ApiResponse = await _list_picked(tab, 2)
	var lid2: String = Js.s(Js.dict(r2.body(), "listing"), "id")
	check("list the rare boots", r2.is_ok() and m.find_item(ids[1]).is_empty(), "%s %s" % [r2.error_code, panel.status_text])
	tab.show_view("mine")
	await _frames()
	# the strip's settlements while waiting for the buyer can fill the bag (dev:grant also
	# adds past the capacity): the cancelled boots need a free slot (INVENTORY_FULL)
	await _make_room([ids[2]])
	tab.ask_cancel(lid2)
	check("cancel asks first", tab.confirm_dialog.visible, tab.confirm_dialog.dialog_text.replace("\n", " "))
	tab.confirm_dialog.hide()
	var c: ApiResponse = await tab.cancel(lid2)
	check("cancel: the boots are back in the bag", c.is_ok() and not m.find_item(ids[1]).is_empty() and Js.s(_mine(lid2), "status") == "cancelled", "%s %s" % [c.error_code, panel.status_text])

	# ---- refine ore stays listed (quantity form)
	tab.source = "material"
	tab.source_opt.select(1)
	tab.show_view("list")
	tab.pick_goods("refine_ore")
	tab.quantity_spin.value = 50
	var ore_before: int = m.material("refine_ore")
	var r3: ApiResponse = await _list_picked(tab, 2)
	check("list 50 refine ore (materials left the stock)", r3.is_ok() and m.material("refine_ore") == ore_before - 50, "%s %s" % [r3.error_code, panel.status_text])

	# ---- the epic sword is refused with the zh-TW message
	tab.prepare_item(ids[2])
	var q: ApiResponse = await tab.fetch_quote()
	check("epic sword: the quote is refused, the form shows why and listing is disabled",
			q.error_code == "MARKET_ITEM_RARITY" and tab.list_button.disabled and tab.quote_label.text.contains(ErrorMessages.text("MARKET_ITEM_RARITY")),
			"%s / %s" % [q.error_code, tab.quote_label.text])
	await _wait(0.6)
	await _shot("list-refused")
	var bad: ApiResponse = await tab.list_now(maxi(1, Js.i(q.body(), "minPrice", 1)) if q.is_ok() else 1)
	check("epic sword refused with zh-TW message", bad.error_code == "MARKET_ITEM_RARITY" and panel.status_text == ErrorMessages.text("MARKET_ITEM_RARITY") and not m.find_item(ids[2]).is_empty(), "%s %s" % [bad.error_code, panel.status_text])

	tab.show_view("mine")
	await tab.refresh_mine()
	check("my listings: open count and purchases from the server", Js.i(mk.mine, "openCount") == 1 and Js.i(mk.mine, "boughtToday") == 0, mk.summary_text())
	await _wait(1.0)
	await _shot("mylistings")
	await _until(func() -> bool: return FileAccess.file_exists(_report_path("m12-b.json")), 60.0)


# ------------------------------------------------------------------ role b (buyer)

func _run_b() -> void:
	var m: PanelModel = panel.model
	dev_grant(["--gold=200000"])
	await panel.actions.refresh_me()
	var ready: bool = await _until(func() -> bool: return FileAccess.file_exists(_report_path("m12-a-ready.json")), 900.0)
	if not check("seller's listing is ready", ready):
		return
	var info: Dictionary = Js.parse(FileAccess.get_file_as_string(_report_path("m12-a-ready.json")))
	var lid: String = Js.s(info, "listingId")
	var tab: MarketTab = panel.page("market")
	panel.select_tab("market")
	await _until(func() -> bool: return tab.searched, 10.0)
	# the page's own filter controls: equipment, weapon, magic, the sword's base, cheapest first
	tab.kind_opt.select(1)
	tab.kind_opt.item_selected.emit(1)
	tab.slot_opt.select(1)
	tab.slot_opt.item_selected.emit(1)
	tab.rarity_opt.select(1)
	tab.rarity_opt.item_selected.emit(1)
	for i: int in tab.base_opt.item_count:
		if str(tab.base_opt.get_item_metadata(i)) == Js.s(info, "baseId"):
			tab.base_opt.select(i)
			tab.base_opt.item_selected.emit(i)
	tab.sort_opt.select(1)
	tab.sort_opt.item_selected.emit(1)
	tab.min_ilvl.value = 15
	var path: String = MarketModel.search_path(tab.filters, 1)
	check("search query from the filters", path == "/market/search?kind=item&slot=weapon&rarity=magic&goodsId=sword_20&minIlvl=15&sort=price_asc&page=1", path)
	var sr: ApiResponse = await tab.search(1)
	var found: Dictionary = online.market.find_listing(lid)
	check("search finds the listing (GET /market/search)", sr.is_ok() and not found.is_empty(), "%d result(s)" % Js.i(online.market.search, "total"))
	if found.is_empty():
		return
	tab.select_listing(lid)
	await _frames()
	check("detail shows the server snapshot and the price", tab.detail_label.text.contains("iLv 20") and tab.detail_label.text.contains(GuildModel.num(Js.i(found, "price"))), tab.detail_label.text.replace("\n", " / "))
	await _wait(0.5)
	await _shot("market")

	var gold_before: int = m.gold
	var item_id: String = Js.s(Js.dict(found, "item"), "id")
	tab.ask_buy(lid)
	check("buy asks first with the price", tab.confirm_dialog.visible and tab.confirm_dialog.dialog_text.contains(GuildModel.num(Js.i(found, "price"))), tab.confirm_dialog.dialog_text.replace("\n", " "))
	tab.confirm_dialog.hide()
	var br: ApiResponse = await tab.buy(lid)
	check("buy (POST /market/buy)", br.is_ok(), "%s %s" % [br.error_code, panel.status_text])
	check("buyer gold -= price (server state)", m.gold == gold_before - Js.i(found, "price"), "%d -> %d" % [gold_before, m.gold])
	check("the sword is in the buyer's bag", not m.find_item(item_id).is_empty(), item_id)
	check("bought listing left the results", online.market.search_listings().filter(func(l: Dictionary) -> bool: return Js.s(l, "id") == lid).is_empty())
	await tab.refresh_mine()
	check("today's purchases vs cap from the server", Js.i(online.market.mine, "boughtToday") == 1, online.market.summary_text())
	var again: ApiResponse = await tab.buy(lid)
	check("second buy refused with zh-TW message", again.error_code in ["MARKET_LISTING_UNAVAILABLE", "MARKET_LISTING_NOT_FOUND"] and panel.status_text == ErrorMessages.text(again.error_code), "%s %s" % [again.error_code, panel.status_text])
	await panel.actions.refresh_me()
	check("after /me reload the sword is still in the bag", not m.find_item(item_id).is_empty())
	facts["boughtItem"] = item_id


func _finish() -> void:
	var failed: int = 0
	for c: Dictionary in checks:
		if not Js.b(c, "ok"):
			failed += 1
	var report: Dictionary = {"role": role, "facts": facts, "checks": checks, "failed": failed}
	var f: FileAccess = FileAccess.open(_report_path("m12-%s.json" % role), FileAccess.WRITE)
	if f != null:
		f.store_string(JSON.stringify(report, "  "))
		f.close()
	print("ACCEPTANCE[%s] %s (%d checks, %d failed)" % [role, "OK" if failed == 0 else "FAILED", checks.size(), failed])
	get_tree().quit(0 if failed == 0 else 1)
