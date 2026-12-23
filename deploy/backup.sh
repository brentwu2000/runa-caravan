#!/usr/bin/env bash
# Daily backup of the production stack (docs/ops/DEPLOY_VPS.md "Backups").
#   - PostgreSQL: pg_dump custom format -> backups/rune-<UTC time>.dump
#   - Redis: RDB snapshot (leaderboards, MVP state, chat history) -> backups/redis-<time>.rdb
#   - keeps the last KEEP_DAYS days (default 14)
# cron (deploy user): 15 3 * * * /home/deploy/runa-caravan/deploy/backup.sh >> /home/deploy/backup.log 2>&1
# Copy backups/ off the VPS too (object storage, another machine): a backup on the same
# disk does not survive losing the VPS.
set -euo pipefail
cd "$(dirname "$0")"
KEEP_DAYS="${KEEP_DAYS:-14}"
DIR="${BACKUP_DIR:-$PWD/backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$DIR"
chmod 700 "$DIR"
umask 077

# write to a temp name first, so a failed dump never looks like a good backup
./dc.sh exec -T postgres pg_dump -U rune -d rune -Fc >"$DIR/rune-$STAMP.dump.part"
mv "$DIR/rune-$STAMP.dump.part" "$DIR/rune-$STAMP.dump"

./dc.sh exec -T redis redis-cli --rdb /data/backup.rdb >/dev/null
./dc.sh cp redis:/data/backup.rdb "$DIR/redis-$STAMP.rdb"
./dc.sh exec -T redis rm -f /data/backup.rdb

find "$DIR" -maxdepth 1 -type f \( -name 'rune-*.dump' -o -name 'redis-*.rdb' -o -name '*.part' \) \
  -mtime +"$((KEEP_DAYS - 1))" -delete
echo "$(date -u +%FT%TZ) backup ok: rune-$STAMP.dump ($(du -h "$DIR/rune-$STAMP.dump" | cut -f1))"
