// Client checks: regenerate client/data and placeholder art, Godot import, client lint, gdUnit4 tests (headless).
// Godot binary from GODOT_BIN, else `godot` on PATH.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLIENT = resolve(fileURLToPath(new URL('../client', import.meta.url)));
const GODOT = process.env['GODOT_BIN'] ?? 'godot';
const TIMEOUT_MS = 300_000; // a GDScript parse error can hang Godot

function run(label: string, cmd: string, args: string[], quiet = false): void {
  const r = spawnSync(cmd, args, {
    cwd: CLIENT,
    stdio: quiet ? 'ignore' : 'inherit',
    timeout: TIMEOUT_MS,
  });
  if (r.error !== undefined || r.status !== 0) {
    console.error(`check:client: FAILED at '${label}' (${r.error?.message ?? `exit ${r.status}`})`);
    process.exit(1);
  }
}

run('export-client-data', 'pnpm', ['-s', 'export-client-data']);
run('gen-art', 'pnpm', ['-s', 'gen-art']);
run('import', GODOT, ['--headless', '--path', '.', '--import'], true);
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
