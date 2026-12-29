// MVP challenge (GDD 6.5). One attempt per player per event (mvp_attempts primary key,
// checked under the players row lock, so a manual request and the scheduler's auto-go can
// never both run). The fight runs in core with the stored party; drops, gold, pity and the
// RNG state are written in the same locked transaction. First kill (GDD 6.5; see DECISIONS
// 2026-12-23 MVP first kill) is decided when the window closes, not by commit order: the killed attempt
// with the earliest in-world kill time (attempt time + fight seconds) wins, so auto-go
// players resolved at spawn do not beat a faster manual challenger by default, and the
// announcement never lands while challengers are still watching their own fight. Its bonus
// roll(s) are credited after the close like the top-damage bonus (flag column, paid once).
//
// Window close vs. challenge (lock order: players row, then mvp_events row; never the
// reverse). A challenge locks its players row, then takes FOR KEY SHARE on the event row
// and checks the window is open on that locked row. FOR KEY SHARE does not conflict with
// other challenges' KEY SHARE or with the first-kill UPDATE (no key column changes), so
// challenges stay concurrent. The scheduler's close() takes FOR UPDATE on the event row
// (it locks no players row), which waits for every in-flight challenge to commit, so top
// damage is computed over all recorded attempts; a challenge that starts after that sees
// closed_at and gets MVP_NOT_ACTIVE. awardTopDamage follows the same players -> event order.
import { recordGold } from './economy.js';
import { challengeMvp, mapGated, rollMvpBonus, type GameData } from '@rune/core';
import type { Db, Prisma } from '../db/client.js';
import { withPlayerLocked, type LockedTx } from '../db/tx.js';
import { AppError } from '../errors.js';
import type { IdempotencyHandle } from '../middleware/idempotency.js';
import { toItemDto } from '../routes/common.schema.js';
import { MvpChallengeResponse, type MvpEventDto } from '../routes/mvp.schema.js';
import type { WsHub } from '../ws/hub.js';
import type { ChatService } from './chat.js';
import { DropCredit } from './drops.js';
import type { LeaderboardService } from './leaderboard.js';
import { jsonStrings, loadIdleState } from './player.js';
import { addNotice } from './notices.js';
import { playerRng, rngColumn } from './resources.js';

export interface MvpDeps {
  db: Db;
  data: GameData;
  now: () => number;
  hub: WsHub;
  chat: ChatService;
  leaderboards: LeaderboardService;
  log: { error: (o: object, m: string) => void };
}

type EventRow = Prisma.MvpEventGetPayload<object>;

export function monsterName(data: GameData, id: string): string {
  return data.monsters.get(id)?.name ?? id;
}
export function mapName(data: GameData, id: string): string {
  return data.maps.get(id)?.name ?? id;
}

export async function displayNames(db: Db, ids: readonly string[]): Promise<Map<string, string>> {
  const rows = await db.account.findMany({
    where: { id: { in: [...new Set(ids)] } },
    select: { id: true, displayName: true },
  });
  return new Map(rows.map((r) => [r.id, r.displayName]));
}

export async function eventDto(db: Db, ev: EventRow): Promise<MvpEventDto> {
  const names =
    ev.firstKillAccountId === null
      ? new Map<string, string>()
      : await displayNames(db, [ev.firstKillAccountId]);
  return {
    eventId: ev.id,
    mvpId: ev.mvpId,
    mapId: ev.mapId,
    spawnedAt: ev.spawnedAt.getTime(),
    closesAt: ev.closesAt.getTime(),
    firstKill:
      ev.firstKillAccountId === null
        ? null
        : {
            accountId: ev.firstKillAccountId,
            displayName: names.get(ev.firstKillAccountId) ?? '',
            seconds: ev.firstKillSeconds ?? 0,
          },
  };
}

export function isOpen(ev: EventRow, now: number): boolean {
  return ev.closedAt === null && now >= ev.spawnedAt.getTime() && now < ev.closesAt.getTime();
}

export class MvpService {
  constructor(private readonly deps: MvpDeps) {}

