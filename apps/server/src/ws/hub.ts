// WebSocket hub (ARCHITECTURE 4). Each server instance keeps its own sockets by account;
// every broadcast goes through Redis pub/sub so all instances push it to their own clients
// (also the publishing one: one delivery path).
import type { Redis } from 'ioredis';
import type { WebSocket } from 'ws';

/** Server -> client envelope: { "type": ..., "data": ... }. */
export interface ServerMessage {
  type: string;
  data: unknown;
}

export type Target = { to: 'all' } | { to: 'accounts'; ids: string[] };

interface Envelope {
  target: Target;
  msg: ServerMessage;
}

interface Log {
  error: (o: object, m: string) => void;
}

interface Conn {
  accountId: string;
  alive: boolean;
}

export class WsHub {
  private readonly sub: Redis;
  private readonly sockets = new Map<WebSocket, Conn>();
  private readonly byAccount = new Map<string, Set<WebSocket>>();
  private heartbeat: NodeJS.Timeout | undefined;

  constructor(
    private readonly redis: Redis,
    private readonly channel: string,
    private readonly log: Log,
    /** Wall-clock heartbeat interval (ms); a socket that misses one pong is dropped. */
    readonly heartbeatMs = 30_000,
  ) {
    this.sub = redis.duplicate();
  }

  async start(): Promise<void> {
    this.sub.on('message', (_ch: string, raw: string) => {
      try {
        this.deliver(JSON.parse(raw) as Envelope);
      } catch (err) {
        this.log.error({ err }, 'ws broadcast dropped');
      }
    });
    await this.sub.subscribe(this.channel);
    this.heartbeat = setInterval(() => this.beat(), this.heartbeatMs);
    this.heartbeat.unref();
  }

  async close(): Promise<void> {
    if (this.heartbeat !== undefined) clearInterval(this.heartbeat);
    for (const ws of this.sockets.keys()) ws.close(1001, 'server shutting down');
    this.sockets.clear();
    this.byAccount.clear();
    this.sub.disconnect();
  }

  /** Online accounts on this instance. */
  localCount(): number {
    return this.byAccount.size;
  }

  add(accountId: string, ws: WebSocket): void {
    const conn: Conn = { accountId, alive: true };
    this.sockets.set(ws, conn);
    let set = this.byAccount.get(accountId);
    if (set === undefined) {
      set = new Set();
      this.byAccount.set(accountId, set);
    }
    set.add(ws);
    ws.on('pong', () => {
      conn.alive = true;
    });
    ws.on('close', () => this.remove(ws));
  }

  /** Any client traffic counts as alive (app-level ping included). */
  touch(ws: WebSocket): void {
    const c = this.sockets.get(ws);
    if (c !== undefined) c.alive = true;
  }

  private remove(ws: WebSocket): void {
    const c = this.sockets.get(ws);
    if (c === undefined) return;
    this.sockets.delete(ws);
    const set = this.byAccount.get(c.accountId);
    set?.delete(ws);
    if (set?.size === 0) this.byAccount.delete(c.accountId);
  }

  private beat(): void {
    for (const [ws, c] of this.sockets) {
      if (!c.alive) {
        ws.terminate();
        this.remove(ws);
        continue;
      }
      c.alive = false;
      ws.ping();
    }
  }

  send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }

  /** Publishes to every instance (each delivers to its own sockets). */
  async publish(target: Target, msg: ServerMessage): Promise<void> {
    const env: Envelope = { target, msg };
    await this.redis.publish(this.channel, JSON.stringify(env));
  }

  private deliver(env: Envelope): void {
    const text = JSON.stringify(env.msg);
    const targets: Iterable<WebSocket> =
      env.target.to === 'all'
        ? this.sockets.keys()
        : env.target.ids.flatMap((id) => [...(this.byAccount.get(id) ?? [])]);
    for (const ws of targets) if (ws.readyState === ws.OPEN) ws.send(text);
  }
}
