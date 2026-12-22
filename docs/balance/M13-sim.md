# M13 balance — sim vs GDD 14

Party blade_guard + arcanist + ranger, normal difficulty, medians over 20 seeds. Gated on
four seed sets: 42–61, 1000–1019, 7–26, 200–219.

## How the metrics are measured

`pnpm sim -- --progress=1 --seeds=20 --seed=42` (tools/sim.ts → tools/simProgress.ts, about
30 s; exit 3 when any row misses):

- **Progression run** (8 h per seed, tick Combat from core): Lv 1 recruits holding the
  account starter items (`online.json` account.starterItems, white), promotion to the
  planned class at Lv 10, auto allocation / auto skills, gear only from drops (every drop
  kept and identified, each member wears per slot the best item the server's canEquip rule
  allows), and the party moves to the clearable unlocked map with the most XP / min (core
  `computeEfficiency`, re-checked whenever the party's level changes; unlock rule as the
  server's `unlockedMapsFor`). A wipe retreats along unlockAfter. One legendary pity
  counter for the whole run.
  - Lv 1 → 15 / Lv 15 → 30: time the lowest member reaches the level.
  - First legendary / first soul card: combat time of the first drop (pity included).
- **Deaths / h on a same-level map, per map** (every map must pass, both ways):
  - *in-range*: deaths per hour while the party's level is inside that map's levelRange and
    the party is on it, median over the runs with at least 10 such minutes;
  - *entry*: a 1 h frozen run (no XP, no auto build, no retreat) of the party as it was
    (level, class, gear) when its level first reached the map's levelRange[0] in that
    seed's progression run; median over seeds.
- **kills/h wheatfield_1**: fixed-map run, Lv 1, `white` preset, 1 h (`runSim`).
- **great_mochi**: one core `challengeMvp` per seed with a fresh Lv 15 party in the
  `blue` / `yellow` presets of `tools/sim_gear.json`; a failed attempt counts as not
  killed (infinite time) in the median.

## Results

| Metric | Target | Baseline (M12 data), 42 | Final 42 | Final 1000 | Final 7 | Final 200 |
| --- | --- | --- | --- | --- | --- | --- |
| Lv 1 → 15 | 45–90 min | 108.5 | 60.0 | 60.5 | 60.0 | 60.0 |
| Lv 15 → 30 | 3–5 h | 2.08 | 4.02 | 4.06 | 4.01 | 4.03 |
| kills/h wheatfield_1 | 600–1000 | 784.5 | 805 | 805 | 802 | 806 |
| First legendary | 2–6 h | 3.98 | 4.00 | 4.25 | 4.37 | 4.32 |
| First soul card | 1–4 h | 3.02 | 2.46 | 1.77 | 1.38 | 1.80 |
| great_mochi Lv 15 blue | 60–120 s | not killed (0/20) | 80.6 | 79.3 | 79.3 | 81.0 |
| great_mochi Lv 15 yellow | 60–120 s | not killed (2/20) | 69.8 | 71.3 | 70.5 | 69.9 |
| Worst same-level deaths/h (any map, in-range or entry) | < 3 | 171 (wheatfield_2 entry) | 2.0 | 2.0 | 1.5 | 2.0 |

All 20 great_mochi attempts are kills in every final set.

Same-level deaths / h, final, seeds 42 (in-range / entry; "–" = fewer than 10 in-range
minutes in every run). The other three sets are within ±1 of these:

| Map | levelRange | In-range | Entry | Baseline in-range / entry (M12 data) |
| --- | --- | --- | --- | --- |
| wheatfield_1 | 1–5 | – | 0.0 | 0.0 / 21.0 |
| wheatfield_2 | 5–10 | 0.0 | 1.5 | 19.5 / 171.0 |
| wheatfield_3 | 10–14 | 0.0 | 2.0 | 24.0 / 122.0 |
| wheatfield_cellar | 13–15 | 0.0 | 0.0 | 21.8 / 64.5 |
| mossgrove_1 | 15–20 | 0.0 | 0.0 | 41.9 / 113.5 |
| mossgrove_2 | 20–25 | 0.0 | 0.0 | 40.7 / 85.5 |
| mossgrove_hollow | 25–30 | 0.0 | 0.0 | 44.5 / 91.0 |

The remaining entry deaths on wheatfield_3 come from the windmill_keeper boss fights of a
party that has just been promoted.

## Data changes

| File | Field | Old → new | Why |
| --- | --- | --- | --- |
| progression.json | xpCurve.base / exponent | 50 / 2.2 → 11 / 3.0 | Lv 15 → 30 was 2× too fast and Lv 1 → 15 too slow; a steeper curve with a lower base moves time from the early levels into 15–30 |
| combat.json | monster.hp.coef | 40 → 25 | Fresh parties (Lv 5 recruits, just-promoted Lv 10) could not kill waves fast enough and died 35–50 times an hour at map entry |
| combat.json | monster.atk.base / perLevel | 6 / 2.2 → 3 / 1.2 | Same-level maps killed the tank / ranger 15–40 times an hour |
| combat.json | wave.restHpPctPerSec | 0.1 → 0.3 | No healer in the party: HP drained across waves |
| combat.json | monster.tierMult.mvp.hp | 25 → 40 | Restores MVP hp after the hp.coef cut (25 × 40 = 40 × 25); great_mochi kill time stays 60–120 s |
| monsters.json | windmill_keeper.abilities | none → atk × (1 − 0.4) | The wheatfield_3 boss was nearly all of the entry deaths there (Lv 14 boss vs a Lv 10 party) |

No formula changed. GDD 2.4 (`floor(50 * lv^2.2)`) and GDD 6.2 (`hp = round(40 * level^1.35
…)`, `atk = round(6 + level * 2.2) …`) quote the old coefficients.

## Side effects

- **XP beyond the demo**: xpToNext Lv 30 = 297,000 (was 88,845, ×3.3), Lv 50 ×5.0, Lv 75
  ×7.0, Lv 99 = 10.67 M (was 1.23 M, ×8.7). Regions after mossgrove are out of the demo's
  scope; re-tune the curve when they are built.
- **MVPs** (20 seeds, median kill time; M12 → now): great_mochi Lv 13 white not killed (0/20)
  → 114.8 s (11/20); Lv 15 white not killed (2/20) → 92.0 s (20/20); Lv 20 blue 62.0 → 57.0 s.
  ancient_mossking Lv 30 blue 107.1 → 92.7 s, yellow 90.8 → 81.9 s.
- **Guild boss** (hollow_warden, guild level 1, one 60 s `guildBossAttempt`, median damage;
  M12 → now): Lv 25 blue 50,208 → 55,164 (+10%); Lv 28 blue 57,541 → 64,447 (+12%); Lv 30
  blue 65,218 → 70,974 (+9%); Lv 30 yellow 75,560 → 82,278 (+9%). Median deaths per attempt
  2–3 → 1. The pool (5 M × guild level) is unchanged, so a guild needs about 10% fewer
  attempts.

## Settle vs tick (CLAUDE.md, < 15%)

`pnpm sim -- --map=<map> --level=<lv> --gear=<gear> --hours=1 --seeds=20 --seed=<s> --freeze=1`.
`--freeze=1` holds the tick run's loadout fixed (XP is counted but not applied, no auto
build), so both sides use the same party all hour. Without it the tick run levels up while
settle keeps the starting loadout (the M12 version of this doc compared runs that ended
3–6 levels higher; that was not level-stable).

