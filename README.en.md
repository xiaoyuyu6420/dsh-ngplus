# NG+ (二周目)

English | [中文](README.md)

A time-machine plugin for DeepSeek Harness (DSH). The name is from New Game+ in games: rewinding does not rewrite this run, it starts a new one — the original session stays intact in the archive and you can go back to the old save any time.

This source version is 0.9.2. It adds per-branch readings to the compare view; 0.6.1 hardened archive verification and path handling, fixed rollback/branch graph overlays and branch adoption order, and yields to active Rewind only within the current profile. Git auto-commit is off by default.

0.9.2 adds docs/FEATURES.md, a Chinese feature quick reference grouped by UI entry point.

0.9.1 favorites plain-text import also strips blockquote prefixes `> ` (nestable) and task-list checkboxes `[ ]`/`[x]`.

0.9.0 adds a two-step confirmed "Clear usage stats" action for prompt phrases; usage badges disappear and Recent/Most used sorting falls back to the original order.

0.8.9 shows per-phrase usage count ("Used N×") on each prompt phrase row that has been used at least once.

0.8.8 strips Markdown list bullets (`- `, `* `, `+ `, `• `, `1. ` …) on plain-text favorites import; prefixes without whitespace and JSON imports are untouched.

0.8.7 fixes archive search showing two Clear search buttons when nothing matches (now only the empty-state one).

0.8.6 adds per-turn metadata (duration, input/output tokens, changed files; missing parts omitted) before each post-fork turn in the compare report.

0.8.5 adds a copy button to each favorite (copies the message body only; menu stays open and favorites are unchanged).

0.8.4 adds a search box to the archive list (title/id filter) with a "Showing M of N archives" count, a no-match empty state and a clear button.

0.8.3 adds a copy button to each prompt phrase (copies the body only; menu stays open and usage is not counted).

0.8.2 lets you save a favorite as a prompt phrase in one click (dedupe and 50-item limit enforced).

0.8.1 tracks prompt usage and adds Default / Recent / Most used sorting for saved prompts.

0.8.0 adds keyboard navigation to the Quick menu: Arrow keys cycle actionable buttons, Home/End jump, Esc closes (blur first inside inputs), with a visible focus highlight.

0.7.8 adds search, count and JSON export to input history.

0.7.7 fixes colliding short session IDs: labels strip the `session-`/`demo-` prefix before taking 8 chars.

0.7.6 lets you export/import custom quick actions as JSON or `name = text` lines, with dedupe, clamping, counts, and an N / 20 hint.

0.7.5 lets you export a compare report as Markdown (copy or download .md) once blind mode is revealed.

0.7.4 lets you export and import favorites as JSON (or plain text lines), with dedupe, length clamping, counts, and a capacity hint.

0.7.3 adds tags and search for saved prompts: up to 6 tags per prompt, search by title/text/tags, chip filtering, and tag-aware JSON import/export.

0.7.2 adds compare-view loading phases: explicit failure notes with retry, one-sided failures keep the other side's readings and mark the failed side, empty branches say so, retries preserve picks and blind/revealed state.

0.7.1 adds "Export session as Markdown" to the Quick menu: downloads the whole session (full prompts and replies, not clamped to 4,000 chars) as a .md file.

0.7.0 adds a "Verify all" action to the archive panel and shows failure reason codes with file paths (up to three) for single and bulk verification.

0.6.4 adds favorites search and phrase import/export to the Quick menu, plus a host `archiveVerify` API that checks archive manifests and per-file sha256.

0.6.3 fixes the compare summary when only some turns report token usage: it now says "N turns (M without token usage)" instead of presenting the reported subtotal as the branch total, and records a real-UI walkthrough.

0.6.2 adds per-branch readings to the compare view: turns, tokens (or "not reported"), duration and changed-file counts for each branch and each compared turn. No cost is shown, and blind mode still hides identities.

