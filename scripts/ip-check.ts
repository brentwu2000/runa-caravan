/**
 * IP blocklist scanner (CLAUDE.md rule 1, ROADMAP M0).
 *
 * - Reads scripts/ip-blocklist.txt (one term per line, `#` = comment).
 * - Terms made only of ASCII are matched as whole words; any term containing
 *   non-ASCII characters (CJK) is matched as a substring. Case-insensitive.
 * - Scans src/, src-tauri/src/, assets/, scripts/ (minus the blocklist itself).
 * - Exits 1 and prints file:line for every hit.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export interface Matcher {
  term: string;
  regex: RegExp;
}

export interface Hit {
  file: string;
  line: number;
  term: string;
  text: string;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// eslint-disable-next-line no-control-regex
const isAscii = (s: string) => /^[\x00-\x7F]*$/.test(s);

export function parseBlocklist(content: string): string[] {
  return content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));
}

export function buildMatchers(terms: string[]): Matcher[] {
  return terms.map((term) => {
    const body = escapeRegex(term).replace(/\s+/g, '\\s+');
    const pattern = isAscii(term) ? `(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])` : body;
    return { term, regex: new RegExp(pattern, 'iu') };
  });
}

/**
 * Split identifiers so terms hidden in snake_case / camelCase ids still match:
 * `foo_bar` -> `foo bar`, `fooBar` -> `foo Bar`.
 */
export function splitIdentifiers(line: string): string {
  return line.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
}

export function scanText(file: string, text: string, matchers: Matcher[]): Hit[] {
  const hits: Hit[] = [];
  text.split(/\r?\n/).forEach((lineText, i) => {
    const split = splitIdentifiers(lineText);
    for (const m of matchers) {
      if (m.regex.test(lineText) || m.regex.test(split)) {
        hits.push({ file, line: i + 1, term: m.term, text: lineText.trim() });
      }
    }
  });
  return hits;
}

const SKIP_DIRS = new Set(['node_modules', 'target', 'gen', '.git', 'dist']);

function walk(dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (st.isFile()) out.push(p);
  }
}

function isBinary(buf: Buffer): boolean {
  return buf.subarray(0, 8000).includes(0);
}

export function run(root: string): Hit[] {
  const blocklistPath = join(root, 'scripts', 'ip-blocklist.txt');
  const matchers = buildMatchers(parseBlocklist(readFileSync(blocklistPath, 'utf8')));
  const files: string[] = [];
  for (const d of ['src', 'src-tauri/src', 'assets', 'scripts']) walk(join(root, d), files);

  const excluded = new Set([resolve(blocklistPath)]);
  const hits: Hit[] = [];
  for (const f of files) {
    if (excluded.has(resolve(f))) continue;
    const buf = readFileSync(f);
    // Binary assets: check the file name only.
    const rel = relative(root, f);
    hits.push(...scanText(rel, rel, matchers).map((h) => ({ ...h, line: 0 })));
    if (isBinary(buf)) continue;
    hits.push(...scanText(rel, buf.toString('utf8'), matchers));
  }
  return hits;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const hits = run(root);
  if (hits.length > 0) {
    console.error(`ip-check: ${hits.length} blocklisted term(s) found:`);
    for (const h of hits) {
      const loc = h.line === 0 ? `${h.file} (file name)` : `${h.file}:${h.line}`;
      console.error(`  ${loc}  [${h.term}]  ${h.text}`);
    }
    process.exit(1);
  }
  console.log('ip-check: OK');
}
