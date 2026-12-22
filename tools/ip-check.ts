// IP blocklist scan (CLAUDE.md rule 2).
// Usage: pnpm ip-check [-- <dir>...]   (default: packages apps client tools)
// ASCII terms match as whole words, non-ASCII (CJK) terms as substrings,
// case-insensitive; snake_case / camelCase identifiers are split first.
// Scans file contents and file names; skips the blocklist itself and docs.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const BLOCKLIST = join(ROOT, 'tools', 'ip_blocklist.txt');
const DEFAULT_DIRS = ['packages', 'apps', 'client', 'tools'];
const SKIP_DIRS = new Set([
  'node_modules',
  '.godot',
  '.git',
  'docs',
  'dist',
  'coverage',
  'reports',
]);
const BINARY_EXT = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.ogg',
  '.wav',
  '.mp3',
  '.ttf',
  '.otf',
  '.zip',
  '.ico',
  '.import',
]);

export function parseBlocklist(content: string): string[] {
  return content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'));
}

function escapeRegex(s: string): string {
  return s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
}

export class IpMatcher {
  private readonly regexes: { term: string; re: RegExp }[];

  constructor(terms: string[]) {
    this.regexes = terms.map((term) => {
      const body = escapeRegex(term).replace(/\s+/g, '\\s+');
      // eslint-disable-next-line no-control-regex
      const ascii = /^[\x00-\x7f]*$/.test(term);
      const pattern = ascii ? `(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])` : body;
      return { term, re: new RegExp(pattern, 'i') };
    });
  }

  static splitIdentifiers(line: string): string {
    return line.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
  }

  matchLine(line: string): string[] {
    const split = IpMatcher.splitIdentifiers(line);
    return this.regexes.filter(({ re }) => re.test(line) || re.test(split)).map(({ term }) => term);
  }
}

function* walk(dir: string): Generator<string> {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (!SKIP_DIRS.has(name)) yield* walk(full);
    } else {
      yield full;
    }
  }
}

export interface Hit {
  file: string;
  line: number;
  terms: string[];
}

export function scan(dirs: string[], matcher: IpMatcher): { files: number; hits: Hit[] } {
  const hits: Hit[] = [];
  let files = 0;
  for (const d of dirs) {
    for (const file of walk(resolve(ROOT, d))) {
      if (resolve(file) === BLOCKLIST) continue;
      files++;
      const rel = relative(ROOT, file).split(sep).join('/');
      const nameTerms = matcher.matchLine(rel);
      if (nameTerms.length > 0) hits.push({ file: rel, line: 0, terms: nameTerms });
      const dot = file.lastIndexOf('.');
      if (dot >= 0 && BINARY_EXT.has(file.slice(dot).toLowerCase())) continue;
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((text, i) => {
        const terms = matcher.matchLine(text);
        if (terms.length > 0) hits.push({ file: rel, line: i + 1, terms });
      });
    }
  }
  return { files, hits };
}

function main(): void {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const dirs = args.length > 0 ? args : DEFAULT_DIRS;
  const matcher = new IpMatcher(parseBlocklist(readFileSync(BLOCKLIST, 'utf8')));
  const { files, hits } = scan(dirs, matcher);
  if (hits.length === 0) {
    console.log(`ip-check: OK (${files} files)`);
    return;
  }
  console.error(`ip-check: ${hits.length} hit(s):`);
  for (const h of hits) {
    console.error(
      `  ${h.file}${h.line > 0 ? `:${h.line}` : ' (file name)'}  [${h.terms.join(', ')}]`,
    );
  }
  process.exit(1);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
