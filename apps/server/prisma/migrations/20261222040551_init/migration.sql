-- CreateEnum
CREATE TYPE "item_location" AS ENUM ('inventory', 'equipped', 'market', 'mail');

-- CreateEnum
CREATE TYPE "item_audit_action" AS ENUM ('create', 'destroy', 'transfer', 'modify');

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "steam_id" TEXT,
    "guest_id" TEXT,
    "display_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "banned_until" TIMESTAMPTZ(3),
    "chat_muted_until" TIMESTAMPTZ(3),
    "play_seconds" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "players" (
    "account_id" UUID NOT NULL,
    "level" INTEGER NOT NULL DEFAULT 1,
    "gold" BIGINT NOT NULL DEFAULT 0,
    "map_id" TEXT NOT NULL,
    "unlocked_maps" JSONB NOT NULL,
    "last_settled_at" TIMESTAMPTZ(3) NOT NULL,
    "rng_state" BIGINT NOT NULL,
    "legendary_pity" INTEGER NOT NULL DEFAULT 0,
    "filter_rules" JSONB NOT NULL,
    "bag_capacity" INTEGER NOT NULL,
    "materials" JSONB NOT NULL DEFAULT '{}',
    "runes" JSONB NOT NULL DEFAULT '{}',
    "auto_build" BOOLEAN NOT NULL DEFAULT true,
    "state_version" INTEGER NOT NULL DEFAULT 0,
    "game_data_version" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "players_pkey" PRIMARY KEY ("account_id")
);

-- CreateTable
CREATE TABLE "characters" (
    "id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "slot" INTEGER NOT NULL,
    "class_id" TEXT NOT NULL,
    "level" INTEGER NOT NULL DEFAULT 1,
    "xp" INTEGER NOT NULL DEFAULT 0,
    "stats" JSONB NOT NULL,
    "skills" JSONB NOT NULL,
    "skill_runes" JSONB NOT NULL,
    "auto_cast" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "characters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "items" (
    "id" UUID NOT NULL,
    "owner_player_id" UUID NOT NULL,
    "location" "item_location" NOT NULL,
    "character_id" UUID,
    "equip_slot" TEXT,
    "base_id" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "rarity" TEXT NOT NULL,
    "ilvl" INTEGER NOT NULL,
    "refine" INTEGER NOT NULL DEFAULT 0,
    "identified" BOOLEAN NOT NULL,
    "bound" BOOLEAN NOT NULL,
    "data" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "card_collection" (
    "player_id" UUID NOT NULL,
    "card_id" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "gold" INTEGER NOT NULL DEFAULT 0,
    "first_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "card_collection_pkey" PRIMARY KEY ("player_id","card_id")
);

-- CreateTable
CREATE TABLE "item_audit" (
    "id" BIGSERIAL NOT NULL,
    "item_id" UUID NOT NULL,
    "action" "item_audit_action" NOT NULL,
    "from_player" UUID,
    "to_player" UUID,
    "reason" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "item_audit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "account_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "status_code" INTEGER,
    "response_json" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("account_id","key")
);

-- CreateIndex
CREATE UNIQUE INDEX "accounts_steam_id_key" ON "accounts"("steam_id");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_guest_id_key" ON "accounts"("guest_id");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_tokens_account_id_idx" ON "refresh_tokens"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "characters_player_id_slot_key" ON "characters"("player_id", "slot");

-- CreateIndex
CREATE INDEX "items_owner_player_id_location_idx" ON "items"("owner_player_id", "location");

-- CreateIndex
CREATE UNIQUE INDEX "items_character_id_equip_slot_key" ON "items"("character_id", "equip_slot");

-- CreateIndex
CREATE INDEX "item_audit_item_id_idx" ON "item_audit"("item_id");

-- CreateIndex
CREATE INDEX "item_audit_from_player_idx" ON "item_audit"("from_player");

-- CreateIndex
CREATE INDEX "item_audit_to_player_idx" ON "item_audit"("to_player");

-- CreateIndex
CREATE INDEX "idempotency_keys_created_at_idx" ON "idempotency_keys"("created_at");

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "players" ADD CONSTRAINT "players_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "characters" ADD CONSTRAINT "characters_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("account_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "items" ADD CONSTRAINT "items_owner_player_id_fkey" FOREIGN KEY ("owner_player_id") REFERENCES "players"("account_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "items" ADD CONSTRAINT "items_character_id_fkey" FOREIGN KEY ("character_id") REFERENCES "characters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "card_collection" ADD CONSTRAINT "card_collection_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("account_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
