# W14 — call centre screens (Relay family)

Source: `docs/design/Kasuwa Call Center — Relay family system.html`. **Never open it** (2.7 MB). It is unpacked at `C:\dev\ideas\kasuwa-design-src\call-center\`:

| Folder | Screen | Stream |
|---|---|---|
| 000_ef5dcab1 | Calls | W14-A |
| 001_93589e2d | Scripts | W14-A |
| 002_bae40837 | Script editor | W14-A |
| 003_de8d6a5e | Queues · caller journey | W14-A |
| 004_2850abea | Queues · list | W14-A |
| 005_2dde2ff3 | Wallboard | W14-B |
| 006_9be83e56 | QA review | W14-B |
| 007_be0943c8 | Leaderboard | W14-B |

These are Kasuwa's own call centre pages. The pages already exist: calls, settings/scripts, campaigns or queues, wallboards plus the TV route `/tv/[tenant]/...`, qa, and gamification or leaderboard.

**The dialler (`../Dialler`) is already built. Do not touch or rebuild it.** Use only the existing integration points.

The bar and the working method are the same as in W13 (`docs/streams/W13-relay-six-screens.md`):
- match the design exactly: layout, spacing, type, colour tokens, design-drawn icons and copy;
- render both with `scripts/screenshot.mjs --design <folder>` and `--app <route>`, and compare them in light and dark;
- wire everything to real data, with honest empty states where the data doesn't exist;
- i18n in en, fr and pcm; dark mode; phone width.
