# UI art credits (CC0)

The game loads these PNGs at runtime from `scripts/ui/ui_theme.gd`, recolours them in code
(warm wood / ember palette) and scales them by an integer factor (2x, Nearest) into 9-slice
`StyleBoxTexture` frames. Everything else in the UI theme (inset fields, bars, scrollbars,
check boxes, switches, slot rims, heading ornament) is drawn in code by the same file.

Licence: CC0 1.0 Universal, https://creativecommons.org/publicdomain/zero/1.0/ . Attribution is not
required by the licence; it is given here anyway. Added 2026-12-28 (CLAUDE.md rule 2: CC0 only).

## Ninja Adventure - Asset Pack

- Folder: `ninja-adventure/` (files keep their path inside the pack, minus the top folder)
- Author: Pixel-boy & AAA
- Source: https://pixel-boy.itch.io/ninja-adventure-asset-pack
- Licence: CC0 1.0 Universal
- Evidence: itch page (fetched 2026-12-24): "They are released under the Creative Commons Zero (CC0) license. You can use any and all of the assets found in this package in your own games, even commercial ones. Attribution is not required"; page metadata "Asset license: Creative Commons Zero v1.0 Universal"; bundled `LICENSE.txt` is the full CC0 1.0 text (copied as `ninja-adventure/LICENSE.txt`). Same download as the sprite sheets in `../art/CREDITS.md`.

| File (`Ui/Theme/Theme Wood/`) | Used for |
| --- | --- |
| `nine_path_panel_2.png` | window / tab page / dialog frame (ember rim, dark inside) |
| `nine_path_panel_disabled.png` | section frame (recoloured to dark wood) |
| `button_normal.png`, `button_hover.png`, `button_pressed.png`, `button_disabled.png` | buttons (normal and disabled recoloured to tan / dark wood) |
| `tab_selected.png`, `tab_unselected.png` | tabs (selected, unselected, hovered, disabled) |
