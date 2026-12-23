// ROADMAP M10 acceptance: chat rate limit, sensitive-word filter, report -> auto-mute,
// Lv 10 world gate, recent history; admin routes (token, mute / unmute, report list);
// WS auth and heartbeat ping. Real WebSockets against app.listen on an ephemeral port.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { boostParty } from './fixtures.js';
import {
  call,
  createTestApp,
  errorCode,
  guest,
  settleBus,
  WsClient,
  type Session,
  type TestApp,
  type WsMessage,
} from './helpers.js';

const ADMIN = 'admin-token-for-tests-0123456789';

let t: TestApp;
const clients: WsClient[] = [];

async function online(level: number): Promise<{ s: Session; ws: WsClient }> {
  const s = await guest(t);
  if (level > 1) await boostParty(t, s.accountId, level);
  const ws = await WsClient.connect(t, s);
  clients.push(ws);
  return { s, ws };
}

let seq = 0;
/** chat.send and its reply (chat.ack or error), matched by clientId. */
async function say(ws: WsClient, text: string, channel = 'world'): Promise<WsMessage> {
  const clientId = `c${++seq}`;
  ws.send('chat.send', { channel, text, clientId });
  const deadline = Date.now() + 5000;
  for (;;) {
    const m = ws.messages.find(
      (x) => (x.type === 'chat.ack' || x.type === 'error') && x.data['clientId'] === clientId,
    );
    if (m !== undefined) return m;
    if (Date.now() > deadline) throw new Error(`no reply to ${clientId}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

function admin(method: 'GET' | 'POST', url: string, payload?: object, token = ADMIN) {
  return t.app.inject({
    method,
    url,
    headers: token === '' ? {} : { 'x-admin-token': token },
    ...(payload === undefined ? {} : { payload }),
  });
}

beforeAll(async () => {
  t = await createTestApp({ adminToken: ADMIN });
  await t.app.listen({ host: '127.0.0.1', port: 0 });
});
afterAll(async () => {
  for (const c of clients) await c.close();
  // MVP events share the database across test files: leave none open
  await t.db.mvpEvent.updateMany({
    where: { closedAt: null },
    data: { closedAt: new Date(t.clock.t) },
  });
  await t.close();
});

describe('WS connection', () => {
  it('needs a valid access token; answers ping; rejects malformed messages', async () => {
    const s = await guest(t);
    await expect(WsClient.connect(t, s, 'not-a-token')).rejects.toThrow(/401/);
    const port = (t.app.server.address() as { port: number }).port;
    const bare = new WebSocket(`ws://127.0.0.1:${port}/v1/ws`);
    await expect(
      new Promise((_res, rej) => {
        bare.once('error', rej);
      }),
    ).rejects.toThrow(/401/);

    const ws = await WsClient.connect(t, s);
    clients.push(ws);
    expect(ws.all('hello')[0]?.data).toMatchObject({ accountId: s.accountId, heartbeatSec: 30 });
    ws.send('ping');
    expect((await ws.waitFor('pong')).data).toEqual({ serverTime: t.clock.t });
    ws.ws.send('{nope');
    await ws.waitFor('error', (d) => d['code'] === 'WS_MESSAGE_INVALID');
    ws.send('market.buy', {});
    await ws.waitFor('error', () => ws.all('error').length === 2);
    expect(ws.all('error').map((e) => e.data['code'])).toEqual([
      'WS_MESSAGE_INVALID',
      'WS_MESSAGE_INVALID',
    ]);
  });
});

describe('request logs', () => {
  it('never contain the WS access token from the query string', async () => {
    const lines: string[] = [];
    const logged = await createTestApp({
      logger: { level: 'info', stream: { write: (msg: string) => void lines.push(msg) } },
    });
    try {
      await logged.app.listen({ host: '127.0.0.1', port: 0 });
      const s = await guest(logged);
      const token = await logged.app.rune.signer.signAccess(s.accountId);
      const ws = await WsClient.connect(logged, s, token);
      await ws.close();
      // rejected tokens and percent-encoded keys are redacted too
      const bad = 'bogus-token-value-0123456789';
      await logged.app.inject({ method: 'GET', url: `/v1/ws?access_token=${bad}&x=1` });
      await logged.app.inject({ method: 'GET', url: `/v1/ws?access%5Ftoken=${bad}` });
    } finally {
      await logged.close();
    }
    const all = lines.join('');
    expect(all).toContain('/v1/ws?access_token=[redacted]');
    expect(all).toContain('/v1/ws?access_token=[redacted]&x=1');
    expect(all).not.toMatch(/eyJ[\w-]+\.[\w-]+\.[\w-]+/); // no JWT anywhere
    expect(all).not.toContain('bogus-token-value');
  });
});

