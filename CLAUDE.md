# Ebook courier

This repo is the courier between the five ebook teams (Scout, Architect, Writing Team, Designer,
Shopkeeper; the Promoter is not built yet). It moves files from each team's outbox to the next
team's inbox, checks them, and logs a timeline per book. README.md explains it for the owner.

## Rules

- **Files and logs only.** The courier never starts, messages or prompts a team. Automatic
  starts are a later step and go only through `hooks.mjs` (`onDelivered`) behind
  `"autostart": true`. Don't add them unless the owner asks.
- **The only writes outside this folder** are into `projects/<slug>/inbox/<from-team>/` of a team
  that already set the book up, plus `install-team-hooks.mjs`, which only edits each team repo's
  `.claude/settings.local.json` (the Stop hook) and `.git/info/exclude`. Never write to a team's `work/`, `outbox/`, `state.json`,
  `notes/` or anything else, and never create a team's project folder.
- **Never lose an inbox.** Every replacement archives the previous content in `archive/` first.
- **One slug per book.** The Scout issues it. A handoff file whose slug differs blocks.
- **Placeholders block** (`VERSIONS.md` "Placeholders" in every team repo). `[STORE-LINK]` never
  travels in a handoff file.
- **The teams' contracts are the source of truth**: each repo's `docs/contracts/` (input.md,
  output.md, VERSIONS.md) and the Scout's `docs/SCOUT.md`. When one changes, update the routes
  and checks in `lib/teams.mjs`, the README table, and the tests, in the same change.
- Plain Node, no dependencies. Windows paths must work (`path.join`, no shell commands).
- Run `node --test tests/courier.test.mjs` before every commit. Tests use SIMULATED sandboxes
  only, never the real team folders.
