# Art credits (CC0 source sheets)

Every file in this folder is a CC0 1.0 Universal (public domain) source sheet, read only by
`pnpm gen-art` (tools/gen-placeholder-art.ts + tools/art-compose.ts) through the mapping in
`tools/art-map.json`. The game never loads these files directly (this folder has a `.gdignore`):
the build cuts, recolours and repacks them into `client/art/generated/` under our own sprite ids.
Monster and class names, ids and game data are original to this project; only pixels are reused.

Licence: CC0 1.0 Universal, https://creativecommons.org/publicdomain/zero/1.0/ . Attribution is not
required by the licence; it is given here anyway. Added 2026-12-24 (CLAUDE.md rule 2: CC0 only).

IP notes (CLAUDE.md rule 2): the rice-cake (mochi) family is recoloured to off-white / food colours
with toppings (strawberry, matcha dust, sesame, gold leaf, kinako) and a flat dome shape, never a pink
jelly; the mushroom family has recoloured caps without white dots on red.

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
| `Actor/Animal/Frog/SpriteSheet.png` | monster/bog_frog |
| `Actor/Animal/WildBoar/SpriteSheet.png` | monster/boarman_grunt |
| `Actor/Boss/DemonCyclop/Idle.png` | monster/nian_beast |
| `Actor/Boss/GiantBlueSamurai/Idle.png` | monster/hrimthurs_king |
| `Actor/Boss/GiantFrog/Idle40x40.png` | monster/ancient_mossking |
| `Actor/Boss/GiantSlime/Idle.png` | monster/great_mochi |
| `Actor/Boss/TenguBlue/Idle.png` | monster/hollow_warden |
| `Actor/Character/ShamanLion/SeparateAnim/Attack.png` | monster/tiger_granny |
| `Actor/Character/ShamanLion/SeparateAnim/Idle.png` | monster/tiger_granny |
| `Actor/Character/ShamanLion/SeparateAnim/Walk.png` | monster/tiger_granny |
| `Actor/Character/SorcererBlack/SeparateAnim/Attack.png` | monster/ash_bishop |
| `Actor/Character/SorcererBlack/SeparateAnim/Idle.png` | monster/ash_bishop |
| `Actor/Character/SorcererBlack/SeparateAnim/Walk.png` | monster/ash_bishop |
| `Actor/Monster/Bamboo/SpriteSheet.png` | monster/mossling |
| `Actor/Monster/Beast/Beast.png` | monster/skoll_sunchaser |
| `Actor/Monster/Butterfly/SpriteSheet.png` | monster/glow_moth |
| `Actor/Monster/ButterflyBlue/SpriteSheet.png` | monster/windmill_moth |
| `Actor/Monster/Cyclope/SpriteSheet.png` | monster/one_eyed_boar_captain |
| `Actor/Monster/Dragon/SpriteSheet.png` | monster/nidr_shadow |
| `Actor/Monster/Fish/SpriteSheet.png` | monster/sand_whale_saha |
| `Actor/Monster/FishRed/SpriteSheet.png` | monster/abyssal_angler |
| `Actor/Monster/HeartGreen/SpriteSheet.png` | monster/vine_snapper |
| `Actor/Monster/LanternRed/SpriteSheet.png` | monster/clay_jar_slime |
| `Actor/Monster/Mollusc/Mollusc.png` | monster/bark_beetle |
| `Actor/Monster/Mollusc2/Mollusc2.png` | monster/wheat_beetle |
| `Actor/Monster/Mouse/SpriteSheet.png` | monster/field_mouse_thief |
| `Actor/Monster/Mushroom/mushroom.png` | monster/mushroom_elder, monster/spore_puff |
| `Actor/Monster/Mushroom2/mushroom2.png` | monster/toxic_parasol |
| `Actor/Monster/Owl/Owl.png` | monster/hollow_owl |
| `Actor/Monster/Racoon/SpriteSheet.png` | monster/pinecone_squirrel, monster/windmill_keeper |
| `Actor/Monster/Slime/Slime.png` | monster/gilded_mochi, monster/mini_mochi, monster/mochi_matcha, monster/mochi_sesame, monster/mochi_strawberry |
| `Actor/Monster/Spirit/SpriteSheet.png` | monster/fern_sprite, monster/hel_queen |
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
| `tilemap_packed.png` | bg/bg_mossgrove_1, bg/bg_mossgrove_2, bg/bg_mossgrove_hollow, bg/bg_wheatfield_1, bg/bg_wheatfield_2, bg/bg_wheatfield_3, icon/item_bow |

## Tiny Farm