  /**
   * Runs one challenge for `accountId` on `eventId` (manual: idem stores the response in the
   * transaction; auto: from the scheduler). Throws AppError when not allowed.
   */
  async challenge(
    accountId: string,
    eventId: string,
    auto: boolean,
    idem?: IdempotencyHandle,
  ): Promise<MvpChallengeResponse> {
    const { db, data } = this.deps;
    const out = await withPlayerLocked(db, accountId, async (tx, player) => {
      const now = this.deps.now();
      // see the header: holds off close() until this attempt is committed
      await tx.$queryRaw`SELECT id FROM mvp_events WHERE id = ${eventId}::uuid FOR KEY SHARE`;
      const ev = await tx.mvpEvent.findUnique({ where: { id: eventId } });
      if (ev === null) throw new AppError(404, 'MVP_EVENT_NOT_FOUND', 'no such MVP event');
      if (!isOpen(ev, now))
        throw new AppError(409, 'MVP_NOT_ACTIVE', 'the challenge window is closed');
      if (mapGated(data, ev.mapId)) {
        throw new AppError(409, 'MAP_GATED', 'this MVP is not in the demo build');
      }
      if (
        data.online.mvp.requireMapUnlocked &&
        !jsonStrings(player.unlockedMaps).includes(ev.mapId)
      ) {
        throw new AppError(403, 'MAP_LOCKED', 'the MVP map is not unlocked');
      }
      const prior = await tx.mvpAttempt.findUnique({
        where: { eventId_accountId: { eventId, accountId } },
        select: { auto: true },
      });
      if (prior !== null) {
        throw new AppError(409, 'MVP_ALREADY_CHALLENGED', 'one challenge per MVP appearance');
      }

      const st = await loadIdleState(tx, data, accountId);
      const rng = playerRng(player);
      const fight = challengeMvp(data, {
        party: st.party,
        mvpId: ev.mvpId,
        mapId: ev.mapId,
        seed: rng.int(0, 0x7fffffff),
        pity: player.legendaryPity,
      });
      const credit = new DropCredit(data, player, st);
      credit.gold += fight.gold;
      credit.add(fight.drops, 'main');

      // first kill is decided at window close (header); never known here
      const firstKill = false;
      const pity = fight.pity;

      const res = await this.persist(tx, accountId, player, credit, pity, rng, now, 'mvp_drop');
      const body = MvpChallengeResponse.parse({
        eventId,
        mvpId: ev.mvpId,
        mapId: ev.mapId,
        auto,
        killed: fight.killed,
        seconds: fight.seconds,
        damage: fight.damage,
        deaths: fight.deaths,
        wiped: fight.wiped,
        firstKill,
        gold: Math.round(credit.gold),
        drops: (res.byTag.get('main') ?? []).map((r) => toItemDto(this.deps.data, r)),
        bonusDrops: (res.byTag.get('bonus') ?? []).map((r) => toItemDto(this.deps.data, r)),
        cards: credit.gainedCards,
        newCards: credit.newCards,
        runes: credit.gainedRunes,
        materials: credit.gainedMaterials,
        script: fight.script,
        state: res.state,
      });
      await tx.mvpAttempt.create({
        data: {
          eventId,
          accountId,
          auto,
          killed: fight.killed,
          seconds: fight.seconds,
          damage: fight.damage,
          at: new Date(now),
          result: body as unknown as Prisma.InputJsonValue,
        },
      });
      await idem?.storeInTx(tx, 200, body);
      return { body, now };
    });
    await this.afterCommit(accountId, out.body, out.now);
    return out.body;
  }

  private async persist(
    tx: LockedTx,
    accountId: string,
    player: { gold: bigint; stateVersion: number },
    credit: DropCredit,
    pity: number,
    rng: ReturnType<typeof playerRng>,
    now: number,
    reason: string,
  ) {
    const f = await credit.flush(tx, accountId, reason, now);
    const gold = player.gold + BigInt(Math.round(credit.gold));
    const stateVersion = player.stateVersion + 1;
    await tx.player.update({
      where: { accountId },
      data: {
        gold,
        legendaryPity: pity,
        rngState: rngColumn(rng),
        materials: credit.materials,
        runes: credit.runes,
        stateVersion,
      },
    });
    await recordGold(
      tx,
      now,
      accountId,
      reason === 'mvp_top_damage' ? 'mvp_top_damage' : 'mvp_drop',
      gold - player.gold,
    );
    return {
      byTag: f.byTag,
      state: {
        stateVersion,
        gold: Number(gold),
        legendaryPity: pity,
        newItems: f.created.map((r) => toItemDto(this.deps.data, r)),
        destroyedItemIds: f.destroyedIds,
        cards: f.changedCards,
        materials: credit.materials,
        runes: credit.runes,
        bagCount: f.bagCount,
      },
    };
  }

