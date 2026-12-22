-- M11 verification fixes: BIGINT funds / contribution, NFKC name key, tech upgrade history.

-- Funds and contribution grow without bound (INTEGER overflowed).
ALTER TABLE "guilds" ALTER COLUMN "funds" SET DATA TYPE BIGINT;
ALTER TABLE "guild_members" ALTER COLUMN "contribution" SET DATA TYPE BIGINT;

-- Live names are unique on NFKC + lower-case (full-width letters collide with ASCII).
ALTER TABLE "guilds" ADD COLUMN "name_key" TEXT;
UPDATE "guilds" SET "name_key" = lower(normalize("name", NFKC));
ALTER TABLE "guilds" ALTER COLUMN "name_key" SET NOT NULL;
DROP INDEX "guilds_live_name";
CREATE UNIQUE INDEX "guilds_live_name_key" ON "guilds"("name_key") WHERE "disbanded_at" IS NULL;

-- CreateTable
CREATE TABLE "guild_tech_upgrades" (
    "guild_id" UUID NOT NULL,
    "tech_id" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "guild_tech_upgrades_pkey" PRIMARY KEY ("guild_id","tech_id","level")
);

-- AddForeignKey
ALTER TABLE "guild_tech_upgrades" ADD CONSTRAINT "guild_tech_upgrades_guild_id_fkey" FOREIGN KEY ("guild_id") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Existing levels count as reached when the guild was founded.
INSERT INTO "guild_tech_upgrades" ("guild_id", "tech_id", "level", "at")
SELECT t."guild_id", t."tech_id", s.lv, g."created_at"
FROM "guild_techs" t
JOIN "guilds" g ON g."id" = t."guild_id"
CROSS JOIN LATERAL generate_series(1, t."level") AS s(lv);

ALTER TABLE "guild_tech_upgrades" ADD CONSTRAINT "guild_tech_upgrades_level_pos" CHECK ("level" >= 1);
