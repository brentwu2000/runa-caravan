# Art credits (CC0 source sheets)

Every file in this folder is a CC0 1.0 Universal (public domain) source sheet, read only by
`pnpm gen-art` (tools/gen-placeholder-art.ts + tools/art-compose.ts) through the mapping in
`tools/art-map.json`. The game never loads these files directly (this folder has a `.gdignore`):
the build cuts, recolours and repacks them into `client/art/generated/` under our own sprite ids.
Monster and class names, ids and game data are original to this project; only pixels are reused.

Licence: CC0 1.0 Universal, https://creativecommons.org/publicdomain/zero/1.0/ . Attribution is not
required by the licence; it is given here anyway. Added 2026-12-24 (CLAUDE.md rule 2: CC0 only).

IP notes (CLAUDE.md rule 2): the rice-cake (mochi) family is code-drawn in tools/art-compose.ts (no
source sheet): off-white / food colours with toppings (strawberry, matcha dust, sesame, gold leaf) and a
flat-bottomed dome, never a pink jelly; the mushroom family has recoloured caps without white dots on red.
The soul-card back, faces and frames, the rarity beams and the card glow are code-drawn as well.

## Ninja Adventure - Asset Pack

- Folder: `ninja-adventure/`
- Author: Pixel-boy & AAA
- Source: https://pixel-boy.itch.io/ninja-adventure-asset-pack
- Licence: CC0 1.0 Universal
- Evidence: itch page (fetched 2026-12-24): "They are released under the Creative Commons Zero (CC0) license. You can use any and all of the assets found in this package in your own games, even commercial ones. Attribution is not required"; bundled `LICENSE.txt` is the full CC0 1.0 Universal text (copied here as `ninja-adventure/LICENSE.txt`).
- Files keep their path inside the pack, minus the top folder "Ninja Adventure - Asset Pack/".

| File | Used for (manifest keys) |
| --- | --- |
| `Actor/Animal/Chicken/SpriteSheetWhite.png` | monster/straw_chick |
| `Items/Equipment/Armor/ArmorIron.png` | icon/item_body |
| `Items/Equipment/Belt/BeltLeather.png` | icon/item_belt |
| `Items/Equipment/Hand/GlovesLeather.png` | icon/item_gloves |
| `Items/Equipment/Helmet/HelmetKnightIron.png` | icon/item_head |
| `Items/Equipment/Jewelry/PendantJewelGold.png` | icon/item_amulet |
| `Items/Equipment/Ring/RingJewelGold.png` | icon/item_ring |
| `Items/Equipment/Shoes/Boots.png` | icon/item_boots |
| `Items/Equipment/Weapon/Arrow2.png` | icon/item_quiver |
| `Items/Equipment/Weapon/Shield.png` | icon/item_offhand, icon/item_shield |
| `Items/Equipment/Weapon/Sword.png` | icon/item_sword, icon/item_weapon |
| `Items/Resource/GemPurple.png` | icon/item_orb |
| `Items/WeaponCharacter/MagicWand/Sprite.png` | icon/item_staff |

## Tiny Town

- Folder: `kenney-tiny-town/`
- Author: Kenney (www.kenney.nl)
- Source: https://kenney.nl/assets/tiny-town
- Licence: CC0 1.0 Universal
- Evidence: asset page (fetched 2026-12-24) links "CC0 License" -> https://creativecommons.org/publicdomain/zero/1.0/ ; bundled `License.txt` (copied here): "License: (Creative Commons Zero, CC0)" / "This content is free to use in personal, educational and commercial projects. Support us by crediting Kenney or www.kenney.nl (this is not mandatory)"
- From `Tilemap/` of the pack.

| File | Used for (manifest keys) |
| --- | --- |
| `tilemap_packed.png` | bg/bg_fogharbor_temple, bg/bg_frostfang_1, bg/bg_frostfang_2, bg/bg_frostfang_ossuary (pines recoloured to frosted pines, rocks to snow-capped boulders), bg/bg_mossgrove_1, bg/bg_mossgrove_2, bg/bg_mossgrove_hollow, bg/bg_wheatfield_1, bg/bg_wheatfield_2, bg/bg_wheatfield_3, icon/item_bow |

## Tiny Farm

