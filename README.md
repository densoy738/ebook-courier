# Ebook courier

The courier carries finished handoffs between the ebook teams so you don't have to. It watches
each team's outbox, checks that the handoff is complete and valid, copies it into the next
team's inbox, and writes a log for each book: one timeline of every step, file, time and
anything that was blocked.

It only moves files and keeps the log. **It never starts a team.** You still open each team in
Claude Code and run its next step (usually `/intake`). Automatic starts come later, through
`hooks.mjs`.

## Setup (once)

1. **Node.js.** Your Designer and Shopkeeper already run on Node, so it is installed. If a
   launcher says "Node.js was not found", install the LTS version from nodejs.org and try again.
2. **Folder.** This folder sits next to your team folders, in `Documents`:

   ```
   Documents\
     ebook-owlsources\owl-sources   Scout
     ebook-architect                Architect
     ebook-factory                  Writing Team
     ebook-designer                 Designer
     ebook-shopkeeper               Shopkeeper
     ebook-courier                  this folder
   ```

   If a team lives somewhere else, change its path in `courier.config.json`.
3. **Try it.** Double-click **Check only.cmd**. It shows every book and what the courier would
   do, and changes nothing.

## Make it run by itself

**Connected to the teams (set up).** Each team's Claude Code runs the courier the moment its
session finishes a reply. If that reply finished a handoff, the courier checks it and carries it
straight away, and the team's chat shows one line such as
`Courier: DELIVERED Architect → Writing Team ...`. Nothing to double-click.
This lives in each team repo's `.claude/settings.local.json`, your PC's own settings, which are
never committed. **Connect team hooks.cmd** sets it up (safe to run again) and **Disconnect team
hooks.cmd** removes it. Restart an open team session after either one.

**Optional safety net.** **Start with Windows.cmd** also runs the courier hidden in the
background from every sign-in, checking every 20 seconds, so work finished outside Claude Code
is carried too. **Stop starting with Windows.cmd** undoes it.

## Everyday use

| Double-click | What it does |
|---|---|
| **Connect team hooks.cmd** | Once: each team runs the courier when it finishes a reply. |
| **Disconnect team hooks.cmd** | Undoes that. |
| **Start with Windows.cmd** | Optional: the courier also runs in the background from every sign-in. |
| **Stop starting with Windows.cmd** | Undoes that and stops the background courier. |
| **Start courier.cmd** | Starts the courier in a small minimized window and opens the book log. It checks every 20 seconds and carries each handoff as soon as it is ready. |
| **Stop courier.cmd** | Stops a running courier, in a window or in the background (it starts again at your next sign-in if you used Start with Windows). |
| **Run courier once.cmd** | One pass: carries what is ready now, shows the result, and stops. Good for test runs. |
| **Check only.cmd** | Looks only. Copies nothing and writes no log. |
| **Open book log.cmd** | Opens the log page in your browser. |

The log page (`logs\index.html`) lists every book with each team's state: green is handed off
and valid, red is blocked, grey is still working. Click a book for its full timeline. Each book
also has `logs\<book>\book-log.md` (the same timeline as a table) and `events.jsonl` (the raw
record).

## What it carries

A book exists once the Scout issues its slug (`owl-sources\projects\<slug>\scout.json`). The
courier uses that slug for every team, so every team's folder is `projects\<slug>\`.

| From | When it counts as ready | To (inbox folder) | Files |
|---|---|---|---|
| Scout | `scout.json` stage `ready-for-architect` | Architect, Writing Team `inbox\scout\` | the whole book folder, never `inbox\` or `build\` |
| | | Designer `inbox\scout\` | demand-report.md, demand.json |
| | | Shopkeeper `inbox\scout\` | demand-report.md, demand.json, scout.json |
| Architect | `state.json` step `handed-off`, plan matches its fingerprint | Writing Team `inbox\architect\` | book-plan.md, coverage-matrix.md, positioning.md, plan-summary.json, author-notes.md, source-requests.md |
| | | Designer `inbox\architect\` | positioning.md, plan-summary.json |
| | | Shopkeeper `inbox\architect\` | positioning.md, plan-summary.json, book-plan.md |
| Writing Team | `outbox\handoff.json`, manuscript matches its fingerprint | Designer `inbox\writing-team\` | the 8 handoff files |
| | | Shopkeeper `inbox\writing-team\` | approved-claims.md, front-matter.md, handoff.json |
| Designer | `outbox\design-handoff.json`, both PDFs match their fingerprints | Shopkeeper `inbox\designer\` | book.pdf, sample.pdf, design-handoff.json, store-assets\ |
| Shopkeeper | `outbox\store-handoff.json` | Promoter (not built yet: logged only) | the whole outbox |

Notes going back upstream are carried whenever they have at least one entry:
source-requests.md (Architect to Scout `inbox\architect\`), evidence-gaps.md (Writing Team to
Scout `inbox\writing-team\`), plan-issues.md (Writing Team to Architect `inbox\writing-team\`),
text-issues.md (Designer to Writing Team `inbox\designer\`), and the Shopkeeper's
`notes\for-*.md` (to each team's `inbox\shopkeeper\`).

## What blocks a handoff

The courier checks the same rules the teams use (each repo's `docs\contracts\`). A blocked
handoff is not carried, the receiving inbox is left as it was, and the log says why.

- The slug in a handoff file differs from the book's slug.
- A placeholder such as `[TK]`, `[CTA: ...]` or `[CITE NEEDED]`. `[STORE-LINK]` is never allowed
  in a handoff file (it only appears on the sample's last page, inside the PDF).
- A required file is missing.
- A file no longer matches the fingerprint its team recorded at handoff (book-plan.md,
  manuscript.md, book.pdf, sample.pdf, listing.md): it changed after the team approved it.
- A placeholder image in the Designer's package (test packages only).
- A contract major version the receiving team doesn't read yet. A newer minor version is carried,
  with a warning in the log.

It also waits, and doesn't block, when:

- The receiving team hasn't set the book up yet. The log asks you to run `/new-book <slug>` there
  first; the courier never creates a team's project folder for it.
- Files are still being written. A handoff is carried only once its files stay the same for one
  full check (20 seconds when watching, 3 seconds for a single run).

## Nothing is lost

When a newer handoff arrives, the courier first copies what the inbox held into
`archive\<book>\<team>\<inbox folder>\<date and time>\`, then replaces it. Each delivery is
checked file by file after copying.

## Settings (`courier.config.json`)

| Setting | Meaning |
|---|---|
| `teams` | Each team's folder, relative to this one. `promoter` stays `null` until the Promoter is built. |
| `poll_seconds` | How often the watcher checks (default 20). |
| `extra_books` | Slugs to carry that have no Scout folder, for test books. |
| `skip_books` | Slugs to leave alone. |
| `autostart` | `false`. Reserved for automatic team starts (see `hooks.mjs`). |

## Later: automatic starts

`hooks.mjs` has one function, `onDelivered`, which the courier calls after every delivery with the
book, the teams, the inbox and the receiving team's next command. Today it does nothing. When
the test runs are done, that is the place to start the next team, and `"autostart": true` turns
it on.

## For developers

- Plain Node (18.17 or later), no packages to install.
- `node --test tests/courier.test.mjs` runs the tests on a SIMULATED sandbox of all five teams.
- `node courier.mjs check --book <slug>` looks at one book.
- The routes and checks live in `lib/teams.mjs`. When a team's contract changes
  (`CONTRACT-CHANGES.md`), update the routes there and the table above.
