# Client export (Windows)

## Prerequisites

- Godot 4.7.2 (`godot --version` → `4.7.2.stable.official...`).
- Official 4.7.2 export templates (from the `4.7.2-stable` GitHub release, verified
  against that release's `SHA512-SUMS.txt`) installed in
  `~/Library/Application Support/Godot/export_templates/4.7.2.stable/` (macOS).
  Only `version.txt` and `windows_*_x86_64*.exe` are needed.

## Build

```bash
pnpm export:windows        # GODOT_BIN overrides the godot binary
```

Regenerates `client/data` and placeholder art, then exports the `Windows Desktop`
preset (`client/export_presets.cfg`, x86_64, PCK embedded) to
`client/build/windows/RuneCaravan.exe` (gitignored). `tests/`, `tools/`,
`addons/gdUnit4/` and `reports/` are excluded. No code signing and no custom icon yet;
version metadata is written by Godot's built-in PE editor (no rcedit needed).

## Server address

`client/config/env.cfg` holds the endpoints per environment. Selection order:

1. Editor / dev runs: `[env] current` (`dev` → `http://127.0.0.1:3000/v1`).
2. Exported builds (feature tag `template`): `[env] exported` (`staging`).
3. `server.cfg` placed next to `RuneCaravan.exe` (read by exported builds only).
4. Command line `RuneCaravan.exe -- --env=<name>` picks the section (highest priority).

The `staging` section is a placeholder (`staging.invalid`) until the VPS host exists.
To point a build at staging without re-exporting, put this `server.cfg` next to the exe:

```ini
[server]
server_url="https://<staging-host>/v1"
ws_url="wss://<staging-host>/v1/ws"
ws_enabled=true
```

Or, once the host is known, edit `[staging]` in `env.cfg` and re-export.
`server.cfg` may instead contain `[env] current="prod"` to switch sections.

Use `https://` / `wss://` for any non-localhost host. The client does not enforce
this; it is an operational rule (tokens travel in the Authorization header).