- Folder: `kenney-tiny-farm/`
- Author: Kenney (www.kenney.nl)
- Source: https://kenney.nl/assets/tiny-farm
- Licence: CC0 1.0 Universal
- Evidence: asset page (fetched 2026-12-24) links "CC0 License" -> https://creativecommons.org/publicdomain/zero/1.0/ ; bundled `License.txt` (copied here): "License: (Creative Commons Zero, CC0)" / "This content is free to use in personal, educational and commercial projects. Support us by crediting Kenney or www.kenney.nl (this is not mandatory)"
- From `Tilemap/` of the pack.

| File | Used for (manifest keys) |
| --- | --- |
| `tilemap_packed.png` | bg/bg_fogharbor_1, bg/bg_fogharbor_2, bg/bg_fogharbor_temple, bg/bg_mossgrove_2, bg/bg_redsand_1, bg/bg_redsand_2, bg/bg_redsand_nest, bg/bg_wheatfield_1, bg/bg_wheatfield_2, bg/bg_wheatfield_3 |

## Tiny Dungeon

- Folder: `kenney-tiny-dungeon/`
- Author: Kenney (www.kenney.nl)
- Source: https://kenney.nl/assets/tiny-dungeon
- Licence: CC0 1.0 Universal
- Evidence: asset page (fetched 2026-12-24) links "CC0 License" -> https://creativecommons.org/publicdomain/zero/1.0/ ; bundled `License.txt` (copied here): "License: (Creative Commons Zero, CC0)" / "This content is free to use in personal, educational and commercial projects. Support us by crediting Kenney or www.kenney.nl (this is not mandatory)"
- From `Tilemap/` of the pack.

| File | Used for (manifest keys) |
| --- | --- |
| `tilemap_packed.png` | bg/bg_fogharbor_1, bg/bg_fogharbor_2, bg/bg_fogharbor_temple (floor tiles recoloured to shell sand, wet sand and sea silt), bg/bg_frostfang_1, bg/bg_frostfang_2, bg/bg_frostfang_ossuary (floor tiles recoloured to snow, glacier ice, dark ice cave and dusk snow; tombstones as ice slabs, crystals and standing stones, mushrooms as frost shrooms), bg/bg_skylibrary_1, bg/bg_skylibrary_2, bg/bg_skylibrary_vault (floor boards and floor tiles recoloured to library wood, ink slate and forbidden violet; shelves, ink bottles, tablets, chests and vials as props), bg/bg_redsand_1, bg/bg_redsand_2, bg/bg_redsand_nest (floor tiles recoloured to red sand in tools/art-map.json), bg/bg_wheatfield_cellar |

## 0x72 DungeonTileset II (v1.7)

- Folder: `0x72-dungeon/`
- Author: 0x72 (the page credits GrafxKid for the recolour: "with some major changes and recolored (GrafxKid)")
- Source: https://0x72.itch.io/dungeontileset-ii (download `0x72_DungeonTilesetII_v1.7.zip`)
- Licence: CC0 1.0 Universal
- Evidence: the pack's own itch.io page (fetched 2026-12-24): sidebar "Asset license: Creative Commons Zero v1.0 Universal"; description "You can use this tileset for whatever you like (CC-0). Credit is not necessary". The zip ships no licence file, so `0x72-dungeon/License.txt` records this evidence and links the CC0 text.
- Only single frames from `frames/` of the pack are copied (side-view heroes, weapons, the pumpkin-head figure); names keep the pack's file names. Added 2026-12-24 (M15 art pass).
- 2026-12-29 (M20 advanced classes): `frames/weapon_waraxe.png`, `frames/weapon_lavish_sword.png`, `frames/weapon_bow_2.png` and `frames/weapon_arrow.png` copied from the same v1.7 zip (re-downloaded from the page above). The advanced heroes reuse their base class's figure, recoloured in code; capes and the oath shield are code-drawn (tools/art-compose.ts `cape` / `stamp`).