Difference settle vs tick (kills / xp / gold / items per hour), seed sets 42, 1000, 7, 200:

| Run | 42 | 1000 | 7 | 200 |
| --- | --- | --- | --- | --- |
| wheatfield_1 Lv 1 white | +0.6 / +0.5 / +6.7 / −3.5 | +1.8 / +2.4 / +8.5 / +3.9 | −1.5 / −3.6 / −11.5 / +5.1 | +0.7 / −0.7 / −4.7 / −0.7 |
| wheatfield_2 Lv 7 white | +0.1 / −1.0 / −0.3 / +0.3 | −0.9 / −1.5 / −0.6 / +3.9 | −2.9 / −3.7 / −4.3 / +0.3 | −0.3 / −2.7 / −2.4 / −5.2 |
| wheatfield_3 Lv 12 blue | −1.1 / −9.7 / −7.9 / −6.8 | +0.2 / −5.2 / −3.9 / −2.7 | −1.3 / −10.2 / −7.9 / −5.0 | −1.6 / −11.3 / −8.7 / −3.6 |
| wheatfield_cellar Lv 14 blue | −2.5 / −3.1 / −2.9 / −4.8 | −1.4 / −2.0 / −1.6 / −0.2 | −2.1 / −2.0 / −2.0 / +1.1 | −2.1 / −2.4 / −2.4 / +2.5 |
| mossgrove_1 Lv 18 blue | −3.5 / −2.9 / −2.9 / −2.3 | −2.3 / −2.3 / −2.9 / −2.4 | −4.0 / −4.0 / −3.9 / +0.3 | −3.1 / −4.2 / −3.3 / −4.9 |
| mossgrove_2 Lv 22 blue | −2.1 / −2.2 / −2.3 / +0.3 | −1.1 / −1.2 / −0.8 / −4.4 | −2.5 / −2.2 / −2.7 / +0.3 | −2.6 / −2.8 / −2.7 / −0.3 |
| mossgrove_hollow Lv 28 blue | −3.3 / −0.5 / −1.2 / −2.9 | −2.6 / −2.3 / −2.6 / −2.4 | −3.7 / −0.7 / −2.9 / −0.7 | −2.5 / −2.9 / −2.9 / −2.6 |

All within 15% (largest: gold −11.5% on wheatfield_1, seed set 7; xp −11.3% on
wheatfield_3, seed set 200, where the boss kills carry most of the XP).

## Reproduce

```bash
pnpm sim -- --progress=1 --seeds=20 --seed=42          # GDD 14 table, also --seed=1000 / 7 / 200
pnpm sim -- --map=wheatfield_3 --level=12 --gear=blue --hours=1 --seeds=20 --seed=42 --freeze=1
```

JSON output goes to `tools/out/`.

## Addendum (independent verification, 2026-12-22)

- Reproduced on seed sets 42 and 500–519: all GDD 14 metrics in band; settle vs tick (`--freeze=1`) worst −9.7%.
- MVP attack fell with the monster attack curve (great_mochi MVP form 97.5 → 52.5, about −46%); MVP HP is unchanged (tierMult.mvp.hp 25 → 40 offsets hp.coef 40 → 25).
- Later maps with the same gear: mossgrove kills/h +20–23 %, gold/h +17–27 %; boss kill times shorter (windmill_keeper 34.7 → 22.1 s, hollow_warden 30.2 → 21.2 s). GDD sets no gold/h target — watch `economy_daily`.
- wheatfield_2 entry deaths: median 1.5/h but 9/20 seeds ≥ 3 (max 7); wheatfield_3 3/20 seeds at 3. Medians meet GDD 14; variance is high.
- windmill_keeper atk (24) is now below the elite scarecrow_captain (25.5) on the same map.
