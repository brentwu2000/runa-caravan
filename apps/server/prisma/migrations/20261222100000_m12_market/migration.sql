-- M12 marketplace (GDD 15.4): listings with escrow, sales history for the price ceiling.

-- CreateEnum
CREATE TYPE "market_listing_status" AS ENUM ('active', 'sold', 'cancelled', 'expired');

-- CreateEnum
CREATE TYPE "market_goods_kind" AS ENUM ('item', 'material', 'rune');

-- CreateTable
CREATE TABLE "market_listings" (
    "id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "kind" "market_goods_kind" NOT NULL,
    "item_id" UUID,
    "goods_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "slot" TEXT,
    "rarity" TEXT,
    "ilvl" INTEGER,
    "snapshot" JSONB NOT NULL,
    "price_key" TEXT NOT NULL,
    "price" BIGINT NOT NULL,
    "fee" BIGINT NOT NULL,
    "status" "market_listing_status" NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "closed_at" TIMESTAMPTZ(3),
    "sold_at" TIMESTAMPTZ(3),
    "buyer_id" UUID,

    CONSTRAINT "market_listings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "market_listings_status_expires_at_idx" ON "market_listings"("status", "expires_at");

-- CreateIndex
CREATE INDEX "market_listings_seller_id_status_idx" ON "market_listings"("seller_id", "status");

-- CreateIndex
CREATE INDEX "market_listings_buyer_id_sold_at_idx" ON "market_listings"("buyer_id", "sold_at");

-- CreateIndex
CREATE INDEX "market_listings_price_key_sold_at_idx" ON "market_listings"("price_key", "sold_at");

-- CreateIndex
CREATE INDEX "market_listings_status_slot_rarity_ilvl_idx" ON "market_listings"("status", "slot", "rarity", "ilvl");

-- CreateIndex
CREATE INDEX "market_listings_status_goods_id_price_idx" ON "market_listings"("status", "goods_id", "price");

-- CreateIndex
CREATE INDEX "market_listings_status_price_idx" ON "market_listings"("status", "price");

-- CreateIndex
CREATE INDEX "market_listings_status_created_at_idx" ON "market_listings"("status", "created_at");

-- AddForeignKey
ALTER TABLE "market_listings" ADD CONSTRAINT "market_listings_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "players"("account_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- An item is escrowed by at most one listing at a time.
CREATE UNIQUE INDEX "market_listings_escrowed_item" ON "market_listings"("item_id")
  WHERE "closed_at" IS NULL AND "item_id" IS NOT NULL;

ALTER TABLE "market_listings" ADD CONSTRAINT "market_listings_price_pos" CHECK ("price" > 0);
ALTER TABLE "market_listings" ADD CONSTRAINT "market_listings_fee_range" CHECK ("fee" >= 0 AND "fee" < "price");
ALTER TABLE "market_listings" ADD CONSTRAINT "market_listings_quantity_pos" CHECK ("quantity" >= 1);
ALTER TABLE "market_listings" ADD CONSTRAINT "market_listings_item_kind" CHECK (("kind" = 'item') = ("item_id" IS NOT NULL));
ALTER TABLE "market_listings" ADD CONSTRAINT "market_listings_sold_buyer" CHECK (("status" = 'sold') = ("buyer_id" IS NOT NULL AND "sold_at" IS NOT NULL));
ALTER TABLE "market_listings" ADD CONSTRAINT "market_listings_active_open" CHECK ("status" <> 'active' OR "closed_at" IS NULL);

-- Play time (GDD 15.4 listing condition) is now accumulated by settlements; existing
-- accounts get the time their party has been settled for.
UPDATE "accounts" a SET "play_seconds" = LEAST(2147483647, GREATEST(a."play_seconds",
  FLOOR(EXTRACT(EPOCH FROM (p."last_settled_at" - p."created_at")))::BIGINT))::INTEGER
FROM "players" p WHERE p."account_id" = a."id";