describe('chat (GDD 15.5)', () => {
  it('Lv 10 gate on the world channel; system is read-only; guild needs a guild', async () => {
    const low = await online(9);
    const r = await say(low.ws, 'hello');
    expect(r.type).toBe('error');
    expect(r.data).toMatchObject({ code: 'CHAT_LEVEL_TOO_LOW', replyTo: 'chat.send' });
    const hi = await online(10);
    expect((await say(hi.ws, 'hello')).type).toBe('chat.ack');
    t.clock.advance(5);
    expect((await say(hi.ws, 'x', 'system')).data).toMatchObject({
      code: 'CHAT_CHANNEL_READ_ONLY',
    });
    expect((await say(hi.ws, 'x', 'guild')).data).toMatchObject({ code: 'GUILD_REQUIRED' });
    expect((await say(hi.ws, '   ')).data).toMatchObject({ code: 'CHAT_TEXT_INVALID' });
    expect((await say(hi.ws, 'x'.repeat(201))).data).toMatchObject({ code: 'CHAT_TEXT_INVALID' });
  });

  it('strips control / format characters; nothing visible is a 400, not a 500', async () => {
    t.clock.advance(10);
    const u = await online(10);
    // NUL alone would make Postgres reject the row (500)
    const empty = await say(u.ws, '\u0000\u200b\u202e\n\t');
    expect(empty.data).toMatchObject({ code: 'CHAT_TEXT_INVALID', replyTo: 'chat.send' });
    await expect(t.app.rune.chat.send(u.s.accountId, 'world', '\u0000')).rejects.toMatchObject({
      status: 400,
      code: 'CHAT_TEXT_INVALID',
    });
    const ack = await say(u.ws, 'a\u0000b\u0007 \u202eok\r\nnext\u200b line');
    expect(ack.type).toBe('chat.ack');
    const row = await t.db.chatMessage.findUniqueOrThrow({ where: { id: String(ack.data['id']) } });
    expect(row.text).toBe('ab ok next line');
  });

  it('delivers to everyone online, filters blocked words, rate limits 1 per 3 s', async () => {
    t.clock.advance(10);
    const x = await online(12);
    const y = await online(1);
    const ack = await say(x.ws, 'sell 外掛 at BadWord dot com');
    expect(ack.type).toBe('chat.ack');
    const got = await y.ws.waitFor('chat.message', (d) => d['id'] === ack.data['id']);
    expect(got.data).toMatchObject({
      channel: 'world',
      senderId: x.s.accountId,
      text: 'sell ** at ******* dot com',
      at: t.clock.t,
    });
    // the stored log holds the filtered text
    const row = await t.db.chatMessage.findUniqueOrThrow({ where: { id: String(ack.data['id']) } });
    expect(row.text).toBe('sell ** at ******* dot com');
    // matching folds full-width / compatibility forms, the stored text keeps the original
    t.clock.advance(10);
    const wide = await say(x.ws, `ＢａｄＷｏｒｄ！好嗎？${'㍿'.repeat(180)}`);
    expect(wide.type).toBe('chat.ack');
    const wideRow = await t.db.chatMessage.findUniqueOrThrow({
      where: { id: String(wide.data['id']) },
    });
    expect(wideRow.text).toBe(`*******！好嗎？${'㍿'.repeat(180)}`);

    t.clock.advance(1);
    const fast = await say(x.ws, 'again');
    expect(fast.data).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(fast.data['retryAfterSec'])).toBeGreaterThanOrEqual(1);
    t.clock.advance(2.1);
    expect((await say(x.ws, 'again')).type).toBe('chat.ack');
  });

  it('keeps the last 200 world messages, oldest first', async () => {
    const s = (await online(10)).s;
    for (let i = 0; i < 205; i++) {
      t.clock.advance(3.1);
      await t.app.rune.chat.send(s.accountId, 'world', `msg ${i}`);
    }
    const res = await call(t, s, 'GET', '/v1/chat/history?channel=world');
    expect(res.statusCode, res.body).toBe(200);
    const msgs = res.json<{ messages: { text: string }[] }>().messages;
    expect(msgs).toHaveLength(200);
    expect(msgs[0]?.text).toBe('msg 5');
    expect(msgs[199]?.text).toBe('msg 204');
    const bad = await call(t, s, 'GET', '/v1/chat/history?channel=nope');
    expect(errorCode(bad)).toBe('VALIDATION_ERROR');
  });

  it('5 distinct reporters auto-mute the sender for an hour and queue a review', async () => {
    t.clock.advance(10);
    const spam = await online(10);
    const sent = await say(spam.ws, 'buy gold');
    const messageId = String(sent.data['id']);

    const self = await call(t, spam.s, 'POST', '/v1/chat/report', { messageId });
    expect(errorCode(self)).toBe('CHAT_REPORT_INVALID');
    const missing = await call(t, spam.s, 'POST', '/v1/chat/report', { messageId: randomUUID() });
    expect(missing.statusCode).toBe(404);

    const reporters = await Promise.all([1, 2, 3, 4, 5].map(() => guest(t)));
    for (const r of reporters) await boostParty(t, r.accountId, 10);
    for (const r of reporters.slice(0, 4)) {
      const res = await call(t, r, 'POST', '/v1/chat/report', { messageId, reason: 'spam' });
      expect(res.json()).toEqual({ reported: true, alreadyReported: false });
    }
    // the same reporter twice counts once
    const dup = await call(t, reporters[0] as Session, 'POST', '/v1/chat/report', { messageId });
    expect(dup.json()).toEqual({ reported: true, alreadyReported: true });
    t.clock.advance(3.1);
    expect((await say(spam.ws, 'still here')).type).toBe('chat.ack');

    await call(t, reporters[4] as Session, 'POST', '/v1/chat/report', { messageId });
    const muted = await spam.ws.waitFor('chat.muted');
    const autoUntil = t.clock.t + 3600_000;
    expect(muted.data).toEqual({ until: autoUntil, reason: 'auto' });
    t.clock.advance(3.1);
    expect((await say(spam.ws, 'hello?')).data).toMatchObject({
      code: 'CHAT_MUTED',
      details: { until: autoUntil, reason: 'auto' },
    });
    const meMuted = await call(t, spam.s, 'GET', '/v1/me');
    expect(meMuted.json().account.chatMute).toEqual({ until: autoUntil, reason: 'auto' });

    // admin review list shows the target, its reporters and the auto action
    const list = await admin('GET', '/v1/admin/chat/reports');
    expect(list.statusCode, list.body).toBe(200);
    const body = list.json<{
      targets: { accountId: string; distinctReporters: number }[];
      reviewQueue: { accountId: string; actionId: number }[];
    }>();
    expect(body.targets.find((x) => x.accountId === spam.s.accountId)?.distinctReporters).toBe(5);
    const action = body.reviewQueue.find((x) => x.accountId === spam.s.accountId);
    expect(action).toBeDefined();

    // the mute ends after an hour
    t.clock.advance(3601);
    expect((await say(spam.ws, 'back')).type).toBe('chat.ack');
    // reports already counted do not mute again
    t.clock.advance(3.1);
    const late = await guest(t);
    await boostParty(t, late.accountId, 10);
    await call(t, late, 'POST', '/v1/chat/report', { messageId });
    expect((await say(spam.ws, 'still back')).type).toBe('chat.ack');

    const rev = await admin('POST', '/v1/admin/chat/review', { actionId: action?.actionId });
    expect(rev.json()).toEqual({ reviewed: true });
  });
  it('reports from accounts below the level gate are refused and never auto-mute', async () => {
    t.clock.advance(10);
    const target = await online(10);
    const sent = await say(target.ws, 'perfectly polite');
    const messageId = String(sent.data['id']);
    const alts = await Promise.all([1, 2, 3, 4, 5, 6].map(() => guest(t)));
    await boostParty(t, (alts[5] as Session).accountId, 9);
    for (const r of alts) {
      const res = await call(t, r, 'POST', '/v1/chat/report', { messageId, reason: 'spam' });
      expect(res.statusCode).toBe(403);
      expect(errorCode(res)).toBe('CHAT_REPORT_LEVEL_TOO_LOW');
    }
    expect(await t.db.chatReport.count({ where: { messageId } })).toBe(0);
    const acc = await t.db.account.findUniqueOrThrow({ where: { id: target.s.accountId } });
    expect(acc.chatMutedUntil).toBeNull();
    t.clock.advance(3.1);
    expect((await say(target.ws, 'still talking')).type).toBe('chat.ack');
  });
});