| File | Used for (manifest keys) |
| --- | --- |
| `frames/dwarf_m_hit_anim_f0.png` | class/artificer |
| `frames/dwarf_m_idle_anim_f0.png` | class/artificer |
| `frames/dwarf_m_idle_anim_f1.png` | class/artificer |
| `frames/dwarf_m_idle_anim_f2.png` | class/artificer |
| `frames/dwarf_m_idle_anim_f3.png` | class/artificer |
| `frames/dwarf_m_run_anim_f1.png` | class/artificer |
| `frames/dwarf_m_run_anim_f2.png` | class/artificer |
| `frames/elf_f_hit_anim_f0.png` | class/recruit |
| `frames/elf_f_idle_anim_f0.png` | class/recruit |
| `frames/elf_f_idle_anim_f1.png` | class/recruit |
| `frames/elf_f_idle_anim_f2.png` | class/recruit |
| `frames/elf_f_idle_anim_f3.png` | class/recruit |
| `frames/elf_f_run_anim_f1.png` | class/recruit |
| `frames/elf_f_run_anim_f2.png` | class/recruit |
| `frames/elf_m_hit_anim_f0.png` | class/hawkeye, class/ranger, class/trapper |
| `frames/elf_m_idle_anim_f0.png` | class/hawkeye, class/ranger, class/trapper |
| `frames/elf_m_idle_anim_f1.png` | class/hawkeye, class/ranger, class/trapper |
| `frames/elf_m_idle_anim_f2.png` | class/hawkeye, class/ranger, class/trapper |
| `frames/elf_m_idle_anim_f3.png` | class/hawkeye, class/ranger, class/trapper |
| `frames/elf_m_run_anim_f1.png` | class/hawkeye, class/ranger, class/trapper |
| `frames/elf_m_run_anim_f2.png` | class/hawkeye, class/ranger, class/trapper |
| `frames/knight_m_hit_anim_f0.png` | class/blade_guard, class/blood_berserker, class/oathshield |
| `frames/knight_m_idle_anim_f0.png` | class/blade_guard, class/blood_berserker, class/oathshield |
| `frames/knight_m_idle_anim_f1.png` | class/blade_guard, class/blood_berserker, class/oathshield |
| `frames/knight_m_idle_anim_f2.png` | class/blade_guard, class/blood_berserker, class/oathshield |
| `frames/knight_m_idle_anim_f3.png` | class/blade_guard, class/blood_berserker, class/oathshield |
| `frames/knight_m_run_anim_f1.png` | class/blade_guard, class/blood_berserker, class/oathshield |
| `frames/knight_m_run_anim_f2.png` | class/blade_guard, class/blood_berserker, class/oathshield |
| `frames/lizard_m_hit_anim_f0.png` | class/shadowstep |
| `frames/lizard_m_idle_anim_f0.png` | class/shadowstep |
| `frames/lizard_m_idle_anim_f1.png` | class/shadowstep |
| `frames/lizard_m_idle_anim_f2.png` | class/shadowstep |
| `frames/lizard_m_idle_anim_f3.png` | class/shadowstep |
| `frames/lizard_m_run_anim_f1.png` | class/shadowstep |
| `frames/lizard_m_run_anim_f2.png` | class/shadowstep |
| `frames/pumpkin_dude_idle_anim_f0.png` | monster/scarecrow_captain, monster/scarecrow_imp |
| `frames/pumpkin_dude_idle_anim_f1.png` | monster/scarecrow_captain, monster/scarecrow_imp |
| `frames/pumpkin_dude_idle_anim_f2.png` | monster/scarecrow_captain, monster/scarecrow_imp |
| `frames/pumpkin_dude_idle_anim_f3.png` | monster/scarecrow_captain, monster/scarecrow_imp |
| `frames/pumpkin_dude_run_anim_f1.png` | monster/scarecrow_captain, monster/scarecrow_imp |
| `frames/pumpkin_dude_run_anim_f2.png` | monster/scarecrow_captain, monster/scarecrow_imp |
| `frames/weapon_arrow.png` | class/hawkeye |
| `frames/weapon_bow.png` | class/artificer, class/ranger |
| `frames/weapon_bow_2.png` | class/hawkeye, class/trapper |
| `frames/weapon_green_magic_staff.png` | class/cleric, class/elementalist |
| `frames/weapon_knife.png` | class/shadowstep |
| `frames/weapon_lavish_sword.png` | class/oathshield |
| `frames/weapon_red_magic_staff.png` | class/arcanist, class/chronomancer |
| `frames/weapon_regular_sword.png` | class/blade_guard, class/recruit |
| `frames/weapon_spear.png` | monster/scarecrow_captain |
| `frames/weapon_waraxe.png` | class/blood_berserker |
| `frames/wizzard_f_hit_anim_f0.png` | class/cleric |
| `frames/wizzard_f_idle_anim_f0.png` | class/cleric |
| `frames/wizzard_f_idle_anim_f1.png` | class/cleric |
| `frames/wizzard_f_idle_anim_f2.png` | class/cleric |
| `frames/wizzard_f_idle_anim_f3.png` | class/cleric |
| `frames/wizzard_f_run_anim_f1.png` | class/cleric |
| `frames/wizzard_f_run_anim_f2.png` | class/cleric |
| `frames/wizzard_m_hit_anim_f0.png` | class/arcanist, class/chronomancer, class/elementalist |
| `frames/wizzard_m_idle_anim_f0.png` | class/arcanist, class/chronomancer, class/elementalist |
| `frames/wizzard_m_idle_anim_f1.png` | class/arcanist, class/chronomancer, class/elementalist |
| `frames/wizzard_m_idle_anim_f2.png` | class/arcanist, class/chronomancer, class/elementalist |
| `frames/wizzard_m_idle_anim_f3.png` | class/arcanist, class/chronomancer, class/elementalist |
| `frames/wizzard_m_run_anim_f1.png` | class/arcanist, class/chronomancer, class/elementalist |
| `frames/wizzard_m_run_anim_f2.png` | class/arcanist, class/chronomancer, class/elementalist |

