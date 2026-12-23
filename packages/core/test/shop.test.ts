// M13 NPC shop (旅團雜貨商): data-driven catalogue of gold-sink materials with per-account
// daily limits. The server owns the gold check, the daily counter and the locked write.
import { describe, expect, it } from 'vitest';
import { parseGameData, shopOffer, shopPurchase, shopRemaining } from '../src/index.js';
import { loadGameData } from './gameData.js';

const data = loadGameData();

function loadFiles(): Record<string, unknown> {
  let files: Record<string, unknown> = {};
  loadGameData((f) => {
    files = JSON.parse(JSON.stringify(f)) as Record<string, unknown>;
  });
  return files;
}

type ShopJson = { items: { id: string; price: number; dailyLimit: number }[] };

describe('shop', () => {
  it('sells the materials that have no other source (and soul crystals)', () => {
    const ids = data.online.shop.items.map((o) => o.id).sort();
    expect(ids).toEqual(
      ['cardTongs', 'diamondChisel', 'guardStone', 'identifyScroll', 'soulCrystal'].sort(),
    );
    for (const o of data.online.shop.items) {
      expect(o.price).toBeGreaterThan(0);
      expect(o.dailyLimit).toBeGreaterThan(0);
    }
  });

  it('card tongs are the extraction cost and tradable on the market', () => {
    expect(data.loot.extractCost).toEqual({ cardTongs: 1 });
    expect(data.online.market.materials['cardTongs']).toBeGreaterThan(0);
  });

  it('shop prices stay above the market floor (no buy-from-shop arbitrage below floor)', () => {
    for (const o of data.online.shop.items) {
      expect(o.price).toBeGreaterThanOrEqual(data.online.market.materials[o.id] ?? 0);
    }
  });

  it('quotes price × quantity and the remaining daily count', () => {
    const guard = shopOffer(data, 'guardStone');
    expect(guard).toBeDefined();
    if (guard === undefined) return;
    expect(shopRemaining(guard, 0)).toBe(guard.dailyLimit);
    expect(shopRemaining(guard, guard.dailyLimit + 5)).toBe(0);
    const r = shopPurchase(data, 'guardStone', 1, 0);
    expect(r).toEqual({ ok: true, value: { gold: guard.price, remaining: guard.dailyLimit - 1 } });
  });

  it('refuses unknown items, bad quantities and purchases over the daily limit', () => {
    const scroll = shopOffer(data, 'identifyScroll');
    if (scroll === undefined) throw new Error('no scroll offer');
    expect(shopPurchase(data, 'moon_dust', 1, 0)).toEqual({ ok: false, error: 'UNKNOWN_ITEM' });
    expect(shopPurchase(data, 'identifyScroll', 0, 0)).toEqual({
      ok: false,
      error: 'INVALID_QUANTITY',
    });
    expect(shopPurchase(data, 'identifyScroll', 1.5, 0)).toEqual({
      ok: false,
      error: 'INVALID_QUANTITY',
    });
    expect(shopPurchase(data, 'identifyScroll', scroll.dailyLimit + 1, 0)).toEqual({
      ok: false,
      error: 'DAILY_LIMIT',
    });
    expect(shopPurchase(data, 'identifyScroll', 2, scroll.dailyLimit - 1)).toEqual({
      ok: false,
      error: 'DAILY_LIMIT',
    });
    const all = shopPurchase(data, 'identifyScroll', scroll.dailyLimit, 0);
    expect(all).toEqual({
      ok: true,
      value: { gold: scroll.price * scroll.dailyLimit, remaining: 0 },
    });
  });

  it('validation: shop items must be known, unique materials', () => {
    const files = loadFiles();
    const shop = (files['online.json'] as { shop: ShopJson }).shop;
    shop.items.push({ id: 'moon_dust', price: 10, dailyLimit: 1 });
    shop.items.push({ id: 'guardStone', price: 10, dailyLimit: 1 });
    const errors = parseGameData(files).errors;
    expect(errors).toContain(
      "online.json: shop.items.moon_dust -> unknown material 'moon_dust' (online)",
    );
    expect(errors).toContain('online.json: shop.items.guardStone -> listed twice (online)');
  });

  it('validation: the guild currency is not for sale', () => {
    const files = loadFiles();
    const shop = (files['online.json'] as { shop: ShopJson }).shop;
    shop.items.push({ id: 'guildCoin', price: 10, dailyLimit: 1 });
    expect(parseGameData(files).errors).toContain(
      'online.json: shop.items.guildCoin -> guild currency guildCoin is not sold (online)',
    );
  });
});
