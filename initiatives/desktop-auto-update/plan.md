# Desktop auto-update

Status: Active

A player who installed the desktop app learns of a new version only by visiting the releases page, then downloads an installer and, on macOS, goes through Gatekeeper again (`xattr -dr com.apple.quarantine …`). Releases come every few days, so most players run an old build. This initiative makes the app update itself with one click, macOS first, Linux and Windows as far as the same mechanism carries them.

## Decision in one paragraph

Use Tauri's updater plugin. Releases carry a minisign-signed update bundle per platform and a static `latest.json` manifest, both attached to the GitHub release by the pipeline that already attaches the installers. The app checks only when the planner asks it to, shows a quiet "update available" entry, and on one click downloads, verifies, installs and restarts. The page gets two app commands (`check_for_update`, `install_update`) and no updater permission, so it can never point the updater at another URL. No Apple account is needed: the updater's trust root is its own key pair, and a bundle the app downloads itself never carries the quarantine mark that makes Gatekeeper warn.

## What exists today

- `src-tauri/` is a Tauri 2 app (`tauri` 2.12) with one app command, `save_plan_file`, behind the window's one permission ([spec/tech-stack.md](../../spec/tech-stack.md#desktop-wrapper-tauri)). The planner's site is bundled into the app, so a site change is also an app release.
- `release-viewer.yml`'s `desktop` job builds one installer per platform on release (`.AppImage` Linux x86-64, `.dmg` macOS arm64, `.msi` Windows x86-64), stamps the tag's version through `--config`, and uploads with `gh release upload`. macOS is ad-hoc signed (`APPLE_SIGNING_IDENTITY=-`); nothing is notarized.
- Sizes of 0.21.0: 25 MB (macOS, Windows), 104 MB (Linux). Four releases in four days at the time of writing. Whole-bundle updates are affordable; see [Not in this initiative](#not-in-this-initiative) for the cheaper alternative.
- The repository is public, so release assets download without a token.

## How the updater works, and what it does not fix

The updater has its own trust chain, separate from the operating system's:

1. A key pair made once with `tauri signer generate`. The public key is in `tauri.conf.json` (`plugins.updater.pubkey`); the private key signs each update bundle at build time (`TAURI_SIGNING_PRIVATE_KEY`).
2. `bundle.createUpdaterArtifacts: true` makes the build emit, next to the installers: `Factorio Planner.app.tar.gz` + `.sig` (macOS), the `.AppImage` + `.sig` (Linux), the `.msi` + `.sig` (Windows).
3. The app fetches a manifest, compares versions, downloads the bundle for its platform, checks the signature against the embedded public key, and replaces itself.

What this buys on macOS: the update never goes through a browser, so the new bundle has no `com.apple.quarantine` attribute and Gatekeeper has nothing to assess. The first install still needs the existing one-time workaround; every update after it needs none. The Tauri documentation is silent on this (Apple signing, ad-hoc signatures, quarantine and non-writable install locations are not discussed), so [Phase 0](#phase-0--spike-on-a-real-mac) tested it on a real Mac before anything was built, and it holds (see [Phase 0 result](#phase-0-result-2026-11-29)).

What it does not fix: the first install, and the Windows and Linux warnings on first launch. Those need a paid certificate and are a separate decision (see [Alternatives](#alternatives-considered)).

## Design

### Trust and keys

- One key pair, generated once by the maintainer. The public key goes in `tauri.conf.json`. The private key and its password become the secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, available only to the `desktop` job and, preferably, behind a GitHub environment (`release`) so a workflow on a branch cannot read them.
- **Losing the private key strands every installed copy**: it can no longer be updated, and its owners must reinstall by hand. Back it up outside GitHub (password manager) before the first signed release. Tauri has no key rotation, so a leaked key is the same event: the public key inside installed apps cannot be replaced by an update, so everyone reinstalls by hand. Treat the key as the one thing in this repository that cannot be re-created.
- Because there is no Apple or Microsoft signature to fall back on, this key *is* the security of the update channel. An attacker needs both the key and the ability to upload a release asset to replace what the app runs; keep the key out of PR workflows.

### Pipeline (`release-viewer.yml`)

- `desktop` job: switch on `bundle.createUpdaterArtifacts` in the `--config` file that already carries the version (not in `tauri.conf.json`, so a `tauri build` on a checkout makes no signatures and needs no key), pass the two signing secrets, and upload the update bundles with the installers. The CLI also requires `plugins.updater.pubkey` in `tauri.conf.json` before it signs anything ("plugins > updater doesn't exist" otherwise), and decodes it, so the real public key goes there with the endpoint in Phase 1, not Phase 2. On macOS the build must also produce the `.app` target (`--bundles app,dmg`), because the updater bundle is the tarred `.app`. Asset names follow the existing pattern: `factorio-planner_<version>_macos-arm64.app.tar.gz`, `…_linux-x86_64.AppImage` (the installer is the update), `…_windows-x86_64.msi`, each with a `.sig`.
- New `manifest` job, `needs: desktop`, runs only when all three platforms succeeded (the matrix is `fail-fast: false`, and the updater rejects a manifest with an incomplete platform entry). It downloads the three `.sig` files, runs `scripts/build-update-manifest.mjs`, and uploads `latest.json` **last**:

  ```json
  {
    "version": "0.22.0",
    "notes": "…the release body…",
    "pub_date": "2026-12-01T10:00:00Z",
    "platforms": {
      "darwin-aarch64": { "signature": "<.sig content>", "url": "https://github.com/fmonniot/factorio-planner/releases/download/v0.22.0/factorio-planner_0.22.0_macos-arm64.app.tar.gz" },
      "linux-x86_64":   { "signature": "…", "url": "…/factorio-planner_0.22.0_linux-x86_64.AppImage" },
      "windows-x86_64": { "signature": "…", "url": "…/factorio-planner_0.22.0_windows-x86_64.msi" }
    }
  }
  ```

  The URLs name the tag, never `latest`, so an old manifest keeps pointing at its own assets. The script is pure (sigs and release data in, JSON out) and gets a test in `scripts/__tests__/`.
- Endpoint: `https://github.com/fmonniot/factorio-planner/releases/latest/download/latest.json`. GitHub's "latest" skips pre-releases and drafts, which matches the installer rule (pre-releases get no installers, so they must not be offered).
- Window of absence: a release becomes "latest" the moment it is published, before the `manifest` job has uploaded its `latest.json`, so for the few minutes the build takes the endpoint answers 404. The app treats any failed check as "no update" and tries again at its next check, so this costs nothing. Hosting the manifest on GitHub Pages would avoid it but ties the update to the Pages deploy; not worth it.
- The desktop job's `if` (no pre-releases) and `workflow_dispatch` re-attach path stay as they are; the manifest job gets the same guard.

### The app (`src-tauri/`)

- Add `tauri-plugin-updater` (desktop targets only) and, for the restart, `app.restart()` from Tauri itself, so no `tauri-plugin-process` is needed. Add `plugins.updater` to `tauri.conf.json`: `pubkey`, `endpoints` (one), and on Windows `installMode: "passive"` (the default).
- Two commands, declared in `build.rs`'s app manifest like `save_plan_file`:
  - `check_for_update() -> Checked` where `Checked` is `UpToDate`, `Available { version, notes, date }` or `Failed { message, detail }` (on the wire an object tagged by `kind`: `upToDate`, `available`, `failed`). It asks the updater, and keeps the found `Update` in managed state. Any error (offline, 404, bad manifest) is a `Failed` value plus a line on stderr, never an error the player sees on its own: the automatic check ignores it, and a manual check, which must tell "up to date" from "could not check", shows its message.
  - `install_update(on_progress: Channel<Progress>) -> Result<(), Failure>` downloads and installs the stored update, streaming `{ downloaded, total }`, then restarts the app. A `Failure` is `{ message, detail }`: a sentence for the player and the technical cause for a details line. It takes no URL and no version from the page: it installs only what `check_for_update` found, and one install runs at a time. On Windows the installer ends the process itself; that is expected.
- The capability file gains `allow-check-for-update` and `allow-install-update` and nothing from `updater:*`, so the page cannot call the plugin's own commands, change an endpoint or install anything but what the app found. The CSP stays as is: the app loads no remote content, the Rust side does the network.
- **Debug-only endpoint override.** In debug builds `FACTORIO_PLANNER_UPDATE_URL` replaces the endpoint (the plugin's `updater_builder()` allows it, and only Rust code can use it), so the update path can be exercised against a local server without cutting a release. Release builds have no override. A debug build without the variable never asks the real endpoint and answers "up to date": its version (`0.0.0`) is not a release's, and an offered update would replace a development binary.
- **Signed version.** `plugins.updater.requireSignedVersion` is on. The manifest is not itself signed, so without it a manifest could pair a newer version number with an older, validly signed bundle and force a downgrade. With it the updater requires the version in the bundle's signature (the pipeline's signatures carry it, as `v0.21.1` showed) to equal the announced one.
- Install location. On macOS the plugin already copes with a folder the player cannot write to (a root-owned `/Applications`): it falls back to a native administrator-password dialog, keeps a backup and restores the old app if that fails. What it cannot do is replace an app that sits on a read-only volume, which is what a player gets by running the app straight from the mounted `.dmg`; the spike saw `ReadOnlyFilesystem`, raised after the download and before anything was replaced. So the command maps that error, and a bundle path under `/Volumes/` or `AppTranslocation`, to a sentence that names the fix ("Move Factorio Planner to the Applications folder, then reopen it"), and a network error to "The update could not be downloaded", and every other error to a plain "The update could not be installed", each with the cause as detail. Linux: an AppImage in a read-only place fails the same way and gets the same treatment.

### The planner (`src/`)

- `src/desktop/updates.ts` (next to `src/viewer/desktop.ts`, same pattern: only active when `readDesktopHost()` is defined; `invoke` imported on demand so a browser never loads it; results parsed with Zod). A small store holds `idle | checking | available(info) | installing(progress) | upToDate | failed`.
- **When it checks.** Once, a few seconds after launch, and then every 24 hours while the app stays open. Never in a browser. The check lives in the page, so turning it off is a page setting and no network request happens when it is off.
- **Setting.** "Check for updates automatically", on by default, in the workspace menu with a plain explanation: the check asks github.com for the current version number and sends nothing else. The in-game viewer guide ([docs/in-game-viewer.md](../../docs/in-game-viewer.md)) says "nothing leaves your computer"; that sentence stays true for the viewer and needs this sentence beside it for the app.
- **Surface.** In the workspace menu, desktop app only: "Check for updates…" always, and when one is waiting the item reads "Update to 0.22.0…" with a dot on the menu button. Choosing it opens a small dialog: the version, the first lines of the release notes and a link to the full notes on GitHub, **Update and restart** and **Later**. During the install the dialog shows the download progress and cannot be dismissed; nothing interrupts a player who is working, and the app never restarts without the click.
- **Plans survive.** Plans live in the webview's localStorage and IndexedDB under the app identifier, which an update does not change, so they carry over; Phase 0 confirms it. The page saves continuously, but the dialog still says plain: "Your plans are kept."
- Copy: short plain sentences, nothing the layout already says, no colon or semicolon chains.

### Platforms

| Platform | Updates by | Works the same? | Caveats |
|---|---|---|---|
| macOS arm64 | Replacing the `.app` from the `.app.tar.gz` | Goal; works in the spike | Ad-hoc signature only. Running from the mounted `.dmg` cannot update (read-only); a root-owned `/Applications` asks for the administrator password. |
| Linux x86-64 | Replacing the `.AppImage` file in place (the file the app was started from) | Yes, by the same code | The file's folder must be writable. Not an option for a `.deb`/`.rpm` (none are built). 104 MB per update. |
| Windows x86-64 | Running the new `.msi` through the installer (`passive` mode); the installer closes the app and the app restarts | Mostly | A per-machine MSI needs elevation, so a UAC prompt is likely and the update is not silent (the docs are silent on this; a Windows machine confirms). The no-prompt route is a per-user NSIS installer (`installMode: currentUser`), which is a different installer than today's `.msi`: switching leaves MSI users with two uninstall entries, so it is a separate decision and not part of v1. |

Intel macOS and Windows/Linux arm64 have no installers today, so they have no manifest entry and no update. Adding an installer means adding its manifest entry.

## Phases

### Phase 0 — spike on a real Mac

Done on 2026-11-29; the result is [below](#phase-0-result-2026-11-29). The method, so it can be repeated:

1. A throwaway key pair (`tauri signer generate`). The app built twice, `0.0.1` and `0.0.2`, under a different name and identifier from the real app (so the real app and its data are untouched), with `createUpdaterArtifacts`, `APPLE_SIGNING_IDENTITY=-` and `--bundles app,dmg`, through a `--config` override pointing the endpoint at `http://127.0.0.1:8765/latest.json` (`dangerousInsecureTransportProtocol`; production builds enforce TLS). The spike's Rust (the updater plugin, and a startup routine that checks, installs and restarts, logging each step) is the local-only branch `spike/desktop-updater`, never to be merged: the real commands are designed above.
2. The `0.0.1` `.dmg` was given a quarantine attribute as a browser download would, mounted, copied out with `ditto` (the attribute passed to the app, as for a player), and cleared with `xattr -dr com.apple.quarantine` as [docs/desktop-app.md](../../docs/desktop-app.md) tells players.
3. A small Node server served a hand-written `latest.json` and the `0.0.2` `.app.tar.gz`, and logged what the app requested; a placeholder page wrote a value to localStorage and reported it back.

### Phase 0 result (2026-11-29)

Tauri 2.12.7, `tauri-plugin-updater` 2.14.1, macOS 27.2 on Apple silicon, bundles ad-hoc signed exactly as the release pipeline does.

| Case | Result |
|---|---|
| `0.0.1` in `/Applications`, quarantine cleared by hand, updater run at startup | Checked, downloaded, verified, replaced itself and restarted as `0.0.2`, with no prompt of any kind. |
| The bundle it left | No `com.apple.quarantine` anywhere in it. `codesign --verify --deep --strict` passes; still ad-hoc; the code hash is the new build's. Only `com.apple.provenance` is present, which macOS adds to everything and Gatekeeper does not act on. (`spctl --assess` says "rejected", as for every non-notarized app; that matters only for a quarantined one.) |
| Plans | The webview's localStorage value written by `0.0.1` was read back by `0.0.2` (same identifier, same data folder). |
| `0.0.1` in `~/Applications` | Same result. |
| `0.0.1` running from the mounted `.dmg` | Download completed, then `ReadOnlyFilesystem`; nothing replaced, the app still `0.0.1`. |
| A bundle changed by one byte, with the original signature | Refused with `Minisign(InvalidSignature)` after the download; the app untouched. |

What this settles: the macOS half works with no Apple account, and an update leaves a bundle that Gatekeeper has no reason to stop. It also showed that the plugin handles a root-owned `/Applications` itself (read in its source: an administrator-password dialog with a backup and restore), which changed the install-location design above.

Not tested, and to check in Phase 3 or on the named machine:

- The real GitHub endpoint, asset names and TLS (the spike used loopback HTTP; the plugin's HTTP client is the same one, and it adds no quarantine, so none is expected).
- An app run by "Open Anyway" from Downloads, which macOS translocates to a read-only copy; expected to fail like the `.dmg` case, caught by the `AppTranslocation` path check. Testing it shows the Gatekeeper dialog first.
- The administrator-password fallback itself (needs a root-owned install; read in the source only).
- Linux (AppImage replacement) and Windows (MSI, UAC).

### Phase 1 — pipeline

Done (2026-11-29). The one-time setup, as the maintainer did it:

1. `npx tauri signer generate -w ~/.tauri/factorio-planner.key`, with a password. Back the private key and the password up in the password manager first.
2. Replace the placeholder `plugins.updater.pubkey` in `src-tauri/tauri.conf.json` with the content of the `.pub` file (a public key, safe to commit). Until then a release build fails on the placeholder, on purpose.
3. In the repository's settings create the environment `release` and add the secrets `TAURI_SIGNING_PRIVATE_KEY` (the key file's content) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. If the environment limits deployment branches and tags, allow the release tags (`v*`) and the branch a manual dispatch runs from.

Scope:

Key pair and secrets, `createUpdaterArtifacts`, the macOS `app` bundle, signature upload, `scripts/build-update-manifest.mjs` with its test, the `manifest` job. Nothing in the app uses the manifest yet, so it ships safely: release `N` carries `latest.json`. Update [spec/tech-stack.md](../../spec/tech-stack.md) (Installers) and the header comment of `release-viewer.yml`.

Result: `v0.21.1` (a release with no player-facing change, cut to run the pipeline) built and signed all three platforms, the `manifest` job uploaded `latest.json` last, and `releases/latest/download/latest.json` answers 200 with the three platform entries. Each entry's URL names the `v0.21.1` tag and answers 200 with the size of the uploaded asset, and each signature carries the key ID of the public key in `tauri.conf.json` and the release's version in its trusted comment. Not yet shown: that an installed app accepts those signatures, which is Phase 3 (no `minisign` was at hand for checking one by hand).

### Phase 2 — the app and the planner

Two pull requests, the second stacked on the first.

**2a — the app (`src-tauri/`). Done.** The updater plugin, the two commands in `src-tauri/src/update.rs`, their permissions in the app manifest and the capability, `requireSignedVersion`, the debug endpoint override, and the Rust unit tests. Nothing calls the commands yet. A manual run against a local server is for 2b, once the page can drive it.

**2b — the planner (`src/`). Done.** `src/desktop/updates.ts`, the menu entry and dialog, the setting. Playwright specs run the planner with a stub of the app (`window.__FACTORIO_PLANNER_DESKTOP__` plus a fake `invoke`) and cover: no check in a browser, check on launch, the dot and the dialog, install progress, failure wording, the setting turning the check off. The native half is covered by the debug endpoint override and a manual run (an app built at a lower version, a small server with a `latest.json` and a bundle, as in [Phase 0](#phase-0--spike-on-a-real-mac)), since no test drives the window. Update [spec/ui.md](../../spec/ui.md), [spec/tech-stack.md](../../spec/tech-stack.md) (its line saying the planner calls one Tauri command) and [docs/desktop-app.md](../../docs/desktop-app.md).

As built, against the design above:

- **The menu has one "Updates" entry with a flyout,** like the in-game viewer's, holding the switch, its explanation and the one button (**Check for updates…**, or **Update to 0.22.0…** while an update waits). Putting the switch only in the dialog would have meant a request to github.com before a player could turn the request off.
- **The dialog shows the release notes in full and has no link to them.** The page may open no link outside the app, and a link needs the opener plugin and a permission scoped to the release URLs, which widens what the page may ask of the host. The notes are short, so a scrolling box does the job. A link can be added later with the permission.
- **A symlinked folder above the app stops the update on macOS.** Tauri refuses the app's path when any folder above it is a symlink (`StartingBinary found current_exe() that contains a symlink`), for the check and for the restart. The manual run hit it because the system's temp directory is under `/var`, a link to `/private/var`: install and start the test app by the real path. A player whose app sits behind such a link would see "Could not check for updates" with that cause as the detail, and the automatic check would stay silent. Not handled: Tauri's switch for it is named `process-relaunch-dangerous-allow-symlink-macos`, and the common places (`/Applications`, `~/Applications`) have no link. Worth a line in [docs/desktop-app.md](../../docs/desktop-app.md) if anyone reports it.
- The automatic check is silent whatever it finds, except an update; only the player's own check shows "up to date" or a failure.
- **Manual run on a real Mac (2026-11-29), done.** Two throwaway debug builds (0.0.1 and 0.0.2, signed with a key made for the run) and a local server for 0.0.2, as in [Phase 0](#phase-0--spike-on-a-real-mac); the recipe is in spec/tech-stack.md, Self-update. With the old app started against it: the launch check found the update and put the dot on the menu; the dialog showed the notes; **Update and restart** downloaded, installed and reopened the app as 0.0.2. With the bundle served damaged, the install was refused, the dialog said so and the app stayed at 0.0.1. The run also found the symlink catch above. Still unproven, and left to Phase 3: the real endpoint, the real key and the release's asset names, and Linux and Windows.

### Phase 3 — first updatable release

Release `N+1` is the first that contains the updater, and it is the first release that players must still install by hand; the desktop app guide ([docs/desktop-app.md](../../docs/desktop-app.md)) says so. Release `N+2` is the first that proves the whole chain on a real GitHub release (the debug override cannot test the real endpoint, the real signature or the real asset names), so cut it soon after, and install `N+1` and update to `N+2` on a Mac, before telling anyone the feature works. Remove the "download again and run `xattr`" paragraph from [docs/desktop-app.md](../../docs/desktop-app.md) only once that has been seen to work; the first-install instructions stay.

## Open questions

- **Key custody.** Settled: an environment-scoped secret (`release`), signing in the `desktop` job. An offline key with signing by hand per release would be safer and was not worth the manual step.
- **Windows elevation and Linux.** Unverified. Need a Windows machine and a Linux one; they can ship after macOS, which the spike cleared.
- **Updates on a pre-release channel** (so the author can test a build on their own machine before a release). Not designed: no pre-release has installers today.

## Alternatives considered

- **Apple Developer ID and notarization (about USD 99 a year).** Removes the first-install warning as well, and is the fallback if a later check shows the macOS update triggering Gatekeeper after all (the spike showed it does not). The design does not change: replace `APPLE_SIGNING_IDENTITY=-` with the identity and add the notarization secrets; the updater and its minisign key stay.
- **Load the hosted site in the app instead of bundling it.** The planner would update itself for free, but the app would need the network, give remote content the app's IPC and bridge, and still need the shell updated for Rust changes. Rejected.
- **A package manager (Homebrew cask, winget, a Linux repository).** Each is a per-platform distribution project with its own acceptance rules. Not pursued.

## Not in this initiative

- **Updating only the site's files** (download the `dist-desktop` folder, verify it and serve it from the app's data folder; replace the app only when the Rust side changed). Most releases change only the site, so this would shrink most updates from 25–104 MB to a few, and would make updates instant on every platform. It is real work (a custom asset source, its own signature check, a compatibility check between a downloaded site and the installed Rust side) and it only pays once the plain updater works. Revisit if the update size is a complaint.
- Delta updates, a rollback button, release-notes-in-app beyond the dialog's first lines.
