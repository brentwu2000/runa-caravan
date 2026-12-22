-- CreateEnum
CREATE TYPE "guild_role" AS ENUM ('leader', 'officer', 'member');

-- CreateTable
CREATE TABLE "guilds" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "level" INTEGER NOT NULL DEFAULT 1,
    "funds" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "disbanded_at" TIMESTAMPTZ(3),

    CONSTRAINT "guilds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "guild_members" (
    "account_id" UUID NOT NULL,
    "guild_id" UUID NOT NULL,
    "role" "guild_role" NOT NULL,
    "contribution" INTEGER NOT NULL DEFAULT 0,
    "joined_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "guild_members_pkey" PRIMARY KEY ("account_id")
);

-- CreateTable
CREATE TABLE "guild_applications" (
    "guild_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "guild_applications_pkey" PRIMARY KEY ("guild_id","account_id")
);

-- CreateTable
CREATE TABLE "guild_donations" (
    "id" BIGSERIAL NOT NULL,
    "guild_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "currency" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "funds" INTEGER NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "guild_donations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "guild_techs" (
    "guild_id" UUID NOT NULL,
    "tech_id" TEXT NOT NULL,
    "level" INTEGER NOT NULL,

    CONSTRAINT "guild_techs_pkey" PRIMARY KEY ("guild_id","tech_id")
);

-- CreateTable
CREATE TABLE "guild_boss_weeks" (
    "guild_id" UUID NOT NULL,
    "week" TEXT NOT NULL,
    "stage" INTEGER NOT NULL DEFAULT 0,
    "guild_level" INTEGER NOT NULL,
    "pool_max" INTEGER NOT NULL,
    "pool_remaining" INTEGER NOT NULL,
    "total_damage" BIGINT NOT NULL DEFAULT 0,
    "closed_at" TIMESTAMPTZ(3),
    "settled_at" TIMESTAMPTZ(3),

    CONSTRAINT "guild_boss_weeks_pkey" PRIMARY KEY ("guild_id","week")
);

-- CreateTable
CREATE TABLE "guild_boss_attacks" (
    "id" UUID NOT NULL,
    "guild_id" UUID NOT NULL,
    "week" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "day" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "stage" INTEGER NOT NULL,
    "damage" INTEGER NOT NULL,
    "seconds" DOUBLE PRECISION NOT NULL,
    "defeated" BOOLEAN NOT NULL,
    "seed" INTEGER NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "script" JSONB NOT NULL,

    CONSTRAINT "guild_boss_attacks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "guild_boss_rewards" (
    "guild_id" UUID NOT NULL,
    "week" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "damage" BIGINT NOT NULL,
    "defeats" INTEGER NOT NULL,
    "materials" JSONB NOT NULL,
    "runes" JSONB NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "guild_boss_rewards_pkey" PRIMARY KEY ("guild_id","week","account_id")
);

-- CreateIndex
CREATE INDEX "guild_members_guild_id_idx" ON "guild_members"("guild_id");

-- CreateIndex
CREATE INDEX "guild_applications_account_id_idx" ON "guild_applications"("account_id");

-- CreateIndex
CREATE INDEX "guild_donations_guild_id_at_idx" ON "guild_donations"("guild_id", "at");

-- CreateIndex
CREATE INDEX "guild_donations_account_id_at_idx" ON "guild_donations"("account_id", "at");

-- CreateIndex
CREATE INDEX "guild_boss_weeks_settled_at_week_idx" ON "guild_boss_weeks"("settled_at", "week");

-- CreateIndex
CREATE INDEX "guild_boss_attacks_guild_id_week_idx" ON "guild_boss_attacks"("guild_id", "week");

-- CreateIndex
CREATE UNIQUE INDEX "guild_boss_attacks_account_id_day_seq_key" ON "guild_boss_attacks"("account_id", "day", "seq");

-- CreateIndex
CREATE INDEX "guild_boss_rewards_account_id_at_idx" ON "guild_boss_rewards"("account_id", "at");

-- AddForeignKey
ALTER TABLE "guild_members" ADD CONSTRAINT "guild_members_guild_id_fkey" FOREIGN KEY ("guild_id") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guild_members" ADD CONSTRAINT "guild_members_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guild_applications" ADD CONSTRAINT "guild_applications_guild_id_fkey" FOREIGN KEY ("guild_id") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guild_applications" ADD CONSTRAINT "guild_applications_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guild_donations" ADD CONSTRAINT "guild_donations_guild_id_fkey" FOREIGN KEY ("guild_id") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guild_techs" ADD CONSTRAINT "guild_techs_guild_id_fkey" FOREIGN KEY ("guild_id") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guild_boss_weeks" ADD CONSTRAINT "guild_boss_weeks_guild_id_fkey" FOREIGN KEY ("guild_id") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guild_boss_attacks" ADD CONSTRAINT "guild_boss_attacks_guild_id_week_fkey" FOREIGN KEY ("guild_id", "week") REFERENCES "guild_boss_weeks"("guild_id", "week") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guild_boss_rewards" ADD CONSTRAINT "guild_boss_rewards_guild_id_week_fkey" FOREIGN KEY ("guild_id", "week") REFERENCES "guild_boss_weeks"("guild_id", "week") ON DELETE CASCADE ON UPDATE CASCADE;

-- Live guild names are unique case-insensitively (disbanded guilds free their name).
CREATE UNIQUE INDEX "guilds_live_name" ON "guilds"(lower("name")) WHERE "disbanded_at" IS NULL;

-- One leader per guild.
CREATE UNIQUE INDEX "guild_members_one_leader" ON "guild_members"("guild_id") WHERE "role" = 'leader';

-- Defense in depth.
ALTER TABLE "guilds" ADD CONSTRAINT "guilds_level_pos" CHECK ("level" >= 1);
ALTER TABLE "guilds" ADD CONSTRAINT "guilds_funds_nonneg" CHECK ("funds" >= 0);
ALTER TABLE "guild_members" ADD CONSTRAINT "guild_members_contribution_nonneg" CHECK ("contribution" >= 0);
ALTER TABLE "guild_techs" ADD CONSTRAINT "guild_techs_level_pos" CHECK ("level" >= 1);
ALTER TABLE "guild_boss_weeks" ADD CONSTRAINT "guild_boss_weeks_pool" CHECK ("pool_remaining" >= 0 AND "pool_remaining" <= "pool_max" AND "stage" >= 0);
ALTER TABLE "guild_boss_attacks" ADD CONSTRAINT "guild_boss_attacks_seq_pos" CHECK ("seq" >= 1);
ALTER TABLE "guild_boss_attacks" ADD CONSTRAINT "guild_boss_attacks_damage_nonneg" CHECK ("damage" >= 0);
