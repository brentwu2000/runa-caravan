import { describe, expect, it } from 'vitest';
import {
  checkDisplayName,
  type DisplayNameCheck,
  displayNameKey,
  isReservedDisplayName,
  parseWordList,
} from '../src/displayName.js';

const RULES = { minLength: 2, maxLength: 12 };
const CHAT = ['badword', '外掛'];
const IP = ['Zork Hero', 'Quuxa', '星夜狐'];

describe('displayNameKey', () => {
  it('folds width and case and drops whitespace', () => {
    expect(displayNameKey('Ａｂｃ')).toBe('abc');
    expect(displayNameKey('A b  C')).toBe('abc');
    expect(displayNameKey('小明')).toBe('小明');
  });
});

describe('checkDisplayName', () => {
  it('accepts a normal name and keeps the original text', () => {
    const r = checkDisplayName('  風車鎮的Ａｌｉｃｅ ', RULES, [CHAT, IP]);
    expect(r).toEqual({ ok: true, name: '風車鎮的Ａｌｉｃｅ', key: '風車鎮的alice' });
  });

  it('collapses inner whitespace runs and removes control characters', () => {
    const r = checkDisplayName('a\u200b  b\tc', RULES, []);
    expect(r).toEqual({ ok: true, name: 'a b c', key: 'abc' });
  });

  it('enforces 2-12 code points', () => {
    expect(checkDisplayName('a', RULES, [])).toEqual({ ok: false, reason: 'length' });
    expect(checkDisplayName('一二三四五六七八九十壹貳', RULES, []).ok).toBe(true);
    expect(checkDisplayName('一二三四五六七八九十壹貳參', RULES, [])).toEqual({
      ok: false,
      reason: 'length',
    });
    expect(checkDisplayName('   ', RULES, [])).toEqual({ ok: false, reason: 'length' });
  });

  it('allows letters, digits, marks, space and _ - . · only', () => {
    expect(checkDisplayName('a_b-c.d·e', RULES, []).ok).toBe(true);
    expect(checkDisplayName('ab*cd', RULES, [])).toEqual({ ok: false, reason: 'chars' });
    expect(checkDisplayName('ab😀', RULES, [])).toEqual({ ok: false, reason: 'chars' });
    expect(checkDisplayName('ab<i>', RULES, [])).toEqual({ ok: false, reason: 'chars' });
  });

  it('refuses archaic / variant kana and compatibility forms that expand under NFKC', () => {
    const chars = { ok: false, reason: 'chars' };
    expect(checkDisplayName('旅\u{1B001}人', RULES, [])).toEqual(chars); // hentaigana
    expect(checkDisplayName('旅\u{1B150}人', RULES, [])).toEqual(chars); // small kana ext.
    expect(checkDisplayName('旅\u{16FF0}人', RULES, [])).toEqual(chars);
    expect(checkDisplayName('星\u3300夜', RULES, [])).toEqual(chars); // squared アパート
    expect(checkDisplayName('星\u337B夜', RULES, [])).toEqual(chars); // era name square
    expect(checkDisplayName('ab\u00BDcd', RULES, [])).toEqual(chars); // ½
    expect(checkDisplayName('ﾊﾟﾝﾀﾞ', RULES, []).ok).toBe(true); // half-width kana: 1:1
    expect(checkDisplayName('ＡＢＣ', RULES, []).ok).toBe(true);
  });

  it('blocks chat and IP words case / width / separator insensitively', () => {
    expect(checkDisplayName('BadWord1', RULES, [CHAT, IP])).toEqual({
      ok: false,
      reason: 'blocked',
    });
    expect(checkDisplayName('ｑｕｕｘａ', RULES, [CHAT, IP])).toEqual({
      ok: false,
      reason: 'blocked',
    });
    expect(checkDisplayName('z.o-rk hero', RULES, [CHAT, IP])).toEqual({
      ok: false,
      reason: 'blocked',
    });
    expect(checkDisplayName('我的星夜狐', RULES, [CHAT, IP])).toEqual({
      ok: false,
      reason: 'blocked',
    });
    expect(checkDisplayName('開外 掛', RULES, [CHAT, IP])).toEqual({
      ok: false,
      reason: 'blocked',
    });
  });

  it('reserves the auto-generated name pattern', () => {
    expect(isReservedDisplayName('旅人ab12')).toBe(true);
    expect(isReservedDisplayName('旅人AB12')).toBe(true);
    expect(isReservedDisplayName('旅人小明')).toBe(false);
    expect(checkDisplayName('旅人 ab12', RULES, [])).toEqual({ ok: false, reason: 'reserved' });
    expect(checkDisplayName('旅人小明', RULES, []).ok).toBe(true);
  });
});

describe('bypass attempts (verification)', () => {
  const blocked = (raw: string): DisplayNameCheck => checkDisplayName(raw, RULES, [CHAT, IP]);

  it('refuses combining marks, variation selectors and fillers', () => {
    expect(blocked('bad\u0301word')).toEqual({ ok: false, reason: 'chars' });
    expect(blocked('星\u0300夜狐')).toEqual({ ok: false, reason: 'chars' });
    expect(blocked('小明\ufe0f')).toEqual({ ok: false, reason: 'chars' });
    expect(blocked('小\u3164明')).toEqual({ ok: false, reason: 'chars' });
    expect(blocked('\u3164\u3164')).toEqual({ ok: false, reason: 'chars' });
    expect(blocked('小\u115f明')).toEqual({ ok: false, reason: 'chars' });
    expect(blocked('小\uffa0明')).toEqual({ ok: false, reason: 'chars' });
    expect(blocked('小明\u{e0100}')).toEqual({ ok: false, reason: 'chars' });
  });

  it('refuses Cyrillic / Greek look-alikes of Latin letters', () => {
    expect(blocked('b\u0430dword')).toEqual({ ok: false, reason: 'chars' }); // Cyrillic а
    expect(blocked('\u0391lice')).toEqual({ ok: false, reason: 'chars' }); // Greek Α
  });

  it('still accepts kana, Hangul syllables and composed kana', () => {
    expect(blocked('ひらがなカタカナー').ok).toBe(true);
    expect(blocked('한글이름').ok).toBe(true);
    expect(blocked('か\u3099ぎ')).toMatchObject({ ok: true, key: 'がぎ' });
  });

  it('separators neither split blocked words nor make distinct names', () => {
    expect(blocked('bad_wo.rd')).toEqual({ ok: false, reason: 'blocked' });
    expect(displayNameKey('a.b_c-d·e')).toBe(displayNameKey('ABCDE'));
    expect(blocked('a._-')).toEqual({ ok: false, reason: 'length' });
  });

  it('reserves the automatic pattern through separators', () => {
    expect(blocked('旅人.abcd')).toEqual({ ok: false, reason: 'reserved' });
    expect(blocked('旅人_AB-12')).toEqual({ ok: false, reason: 'reserved' });
    expect(isReservedDisplayName('旅人 a.b.c.d')).toBe(true);
  });
});

describe('parseWordList', () => {
  it('drops comments and blank lines', () => {
    expect(parseWordList('# c\n\nQuuxa\r\n  星夜狐 \n#x')).toEqual(['Quuxa', '星夜狐']);
  });
});
