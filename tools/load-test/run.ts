// Load test driver (ROADMAP M13, ARCHITECTURE 10): N simulated players against a running
// server, with no dependencies beyond Node (global fetch and WebSocket).
//
// Each player: guest login (ramped over --ramp seconds) -> GET /v1/me -> WebSocket
// /v1/ws -> POST /v1/idle/settle every --settle-every seconds (random phase); after a
// settlement, with probability --equip-p it unequips and re-equips a weapon; every
// --chat-every seconds on average it sends a world chat line over the WebSocket and waits for
// chat.ack. Access tokens are refreshed after 12 minutes.
//
//   pnpm load-test -- --url=http://127.0.0.1:3100 --players=2000 --ramp=120 --duration=420
//     [--server-pid=<pid>] [--psql-url=postgresql://...] [--out=tools/out/load.json]
//
// The server must offer POST /v1/auth/guest: NODE_ENV != production, or the load-test-only
// switch ALLOW_GUEST_LOGIN=1 (never on a server real players use).
// --psql-url: after the ramp, raise every player's party level to the world chat gate with
// psql (load database only!) so chat is exercised; without it chat is skipped.
// --server-pid: samples the server process CPU% and RSS with `ps` every 5 s.
// Reports settle p50/p95/p99 (steady state = after the ramp), error rates by kind, chat ack
// latency, server CPU / RSS. Exit code 0 even when targets are missed (it only measures).
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { Agent, request } from 'node:http';
import { dirname } from 'node:path';
import { Rng } from '../../packages/core/src/index.js';

const arg = (name: string, def: string): string =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? def;

const URL_BASE = arg('url', 'http://127.0.0.1:3100');
const PLAYERS = Number(arg('players', '2000'));
const RAMP_SEC = Number(arg('ramp', '120'));
const DURATION_SEC = Number(arg('duration', '420'));
const SETTLE_EVERY_SEC = Number(arg('settle-every', '30'));
const EQUIP_P = Number(arg('equip-p', '0.1'));
const CHAT_EVERY_SEC = Number(arg('chat-every', '300'));
const SERVER_PID = arg('server-pid', '');
/** Comma-separated process names whose summed CPU% is sampled too (e.g. postgres,redis-server). */
const DEPS_PS = arg('deps-ps', '')
  .split(',')
  .filter((x) => x !== '');
const PSQL_URL = arg('psql-url', '');
const OUT = arg('out', 'tools/out/load-test.json');
const SEED = Number(arg('seed', '42'));
const REQUEST_TIMEOUT_MS = 10_000;
const REFRESH_AFTER_MS = 12 * 60_000;

const t0 = Date.now();
const elapsed = (): number => (Date.now() - t0) / 1000;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
let stopping = false;

// ------------------------------------------------------------------ metrics

class Series {
  readonly all: number[] = [];
  readonly steady: number[] = [];
  add(ms: number): void {
    this.all.push(ms);
    if (elapsed() >= RAMP_SEC) this.steady.push(ms);
  }
}

function pct(xs: readonly number[], p: number): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] ?? NaN;
}

const lat: Record<string, Series> = {
  login: new Series(),
  me: new Series(),
  settle: new Series(),
  equip: new Series(),
  chat: new Series(),
};
const ok: Record<string, number> = {};
const errors: Record<string, number> = {};
const count = (m: Record<string, number>, k: string): void => {
  m[k] = (m[k] ?? 0) + 1;
};
let wsMessages = 0;
let wsOpen = 0;
let wsMaxOpen = 0;
let wsUnexpectedClose = 0;
const samples: { t: number; cpu: number; rssMb: number; depsCpu: number }[] = [];

// ------------------------------------------------------------------ HTTP

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`${status} ${code}`);
  }
}

// node:http with a keep-alive pool (Node's fetch showed multi-second stalls on reused
// connections after idle gaps on the dev machine, which would pollute the latencies)
const agent = new Agent({ keepAlive: true, maxSockets: 512 });
const base = new URL(URL_BASE);

