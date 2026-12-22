-- M13: gold ledger and the economy_daily report.

-- CreateTable
CREATE TABLE "economy_gold_ledger" (
    "day" DATE NOT NULL,
    "account_id" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "gold_in" BIGINT NOT NULL DEFAULT 0,
    "gold_out" BIGINT NOT NULL DEFAULT 0,
    "events" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "economy_gold_ledger_pkey" PRIMARY KEY ("day","account_id","source")
);

-- CreateTable
CREATE TABLE "economy_daily" (
    "day" DATE NOT NULL,
    "gold_created" BIGINT NOT NULL,
    "gold_destroyed" BIGINT NOT NULL,
    "gold_by_source" JSONB NOT NULL,
    "items_created" JSONB NOT NULL,
    "items_destroyed" JSONB NOT NULL,
    "market_sales" INTEGER NOT NULL,
    "market_volume" BIGINT NOT NULL,
    "market_fees" BIGINT NOT NULL,
    "active_players" INTEGER NOT NULL,
    "new_accounts" INTEGER NOT NULL,
    "computed_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "economy_daily_pkey" PRIMARY KEY ("day")
);

-- CreateIndex
CREATE INDEX "item_audit_at_idx" ON "item_audit"("at");
