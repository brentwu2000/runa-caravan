import { describe, expect, it } from 'vitest';
import { filterChatText, sanitizeChatText } from '../src/chat.js';

describe('filterChatText', () => {
  it('masks every character of a match, case-insensitively', () => {
    expect(filterChatText(['badword'], 'a BadWord here')).toEqual({
      text: 'a ******* here',
      hits: 1,
    });
  });

  it('masks CJK words and counts each occurrence', () => {
    expect(filterChatText(['外掛'], '外掛外掛 ok')).toEqual({ text: '**** ok', hits: 2 });
  });

  it('folds full-width forms (NFKC)', () => {
    expect(filterChatText(['bad'], 'ｂａｄ!').text).toBe('***!');
  });

  it('keeps the original text: full-width punctuation and compatibility forms unchanged', () => {
    expect(filterChatText(['bad'], '你好！真的嗎，好？')).toEqual({
      text: '你好！真的嗎，好？',
      hits: 0,
    });
    expect(filterChatText(['bad'], '㍿ ｈｉ')).toEqual({ text: '㍿ ｈｉ', hits: 0 });
    // a match next to full-width punctuation masks only the word
    expect(filterChatText(['bad'], 'ＢＡＤ！ok，')).toEqual({ text: '***！ok，', hits: 1 });
  });

  it('masks a blocked word written in compatibility forms without expanding the text', () => {
    // ㍿ folds to 株式会社: the match masks the single original character
    const r = filterChatText(['株式会社'], 'a㍿b');
    expect(r).toEqual({ text: 'a*b', hits: 1 });
    // combining marks stay with their base character
    expect(filterChatText(['café'], 'CAFE\u0301!').text).toBe('****!');
    // the output is never longer than the input
    const long = '㍿'.repeat(200);
    expect([...filterChatText(['x'], long).text].length).toBe(200);
    expect([...filterChatText(['株'], long).text].length).toBe(200);
  });

  it('keeps emoji ZWJ sequences intact', () => {
    const family = '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}';
    expect(filterChatText(['bad'], `hi ${family} bad`).text).toBe(`hi ${family} ***`);
  });

  it('leaves clean text alone', () => {
    expect(filterChatText(['bad', ''], 'hello')).toEqual({ text: 'hello', hits: 0 });
  });
});

describe('sanitizeChatText', () => {
  it('removes control and format characters', () => {
    expect(sanitizeChatText('a\u0000b\u0007c')).toBe('abc');
    expect(sanitizeChatText('\u202eevil\u202c name')).toBe('evil name');
    expect(sanitizeChatText('zero\u200bwidth\ufeff')).toBe('zerowidth');
    expect(sanitizeChatText('lone \ud800 surrogate')).toBe('lone  surrogate');
  });

  it('collapses line breaks and tabs to one space, then trims', () => {
    expect(sanitizeChatText('line1\r\n\nline2\tx')).toBe('line1 line2 x');
    expect(sanitizeChatText('a\u2028b')).toBe('a b');
    expect(sanitizeChatText('\n  hi  \t')).toBe('hi');
  });

  it('returns empty for messages with no visible content', () => {
    expect(sanitizeChatText('\u200b\u200d\u0000 \n')).toBe('');
    expect(sanitizeChatText('\u200d\ufe0f\u200d')).toBe('');
    expect(sanitizeChatText(' \ufe0f \u0301 ')).toBe('');
  });

  it('keeps ZWJ and variation selectors inside emoji sequences, strips stray ones', () => {
    const family = '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}';
    const rainbow = '\u{1F3F3}\ufe0f\u200d\u{1F308}';
    const heart = '\u2764\ufe0f';
    expect(sanitizeChatText(`a ${family} ${rainbow} ${heart}`)).toBe(
      `a ${family} ${rainbow} ${heart}`,
    );
    expect(sanitizeChatText('ab\u200dcd')).toBe('abcd');
    expect(sanitizeChatText('\u{1F468}\u200d\u202e\u200b')).toBe('\u{1F468}');
    const england = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}';
    expect(sanitizeChatText(england)).toBe(england);
    expect(sanitizeChatText('x\u{E0067}')).toBe('x');
  });

  it('keeps ordinary text verbatim (spaces, CJK, emoji, markup-like text)', () => {
    const s = '你好  world 😀 [b]x[/b] <i>';
    expect(sanitizeChatText(s)).toBe(s);
  });
});
