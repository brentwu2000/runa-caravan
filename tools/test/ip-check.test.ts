import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { IpMatcher, parseBlocklist, scan } from '../ip-check.js';

const m = new IpMatcher(['Foobar', '禁字', 'two words']);

describe('ip-check matcher', () => {
  it('matches ASCII terms as whole words, case-insensitively', () => {
    expect(m.matchLine('a FOOBAR here')).toEqual(['Foobar']);
    expect(m.matchLine('foobars')).toEqual([]);
  });
  it('splits snake_case and camelCase identifiers', () => {
    expect(m.matchLine('id: "foobar_card"')).toEqual(['Foobar']);
    expect(m.matchLine('twoWords')).toEqual(['two words']);
  });
  it('matches CJK terms as substrings', () => {
    expect(m.matchLine('這是禁字測試')).toEqual(['禁字']);
  });
  it('parses the blocklist ignoring comments and blanks', () => {
    expect(parseBlocklist('# c\n\nA\n b \n')).toEqual(['A', 'b']);
  });
  it('reports file names and lines', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ipcheck-'));
    writeFileSync(join(dir, 'ok.txt'), 'clean\nhas foobar\n');
    writeFileSync(join(dir, 'foobar.txt'), 'clean\n');
    const { hits } = scan([dir], m);
    expect(hits.map((h) => h.line).sort()).toEqual([0, 2]);
  });
});
