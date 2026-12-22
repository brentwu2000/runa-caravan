-- Defense in depth: resources never go negative, levels stay positive.
ALTER TABLE "players" ADD CONSTRAINT "players_gold_nonneg" CHECK ("gold" >= 0);
ALTER TABLE "players" ADD CONSTRAINT "players_level_pos" CHECK ("level" >= 1);
ALTER TABLE "players" ADD CONSTRAINT "players_pity_nonneg" CHECK ("legendary_pity" >= 0);
ALTER TABLE "players" ADD CONSTRAINT "players_rng_uint32" CHECK ("rng_state" >= 0 AND "rng_state" <= 4294967295);
ALTER TABLE "players" ADD CONSTRAINT "players_bag_capacity_pos" CHECK ("bag_capacity" >= 1);
ALTER TABLE "characters" ADD CONSTRAINT "characters_level_pos" CHECK ("level" >= 1);
ALTER TABLE "characters" ADD CONSTRAINT "characters_xp_nonneg" CHECK ("xp" >= 0);
ALTER TABLE "card_collection" ADD CONSTRAINT "card_collection_counts_nonneg" CHECK ("count" >= 0 AND "gold" >= 0);
ALTER TABLE "items" ADD CONSTRAINT "items_equipped_has_character"
  CHECK (("location" = 'equipped') = ("character_id" IS NOT NULL AND "equip_slot" IS NOT NULL));
