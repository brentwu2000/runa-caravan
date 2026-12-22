-- CreateTable
CREATE TABLE "mvp_events" (
    "id" UUID NOT NULL,
    "mvp_id" TEXT NOT NULL,
    "map_id" TEXT NOT NULL,
    "spawned_at" TIMESTAMPTZ(3) NOT NULL,
    "closes_at" TIMESTAMPTZ(3) NOT NULL,
    "closed_at" TIMESTAMPTZ(3),
    "first_kill_account_id" UUID,
    "first_kill_seconds" DOUBLE PRECISION,
    "top_damage_account_id" UUID,
    "top_damage" INTEGER,
    "top_damage_rewarded" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "mvp_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mvp_attempts" (
    "event_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "auto" BOOLEAN NOT NULL,
    "killed" BOOLEAN NOT NULL,
    "seconds" DOUBLE PRECISION NOT NULL,
    "damage" INTEGER NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "result" JSONB NOT NULL,

    CONSTRAINT "mvp_attempts_pkey" PRIMARY KEY ("event_id","account_id")
);

-- CreateTable
CREATE TABLE "chat_messages" (
    "id" UUID NOT NULL,
    "channel" TEXT NOT NULL,
    "guild_id" UUID,
    "sender_id" UUID,
    "text" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_reports" (
    "message_id" UUID NOT NULL,
    "reporter_id" UUID NOT NULL,
    "target_id" UUID NOT NULL,
    "reason" TEXT,
    "at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "chat_reports_pkey" PRIMARY KEY ("message_id","reporter_id")
);

-- CreateTable
CREATE TABLE "moderation_actions" (
    "id" BIGSERIAL NOT NULL,
    "account_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "until" TIMESTAMPTZ(3),
    "note" TEXT,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "reviewed_at" TIMESTAMPTZ(3),

    CONSTRAINT "moderation_actions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mvp_events_map_id_spawned_at_idx" ON "mvp_events"("map_id", "spawned_at");

-- CreateIndex
CREATE INDEX "mvp_attempts_event_id_damage_idx" ON "mvp_attempts"("event_id", "damage");

-- CreateIndex
CREATE INDEX "chat_messages_at_idx" ON "chat_messages"("at");

-- CreateIndex
CREATE INDEX "chat_messages_sender_id_at_idx" ON "chat_messages"("sender_id", "at");

-- CreateIndex
CREATE INDEX "chat_reports_target_id_at_idx" ON "chat_reports"("target_id", "at");

-- CreateIndex
CREATE INDEX "moderation_actions_account_id_at_idx" ON "moderation_actions"("account_id", "at");

-- CreateIndex
CREATE INDEX "moderation_actions_source_reviewed_at_idx" ON "moderation_actions"("source", "reviewed_at");

-- AddForeignKey
ALTER TABLE "mvp_attempts" ADD CONSTRAINT "mvp_attempts_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "mvp_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mvp_attempts" ADD CONSTRAINT "mvp_attempts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_reports" ADD CONSTRAINT "chat_reports_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "chat_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- At most one open MVP event per map (the scheduler relies on it across instances).
CREATE UNIQUE INDEX "mvp_events_one_open_per_map" ON "mvp_events"("map_id") WHERE "closed_at" IS NULL;