- Folder: `kenney-tiny-farm/`
- Author: Kenney (www.kenney.nl)
- Source: https://kenney.nl/assets/tiny-farm
- Licence: CC0 1.0 Universal
- Evidence: asset page (fetched 2026-12-24) links "CC0 License" -> https://creativecommons.org/publicdomain/zero/1.0/ ; bundled `License.txt` (copied here): "License: (Creative Commons Zero, CC0)" / "This content is free to use in personal, educational and commercial projects. Support us by crediting Kenney or www.kenney.nl (this is not mandatory)"
- From `Tilemap/` of the pack.

| File | Used for (manifest keys) |
| --- | --- |
| `tilemap_packed.png` | bg/bg_mossgrove_2, bg/bg_wheatfield_1, bg/bg_wheatfield_2, bg/bg_wheatfield_3 |

## Tiny Dungeon

- Folder: `kenney-tiny-dungeon/`
- Author: Kenney (www.kenney.nl)
- Source: https://kenney.nl/assets/tiny-dungeon
- Licence: CC0 1.0 Universal
- Evidence: asset page (fetched 2026-12-24) links "CC0 License" -> https://creativecommons.org/publicdomain/zero/1.0/ ; bundled `License.txt` (copied here): "License: (Creative Commons Zero, CC0)" / "This content is free to use in personal, educational and commercial projects. Support us by crediting Kenney or www.kenney.nl (this is not mandatory)"
- From `Tilemap/` of the pack.

| File | Used for (manifest keys) |
| --- | --- |
| `tilemap_packed.png` | bg/bg_wheatfield_cellar |

## 0x72 DungeonTileset II (v1.7)

- Folder: `0x72-dungeon/`
- Author: 0x72 (the page credits GrafxKid for the recolour: "with some major changes and recolored (GrafxKid)")
- Source: https://0x72.itch.io/dungeontileset-ii (download `0x72_DungeonTilesetII_v1.7.zip`)
- Licence: CC0 1.0 Universal
- Evidence: the pack's own itch.io page (fetched 2026-12-24): sidebar "Asset license: Creative Commons Zero v1.0 Universal"; description "You can use this tileset for whatever you like (CC-0). Credit is not necessary". The zip ships no licence file, so `0x72-dungeon/License.txt` records this evidence and links the CC0 text.
- Only single frames from `frames/` of the pack are copied (side-view heroes, weapons, the pumpkin-head figure); names keep the pack's file names. Added 2026-12-24 (M15 art pass).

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
| `frames/elf_m_hit_anim_f0.png` | class/ranger |
| `frames/elf_m_idle_anim_f0.png` | class/ranger |
| `frames/elf_m_idle_anim_f1.png` | class/ranger |
| `frames/elf_m_idle_anim_f2.png` | class/ranger |
| `frames/elf_m_idle_anim_f3.png` | class/ranger |
| `frames/elf_m_run_anim_f1.png` | class/ranger |
| `frames/elf_m_run_anim_f2.png` | class/ranger |
| `frames/knight_m_hit_anim_f0.png` | class/blade_guard |
| `frames/knight_m_idle_anim_f0.png` | class/blade_guard |
| `frames/knight_m_idle_anim_f1.png` | class/blade_guard |
| `frames/knight_m_idle_anim_f2.png` | class/blade_guard |
| `frames/knight_m_idle_anim_f3.png` | class/blade_guard |
| `frames/knight_m_run_anim_f1.png` | class/blade_guard |
| `frames/knight_m_run_anim_f2.png` | class/blade_guard |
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
| `frames/weapon_bow.png` | class/ranger |
| `frames/weapon_green_magic_staff.png` | class/cleric |
| `frames/weapon_hammer.png` | class/artificer |
| `frames/weapon_knife.png` | class/shadowstep |
| `frames/weapon_red_magic_staff.png` | class/arcanist |
| `frames/weapon_regular_sword.png` | class/blade_guard, class/recruit |
| `frames/weapon_spear.png` | monster/scarecrow_captain |
| `frames/wizzard_f_hit_anim_f0.png` | class/cleric |
| `frames/wizzard_f_idle_anim_f0.png` | class/cleric |
| `frames/wizzard_f_idle_anim_f1.png` | class/cleric |
| `frames/wizzard_f_idle_anim_f2.png` | class/cleric |
| `frames/wizzard_f_idle_anim_f3.png` | class/cleric |
| `frames/wizzard_f_run_anim_f1.png` | class/cleric |
| `frames/wizzard_f_run_anim_f2.png` | class/cleric |
| `frames/wizzard_m_hit_anim_f0.png` | class/arcanist |
| `frames/wizzard_m_idle_anim_f0.png` | class/arcanist |
| `frames/wizzard_m_idle_anim_f1.png` | class/arcanist |
| `frames/wizzard_m_idle_anim_f2.png` | class/arcanist |
| `frames/wizzard_m_idle_anim_f3.png` | class/arcanist |
| `frames/wizzard_m_run_anim_f1.png` | class/arcanist |
| `frames/wizzard_m_run_anim_f2.png` | class/arcanist |
