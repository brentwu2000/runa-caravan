-- CreateTable
CREATE TABLE "shop_purchases" (
    "day" DATE NOT NULL,
    "player_id" UUID NOT NULL,
    "item_id" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "gold" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "shop_purchases_pkey" PRIMARY KEY ("day","player_id","item_id")
);

-- CreateIndex
CREATE INDEX "shop_purchases_player_id_day_idx" ON "shop_purchases"("player_id", "day");

-- AddForeignKey
ALTER TABLE "shop_purchases" ADD CONSTRAINT "shop_purchases_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("account_id") ON DELETE CASCADE ON UPDATE CASCADE;
