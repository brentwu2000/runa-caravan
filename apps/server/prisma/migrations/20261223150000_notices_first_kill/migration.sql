-- AlterTable
ALTER TABLE "mvp_events" ADD COLUMN     "first_kill_rewarded" BOOLEAN NOT NULL DEFAULT false;

-- Events closed before this change paid the first-kill bonus at challenge time
UPDATE "mvp_events" SET "first_kill_rewarded" = true WHERE "first_kill_account_id" IS NOT NULL;

-- CreateTable
CREATE TABLE "notices" (
    "id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "acked_at" TIMESTAMPTZ(3),

    CONSTRAINT "notices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notices_player_id_acked_at_created_at_idx" ON "notices"("player_id", "acked_at", "created_at");

-- AddForeignKey
ALTER TABLE "notices" ADD CONSTRAINT "notices_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("account_id") ON DELETE CASCADE ON UPDATE CASCADE;
