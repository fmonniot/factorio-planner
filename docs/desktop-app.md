# Desktop app

The planner also comes as a desktop app: a native window around the same planner, with the [in-game viewer](in-game-viewer.md)'s bridge built in. You do not need it to use the planner; the [web version](https://fmonniot.github.io/factorio-planner/) does everything except bridge the game for you.

## Download

Each [release](https://github.com/fmonniot/factorio-planner/releases) carries the app as `factorio-planner_<version>_<platform>`:

| System | File |
|---|---|
| Linux (x86-64) | `.AppImage` |
| macOS (Apple silicon) | `.dmg` |
| Windows (x86-64) | `.msi` |

Pre-releases and releases published before the installers were added do not have them. The `.msi` is run as an installer; the `.dmg` holds the app to drag to **Applications**.

The installers are not signed, so your system warns the first time:

- **macOS:** Gatekeeper refuses an app downloaded with a browser. Drag the app to Applications, then run `xattr -dr com.apple.quarantine "/Applications/Factorio Planner.app"` once, or choose **Open Anyway** in **System Settings → Privacy & Security** after the first refusal.
- **Windows:** SmartScreen shows "Windows protected your PC". Choose **More info**, then **Run anyway**.
- **Linux:** make the file executable with `chmod +x` and run it. It needs WebKitGTK 2.40 or newer, which current distributions ship.

## Updates

The app updates itself. Open the workspace menu, then **Updates**:

- **Check for updates…** looks for a newer version. When one is waiting, the menu button carries a blue dot and the item reads **Update to <version>…**.
- **Update and restart** downloads it, checks its signature, installs it and restarts the app. Your plans are kept.
- By default the app asks github.com for the newest version number when it starts and once a day, and sends nothing else. Turn **Check for updates automatically** off in the same flyout to stop that.

An app running from the mounted `.dmg`, or straight from Downloads on macOS, cannot replace itself: move it to Applications first.

## Your plans

The app keeps its plans in its own storage, apart from your browser's. To move plans between them, use **Export plan** in one and **Import plan…** in the other. In the app, **Export plan** opens the system's Save as dialog.

## The in-game viewer in the app

The bridge runs inside the app, on its default ports (34198 for the game, 34199 for the planner), and only while the app is open. The **In-game viewer** switch is still off until you turn it on; then follow [the viewer guide](in-game-viewer.md) from step 2, the mod. If another program already uses port 34199 (a standalone bridge, say), the app still opens and the viewer tells you; a standalone bridge started first is used as it is.

## Building it yourself

See [CONTRIBUTING.md](../CONTRIBUTING.md#desktop-app).