  /** Announcements and leaderboards after the challenge committed (best effort). */
  private async afterCommit(
    accountId: string,
    r: MvpChallengeResponse,
    now: number,
  ): Promise<void> {
    const { hub, leaderboards, log } = this.deps;
    try {
      if (r.killed) await leaderboards.recordMvpKill(accountId, r.mvpId, r.seconds, now);
      if (r.newCards.length > 0) await leaderboards.refreshCards(accountId, now);
      if (r.auto) {
        await hub.publish(
          { to: 'accounts', ids: [accountId] },
          {
            type: 'mvp.result',
            data: {
              eventId: r.eventId,
              mvpId: r.mvpId,
              killed: r.killed,
              seconds: r.seconds,
              damage: r.damage,
              firstKill: r.firstKill,
            },
          },
        );
        await hub.publish(
          { to: 'accounts', ids: [accountId] },
          { type: 'state.invalidate', data: { reason: 'mvp.auto' } },
        );
      }
    } catch (err) {
      log.error({ err }, 'mvp after-commit work failed');
    }
  }

  /** Top-damage bonus (GDD 6.5) for a finalized event; see awardBonus. */
  awardTopDamage(eventId: string): Promise<boolean> {
    return this.awardBonus(eventId, 'top');
  }

  /** First-kill bonus (GDD 6.5) for a finalized event; see awardBonus. */
  awardFirstKill(eventId: string): Promise<boolean> {
    return this.awardBonus(eventId, 'first');
  }

  /**
   * One locked transaction that flips the event's rewarded flag (so a retry never pays
   * twice), credits the extra roll(s) with base find (party find is not known outside a
   * fight) and leaves the winner a notice.
   */
  private async awardBonus(eventId: string, which: 'top' | 'first'): Promise<boolean> {
    const { db, data } = this.deps;
    const ev = await db.mvpEvent.findUnique({ where: { id: eventId } });
    if (ev === null || ev.closedAt === null) return false;
    const top = which === 'top';
    const accountId = top ? ev.topDamageAccountId : ev.firstKillAccountId;
    if (accountId === null || (top ? ev.topDamageRewarded : ev.firstKillRewarded)) return false;
    const rolls = top ? data.online.mvp.topDamageBonusRolls : data.online.mvp.firstKillBonusRolls;
    return withPlayerLocked(db, accountId, async (tx, player) => {
      const { count } = await tx.mvpEvent.updateMany({
        where: top
          ? { id: eventId, topDamageRewarded: false }
          : { id: eventId, firstKillRewarded: false },
        data: top ? { topDamageRewarded: true } : { firstKillRewarded: true },
      });
      if (count === 0) return false;
      const now = this.deps.now();
      const st = await loadIdleState(tx, data, accountId);
      const rng = playerRng(player);
      const m = data.monsters.get(ev.mvpId);
      const ctx = {
        mapId: ev.mapId,
        monsterId: ev.mvpId,
        tier: 'mvp' as const,
        level: m?.level ?? 1,
        magicFind: 0,
        cardFind: 0,
      };
      let pity = player.legendaryPity;
      const credit = new DropCredit(data, player, st);
      for (let i = 0; i < rolls; i++) {
        const b = rollMvpBonus(data, rng, ctx, pity);
        pity = b.pity;
        credit.add(b.drops, 'bonus');
      }
      const reason = top ? 'mvp_top_damage' : 'mvp_first_kill';
      const res = await this.persist(tx, accountId, player, credit, pity, rng, now, reason);
      const base = { eventId, mvpId: ev.mvpId, mapId: ev.mapId };
      await addNotice(
        tx,
        accountId,
        reason,
        top
          ? { ...base, damage: ev.topDamage ?? 0, itemIds: res.state.newItems.map((x) => x.id) }
          : {
              ...base,
              seconds: ev.firstKillSeconds ?? 0,
              itemIds: res.state.newItems.map((x) => x.id),
            },
        now,
      );
      return true;
    }).then(async (paid) => {
      if (paid) {
        await this.deps.hub.publish(
          { to: 'accounts', ids: [accountId] },
          {
            type: 'state.invalidate',
            data: { reason: top ? 'mvp.topDamage' : 'mvp.firstKill' },
          },
        );
      }
      return paid;
    });
  }
}
