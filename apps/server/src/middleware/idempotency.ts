// Idempotency-Key for write APIs (CLAUDE.md rule 6, ARCHITECTURE 3). Per (account, key):
// the first request inserts a `pending` row and runs; its response is stored (inside the
// handler's transaction when it has one, so a committed write always has its stored result)
// and replayed for 24 h to any request with the same key. A concurrent request with the same
// key waits for the first one to finish, then replays. 429 and 5xx results are not stored
// (the row is removed) so the client can retry with the same key.
import { createHash } from 'node:crypto';
import type { Db, Prisma } from '../db/client.js';
import type { TxClient } from '../db/tx.js';
import { AppError } from '../errors.js';

export const IDEMPOTENCY_HEADER = 'idempotency-key';
const KEY_RE = /^[A-Za-z0-9_-]{8,128}$/;
/** Stored results are replayed for 24 h (ARCHITECTURE 3); jobs/idempotencyCleanup.ts. */
export const IDEMPOTENCY_RETAIN_MS = 24 * 3600 * 1000;

export interface Replay {
  status: number;
  body: unknown;
}

export class IdempotencyHandle {
  private done = false;

  constructor(
    private readonly db: Db,
    readonly accountId: string,
    readonly key: string,
  ) {}

  /** Stores the response inside the caller's transaction (commits with the write). */
  async storeInTx(tx: TxClient, status: number, body: unknown): Promise<void> {
    await tx.idempotencyKey.updateMany({
      where: { accountId: this.accountId, key: this.key, status: 'pending' },
      data: { status: 'done', statusCode: status, responseJson: body as Prisma.InputJsonValue },
    });
    this.done = true;
  }

  /** Stores (or for 429 / 5xx discards) the final response. */
  async finish(status: number, body: unknown): Promise<void> {
    if (status === 429 || status >= 500) {
      await this.db.idempotencyKey.deleteMany({
        where: { accountId: this.accountId, key: this.key, status: 'pending' },
      });
      return;
    }
    if (this.done) return;
    await this.db.idempotencyKey.updateMany({
      where: { accountId: this.accountId, key: this.key, status: 'pending' },
      data: { status: 'done', statusCode: status, responseJson: body as Prisma.InputJsonValue },
    });
    this.done = true;
  }
}

export class Idempotency {
  constructor(
    private readonly db: Db,
    private readonly now: () => number,
    private readonly waitMs = 10_000,
    private readonly pollMs = 50,
  ) {}

  static requestHash(route: string, body: unknown): string {
    return (
      createHash('sha256')
        .update(route)
        .update('\n')
        // no body and {} are the same request
        .update(JSON.stringify(body ?? {}))
        .digest('hex')
    );
  }

  /** Claims the key (-> handle) or returns the stored response to replay. */
  async begin(
    accountId: string,
    key: string | undefined,
    route: string,
    requestHash: string,
  ): Promise<{ handle: IdempotencyHandle } | { replay: Replay }> {
    if (key === undefined || key === '') {
      throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header is required');
    }
    if (!KEY_RE.test(key)) {
      throw new AppError(
        400,
        'IDEMPOTENCY_KEY_INVALID',
        'Idempotency-Key must be 8-128 of [A-Za-z0-9_-]',
      );
    }
    const deadline = Date.now() + this.waitMs; // wall clock: waiting, not game time
    for (;;) {
      await this.db.idempotencyKey.deleteMany({
        where: { accountId, key, createdAt: { lt: new Date(this.now() - IDEMPOTENCY_RETAIN_MS) } },
      });
      const { count } = await this.db.idempotencyKey.createMany({
        data: [
          {
            accountId,
            key,
            route,
            requestHash,
            status: 'pending',
            createdAt: new Date(this.now()),
          },
        ],
        skipDuplicates: true,
      });
      if (count === 1) return { handle: new IdempotencyHandle(this.db, accountId, key) };
      const row = await this.db.idempotencyKey.findUnique({
        where: { accountId_key: { accountId, key } },
      });
      if (row === null) continue; // removed meanwhile (429 / 5xx / expired): claim again
      if (row.route !== route || row.requestHash !== requestHash) {
        throw new AppError(
          422,
          'IDEMPOTENCY_KEY_MISMATCH',
          'Idempotency-Key was used for a different request',
        );
      }
      if (row.status === 'done' && row.statusCode !== null) {
        return { replay: { status: row.statusCode, body: row.responseJson } };
      }
      if (Date.now() >= deadline) {
        throw new AppError(
          409,
          'IDEMPOTENCY_IN_PROGRESS',
          'a request with this Idempotency-Key is still running',
        );
      }
      await new Promise((r) => setTimeout(r, this.pollMs));
    }
  }
}
