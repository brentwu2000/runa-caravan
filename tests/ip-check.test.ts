import { describe, expect, it } from 'vitest';
import { buildMatchers, parseBlocklist, scanText } from '../scripts/ip-check.ts';

// Synthetic terms only; real blocklist words must not appear in code.
const matchers = buildMatchers(
  parseBlocklist(['# comment', '', 'Zorbleck', 'Grand Wobble', '測試詞'].join('\n')),
);

describe('ip-check', () => {
  it('ignores comments and blank lines', () => {
    expect(matchers.map((m) => m.term)).toEqual(['Zorbleck', 'Grand Wobble', '測試詞']);
  });

  it('matches ASCII terms as whole words, case-insensitively', () => {
    expect(scanText('f', 'a zorbleck here', matchers)).toHaveLength(1);
    expect(scanText('f', 'ZORBLECK', matchers)).toHaveLength(1);
    expect(scanText('f', 'Zorblecks', matchers)).toHaveLength(0);
    expect(scanText('f', 'grand   wobble', matchers)).toHaveLength(1);
  });

  it('catches terms inside snake_case and camelCase identifiers', () => {
    expect(scanText('f', 'const zorbleck_id = 1', matchers)).toHaveLength(1);
    expect(scanText('f', 'zorbleckSprite', matchers)).toHaveLength(1);
    expect(scanText('f', 'grand_wobble_boss', matchers)).toHaveLength(1);
    expect(scanText('f', 'GrandWobble', matchers)).toHaveLength(1);
    expect(scanText('f', 'zorblecksprite', matchers)).toHaveLength(0);
  });

  it('matches CJK terms as substrings', () => {
    expect(scanText('f', '這是測試詞喔', matchers)).toHaveLength(1);
  });

  it('reports 1-based line numbers', () => {
    const hits = scanText('x.ts', 'ok\nok\nZorbleck', matchers);
    expect(hits).toEqual([{ file: 'x.ts', line: 3, term: 'Zorbleck', text: 'Zorbleck' }]);
  });
});
