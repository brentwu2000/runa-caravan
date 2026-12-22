// Chat sensitive-word filter (GDD 15.5). Pure: the word list comes from data
// (online.chat.blocklist); matches are case-insensitive (NFKC + lower case) and every
// character of a match is replaced with '*'.

export interface ChatFilterResult {
  text: string;
  /** Number of blocked-word matches replaced. */
  hits: number;
}

/** Line breaks and tabs (plus Unicode line / paragraph separators) become one space. */
const BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]+/g;
/** Control (Cc), format (Cf: bidi overrides, zero-width marks) and lone surrogates (Cs). */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Cs}]/gu;
const ZWJ = '\u200d';
/** An emoji right before a ZWJ: pictograph, optionally with VS16 / skin-tone modifiers. */
const EMOJI_BEFORE = /\p{Extended_Pictographic}(?:\uFE0E|\uFE0F|[\u{1F3FB}-\u{1F3FF}])*$/u;
const EMOJI_AFTER = /^\p{Extended_Pictographic}/u;
/** Subdivision flags: tag characters after the black flag (U+1F3F4). */
const TAG_CHAR = /^[\u{E0020}-\u{E007F}]$/u;
const FLAG_BEFORE = /\u{1F3F4}[\u{E0020}-\u{E007E}]*$/u;
/** Something that draws: not a mark, separator, whitespace or ZWJ / tag. */
const VISIBLE = /[^\p{M}\p{Z}\s\p{Cf}]/u;

/**
 * Normalizes player chat input: runs of line breaks / tabs collapse to one space, other
 * control and format characters (NUL, BEL, RTL override, zero-width space, BOM ...) are
 * removed, and the result is trimmed. ZWJ inside emoji sequences (👨‍👩‍👧) and the tag
 * characters of subdivision flags are kept; variation selectors are marks and stay.
 * Everything else is kept verbatim. An empty result means the message had no visible
 * content (also when only ZWJ / variation selectors / other marks remain).
 */
export function sanitizeChatText(input: string): string {
  const out = input
    .replace(BREAKS, ' ')
    .replace(INVISIBLE, (ch: string, offset: number, all: string) => {
      const before = all.slice(0, offset);
      if (ch === ZWJ && EMOJI_BEFORE.test(before) && EMOJI_AFTER.test(all.slice(offset + 1))) {
        return ch;
      }
      if (TAG_CHAR.test(ch) && FLAG_BEFORE.test(before)) return ch;
      return '';
    })
    .trim();
  return VISIBLE.test(out) ? out : '';
}

function fold(s: string): string {
  return s.normalize('NFKC').toLowerCase();
}

/** Code-point units of the text: a base code point plus its following combining marks. */
function units(input: string): string[] {
  const out: string[] = [];
  for (const cp of input) {
    if (out.length > 0 && /^\p{M}$/u.test(cp)) out[out.length - 1] += cp;
    else out.push(cp);
  }
  return out;
}

/**
 * Masks blocked words. Matching is on a folded copy (NFKC + lower case, so full-width and
 * compatibility forms match); the output is the ORIGINAL text with each unit (code point
 * plus its combining marks) touched by a match replaced by one '*'. The output is never
 * longer than the input, and unmatched text (full-width punctuation, ㍿ ...) is unchanged.
 */
export function filterChatText(blocklist: readonly string[], input: string): ChatFilterResult {
  const orig = units(input);
  const folded: string[] = [];
  const owner: number[] = [];
  orig.forEach((u, i) => {
    for (const c of fold(u)) {
      folded.push(c);
      owner.push(i);
    }
  });
  const mask = new Array<boolean>(orig.length).fill(false);
  let hits = 0;
  for (const raw of blocklist) {
    const word = [...fold(raw)];
    if (word.length === 0) continue;
    for (let i = 0; i + word.length <= folded.length; i++) {
      let ok = true;
      for (let j = 0; j < word.length; j++) {
        if (folded[i + j] !== word[j]) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      hits += 1;
      for (let j = 0; j < word.length; j++) mask[owner[i + j] ?? 0] = true;
    }
  }
  if (hits === 0) return { text: input, hits };
  return { text: orig.map((u, i) => (mask[i] === true ? '*' : u)).join(''), hits };
}