## Dungeon Crawl Stone Soup 32x32 tiles

- Folder: `dcss/`
- Authors: the Dungeon Crawl Stone Soup tile artists (rltiles and the Crawl team; the full artist list is in the pack's README, e.g. Eino Keskitalo, David Lawrence Ramsey, Enne Walker, Denzi and others)
- Source: https://opengameart.org/content/dungeon-crawl-32x32-tiles (download `Dungeon Crawl Stone Soup Full_0.zip`); also https://github.com/crawl/tiles
- Licence: CC0 1.0 Universal
- Evidence: the OpenGameArt page (fetched 2026-12-28) has the licence field "License(s): CC0"; the bundled README says the artists "have signed off their copyrights on the tiles enclosed in here, returning them back to a state similar to public domain (CC Zero, see LICENSE.TXT). They are free to use for any purpose"; the bundled `LICENSE.txt` (CC0 1.0 text) is copied here as `dcss/LICENSE.txt`.
- Files keep their path inside the pack, minus the top folder "Dungeon Crawl Stone Soup Full/". They were re-saved as non-interlaced 32-bit PNG (same pixels) because the build's decoder reads no interlaced files. Added 2026-12-28 (M16 art pass): single 32x32 creature tiles, animated in code (`still` in tools/art-map.json) and palette-remapped per map. 2026-12-29 (M19 art pass, region 3): 14 more files from the same pack (the full zip extracted earlier from the page above; the saved OpenGameArt page still reads "License(s): CC0"), recoloured to desert palettes; three item tiles are legendary icons (`unshadow` drops their cast shadow). 2026-12-30 (M21 art pass, region 4): 16 more files from the same extracted pack (the OpenGameArt page refused an automated fetch that day with HTTP 403; the copy of the page saved from it still reads "License(s): CC0", and the bundled LICENSE.txt is the CC0 text), recoloured to sea / fog palettes; `dungeon/statues/statue_cat.png` is a stone lion on its plinth, and three item tiles are legendary icons. 2026-12-30 (M22 art pass, region 5): 17 more files from the same extracted pack, recoloured to library palettes (parchment, ink, tea, cinnabar, walnut); `item/food/honeycomb_new.png` is a round patterned mooncake and `item/scroll/blank_paper.png` a drifting paper ghost, and three item tiles are legendary icons (`item/ring/ring_twisted.png`, `item/weapon/ranged/longbow_3.png`, `item/book/white_new.png`). 2026-12-31 (M25 art pass, region 6): 19 more files from the same extracted pack, recoloured to snow, glacier-ice and frozen-bone palettes; `player/felids/cat_8.png` is a crouching striped cat (the frostfang lynx), `item/misc/misc_lantern.png` a skull bell hung with bone tubes (the bone windchime); `item/food/bone.png` and `monster/undead/curse_skull.png` are cut out (no shadow) as ground props of the ossuary map, and three item tiles are legendary icons (`item/amulet/crystal_white.png`, `item/weapon/greatsword_1_new.png`, `item/weapon/ranged/longbow.png`).

| File | Used for (manifest keys) |
| --- | --- |
| `dungeon/statues/statue_cat.png` | monster/tide_stone_lion |
| `item/amulet/crystal_white.png` | icon/legendary_icespring_pendant |
| `item/armor/back/cloak_2.png` | icon/legendary_harbor_fog_mantle |
| `item/armor/back/cloak_4.png` | icon/legendary_mirage_veil |
| `item/book/book_of_the_dead_new.png` | monster/nameless_codex (grown with Scale2x and fit to 48×40, 42 px tall with the outline, a red eye stamped in code; M22) |
| `item/book/white_new.png` | icon/legendary_unwritten_tome |
| `item/food/bone.png` | bg/bg_frostfang_2, bg/bg_frostfang_ossuary (cut out of the tile without its shadow as a bone-pile prop, recoloured to frozen bone; M25) |
| `item/food/honeycomb_new.png` | monster/mooncake_paperweight |
| `item/misc/magic_lamp.png` | monster/copper_kettle_lurker |
| `item/misc/misc_bottle.png` | monster/spice_jar_sprite |
| `item/misc/misc_lantern.png` | monster/bone_windchime |
| `item/potion/pink.png` | monster/coral_teacup_sprite |
| `item/ring/ring_twisted.png` | icon/legendary_annotated_ring |
| `item/scroll/blank_paper.png` | monster/rice_paper_ghost |
| `item/staff/staff_7.png` | icon/legendary_mirage_pearl_staff |
| `item/weapon/greatsword_1_new.png` | icon/legendary_giantbone_greatsword |
| `item/weapon/long_sword_2.png` | icon/legendary_lure_lantern_blade |
| `item/weapon/ranged/longbow.png` | icon/legendary_frostking_hornbow |
| `item/weapon/ranged/longbow_2.png` | icon/legendary_saha_whalesong |
| `item/weapon/ranged/longbow_3.png` | icon/legendary_bookmark_longbow |
| `item/weapon/scimitar_2.png` | icon/legendary_wormmother_maw |
| `monster/abyss/apocalypse_crab.png` | monster/glacier_crab |
| `monster/amorphous/acid_blob.png` | monster/clay_jar_slime |
| `monster/amorphous/azure_jelly_new.png` | monster/inkdrop_tadpole |
| `monster/amorphous/jelly.png` | monster/shaved_ice_sprite |
| `monster/animals/alligator_snapping_turtle_shell.png` | monster/fogbreath_clam |
| `monster/animals/bat.png` | monster/icicle_bat |
| `monster/animals/big_fish.png` | monster/abyssal_angler (grown with Scale2x and fit to 52×43: 45 px tall with the outline like the sand whale, the lure and teeth stamped in code; M21) |
| `monster/animals/boring_beetle.png` | monster/bark_beetle |
| `monster/animals/boulder_beetle.png` | monster/rusty_millstone |
| `monster/animals/fire_crab.png` | monster/datepalm_crab |
| `monster/animals/ghost_moth_new.png` | monster/windmill_moth |
| `monster/animals/giant_bat.png` | monster/canvas_ray |
| `monster/animals/giant_beetle.png` | monster/wheat_beetle |
| `monster/animals/giant_firefly.png` | monster/glow_moth |
| `monster/animals/giant_frog.png` | monster/bog_frog |
| `monster/animals/giant_goldfish.png` | monster/netfloat_puffer |
| `monster/animals/giant_mite.png` | monster/hourglass_beetle |
| `monster/animals/giant_toad.png` | monster/foghorn_toad |
| `monster/animals/hound.png` | monster/brushtail_fox |
| `monster/animals/ice_beast.png` | monster/yeti_cub |
| `monster/animals/iguana.png` | monster/sunbask_lizard |
| `monster/animals/jackal_new.png` | monster/fennec_bandit |
| `monster/animals/jellyfish.png` | monster/paper_lantern_jelly |
| `monster/animals/lava_fish.png` | monster/chestnut_urchin |
| `monster/animals/moth_of_wrath_new.png` | monster/mirage_moth |
| `monster/animals/quokka_new.png` | monster/dandelion_hare, monster/pinecone_squirrel |
| `monster/animals/quokka_old.png` | monster/snowball_marmot |
| `monster/animals/rat.png` | monster/field_mouse_thief |
| `monster/animals/rock_worm.png` | monster/sandpit_wormmother |
| `monster/animals/snapping_turtle_shell.png` | monster/castanet_clam |
| `monster/animals/spiny_frog.png` | monster/quill_hedgehog |
| `monster/animals/warg.png` | monster/skoll_sunchaser |
| `monster/animals/wolf.png` | monster/rift_wolf_pup |
| `monster/animals/worm_new.png` | monster/scroll_silkworm |
| `monster/aquatic/electric_eel.png` | monster/kelp_noodle_eel |
| `monster/aquatic/kraken_head_new.png` | monster/inkstone_squid (was monster/abyssal_angler until M21) |
| `monster/aquatic/shark_new.png` | monster/sand_whale_saha (grown with Scale2x and fit to 48×43, about 45×43 px with the outline: the largest MVP, other MVPs are 32 px; M19) |
| `monster/brown_ooze.png` | monster/tea_stain_slime |
| `monster/cyclops_new.png` | monster/one_eyed_boar_captain |
| `monster/death_knight.png` | monster/ossuary_warden |
| `monster/deep_dwarf_artificer.png` | monster/abacus_clerk |
| `monster/deep_elf_sorcerer.png` | monster/icespring_shaman |
| `monster/demons/beast.png` | monster/nian_beast |
| `monster/demons/imp.png` | monster/powder_keg_imp |
| `monster/demons/rakshasa.png` | monster/tiger_granny |
| `monster/dragons/shadow_dragon.png` | monster/nidr_shadow |
| `monster/dryad.png` | monster/mossling |
| `monster/frost_giant_new.png` | monster/hrimthurs_king (grown with Scale2x and fit to 52×43: 45 px tall with the outline like the sand whale and the angler, recoloured to glacier blues with a gold crown stamped in code; M25) |
| `monster/fungi_plants/bush_3.png` | monster/tumble_cactus |
| `monster/fungi_plants/deathcap.png` | monster/mushroom_elder |
| `monster/fungi_plants/giant_spore.png` | monster/spore_puff |
| `monster/fungi_plants/thorn_hunter.png` | monster/vine_snapper |
| `monster/fungi_plants/treant.png` | monster/ancient_mossking |
| `monster/fungi_plants/wandering_mushroom_new.png` | monster/toxic_parasol |
| `monster/fungi_plants/wandering_mushroom_old.png` | monster/hoarfrost_shroom |
| `monster/giant_amoeba_new.png` | monster/frost_tangyuan |
| `monster/merfolk_aquamancer_new.png` | monster/coral_shrine_keeper |
| `monster/merfolk_fighter.png` | monster/ropeknot_bosun |
| `monster/moth_of_suppression.png` | monster/bookmark_moth |
| `monster/necromancer_new.png` | monster/incense_scribe |
| `monster/nonliving/clay_golem.png` | monster/seal_stamp_golem |
| `monster/nonliving/fire_elemental_new.png` | monster/candlewick_imp |
| `monster/nonliving/guardian_golem.png` | monster/rusted_anchor_walker |
| `monster/nonliving/iron_golem.png` | monster/windmill_keeper |
| `monster/nonliving/stone_golem.png` | monster/bookshelf_colossus |
| `monster/nonliving/wood_golem.png` | monster/hollow_warden |
| `monster/orc_warrior_new.png` | monster/boarman_grunt |
| `monster/phoenix.png` | monster/origami_crane |
| `monster/raven.png` | monster/hollow_owl |
| `monster/spriggan/spriggan.png` | monster/fern_sprite |
| `monster/troll.png` | monster/yeti_brute |
| `monster/undead/bog_body.png` | monster/barnacle_deckhand |
| `monster/undead/curse_skull.png` | bg/bg_frostfang_ossuary (cut out without its shadow as a giant skull half-buried in snow, recoloured to frozen bone; M25) |
| `monster/undead/drowned_soul.png` | monster/salted_fish_ghost |
| `monster/undead/skeletal_warrior_new.png` | monster/rimebone_thrall |
| `monster/undead/wight_king.png` | monster/drowned_helmsman |
| `monster/unique/asmodeus_small.png` | monster/ash_bishop |
| `monster/unique/ereshkigal.png` | monster/hel_queen (replaced `ereshkigal_small.png` 2026-12-28: the full-size tile reads clearly on a dark taskbar) |
| `monster/yaktaur_captain_new.png` | monster/camelbell_brigand |
| `player/felids/cat_8.png` | monster/frostfang_lynx |