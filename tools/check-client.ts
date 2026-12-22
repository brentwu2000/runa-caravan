// Client checks: regenerate client/data and placeholder art, Godot import, client lint, gdUnit4 tests (headless).
// Godot binary from GODOT_BIN, else `godot` on PATH.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLIENT = resolve(fileURLToPath(new URL('../client', import.meta.url)));
const GODOT = process.env['GODOT_BIN'] ?? 'godot';
const TIMEOUT_MS = 300_000; // a GDScript parse error can hang Godot

function run(label: string, cmd: string, args: string[]): void {
  const r = spawnSync(cmd, args, {
    cwd: CLIENT,
    stdio: 'inherit',
    timeout: TIMEOUT_MS,
  });
  if (r.error !== undefined || r.status !== 0) {
    console.error(`check:client: FAILED at '${label}' (${r.error?.message ?? `exit ${r.status}`})`);
    process.exit(1);
  }
}

run('export-client-data', 'pnpm', ['-s', 'export-client-data']);
run('gen-art', 'pnpm', ['-s', 'gen-art']);
// Godot exits 0 on GDScript parse errors, so scan the import output for them.
const SCRIPT_ERROR =
  /SCRIPT ERROR|Parse Error|Compile Error|Failed to load script|Failed to create an autoload/;
{
  const r = spawnSync(GODOT, ['--headless', '--path', '.', '--import'], {
    cwd: CLIENT,
    encoding: 'utf8',
    timeout: TIMEOUT_MS,
    maxBuffer: 64 * 1024 * 1024,
  });
  const out = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const bad = out.split('\n').filter((l) => SCRIPT_ERROR.test(l));
  if (r.error !== undefined || r.status !== 0 || bad.length > 0) {
    console.error(bad.slice(0, 20).join('\n'));
    console.error(
      `check:client: FAILED at 'import' (${r.error?.message ?? `exit ${r.status}, ${bad.length} script error line(s)`})`,
    );
    process.exit(1);
  }
}
run('lint', GODOT, ['--headless', '--path', '.', '-s', 'tools/lint.gd']);
run('tests', 'bash', [
  'addons/gdUnit4/runtest.sh',
  '--godot_binary',
  GODOT,
  '--headless',
  '-a',
  'res://tests',
  '--ignoreHeadlessMode',
]);
console.log('check:client: OK');
