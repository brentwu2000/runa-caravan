# Deploying the server to one VPS (option A)

Deploy kit for `docs/ops/DEPLOY_OPTIONS.md` option A: one Ubuntu 24.04 VPS running Caddy (TLS),
the game server, PostgreSQL and Redis with docker compose. Files live in `deploy/`:

| File | Purpose |
| --- | --- |
| `deploy/compose.yml` | Production stack (`caddy`, `server`, `postgres`, `redis`, one-shot `migrate`) |
| `deploy/Caddyfile` | Automatic HTTPS for `$DOMAIN`, reverse proxy incl. WebSocket `/v1/ws` |
| `deploy/.env.production.example` | Every setting; copy to `deploy/.env.production` on the VPS |
| `deploy/dc.sh` | `docker compose` wrapper (right files + env file); `RUNE_LOADTEST=1` adds the load-test overlay |
| `deploy/compose.loadtest.yml` | Load tests only: guest login on, PostgreSQL on the VPS loopback |
| `deploy/backup.sh` | Daily `pg_dump` + Redis snapshot with rotation |

Status: **not run yet** (the development machine has no Docker). Treat the first deploy as the
smoke test of the image and this kit.

## 0. What you must supply

1. A VPS: 2 vCPU / 4 GB RAM / 40+ GB SSD, Ubuntu 24.04 LTS, in Tokyo, Singapore or Taiwan.
2. A domain (or subdomain) with a DNS **A record** pointing at the VPS public IPv4 (AAAA too if
   the VPS has IPv6). Caddy cannot get a certificate until DNS resolves to the VPS.
3. Your SSH public key (`~/.ssh/id_ed25519.pub`) added to the VPS at creation time.
4. An e-mail address for Let's Encrypt (`ACME_EMAIL`).
5. Read access to the git repository from the VPS (deploy key or HTTPS token), or copy a
   release tarball with `scp`.

Secrets (`JWT_SECRET`, `ADMIN_TOKEN`, `POSTGRES_PASSWORD`, Steam keys) are created by you and
exist only in `deploy/.env.production` on the VPS. Never commit them, paste them in chat, or put
them in the client.

## 1. Host bootstrap (once, as root)

```bash
# updates and basics
apt-get update && apt-get -y upgrade
apt-get -y install ca-certificates curl git ufw unattended-upgrades fail2ban

# automatic security updates
dpkg-reconfigure -f noninteractive unattended-upgrades

# non-root deploy user with your SSH key
adduser --disabled-password --gecos "" deploy
mkdir -p /home/deploy/.ssh
cp /root/.ssh/authorized_keys /home/deploy/.ssh/
chown -R deploy:deploy /home/deploy/.ssh && chmod 700 /home/deploy/.ssh

# SSH: keys only, no root login
sed -i 's/^#\?PasswordAuthentication .*/PasswordAuthentication no/; s/^#\?PermitRootLogin .*/PermitRootLogin no/' \
  /etc/ssh/sshd_config
systemctl restart ssh     # keep this session open; test `ssh deploy@<ip>` in a second terminal

# firewall: SSH, HTTP (ACME + redirect), HTTPS (TCP + UDP for HTTP/3)
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw enable
```

