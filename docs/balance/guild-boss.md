# Guild boss pool size (GDD 15.3)

`pool = hpPerMemberLevel × max(current members, distinct attackers this week) × guild level`
(× `enhancedHpMult` 2 for the enhanced boss). `hpPerMemberLevel` = **105,000** (2026-12-23).

## Damage per attempt (one 60 s attempt, `core guildBossAttempt`)

Measured with core (the same function the server runs) for blade_guard + arcanist + ranger,
median of 9 seeds unless noted:

| Party | Lv 20 | Lv 25 | Lv 28 | Lv 30 | Lv 34 |
| --- | --- | --- | --- | --- | --- |
| progression sim, drop gear, auto build (`pnpm sim -- --progress=1`, 60 attempts) | 40.6k | 62.2k | | | |
| auto build, white preset gear | 36.0k | 48.1k | | 63.3k | |
| auto build, no gear | 23.1k | 30.4k | | 40.2k | |
| points left unspent, skills learned, white gear | 12.0k | | 17.5k | | 22.5k |
| points left unspent, no skills, white gear | 7.6k | | 10.4k | | 12.7k |
| **live playtest** (2026-12-23-remaining) | | | 14.7k (r4) | | 4.5k (A, odd build, 3 wipes) |

The sim party plays perfectly (every drop identified and worn, every point and skill spent).
The live accounts matched the "points left unspent" rows: players who switched auto
allocation off in onboarding and did not spend points by hand. The demo has to work for
them, so the design damage is the live median: **D = 15,000 per attempt**.

## Target

A guild kills the normal boss once a week when every member uses about 2/3 of the weekly
attempts: 3 a day × 7 days = 21, two thirds = **14 attempts**. Demo guilds are guild level
1–3; the reference is **guild level 2** (the playtest guild).

`hpPerMemberLevel × 2 = 14 × D` → `hpPerMemberLevel = 14 × 15,000 / 2 = 105,000`.

What that means per member and week (normal boss, then the ×2 enhanced boss):

| Player | Damage / attempt | Attempts for one member share, guild Lv 1 / 2 / 3 |
| --- | --- | --- |
| unspent points (live) | 15k | 7 / 14 / 21 |
| auto build, white gear, Lv 25 | 48k | 3 / 5 / 7 |
| sim drop gear, Lv 25 | 62k | 2 / 4 / 6 |

So a casual guild of any size kills the level-2 boss about once a week, a level-1 guild
reaches the enhanced boss, and a level-3 guild needs everyone's attempts; well-built
parties get several kills (the top reward tier) per week. The earlier value (185,000, from
a Lv 15 estimate of ~26k) left the 5-member Lv 2 playtest guild at 1.85M HP with ~15k per
attempt: about 3 kills' worth of attempts short.

## Rechecking

`pnpm sim -- --progress=1 --seed=42 --seeds=20` prints the drop-geared damage per attempt
at the mossgrove_2 (Lv 20) and mossgrove_hollow (Lv 25) entry levels. Re-derive with the
live median if real parties move away from ~15k.
