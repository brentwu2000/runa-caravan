class_name ErrorMessages
extends RefCounted
## API error code -> Traditional Chinese message (ARCHITECTURE 3: the client shows a
## localized message per `error.code`). Codes come from apps/server (AppError) and from
## core character errors (upper-cased by services/resources.ts).

const TABLE: Dictionary = {
	# transport / session
	"NETWORK_ERROR": "連不上伺服器，請稍後再試",
	"BAD_RESPONSE": "伺服器回應格式錯誤",
	"NO_REFRESH_TOKEN": "登入已失效，請重新開啟遊戲",
	"UNAUTHORIZED": "登入已失效，正在重新登入",
	"TOKEN_EXPIRED": "登入已過期，正在重新登入",
	"INVALID_REFRESH_TOKEN": "登入已失效，請重新開啟遊戲",
	"REFRESH_TOKEN_REUSED": "偵測到重複登入，請重新開啟遊戲",
	"ACCOUNT_BANNED": "帳號已被停權",
	"STEAM_UNAVAILABLE": "Steam 登入暫時無法使用",
	"STEAM_TICKET_INVALID": "Steam 驗證失敗",
	"RATE_LIMITED": "操作太頻繁，請稍等一下",
	"VALIDATION_ERROR": "送出的資料不正確",
	"BAD_REQUEST": "請求格式錯誤",
	"PAYLOAD_TOO_LARGE": "送出的資料太大",
	"UNSUPPORTED_MEDIA_TYPE": "請求格式錯誤",
	"NOT_FOUND": "找不到資料",
	"INTERNAL_ERROR": "伺服器發生錯誤，請稍後再試",
	"IDEMPOTENCY_KEY_REQUIRED": "請求缺少識別碼",
	"IDEMPOTENCY_KEY_INVALID": "請求識別碼格式錯誤",
	"IDEMPOTENCY_KEY_MISMATCH": "重送的請求內容不一致",
	"IDEMPOTENCY_IN_PROGRESS": "上一個相同操作還在處理中",
	# settlement / maps
	"SETTLE_REQUIRED": "需要先結算才能變更配置",
	"SETTLE_TOO_SOON": "剛剛才結算過，請稍候",
	"PLAYER_NOT_FOUND": "找不到玩家資料",
	"UNKNOWN_MAP": "沒有這張地圖",
	"MAP_LOCKED": "這張地圖還沒解鎖",
	# party
	"CHARACTER_NOT_FOUND": "找不到這位隊員",
	"SLOT_EMPTY": "這個欄位沒有裝備",
	"WRONG_SLOT": "裝備放不進這個欄位",
	"CLASS_CANNOT_USE": "這個職業不能使用這件裝備",
	"NOT_ENOUGH_POINTS": "沒有可用的點數",
	"NOTHING_TO_RESET": "沒有可以洗掉的點數",
	"NOT_ENOUGH_GOLD": "金幣不足",
	"UNKNOWN_ATTRIBUTE": "沒有這項屬性",
	"INVALID_AMOUNT": "點數數量不正確",
	"UNKNOWN_CLASS": "沒有這個職業",
	"CLASS_DISABLED": "這個職業尚未開放",
	"NOT_NEXT_CLASS": "目前職業不能轉成這個職業",
	"LEVEL_TOO_LOW": "等級不足，無法轉職",
	"UNKNOWN_SKILL": "沒有這個技能",
	"WRONG_CLASS": "這個職業不能學這個技能",
	"SKILL_MAX_LEVEL": "技能已達最高等級",
	"MAX_LEVEL": "已達最高等級",
	"REQUIRES_NOT_MET": "前置技能等級不足",
	"NOT_ACTIVE_SKILL": "只有主動技能能插符文或排入自動施放",
	"DUPLICATE_SKILL": "自動施放欄不能放兩個相同技能",
	"TOO_MANY_SKILLS": "自動施放欄已滿",
	"SKILL_NOT_LEARNED": "請先學會這個技能",
	"TOO_MANY_RUNES": "符文孔已滿",
	"UNKNOWN_RUNE": "沒有這種符文",
	"DUPLICATE_RUNE": "同一技能不能插兩個相同符文",
	"RUNE_NOT_APPLICABLE": "這個符文不適用於此技能",
	"RUNES_EXCLUSIVE": "這兩種符文互斥",
	"RUNE_NOT_OWNED": "持有的符文數量不足",
	# items
	"ITEM_NOT_FOUND": "找不到這件物品",
	"ITEM_NOT_IN_INVENTORY": "物品不在背包裡",
	"ITEM_UNIDENTIFIED": "請先鑑定這件物品",
	"UNIDENTIFIED": "請先鑑定這件物品",
	"ALREADY_IDENTIFIED": "這件物品已經鑑定過了",
	"INVENTORY_FULL": "背包已滿",
	"NOT_ENOUGH_MATERIALS": "材料不足",
	"REFINE_MAX_LEVEL": "已達精煉上限",
	"BAD_AFFIX_INDEX": "沒有這條詞綴",
	"BAD_INDEX": "沒有這條詞綴",
	"NO_AFFIX": "這件物品沒有詞綴",
	"NO_AFFIX_AVAILABLE": "沒有可重鑄的詞綴",
	"REFORGE_LOCKED": "只能重鑄先前重鑄過的那條詞綴",
	"LOCKED_TO_OTHER": "只能重鑄先前重鑄過的那條詞綴",
	"RARITY_TOO_LOW": "史詩以上的裝備才能打孔",
	"MAX_SOCKETS": "孔數已達上限",
	"NO_FREE_SOCKET": "這件裝備沒有空孔",
	"CARD_WRONG_SLOT": "這張魂卡不能插在這個部位",
	"CARD_NOT_OWNED": "沒有這張魂卡",
	"NO_CARD": "沒有這張魂卡",
	"UNKNOWN_CARD": "沒有這張魂卡",
	"NOT_ENOUGH_CARDS": "同名魂卡不足 3 張",
	"UNKNOWN_AFFIX": "過濾器的詞綴條件不存在",
	# MVP (GDD 6.5)
	"MVP_EVENT_NOT_FOUND": "找不到這次 MVP 事件",
	"MVP_NOT_ACTIVE": "這次 MVP 的挑戰時間已經結束",
	"MVP_ALREADY_CHALLENGED": "這次 MVP 已經挑戰過了（每次出現限 1 次）",
	# leaderboards (GDD 15.2)
	"LEADERBOARD_NOT_FOUND": "沒有這個排行榜",
	# chat (GDD 15.5)
	"WS_MESSAGE_INVALID": "即時連線訊息格式錯誤",
	"CHAT_CHANNEL_READ_ONLY": "系統頻道不能發言",
	"GUILD_REQUIRED": "加入公會後才能使用公會頻道",
	"CHAT_CHANNEL_INVALID": "沒有這個聊天頻道",
	"CHAT_TEXT_INVALID": "訊息需為 1–200 字",
	"CHAT_MUTED": "你目前被禁言，暫時不能發言",
	"CHAT_LEVEL_TOO_LOW": "旅團等級 10 以上才能在世界頻道發言",
	"CHAT_MESSAGE_NOT_FOUND": "找不到這則訊息",
	"CHAT_REPORT_INVALID": "這則訊息不能檢舉",
	"CHAT_REPORT_LEVEL_TOO_LOW": "旅團等級 10 以上才能檢舉",
	# guilds and the guild boss (GDD 15.3)
	"GUILD_NOT_FOUND": "找不到這個公會（可能已解散）",
	"GUILD_NAME_INVALID": "公會名稱需為 2–10 字，且不能含有不當字詞",
	"GUILD_NAME_TAKEN": "這個公會名稱已經有人使用",
	"GUILD_LEVEL_TOO_LOW": "旅團等級 20 以上才能建立公會",
	"GUILD_ALREADY_MEMBER": "已經在公會裡了（每人只能加入一個公會）",
	"GUILD_NOT_MEMBER": "你不是這個公會的成員",
	"GUILD_PERMISSION_DENIED": "你的職位不能做這件事",
	"GUILD_MEMBER_NOT_FOUND": "這位玩家不是本公會成員",
	"GUILD_INVALID_TARGET": "不能對自己做這件事",
	"GUILD_APPLICATION_EXISTS": "已經申請過這個公會了",
	"GUILD_APPLICATIONS_LIMIT": "同時申請的公會太多，請先撤回其他申請",
	"GUILD_APPLICATION_NOT_FOUND": "找不到這筆申請（可能已被處理或撤回）",
	"GUILD_FULL": "公會人數已滿",
	"GUILD_OFFICERS_FULL": "幹部名額已滿",
	"GUILD_LEADER_MUST_TRANSFER": "會長要先轉讓會長，才能退出（只剩自己時退出會解散公會）",
	"DONATION_AMOUNT_INVALID": "捐獻數量不正確（金幣需為 100 的倍數）",
	"GUILD_NOT_ENOUGH_FUNDS": "公會資金不足",
	"GUILD_MAX_LEVEL": "公會已達最高等級",
	"GUILD_TECH_UNKNOWN": "沒有這項公會科技",
	"GUILD_TECH_LOCKED": "公會等級不足，這項科技尚未解鎖",
	"GUILD_TECH_MAX_LEVEL": "這項科技已達最高等級",
	"GUILD_BOSS_NO_ATTEMPTS": "今天的公會 Boss 挑戰次數已用完（台灣時間 0 點重置）",
	"GUILD_BOSS_WEEK_CLOSED": "本週公會 Boss 正在結算，請稍後再試",
	# client-side checks
	"CHAT_OFFLINE": "即時連線中斷，訊息沒有送出",
	"CHAT_NO_ACK": "訊息沒有得到伺服器回應，請再送一次",
	"FILTER_TOO_MANY_RULES": "過濾規則最多 32 條",
	"FILTER_BAD_ACTION": "過濾規則的動作不正確",
	"NO_SELECTION": "請先選擇物品或隊員",
}


static func has_code(code: String) -> bool:
	return TABLE.has(code)


## Localized message; unknown codes fall back to a generic text with the code.
static func text(code: String) -> String:
	if TABLE.has(code):
		var m: String = TABLE[code]
		return m
	if code.begins_with("HTTP_"):
		return "伺服器回應錯誤（%s）" % code.trim_prefix("HTTP_")
	return "操作失敗（%s）" % code