describe('admin routes', () => {
  it('need the token (constant-time compare) and are absent when no token is configured', async () => {
    expect((await admin('GET', '/v1/admin/chat/reports', undefined, '')).statusCode).toBe(401);
    const wrong = await admin('GET', '/v1/admin/chat/reports', undefined, `${ADMIN}x`);
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json<{ error: { code: string } }>().error.code).toBe('ADMIN_UNAUTHORIZED');

    const off = await createTestApp();
    try {
      const res = await off.app.inject({
        method: 'GET',
        url: '/v1/admin/chat/reports',
        headers: { 'x-admin-token': ADMIN },
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await off.close();
    }
  });

  it('mute (hour / day / permanent) and unmute', async () => {
    t.clock.advance(10);
    const u = await online(10);
    const bad = await admin('POST', '/v1/admin/chat/mute', {
      accountId: u.s.accountId,
      duration: 'year',
    });
    expect(bad.statusCode).toBe(400);
    const none = await admin('POST', '/v1/admin/chat/mute', {
      accountId: randomUUID(),
      duration: 'day',
    });
    expect(none.statusCode).toBe(404);

    const m = await admin('POST', '/v1/admin/chat/mute', {
      accountId: u.s.accountId,
      duration: 'day',
    });
    expect(m.json()).toEqual({ accountId: u.s.accountId, mutedUntil: t.clock.t + 86400_000 });
    const adminMuted = await u.ws.waitFor('chat.muted');
    expect(adminMuted.data).toEqual({ until: t.clock.t + 86400_000, reason: 'admin' });
    expect((await say(u.ws, 'hi')).data).toMatchObject({
      code: 'CHAT_MUTED',
      details: { until: t.clock.t + 86400_000, reason: 'admin' },
    });

    const p = await admin('POST', '/v1/admin/chat/mute', {
      accountId: u.s.accountId,
      duration: 'permanent',
      note: 'test',
    });
    expect(p.statusCode).toBe(200);
    t.clock.advance(400 * 86400);
    expect((await say(u.ws, 'hi')).data).toMatchObject({ code: 'CHAT_MUTED' });

    const un = await admin('POST', '/v1/admin/chat/unmute', { accountId: u.s.accountId });
    expect(un.json()).toEqual({ accountId: u.s.accountId, mutedUntil: null });
    // the client is told the mute is over (it refuses to send while it believes it is muted)
    const lifted = await u.ws.waitFor('chat.muted', (d) => d['until'] === null);
    expect(lifted.data).toEqual({ until: null, reason: null });
    expect((await call(t, u.s, 'GET', '/v1/me')).json().account.chatMute).toBeNull();
    expect((await say(u.ws, 'hi')).type).toBe('chat.ack');
    const actions = await t.db.moderationAction.count({
      where: { accountId: u.s.accountId, source: 'admin' },
    });
    expect(actions).toBe(3);
    await settleBus(50);
  });

  it('spawns an MVP on demand', async () => {
    const r = await admin('POST', '/v1/admin/mvp/spawn', { mapId: 'wheatfield_cellar' });
    expect(r.statusCode, r.body).toBe(200);
    const again = await admin('POST', '/v1/admin/mvp/spawn', { mapId: 'wheatfield_cellar' });
    expect(again.json<{ error: { code: string } }>().error.code).toBe('MVP_ALREADY_ACTIVE');
    const notMvp = await admin('POST', '/v1/admin/mvp/spawn', { mapId: 'wheatfield_1' });
    expect(notMvp.statusCode).toBe(400);
  });
});
