-- AlterTable
ALTER TABLE "players" ADD COLUMN     "free_respecs_used" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "respec_day" TEXT;
