// Player display names (GDD 15.1): 2-12 characters, blocked words filtered. Pure: the
// word lists and length rules come from the caller (online.displayName, online.chat
// blocklist, the IP blocklist file).
import { sanitizeChatText } from './chat.js';

export interface DisplayNameRules {
  minLength: number;
  maxLength: number;
}

export type DisplayNameCheck =
  | { ok: true; name: string; key: string }
  | { ok: false; reason: 'length' | 'chars' | 'blocked' | 'reserved' };

/**
 * Allowed characters, checked on the NFKC form (so full-width Latin / digits pass and
 * composable sequences like か + U+3099 become one code point): Han, kana (with ー),
 * Hangul syllables, ASCII Latin letters and digits, space and _ - . ·. Everything else is
 * refused, which also rules out combining marks, variation selectors, fillers such as
 * U+3164 and other invisible code points, and Cyrillic / Greek look-alikes of Latin
 * letters (one Latin alphabet only, so "а" (Cyrillic) cannot impersonate "a").
 */
const ALLOWED =
  /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u30fc\uac00-\ud7a3a-zA-Z0-9 _\-.·]+$/u;
/**
 * Refused even though their script is allowed: kana supplement / extended (hentaigana and
 * archaic kana, U+1AFF0-U+1B16F), ideographic symbols / Vietnamese marks (U+16FE0-U+16FFF)
 * and CJK compatibility squared forms (U+3300-U+33FF).
 */
const DENIED = /[\u{16fe0}-\u{16fff}\u{1aff0}-\u{1b16f}\u3300-\u33ff]/u;
/** Separators: ignored by the unique key and by blocked-word matching. */
const SEPARATORS = /[\s\p{P}\p{S}]+/gu;
/** Auto-generated names (`旅人` + 4 id characters) are given by the server only. */
const RESERVED = /^旅人[0-9a-z]{4}$/u;

function fold(s: string): string {
  return s.normalize('NFKC').toLowerCase();
}

/**
 * Uniqueness key: NFKC + lower case with separators (space, _ - . ·) removed, so
 * "Ａ b", "a.b" and "ab" are one name.
 */
export function displayNameKey(name: string): string {
  return fold(name).replace(SEPARATORS, '');
}

export function isReservedDisplayName(name: string): boolean {
  return RESERVED.test(displayNameKey(name));
}

/** Non-empty, non-comment ('#') lines of a word list file, trimmed. */
export function parseWordList(content: string): string[] {
  return content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));
}

/**
 * Validates a requested display name. The stored name is the sanitized original text
 * (control / format characters removed, whitespace runs collapsed to one space, trimmed);
 * blocked words match on a folded copy without separators, so "Ｂａｄ.w o-rd" matches "badword".
 */
export function checkDisplayName(
  raw: string,
  rules: DisplayNameRules,
  blocklists: readonly (readonly string[])[],
): DisplayNameCheck {
  const name = sanitizeChatText(raw).replace(/\s+/gu, ' ').trim();
  const len = [...name].length;
  if (len < rules.minLength || len > rules.maxLength) return { ok: false, reason: 'length' };
  const nfkc = name.normalize('NFKC');
  if (!ALLOWED.test(nfkc) || DENIED.test(name) || DENIED.test(nfkc)) {
    return { ok: false, reason: 'chars' };
  }
  // one character must stay one character: compatibility forms that expand (㌀ -> アパート,
  // ㍻, ½, ﾞ as a spacing mark) would make a 12-character name display much longer
  for (const ch of name) {
    if ([...ch.normalize('NFKC')].length > 1) return { ok: false, reason: 'chars' };
  }
  if ([...nfkc].length > rules.maxLength) return { ok: false, reason: 'length' };
  const key = displayNameKey(name);
  // separators alone ("_.-") are not a name
  if ([...key].length < rules.minLength) return { ok: false, reason: 'length' };
  if (RESERVED.test(key)) return { ok: false, reason: 'reserved' };
  for (const list of blocklists) {
    for (const word of list) {
      const w = displayNameKey(word);
      if (w.length > 0 && key.includes(w)) return { ok: false, reason: 'blocked' };
    }
  }
  return { ok: true, name, key };
}
