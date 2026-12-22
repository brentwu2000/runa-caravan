-- M12 review fixes: expiry retry schedule for held listings, market review list (GDD 15.6).

-- AlterTable
ALTER TABLE "market_listings" ADD COLUMN "retry_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "market_flags" (
    "id" BIGSERIAL NOT NULL,
    "account_a" UUID NOT NULL,
    "account_b" UUID NOT NULL,
    "trades" INTEGER NOT NULL,
    "gold" BIGINT NOT NULL,
    "first_at" TIMESTAMPTZ(3) NOT NULL,
    "last_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "market_flags_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "market_listings_status_retry_at_idx" ON "market_listings"("status", "retry_at");

-- CreateIndex
CREATE INDEX "market_flags_last_at_idx" ON "market_flags"("last_at");

-- CreateIndex
CREATE UNIQUE INDEX "market_flags_account_a_account_b_key" ON "market_flags"("account_a", "account_b");

ALTER TABLE "market_flags" ADD CONSTRAINT "market_flags_pair_order" CHECK ("account_a" < "account_b");
