-- Player-chosen display names (GDD 15.1): unique by folded key, renamed at most every 30 days.
ALTER TABLE "accounts" ADD COLUMN "name_key" TEXT,
ADD COLUMN "name_changed_at" TIMESTAMPTZ(3);

-- CreateIndex
CREATE UNIQUE INDEX "accounts_name_key_key" ON "accounts"("name_key");