Docker from the official repository (https://docs.docker.com/engine/install/ubuntu/):

```bash
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] \
https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  > /etc/apt/sources.list.d/docker.list
apt-get update
apt-get -y install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
usermod -aG docker deploy   # docker group = root-equivalent; only the deploy user gets it
```

Note: ports published by Docker bypass ufw rules. That is why only Caddy publishes ports
(80/443) and PostgreSQL / Redis sit on an internal network with no published ports.

Recommended: add 2 GB of swap (memory limits total about 3.3 GB; CPU limits are caps, not reservations, and may sum above 2 vCPU) as a safety net for image builds
(`fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile`,
plus an `/etc/fstab` line).

## 2. First deploy (as `deploy`)

```bash
git clone <repo-url> ~/runa-caravan
cd ~/runa-caravan && git checkout <release tag or commit>
cd deploy
cp .env.production.example .env.production && chmod 600 .env.production
openssl rand -hex 32   # -> JWT_SECRET
openssl rand -hex 24   # -> ADMIN_TOKEN
openssl rand -hex 24   # -> POSTGRES_PASSWORD
nano .env.production   # fill RUNE_VERSION (e.g. the git tag), DOMAIN, ACME_EMAIL and the secrets

./dc.sh config --quiet           # validates the compose file and that required values are set
./dc.sh build server             # builds rune-server:$RUNE_VERSION from the repo root
./dc.sh up -d postgres redis
./dc.sh run --rm migrate         # prisma migrate deploy
./dc.sh up -d                    # server, then caddy once the server is healthy
./dc.sh ps
```

Smoke test (from your own machine):

```bash
curl -fsS https://<DOMAIN>/healthz    # {"status":"ok"}
curl -fsS https://<DOMAIN>/readyz     # ok for db and redis
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<DOMAIN>/v1/auth/guest   # 404 unless DEMO_GUEST_LOGIN=1 (then 200)
```

Then point the client's `prod` environment (`client/config/env.cfg`) at
`https://<DOMAIN>/v1` and `wss://<DOMAIN>/v1/ws`.

**Login:** Steam login is deferred. With `NODE_ENV=production` the guest route is off unless
`DEMO_GUEST_LOGIN=1` is set in `.env.production` (public demo). Demo mode limits new accounts
per client IP (`DEMO_GUEST_PER_IP_HOUR`, default 5 per hour; 429 `RATE_LIMITED`) and in total
(`DEMO_GUEST_MAX`, default 5000; 503 `DEMO_FULL`), and marks them `is_demo`. Returning players
keep logging in with their stored guest id / refresh token. Change the values, then
`./dc.sh up -d server` to apply.

Limits of the per-IP quota (only successful creations count; a DEMO_FULL answer does not):

- IPv6 clients are counted per /64 prefix, since one subscriber can rotate addresses inside
  their /64. Someone with many prefixes or IPv4 addresses can still create more; the total
  cap `DEMO_GUEST_MAX` bounds the damage.
- Players behind one shared address (school, office, carrier-grade NAT) share the quota:
  the 6th new player there within an hour gets 429 until the window frees up. Raise
  `DEMO_GUEST_PER_IP_HOUR` for events where many people start from the same network.

Purge inactive demo accounts (needs `ADMIN_TOKEN`; dry run by default, run it on the VPS):

```bash
T=$(grep ^ADMIN_TOKEN= .env.production | cut -d= -f2)
# what would go (count + up to 100 ids); accounts in a guild or with marketplace history are kept
curl -fsS -X POST https://<DOMAIN>/v1/admin/demo/purge -H "x-admin-token: $T" \
  -H 'content-type: application/json' -d '{"inactiveDays":14}'
# delete them (items destroyed with item_audit reason demo_purge; up to "limit", default 500)
curl -fsS -X POST https://<DOMAIN>/v1/admin/demo/purge -H "x-admin-token: $T" \
  -H 'content-type: application/json' -d '{"inactiveDays":14,"dryRun":false}'
```

External monitoring: point a free uptime checker at `https://<DOMAIN>/readyz` (alert on non-200).

## 3. Update and rollback

```bash
cd ~/runa-caravan && git fetch --tags && git checkout <new tag>
cd deploy
sed -i 's/^RUNE_VERSION=.*/RUNE_VERSION=<new tag>/' .env.production
./dc.sh build server
./backup.sh                      # always back up before migrating
./dc.sh run --rm migrate
./dc.sh up -d server             # SIGTERM -> drain (readyz 503, 3 s) -> graceful stop (<= 15 s) -> new container
```

Players see a short disconnect; the client reconnects. Old images stay on the host
(`docker image ls rune-server`), so rollback is:

```bash
sed -i 's/^RUNE_VERSION=.*/RUNE_VERSION=<previous tag>/' .env.production
./dc.sh up -d server
```

Migrations are forward-only. If the new version ran a migration the old code cannot handle,
roll back by restoring the backup taken just before the update (section 5), then start the
previous version. Prune old images now and then: `docker image prune` (keep the last 2–3 tags).

## 4. Logs and status

```bash
./dc.sh ps                        # health of every service
./dc.sh logs -f --tail=200 server # pino JSON; pipe through `jq` if installed
./dc.sh logs --tail=100 caddy     # certificate issuance / renewal
docker stats --no-stream          # CPU / memory against the limits
```

Container logs rotate at 5 × 20 MB per service (`x-logging` in `compose.yml`).

Resource limits (2 vCPU / 4 GB host): server 1.5 CPU / 1.5 GB (V8 heap 1 GB), PostgreSQL
1 CPU / 1 GB, Redis 0.5 CPU / 384 MB (maxmemory 256 MB, `noeviction`), Caddy 0.5 CPU / 256 MB.
About 0.8 GB is left for the OS and page cache. Revisit after the load test.

## 5. Backups and restore

`deploy/backup.sh` writes `deploy/backups/rune-<UTC>.dump` (pg_dump custom format) and
`redis-<UTC>.rdb`, and deletes files older than `KEEP_DAYS` (14). Install the cron job as
`deploy` (`crontab -e`):

```
15 3 * * * /home/deploy/runa-caravan/deploy/backup.sh >> /home/deploy/backup.log 2>&1
```

Backups on the same disk do not survive losing the VPS: also copy `deploy/backups/` off the
host daily (e.g. `rclone` to S3-compatible storage, or `rsync` pulled from another machine)
and/or enable the provider's snapshot backups.

Restore PostgreSQL (stops the game for a few minutes):

```bash
cd ~/runa-caravan/deploy
./dc.sh stop server caddy
./dc.sh exec -T postgres pg_restore -U rune -d rune --clean --if-exists --no-owner \
  < backups/rune-<UTC>.dump
./dc.sh up -d server caddy
```

Restore Redis (leaderboards, MVP state, chat history). Redis with AOF on ignores a lone
`dump.rdb`, so load it with AOF off, then switch AOF on to write a fresh AOF from it:

```bash
./dc.sh stop server redis
docker run --rm -v rune_redisdata:/data -v "$PWD/backups:/b:ro" redis:7 \
  sh -c 'rm -rf /data/appendonlydir && cp /b/redis-<UTC>.rdb /data/dump.rdb'
docker run -d --name rune-redis-restore -v rune_redisdata:/data redis:7 redis-server --appendonly no
docker exec rune-redis-restore redis-cli dbsize                    # > 0
docker exec rune-redis-restore redis-cli config set appendonly yes # rewrites the AOF
sleep 5 && docker exec rune-redis-restore redis-cli info persistence | grep aof_rewrite_in_progress  # 0
docker exec rune-redis-restore redis-cli shutdown; docker rm rune-redis-restore
./dc.sh up -d redis server
```

Restore drill (do it once before launch, then monthly) without touching live data:

```bash
./dc.sh exec -T postgres createdb -U rune rune_restore_test
./dc.sh exec -T postgres pg_restore -U rune -d rune_restore_test --no-owner < backups/rune-<UTC>.dump
./dc.sh exec -T postgres psql -U rune -d rune_restore_test -c 'select count(*) from players'
./dc.sh exec -T postgres dropdb -U rune rune_restore_test
```

## 6. Load test on the VPS (before real players)

ARCHITECTURE 10 target: 2,000 concurrent players, settle p95 < 200 ms on 2 vCPU / 4 GB. The
numbers from the development machine do not count; rerun on the VPS **before anyone plays**
(the load test creates 2,000 guest accounts and needs guest login on).

1. Start the stack with the load-test overlay (guest login on, PostgreSQL on 127.0.0.1:5432):

   ```bash
   RUNE_LOADTEST=1 ./dc.sh up -d
   ```

2. Run the driver from a **second machine in the same region** (a temporary small VM is best;
   running it on the VPS itself steals CPU from the server, and running it from home adds your
   internet round-trip to every latency). It needs Node 24 and the repository with `pnpm install`.
   For chat traffic, tunnel PostgreSQL first:

   ```bash
   ssh -N -L 15432:127.0.0.1:5432 deploy@<vps-ip> &
   pnpm load-test -- --url=https://<DOMAIN> --players=2000 --ramp=120 --duration=420 \
     --psql-url=postgresql://rune:<POSTGRES_PASSWORD>@127.0.0.1:15432/rune --out=tools/out/load-vps.json
   ```

   Watch `docker stats` on the VPS meanwhile (`--server-pid` only works on the same host).
   Pass: steady-state settle p95 < 200 ms, error rate ~0, server memory well under its limit.
   If one source IP hits rate limits or connection limits, split the players over several
   driver processes or machines.

3. Remove the load-test data and switch the overlay off (keeps the TLS certificates):

   ```bash
   RUNE_LOADTEST=1 ./dc.sh down
   docker volume rm rune_pgdata rune_redisdata
   ./dc.sh up -d postgres redis && ./dc.sh run --rm migrate && ./dc.sh up -d
   curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<DOMAIN>/v1/auth/guest   # 404 (200 if DEMO_GUEST_LOGIN=1)
   ```

Record the result (p50/p95/p99, CPU, RSS, VPS plan) in `docs/DECISIONS.md` / ROADMAP M13.