function send(
  method: string,
  path: string,
  headers: Record<string, string>,
  body: string | null,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: base.hostname, port: base.port, path, method, headers, agent },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
        );
        res.on('error', reject);
      },
    );
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(body ?? undefined);
  });
}

async function http<T>(
  op: string,
  method: 'GET' | 'POST',
  path: string,
  token: string | null,
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {};
  if (token !== null) headers['authorization'] = `Bearer ${token}`;
  if (method === 'POST') {
    headers['content-type'] = 'application/json';
    headers['idempotency-key'] = randomUUID();
  }
  const start = performance.now();
  try {
    const res = await send(
      method,
      path,
      headers,
      method === 'POST' ? JSON.stringify(body ?? {}) : null,
    );
    const text = res.body;
    lat[op]?.add(performance.now() - start);
    if (res.status < 200 || res.status >= 300) {
      let code = 'HTTP';
      try {
        code = (JSON.parse(text) as { error?: { code?: string } }).error?.code ?? 'HTTP';
      } catch {
        // not JSON
      }
      throw new HttpError(res.status, code);
    }
    count(ok, op);
    return JSON.parse(text) as T;
  } catch (e) {
    const kind =
      e instanceof HttpError
        ? `${e.status} ${e.code}`
        : e instanceof Error && e.message === 'timeout'
          ? 'timeout'
          : `network ${e instanceof Error ? e.message : String(e)}`;
    count(errors, `${op}: ${kind}`);
    throw e;
  }
}

// ------------------------------------------------------------------ player

interface Tokens {
  accessToken: string;
  refreshToken: string;
}
interface MeResponse {
  party: { id: string; equipment: { id: string; slot: string }[] }[];
}

class Player {
  private tokens: Tokens = { accessToken: '', refreshToken: '' };
  private tokenAt = 0;
  private ws: WebSocket | null = null;
  private weapon: { characterId: string; itemId: string } | null = null;
  private readonly pendingChat = new Map<string, number>();
  private readonly rng: Rng;

  constructor(readonly index: number) {
    this.rng = new Rng((SEED * 7919 + index) >>> 0);
  }

  async login(): Promise<void> {
    this.tokens = await http<Tokens>('login', 'POST', '/v1/auth/guest', null, {});
    this.tokenAt = Date.now();
    const me = await http<MeResponse>('me', 'GET', '/v1/me', this.tokens.accessToken);
    for (const ch of me.party) {
      const w = ch.equipment.find((e) => e.slot === 'weapon');
      if (w !== undefined) {
        this.weapon = { characterId: ch.id, itemId: w.id };
        break;
      }
    }
    this.connect();
  }

  private connect(): void {
    const wsUrl = `${URL_BASE.replace(/^http/, 'ws')}/v1/ws?access_token=${this.tokens.accessToken}`;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;
    ws.addEventListener('open', () => {
      wsOpen += 1;
      wsMaxOpen = Math.max(wsMaxOpen, wsOpen);
    });
    ws.addEventListener('message', (ev: MessageEvent) => {
      wsMessages += 1;
      const msg = JSON.parse(String(ev.data)) as { type: string; data: { clientId?: string } };
      if (msg.type === 'chat.ack' || (msg.type === 'error' && msg.data.clientId !== undefined)) {
        const id = msg.data.clientId ?? '';
        const start = this.pendingChat.get(id);
        if (start !== undefined) {
          this.pendingChat.delete(id);
          if (msg.type === 'chat.ack') {
            lat['chat']?.add(performance.now() - start);
            count(ok, 'chat');
          } else {
            const code = (msg.data as { code?: string }).code ?? 'error';
            count(errors, `chat: ${code}`);
          }
        }
      }
    });
    ws.addEventListener('close', () => {
      wsOpen -= 1;
      if (!stopping) {
        wsUnexpectedClose += 1;
        this.ws = null;
      }
    });
    ws.addEventListener('error', () => count(errors, 'ws: error'));
  }

