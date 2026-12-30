# NG+ (二周目)

English | [中文](README.md)

A time-machine plugin for DeepSeek Harness (DSH). The name is from New Game+ in games: rewinding does not rewrite this run, it starts a new one — the original session stays intact in the archive and you can go back to the old save any time.

0.2.1 ships two modules: **conversation rewind + file restore + a Quick menu** (engine from [dsh-rewind](https://github.com/xiaoyuyu6420/dsh-rewind) 0.3.9) and **Archive** — local backups of sessions, settings and skills that you can verify, drill, and restore session by session. Scope and roadmap live in [docs/PLAN.md](docs/PLAN.md).

0.2.1 is a patch on top of 0.2.0: it fixes archive settings collection missing the live profile config, malformed manifest entries returning 500, and leftover `.tmp` files on failed atomic writes; adds a real-host e2e for the archive module; restyles the client UI with a consistent design system; and ships the marketplace assets in the npm tarball.

Every assistant answer gets a "Roll back here" action in its official action row. It forks a new session before that question, archives the original, optionally restores the workspace files changed after that turn (per-turn content-addressed checkpoints, honours `.gitignore`, no git needed), and puts the original question back in the composer. The confirm bar shows "will restore N files, delete M" before anything is written. Next to the composer there is a "Quick ▾" menu: saved prompts, input history, one-click continue, starred messages, copy turn as Markdown, rest reminder.

![Rollback confirmation](assets/screenshots/rollback-confirm.png)

**Do not install alongside dsh-rewind**: the buttons and Quick menu would appear twice. Pick one; NG+ is its superset direction. Storage is separate (`~/.dsh/storages/dsh-ngplus/`), so uninstalling either leaves the other alone.

If both do end up installed, NG+ backs off on its own: it reads the same profile's `package.json` and, when `dsh-rewind` is listed next to it, stops recording checkpoints, skips git auto-commit, renders neither the action row nor the Quick menu, and shows a "pick one" notice in its settings panel. To switch over, disable or uninstall dsh-rewind in the plugin manager and restart.

## Archive (new in 0.2.0)

Settings → Plugins → NG+ has an Archive panel:

- **Back up now**: copies sessions (`$DSH_HOME/sessions/**`), settings (legacy `settings.yaml` / `settings.json`, plus the live profile config `profiles/<name>/cordis.patch.yml` and `profiles/<name>/package.json`) and skills (`$DSH_HOME/skills/**`) into `~/.dsh/storages/dsh-ngplus/archives/<id>/` with a SHA-256 for every file. `session.lock`, symlinks, credential files (`.credentials*`), `node_modules` and config backup copies are skipped.
- **Verify**: re-hashes every file and reports "N missing / M mismatched".
- **Drill**: extracts the whole archive into a temp directory, re-checks every file, then cleans up — proof that it can actually be restored.
- **Sessions**: lists the sessions inside the archive; "Restore" puts one session back under `$DSH_HOME/sessions/`. Refuses if the target already exists; archive files are hash-checked before writing.
- **Delete**: removes the whole archive after a second confirmation.
- **Module switch**: turn it off and no new archives are written (`archiveCreate` / `archiveDrill` / `archiveRestoreSession` refuse); existing archives stay viewable, verifiable and deletable. The switch and limits live in `config.json` (`archive`, `maxArchives` default 20, `maxCheckpointSessions` default 200, `maxCheckpointBytes` default 512 MiB).

An archive is a plain directory plus `manifest.json` — no tar/zip, zero dependencies, and damage stays visible. `package.json` declares `storages/dsh-ngplus` through the `dsh.dataDirs` protocol (v2) so compatible tools such as dsh-backup can discover it.

0.2.0 covers exactly those four things (backup / browse + verify / single-session restore / drill); machine-migration ZIP import/export, offline rescue, scheduled backups and encryption stay in 0.2.x and later. For full machine migration today, dsh-backup is still the more complete tool.

Relationship to the older plugins: [dsh-rewind](https://github.com/xiaoyuyu6420/dsh-rewind) and [dsh-backup](https://github.com/xiaoyuyu6420/dsh-backup) stay independent and are not replaced or overwritten. Until the backup module lands here, keep using dsh-backup for backups.

Targets DSH 0.3.x and 0.4.0-rc.x. After the 0.2.0 update, all gates were re-run on both hosts: contract 19/19, host e2e 20/20, real-turn e2e 22/22 (0.3.0-rc.5 and 0.4.0-rc.2). Contract re-audits after each host upgrade are in [docs/](docs/): [0.2.1-rc.2 → rc.5](docs/compat-rc5.md), [0.2.1-rc.5 → 0.2.2-rc.5](docs/compat-022.md), [0.2.2-rc.5 → 0.3.0-rc.2](docs/compat-030.md), [0.3.0-rc.5 → 0.4.0-rc.2](docs/compat-040.md).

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
- Input history: pick from a list, or press ↑↓ in an empty composer
- Starred turns: lists starred messages, click to jump to that turn
- Rest reminder: nudges you after a long stretch, can be turned on or off in the menu

### Host side

- On every `turn/end`, stores a checkpoint of the workspace files (content-addressed snapshot; skips `.git`, `node_modules` and the like; honours `.gitignore`)
- Optionally runs `git commit` before every `turn/start` (on by default)
- Exposes a restore API that returns the workspace to a given turn by event sequence

## Install

The package is not on npm yet; see [docs/RELEASE.md](docs/RELEASE.md) for why. For now install from GitHub or from the prebuilt `.tgz` attached to a GitHub Release on the [Releases](https://github.com/xiaoyuyu6420/dsh-ngplus/releases) page (`dsh-ngplus-0.2.1.tgz` from v0.2.1 on).

### Desktop: plugin manager

In DSH Desktop, open Settings → Plugins → Add plugin and enter the GitHub URL `https://github.com/xiaoyuyu6420/dsh-ngplus`, or the local path of the downloaded `dsh-ngplus-0.2.1.tgz`. Fully quit and restart DeepSeek Harness afterwards.

### Command line / web profile

```bash
dsh plugin --profile web add github:xiaoyuyu6420/dsh-ngplus                  # tracks main
dsh plugin --profile web add /abs/path/dsh-ngplus-0.2.1.tgz                   # pinned version
# once it is on npm: dsh plugin --profile web add @xiaoyuyu6420/dsh-ngplus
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

Current main (0.2.1 plus 0.3.0 milestones M1 export/import, M4 branch map, M5 branch graph, M8 diff preview, and the hardening pass) re-ran every gate on both hosts: DSH 0.3.0-rc.5 (macOS arm64 desktop) and 0.4.0-rc.2 (npm CLI, isolated install). Host contract re-audit history is in [docs/](docs/) (compat-rc5 / compat-022 / compat-030 / compat-040).

| Test | Command | Result |
|---|---|---|
| ZIP adversarial unit tests | `node scripts/test-zip.mjs --strict` | 27/27 (traversal matrix, symlink/device/FIFO/socket entries, data descriptor, ZIP64 extra, local/central mismatch, CRC tamper, bomb caps, truncation) |
| Host unit tests | `node scripts/test-host.mjs --strict` | 46/46 (snapshots, restore, auth, git auto-commit, concurrency, blob budget, archive round-trip, module switch, retention, checkpoint cap, co-install detection, malformed manifest, tmp cleanup, profile config collection, 413 body cap, export race, startup tmp sweep, segment allowlist, config numeric validation, import manifest checks) |
| Real-host boot smoke | `node scripts/e2e-host.mjs` | 20/20 (isolated DSH_HOME, tarball install, boot, client bundle, API 401/405/404, archive create/list/verify/drill/delete) |
| Two real turns | `node scripts/e2e-turn.mjs` | 33/33 (isolated home plus a local fake model endpoint; two real conversation turns, checkpoints written to disk, HTTP restore puts the files back; see [docs/e2e-turn.md](docs/e2e-turn.md)) |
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
  "gitAutoCommit": true,
  "gitCommitPrefix": "dsh: checkpoint before turn"
}
```

- `enabled: false`: turns file checkpoints off
- `gitAutoCommit: false`: turns the pre-turn git commit off. The auto commit only runs when the session workspace is the root of the git repository, and is skipped while a merge, rebase or cherry-pick is in progress
- Also tunable: `ignoreNames`, `ignorePatterns`, `trackSizeCap`, `blobSizeCap`, `maxFiles`, `maxTotalBlobBytes`, `enableGitignore`

The client side is stored in the browser's localStorage:

- `dsh-ngplus.phrases`: saved prompts
- `dsh-ngplus.restIntervalMs`: rest reminder interval, 45 minutes by default
- `dsh-ngplus.history.<sessionId>` and `dsh-ngplus.stars.<sessionId>`: input history and stars

## How it differs from other rewind plugins

There are more than a dozen rewind plugins for DSH. The left column is this plugin; the right column is the in-place approach, which most of them use.

| | This plugin | In-place rewind |
|---|---|---|
| Conversation | Forks a new session before that question and moves the original one to the archive. History is left as it was | Rewrite or truncate the current session in place |
| Files | A content-addressed checkpoint is stored at the end of every turn (honours `.gitignore`). Restore writes back only the files that turn changed and deletes the ones it added. Works without a git repository | git stash, commits or worktree, or copying whole directories |
| Before restoring | The confirm bar tells you "will restore N files, delete M" first | Usually runs immediately |
| git | Optional: one automatic commit before each turn. Only when the session's working directory is the repository root and no merge or rebase is in progress; on by default, can be turned off | Most do not |
| Other | The "Quick ▾" menu next to the composer | Most only do rewind |

Forking plus file restore is not unique to this plugin. `PerryLink/dsh-checkpoint-rewind` and `Anionex/dsh-turn-rewind` also fork the session and restore files, with more around it (a settings page, per-file selection, diffs, a snapshot before every tool call). What differs here: checkpoints are taken per turn rather than per tool call; there is no settings page, only the confirm bar; zero dependencies; an optional git commit before each turn (`yamingmou/dsh-retrace` has auto-commits too); and the "Quick ▾" menu. If you need per-file selection or diffs, pick one of those two.

## Known limitations

- Restore deletes files. Files created by hand after the checkpoint and not excluded by an ignore rule are removed, and there is no "undo the last restore". The confirm bar previews the number of affected files first, but if the workspace changes between preview and execution, execution wins. Commit or back up important work first, or temporarily set `enabled` to `false`.
- Files larger than `blobSizeCap` (1MB by default) are fingerprinted but their content is not stored, so they are skipped on restore and counted in `skipped`.
- A session workspace that is an ancestor of `$DSH_HOME` (for example the whole home directory) is not tracked, so `~/.dsh` and the credentials in it never end up in a snapshot.
- The button row is mounted into the official assistant action row (`conversation.chat.assistant-actions`, `order:999`, placed last), so it appears once the turn finishes. A running turn has none.
- Input history and stars live in the browser, per session. After a rewind or fork the turn numbers shift, so an old star may point at a different turn.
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