0.6.0 ships **conversation rewind + file restore + a Quick menu** (engine from [dsh-rewind](https://github.com/xiaoyuyu6420/dsh-rewind) 0.3.9), **Archive** — local backups of sessions, settings and skills that you can verify, drill, and restore session by session — and the 0.3.0 additions: ZIP export/import for moving machines, a branch map and graph panel with archive governance, a diff preview before restoring files, per-turn readings, scheduled backups of NG+ own data, and an offline rescue script. Scope and roadmap live in [docs/PLAN.md](docs/PLAN.md).

0.6.0 adds `scripts/doctor.mjs`, an offline health check: without starting DSH, it verifies that checkpoints' blobs exist and match their content hash, archive files are intact, and config/lineage parse. `--fix` only removes temp files and orphan blobs older than one hour when checkpoint references are complete; damaged checkpoints block orphan cleanup. Everything else is reported, not modified.

0.5.0 upgrades the Quick menu: saved prompts support `title | text` editing (legacy prompts migrate automatically, list shows title and preview); starring a turn also saves that turn's answer text into "Favorites across sessions", visible from any session and one click inserts it into the composer; and custom quick actions (`name = text to send`, one per line) appear in the root menu and send on click.

0.4.0 adds branch compare & pick: open the "NG+ graph" panel in the session header, click "Compare two branches", tick two related branches and read their per-turn prompts and replies side by side from the divergence turn on. Blind mode hides which branch is which until you reveal it; then "Adopt as main branch" switches to one and archives the other (no merging, no deleting). Conversation text only — files and pages are not compared.

0.3.1 is a stability patch: relative paths in checkpoints and archives are normalised to `/` (legacy Windows backslash checkpoints are normalised on read and still restore into subdirectories); unreferenced blobs older than one hour are garbage-collected at startup; archive create/delete are serialised so concurrent backups cannot prune each other's retention; single-session restore stages files in a temp directory and swaps it in atomically; DSH 0.4.1-alpha.1 is contract-tested and declared in `engines.dsh`.

New in 0.3.0: ZIP export/import (preview before writing, existing files are skipped); `lineage.json` branch map plus a "NG+ graph" panel in the session header; diff preview before a rewind; archive governance (search/archive away/unarchive, delete into a recycle bin, restore, purge); "Turn readings" inside the graph panel (per-turn input/output tokens, duration, changed files — no cost display, and "token usage not reported" when the model/host does not report any); scheduled backups (NG+ own data only, off by default, configurable interval, one catch-up run after missed cycles, backoff on failure); and `scripts/rescue.mjs`, a single-file offline rescue tool that lists, verifies and restores one session without starting DSH (`node scripts/rescue.mjs list | verify <id> | restore <id> --session <workspace>/<session id> [--out <dir>]`).

Every assistant answer gets a "Roll back here" action in its official action row. It forks a new session before that question, archives the original, optionally restores the workspace files changed after that turn (per-turn content-addressed checkpoints, honours `.gitignore`, no git needed), and puts the original question back in the composer. The confirm bar shows "will restore N files, delete M" before anything is written. Next to the composer there is a "Quick ▾" menu: saved prompts, input history, one-click continue, starred messages, copy turn as Markdown, rest reminder.

![Rollback confirmation](assets/screenshots/rollback-confirm.png)

**Do not install alongside dsh-rewind**: the buttons and Quick menu would appear twice. Pick one; NG+ is its superset direction. Storage is separate (`~/.dsh/storages/dsh-ngplus/`), so uninstalling either leaves the other alone.

If both do end up installed, NG+ backs off on its own: it checks the running profile's plugin inventory first and, when `dsh-rewind` is enabled there (older hosts use a conservative fallback), stops recording checkpoints, skips git auto-commit, renders neither the action row nor the Quick menu, and shows a "pick one" notice in its settings panel. To switch over, disable or uninstall dsh-rewind in the plugin manager and restart.

## Archive (new in 0.2.0)

Settings → Plugins → NG+ has an Archive panel:

- **Back up now**: copies sessions (`$DSH_HOME/sessions/**`), settings (legacy `settings.yaml` / `settings.json`, plus the live profile config `profiles/<name>/cordis.patch.yml` and `profiles/<name>/package.json`) and skills (`$DSH_HOME/skills/**`) into `~/.dsh/storages/dsh-ngplus/archives/<id>/` with a SHA-256 for every file. `session.lock`, symlinks, credential files (`.credentials*`), `node_modules` and config backup copies are skipped (filename filtering does not guarantee removal of secrets embedded in arbitrary text).
- **Verify**: checks every file size and hash and reports "N missing / M mismatched". Invalid manifests are flagged, block restore/drill, and are excluded from automatic retention.
- **Drill**: extracts the whole archive into a temp directory, re-checks every file, then cleans up — proof that it can actually be restored.
- **Sessions**: lists the sessions inside the archive; "Restore" puts one session back under `$DSH_HOME/sessions/`. Refuses if the target already exists; archive files are size- and hash-checked before staged restoration.
- **Delete**: removes the whole archive after a second confirmation.
- **Module switch**: turn it off and no new archives are written (`archiveCreate` / `archiveDrill` / `archiveRestoreSession` refuse); existing archives stay viewable, verifiable and deletable. The switch and limits live in `config.json` (`archive`, `maxArchives` default 20, `maxCheckpointSessions` default 200, `maxCheckpointBytes` default 512 MiB).

An archive is a plain directory plus `manifest.json` — no tar/zip, zero dependencies, and damage stays visible. `package.json` declares `storages/dsh-ngplus` through the `dsh.dataDirs` protocol (v2) so compatible tools such as dsh-backup can discover it.

0.3.0 adds to the Archive panel:

- **Export / import ZIP**: packs NG+ storage (checkpoints, archives, branch map, config) into a ZIP for another machine; import previews first and skips existing files. Entries outside the manifest, tampered entries and truncated archives are rejected as a whole without writing anything.
- **Archive governance**: lists sessions archived by rewinds, searchable, can unarchive and open; delete goes into the NG+ recycle bin first (30 days by default, `recycleDays` / `recycleAutoPurge` configurable) where entries can be restored or purged.
- **Scheduled backup**: backs up NG+ own data only (checkpoints, archives, branch map, config) and never touches DSH sessions or settings. Off by default; when on it runs every 24 hours by default with a configurable interval. The anchor is `schedule.json`; any number of missed cycles results in a single catch-up run; failures back off from 5 minutes (doubling) without flooding logs.
- **Offline rescue**: `scripts/rescue.mjs` needs no DSH process; step-by-step drill in [docs/RESCUE.md](docs/RESCUE.md).

For whole-machine migration that includes DSH sessions, settings and skills, [dsh-backup](https://github.com/xiaoyuyu6420/dsh-backup) is still the more complete tool. Encryption and whole-store rollback are not done.

Relationship to the older plugins: [dsh-rewind](https://github.com/xiaoyuyu6420/dsh-rewind) and [dsh-backup](https://github.com/xiaoyuyu6420/dsh-backup) stay independent and are not replaced or overwritten. NG+ archive is scoped to NG+ own data plus optional DSH sessions/settings/skills snapshots; keep dsh-backup for full-machine migration.

Targets DSH 0.3.x, 0.4.0-rc.x and 0.4.1-alpha.1. All gates were re-run for 0.6.0 on DSH 0.3.0-rc.5, 0.4.0-rc.2 and 0.4.1-alpha.1, see Verification below. Contract re-audits after each host upgrade are in [docs/](docs/): [0.2.1-rc.2 → rc.5](docs/compat-rc5.md), [0.2.1-rc.5 → 0.2.2-rc.5](docs/compat-022.md), [0.2.2-rc.5 → 0.3.0-rc.2](docs/compat-030.md), [0.3.0-rc.5 → 0.4.0-rc.2](docs/compat-040.md), [0.4.0-rc.2 → 0.4.1-alpha.1](docs/compat-041.md).

## Screenshots

| Preview before rolling back | Edit the question and resend |
|---|---|
| ![](assets/screenshots/rollback-confirm.png) | ![](assets/screenshots/edit-box.png) |
| After rollback: the new session keeps the history and the question is back in the composer | The "Quick ▾" menu next to the composer |
| ![](assets/screenshots/after-rollback.png) | ![](assets/screenshots/quick-menu.png) |
| The button row under each answer | |
| ![](assets/screenshots/turn-actions.png) | |

## Features

Since 0.3.5 the button row is part of the official assistant action row (host slot `conversation.chat.assistant-actions`, same row as 👍👎, usage and time, placed last).

### Buttons under each answer

| Button | What it does |
|---|---|
| ↶ Roll back here | Forks a new session from before this question and moves the original session to the archive. A confirm bar shows "will restore N files, delete M" first; "also restore workspace files" is checked by default and can be unchecked |
| ✎ Edit & resend | Only on the last one. Opens an edit box for the question, then you choose "roll back to before this question" or "send without rolling back" |
| 🔁 Regenerate | Forks from before this question and asks it again, without touching files |
| 📋 Copy Markdown | Copies this turn's question and answer as Markdown |
| ⭐ Star | Stars or unstars a message; jump back to it later from the list next to the composer |

### The "Quick ▾" menu next to the composer

- Saved prompts: phrases stored locally, click to fill the composer, editable
- Continue: sends "continue"
- Input history: pick from the menu; native arrow keys are left to the host
- Starred turns: lists starred messages, click to jump to that turn
- Rest reminder: nudges you after a long stretch, can be turned on or off in the menu

### Host side

- On every `turn/end`, stores a checkpoint of the workspace files (content-addressed snapshot; skips `.git`, `node_modules` and the like; honours `.gitignore`)
- Optionally runs `git commit` before every `turn/start` (off by default; explicitly opt in)
- Exposes a restore API that returns the workspace to a given turn by event sequence

## Install

Choose a published release and download its matching prebuilt `.tgz` from [GitHub Releases](https://github.com/xiaoyuyu6420/dsh-ngplus/releases/latest). The 0.9.2 examples below require that release to exist. Use npm only when the requested version is visible in the [registry](https://www.npmjs.com/package/@xiaoyuyu6420/dsh-ngplus).

### Desktop: plugin manager

In DSH Desktop, open Settings → Plugins → Add plugin and enter the GitHub URL `https://github.com/xiaoyuyu6420/dsh-ngplus`, or the local path of the downloaded `dsh-ngplus-0.9.2.tgz`. Fully quit and restart DeepSeek Harness afterwards.

### Command line / web profile

```bash
dsh plugin --profile web add github:xiaoyuyu6420/dsh-ngplus                  # tracks main
dsh plugin --profile web add /abs/path/dsh-ngplus-0.9.2.tgz                   # pinned version
# once published: dsh plugin --profile web add @xiaoyuyu6420/dsh-ngplus@0.9.2
```

`install.sh` in this repository wraps those channels and finds the CLI bundled with the Desktop app on its own (override with `DSH_CLI=/path/to/dsh`):

```bash
./install.sh                  # desktop profile, from GitHub
./install.sh --npm            # from npm (once published)
./install.sh --tarball FILE   # from a local .tgz
./install.sh --link           # development: link this folder, edits apply after restart
./install.sh --uninstall      # uninstall
PROFILE=web ./install.sh      # other profile (desktop by default)
```

For development use `--link` (a `link:` dependency). A pnpm `file:` dependency is copied, not linked, so you would have to re-run `add` after every edit. Do not change the desktop profile from the command line while the app is running; it holds the profile lock and the command fails with `timed out waiting for the writer lock`. The `headless` profile cannot use this plugin: it injects `webServer` and `connection`, which headless does not provide.

More on installing, configuring and troubleshooting in [docs/INSTALL.md](docs/INSTALL.md).

This project is the scoped `@xiaoyuyu6420/dsh-ngplus`, repository [xiaoyuyu6420/dsh-ngplus](https://github.com/xiaoyuyu6420/dsh-ngplus). The unscoped `dsh-rewind` on npm is a different project by l-dot and is unrelated to this one or to the dsh-rewind engine this plugin started from.

Release channels and their current status: [docs/RELEASE.md](docs/RELEASE.md).

## Verification

0.6.2 re-ran every gate on DSH 0.3.0-rc.5 (macOS arm64 desktop), 0.4.0-rc.2 and 0.4.1-alpha.1 (npm CLI, isolated installs). Host contract re-audit history is in [docs/](docs/) (compat-rc5 / compat-022 / compat-030 / compat-040).

| Test | Command | Result |
|---|---|---|
| ZIP adversarial unit tests | `node scripts/test-zip.mjs --strict` | 27/27 (traversal matrix, symlink/device/FIFO/socket entries, data descriptor, ZIP64 extra, local/central mismatch, CRC tamper, bomb caps, truncation) |
| Host unit tests | `node scripts/test-host.mjs --strict` | 77/77 (snapshots, restore, auth, git auto-commit, concurrency, blob budget, archive round-trip, governance + recycle bin, module switch, retention, checkpoint cap, co-install detection, malformed manifest, tmp cleanup, profile config collection, 413 body cap, export race, import manifest checks, timeline readings, scheduled backup anchor/catch-up/backoff/settings, rescue script, path normalisation + legacy Windows checkpoint, orphan blob GC, serialised archive writes, atomic session restore, branch compare transcript/prefix/divergence/relation, 0.6.1 archive safety and plugin coexistence) |
| Offline doctor unit tests | `node scripts/test-doctor.mjs` | 14/14 |
| Real-host boot smoke | `node scripts/e2e-host.mjs` | 21/21 (isolated DSH_HOME, tarball install, boot, client bundle, API 401/405/404, archive create/list/verify/drill/delete) |
| Two real turns | `node scripts/e2e-turn.mjs` | 48/48 on 0.3.0-rc.5, 46/46 on 0.4.0-rc.2 and 0.4.1-alpha.1 (isolated home plus a local fake model endpoint; two real turns, checkpoints and restore, branch map, branch compare, diff preview, archive governance and per-turn readings; two governance-delete assertions are skipped on 0.4 by design because of the active write handle; see [docs/e2e-turn.md](docs/e2e-turn.md)) |
| Archive end-to-end | `node scripts/e2e-archive.mjs` | 53/53 (backup, browse, verify, tamper detection, drill, single-session restore with overwrite refusal, delete, module switch, retention pruning, co-install detection, unauthenticated transfer rejection, garbage/bad-manifest/device-entry imports; see [docs/e2e-archive.md](docs/e2e-archive.md)) |
| Client static check | `node scripts/check-client-static.mjs --strict` | PASS (`ctx.<service>` access matches the `inject` declaration; the bundle loads and applies in a sandbox) |
| Runtime contract check | `node scripts/check-runtime-contract.mjs` | 20/20 (`DSH_ASAR` may point at any host asar; run this first after upgrading DSH, see [docs/runtime-contract.md](docs/runtime-contract.md)) |
| GUI walkthrough (engine 0.3.8) | ad-hoc CDP script, not a formal gate | two turns show the button row; ↶ previews "will restore 1 file, delete 1"; after confirming, files are restored, the original session is archived and the question is back in the new session's composer; 0 console errors |

All tests use a temporary `DSH_HOME` and never touch your real `~/.dsh`. The e2e scripts report an explicit SKIP when `dsh`, `pnpm` or the network is unavailable.

## Configuration

Host configuration lives in `~/.dsh/storages/dsh-ngplus/config.json`:

```json
{
  "enabled": true,
  "gitAutoCommit": false,
  "gitCommitPrefix": "dsh: checkpoint before turn"
}
```

- `enabled: false`: turns file checkpoints off
- `gitAutoCommit: true`: opts in to pre-turn git commits (off by default). The auto commit only runs when the session workspace is the root of the git repository, and is skipped while a merge, rebase or cherry-pick is in progress
- Also tunable: `ignoreNames`, `ignorePatterns`, `trackSizeCap`, `blobSizeCap`, `maxFiles`, `maxTotalBlobBytes`, `enableGitignore`

The client side is stored in the browser's localStorage:

- `dsh-ngplus.phrases`: saved prompts
- `dsh-ngplus.restIntervalMs`: rest reminder interval, 45 minutes by default
- `dsh-ngplus.stars.<sessionId>`: stars; input history is read on demand from host session events

## How it differs from other rewind / session tools

Forking plus file restore is not unique to NG+. Each of the closest plugins is stronger at something:

| Plugin | What it is good at | How NG+ differs |
|---|---|---|
| [PerryLink/dsh-checkpoint-rewind](https://github.com/PerryLink/dsh-checkpoint-rewind) | Three-state checkpoints, fork, pairwise diffs, per-file selection, a settings page | It snapshots at action granularity and lets you pick files one by one; NG+ snapshots per turn, previews the full file list and a line diff before restoring, and has no per-file restore picker |
| [Anionex/dsh-turn-rewind](https://github.com/Anionex/dsh-turn-rewind) | Change ledger, drift preview, selective restore | It is a ledger with selective restore; NG+ is built around "rewind = fork, original goes to archive", with archive, backup and governance in the same plugin |
| [liangmianya/dsh-synapse](https://github.com/liangmianya/dsh-synapse) | General session lineage / relation graph, larger ecosystem | Its graph is general and read-only; NG+'s graph is tied to its own fork/rewind edges, nodes jump back to archived sessions, and it ships governance (unarchive, recycle bin) |
| [Ultroncn/dsh-archived-chats](https://github.com/Ultroncn/dsh-archived-chats) | Browsing and reading archived chats | It focuses on "seeing"; NG+ focuses on "getting back and getting rid of": restore a session into the active list, delete into a recycle bin, search your own archive map |

Where NG+ stands apart:

- **Rewind is a fork**: an in-place undo wipes the old conversation; NG+ opens a new run and keeps the old save intact in the archive, one click to jump back. There is no redo stack and no "undo the last restore".
- **One line**: rewind + branch graph + archive governance + archive/ZIP transfer + scheduled backups + offline rescue in one plugin, zero runtime dependencies.
- **Look before restoring**: the confirm bar shows "will restore N files, delete M", the file list and a line diff for text files; binaries and oversized files only report a size change.
- **Turn readings**: per-turn input/output tokens, duration and changed files; no price table, no cost display, and "not reported" when the host/model gives no usage.
- **Branch compare**: two branches from the same fork side by side, blind by default, reveal then adopt one and archive the other; the compare view also lists turns, tokens, duration and changed files for each branch.
- **Offline doctor**: `node scripts/doctor.mjs [--json] [--fix]`; read-only checks over checkpoints, blobs, archives and config. Exit code 0 healthy, 2 issues found.
- **Quick upgrade**: titled prompt snippets, cross-session favorites (answer-text snapshots, one click to insert), and custom quick actions (one click to send).

What NG+ does not claim: backups cover DSH sessions/settings/skills and NG+ own data, with no encryption, no cross-plugin archive compatibility (it does not read dsh-backup archives) and no whole-store rollback.

## Known limitations

- Restore deletes files. Files created by hand after the checkpoint and not excluded by an ignore rule are removed, and there is no "undo the last restore". The confirm bar previews the number of affected files first, but if the workspace changes between preview and execution, execution wins. Commit or back up important work first, or temporarily set `enabled` to `false`.
- Files larger than `blobSizeCap` (1MB by default) are fingerprinted but their content is not stored, so they are skipped on restore and counted in `skipped`.
- A session workspace that is an ancestor of `$DSH_HOME` (for example the whole home directory) is not tracked, so `~/.dsh` and the credentials in it never end up in a snapshot.
- The button row is mounted into the official assistant action row (`conversation.chat.assistant-actions`, `order:999`, placed last), so it appears once the turn finishes. A running turn has none.
- Scheduled backups cover NG+ own data only (checkpoints, archives, branch map, config), not DSH sessions/settings/skills; off by default. Intervals are whole hours (1–720); missed cycles are caught up once, not replayed.
- Turn readings come from `assistant/message.data.usage` in the host session log; when nothing is reported they say "token usage not reported" instead of estimating or converting to money.
- On DSH 0.4, governance delete refuses sessions that still hold an active write handle instead of bypassing the host; on 0.3 it falls back to removing the session log directory and letting the host clean up.
- The rescue script restores session logs only (skips `session.lock`); settings, skills, checkpoints and archives are not restored.
- On Windows, workspace-relative paths are stored with `/` (`lib/paths.js`); legacy backslash checkpoints are normalised on read for that machine's workspace — to move between machines use ZIP export/import.
- Startup orphan-blob GC only removes blobs older than one hour that no baseline/turn references; it does not run periodically while the host is live.
- Input history is read from the host session (up to 50 entries); stars live in the browser, per session. After a rewind or fork the turn numbers shift, so an old star may point at a different turn.
- For a cold session after a host restart, restore relies on the session persistence log, so the plugin must have created a checkpoint while the session was live.
- Checkpoints live in `~/.dsh/storages/dsh-ngplus/` and are evicted by `maxTotalBlobBytes`. If the session workspace contains credential directories (for example the default workspace is inside your home directory), those files go into snapshots too. Exclude them with `ignoreNames` or `ignorePatterns`, or do not use a sensitive directory as a session workspace.
- The button row and confirm bar are `position: fixed` layers anchored to the row. A transform or filter on an ancestor element could offset them; this has not happened on current hosts.
- Web and desktop profiles only. The plugin injects `webServer` and `connection` (restore goes over HTTP); the `headless` profile has neither, so the plugin never applies there. No checkpoints under `dsh --profile headless` is expected.

## Crash handling

DSH clears an entire slot when a renderer throws: it logs `slot entry crashed in '<slot>'` and blanks that slot. So the plugin is written so that a crash only takes down its own piece:

- Every slot entry is wrapped in a React error boundary; on error the subtree unmounts and renders `null`
- Snapshot computation goes through `safeCompute`; an exception returns a fallback value
- Async flows go through `runGuarded`; an exception becomes a uniform result and is not rethrown
- DOM access goes through `safeDom`
- When admission is unavailable the handler fails closed and returns 503

Worst case: one slot silently disappears and the console gets one `[dsh-ngplus] slot entry crashed` line. No blank page, no effect on other plugins.

## Layout

```
dsh-ngplus/
  index.js            Host half: file checkpoints, git auto-commit, restore API
  client.js           Client half: slot UI, buttons, Quick menu
  cordis.patch.yml    Loader plugin row
  package.json        dsh.bundle.patch + dsh.client
  install.sh          Install/uninstall into the desktop profile (link for development)
  locale/*.json       Display name and description (zh/en)
  scripts/            Tests: host unit tests, real-host boot smoke, client static check, runtime contract check
  docs/               Install guide, contract audits, fix records, test report, version compatibility, runtime contract
  icon.svg            package icon
  assets/             Marketplace assets: icon-180.png and 5 screenshots under screenshots/
  screenshots.json    Screenshot manifest read by plugin marketplaces
  .github/workflows/  release.yml packs the tarball and creates the GitHub Release on tag
```

## License

MIT, see [LICENSE](LICENSE)


Feature quick reference (0.9.2, Chinese): [docs/FEATURES.md](docs/FEATURES.md)