  private async token(): Promise<string> {
    if (Date.now() - this.tokenAt > REFRESH_AFTER_MS) {
      this.tokens = await http<Tokens>('refresh', 'POST', '/v1/auth/refresh', null, {
        refreshToken: this.tokens.refreshToken,
      });
      this.tokenAt = Date.now();
    }
    return this.tokens.accessToken;
  }

  async settleLoop(): Promise<void> {
    // random phase; the server refuses settlements less than 10 s apart (or after login)
    await sleep(11_000 + this.rng.float() * SETTLE_EVERY_SEC * 1000);
    while (!stopping) {
      const started = Date.now();
      try {
        const token = await this.token();
        await http('settle', 'POST', '/v1/idle/settle', token);
        if (this.weapon !== null && this.rng.chance(EQUIP_P)) {
          const { characterId, itemId } = this.weapon;
          await http('equip', 'POST', '/v1/party/equip', token, {
            characterId,
            slot: 'weapon',
            itemId: null,
          });
          await http('equip', 'POST', '/v1/party/equip', token, {
            characterId,
            slot: 'weapon',
            itemId,
          });
        }
      } catch {
        // counted in errors
      }
      if (this.ws === null && !stopping) this.connect();
      await sleep(Math.max(0, SETTLE_EVERY_SEC * 1000 - (Date.now() - started)));
    }
  }

  async chatLoop(): Promise<void> {
    while (!stopping) {
      // exponential gaps with mean CHAT_EVERY_SEC
      await sleep(-Math.log(1 - this.rng.float()) * CHAT_EVERY_SEC * 1000);
      if (stopping) break;
      const ws = this.ws;
      if (ws === null || ws.readyState !== WebSocket.OPEN) continue;
      const clientId = randomUUID();
      this.pendingChat.set(clientId, performance.now());
      ws.send(
        JSON.stringify({
          type: 'chat.send',
          data: { channel: 'world', text: `load test ${this.index}`, clientId },
        }),
      );
    }
  }

  close(): void {
    this.ws?.close(1000);
  }
}

// ------------------------------------------------------------------ server sampling

function sampleServer(): void {
  if (SERVER_PID === '') return;
  // async, so the sampler never stalls the driver's event loop (latencies are client-side)
  execFile('ps', ['-A', '-o', 'pid=,%cpu=,rss=,comm='], { encoding: 'utf8' }, (err, out) => {
    if (err !== null) return;
    let server: { cpu: number; rss: number } | null = null;
    let depsCpu = 0;
    for (const line of out.split('\n')) {
      const m = /^\s*(\d+)\s+([\d.]+)\s+(\d+)\s+(.*)$/.exec(line);
      if (m === null) continue;
      const [, pid, cpu, rss, comm] = m;
      if (pid === SERVER_PID) server = { cpu: Number(cpu), rss: Number(rss) };
      else {
        // postgres retitles its backends ("postgres: user db ..."): match the program name
        const name = ((comm ?? '').split(/\s+/)[0] ?? '').replace(/:$/, '').split('/').pop();
        if (name !== undefined && DEPS_PS.includes(name)) depsCpu += Number(cpu);
      }
    }
    if (server !== null) {
      samples.push({ t: elapsed(), cpu: server.cpu, rssMb: server.rss / 1024, depsCpu });
    }
  });
}

function progress(): void {
  const s = lat['settle']?.all ?? [];
  const last = samples.at(-1);
  console.log(
    `[${elapsed().toFixed(0)}s] ws=${wsOpen} settles=${s.length} p95=${pct(s.slice(-500), 95).toFixed(0)}ms ` +
      `errors=${Object.values(errors).reduce((a, b) => a + b, 0)}` +
      (last === undefined
        ? ''
        : ` cpu=${last.cpu}% rss=${last.rssMb.toFixed(0)}MB deps-cpu=${last.depsCpu.toFixed(0)}%`),
  );
}

// ------------------------------------------------------------------ main

async function main(): Promise<void> {
  console.log(
    `load test: ${PLAYERS} players, ramp ${RAMP_SEC}s, duration ${DURATION_SEC}s -> ${URL_BASE}`,
  );
  const sampler = setInterval(sampleServer, 5000);
  const reporter = setInterval(progress, 15_000);
  const players: Player[] = [];
  const loops: Promise<void>[] = [];
  const logins: Promise<void>[] = [];
  for (let i = 0; i < PLAYERS; i++) {
    const at = (i / PLAYERS) * RAMP_SEC * 1000;
    await sleep(Math.max(0, at - (Date.now() - t0)));
    const p = new Player(i);
    players.push(p);
    logins.push(
      p
        .login()
        .then(() => {
          loops.push(p.settleLoop());
        })
        .catch(() => undefined),
    );
  }
  await Promise.all(logins);
  if (PSQL_URL !== '') {
    // load database only: lift the parties over the world chat level gate
    execFileSync('psql', [PSQL_URL, '-qc', 'UPDATE players SET level = GREATEST(level, 10)']);
    for (const p of players) loops.push(p.chatLoop());
  }
  await sleep(Math.max(0, DURATION_SEC * 1000 - (Date.now() - t0)));
  stopping = true;
  clearInterval(sampler);
  clearInterval(reporter);
  for (const p of players) p.close();
  await sleep(500);

  // steady state (after the ramp); logins happen during the ramp, so they use every sample
  const summary = (s: Series | undefined) => {
    if (s === undefined) return null;
    const xs = s.steady.length > 0 ? s.steady : s.all;
    return {
      n: s.all.length,
      phase: s.steady.length > 0 ? 'steady' : 'ramp',
      p50: Math.round(pct(xs, 50)),
      p95: Math.round(pct(xs, 95)),
      p99: Math.round(pct(xs, 99)),
      max: Math.round(xs.reduce((a, b) => Math.max(a, b), 0)),
    };
  };
  const totalOk = Object.values(ok).reduce((a, b) => a + b, 0);
  const totalErr = Object.values(errors).reduce((a, b) => a + b, 0);
  const steadySamples = samples.filter((x) => x.t >= RAMP_SEC);
  const avg = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const report = {
    config: {
      url: URL_BASE,
      players: PLAYERS,
      rampSec: RAMP_SEC,
      durationSec: DURATION_SEC,
      settleEverySec: SETTLE_EVERY_SEC,
      equipP: EQUIP_P,
      chatEverySec: PSQL_URL === '' ? null : CHAT_EVERY_SEC,
    },
    latencyMs: Object.fromEntries(Object.entries(lat).map(([k, s]) => [k, summary(s)])),
    settleRatePerSec: (lat['settle']?.steady.length ?? 0) / Math.max(1, DURATION_SEC - RAMP_SEC),
    requests: { ok, errors, errorRate: totalErr / Math.max(1, totalOk + totalErr) },
    ws: { maxOpen: wsMaxOpen, messagesReceived: wsMessages, unexpectedClose: wsUnexpectedClose },
    server:
      samples.length === 0
        ? null
        : {
            cpuAvgSteady: Math.round(avg(steadySamples.map((x) => x.cpu))),
            cpuMax: Math.max(...samples.map((x) => x.cpu)),
            rssMaxMb: Math.round(Math.max(...samples.map((x) => x.rssMb))),
            rssEndMb: Math.round(samples.at(-1)?.rssMb ?? 0),
            depsCpuAvgSteady: Math.round(avg(steadySamples.map((x) => x.depsCpu))),
          },
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify({ report, samples }, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

await main();
