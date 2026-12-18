# In-game viewer

The in-game viewer shows your plan **inside Factorio**, so you can build from it without alt-tabbing.

A **P** button appears in the top left corner of the game, in the frame that mods share. It opens a window with:

- a drop-down to pick one of your plan's blocks;
- that block's production table, one line per recipe or sub-factory, with its machines, beacons, products and ingredients;
- a checkbox on each line to tick off what you have built;
- click a machine or beacon to put that building, with its recipe and modules, in your cursor. Click a sub-factory's icon to see its lines in the whole window, and **Up a level** to come back.

Power and the solver's warnings stay in the planner.

## What you need

Three pieces work together:

| Piece | What it is |
|---|---|
| **The planner** | The web page or the [desktop app](desktop-app.md) |
| **The bridge** | A small program on your computer that passes the plan from the planner to the game. The desktop app already contains it |
| **The mod** | *Factorio Planner Viewer*, installed in the game |

Everything stays on your computer: the planner talks to the bridge over a WebSocket on `127.0.0.1`, and the bridge talks to the game over the local UDP socket that Factorio opens when it is started with `--enable-lua-udp`.

**Supported:** Factorio **2.0.77**, single player. The planner has to run in Chrome or Firefox (or the desktop app). Safari does not work: it blocks the planner, which is served over HTTPS, from reaching `ws://127.0.0.1`.

Each [release](https://github.com/fmonniot/factorio-planner/releases) carries the mod and a bridge for Linux (x86-64), macOS (Apple silicon and Intel) and Windows (x86-64). Releases published before the downloads were added, and pre-releases, do not have them.

## Set it up

### 1. Start the bridge

**Using the desktop app?** Skip this step. The bridge starts with the app and stops when you close it.

Otherwise, download `factorio-planner-bridge_<version>_<platform>` from the release, unpack it and run `factorio-planner-bridge` (`factorio-planner-bridge.exe` on Windows) from a terminal. It is one file and installs nothing. It listens on `127.0.0.1` only and writes nothing to disk.

The program is not signed, so your system warns the first time:

- **macOS:** Gatekeeper refuses programs downloaded with a browser. In the unpacked folder run `xattr -d com.apple.quarantine factorio-planner-bridge` once, or open **System Settings → Privacy & Security** and choose **Open Anyway** after the first refusal.
- **Windows:** SmartScreen shows "Windows protected your PC". Choose **More info**, then **Run anyway**.
- **Linux:** run `chmod +x factorio-planner-bridge` if the archive did not keep the executable mark.

Prefer to build it yourself? See [Building the bridge](../CONTRIBUTING.md#in-game-viewer-pieces) in the contributing guide.

### 2. Install the mod

Put the release's `factorio-planner-viewer_<version>.zip` in Factorio's mods folder **without unpacking it**:

| System | Mods folder |
|---|---|
| Windows | `%APPDATA%\Factorio\mods` |
| macOS | `~/Library/Application Support/factorio/mods` |
| Linux | `~/.factorio/mods` |

Then start the game and enable **Factorio Planner Viewer** in the **Mods** menu. The mod adds no entities, only the sprite of its button.

### 3. Launch Factorio with the UDP option

Add `--enable-lua-udp 34198` to Factorio's launch options. In Steam: right-click Factorio → **Properties** → **General** → **Launch Options**. Without Steam, add it to the command line or the shortcut.

The game only opens the socket when this option is present; without it the viewer window shows **Disconnected**. The number is the port the game listens on and has to match the bridge's `--game-port`.

### 4. Connect the planner

In the planner, open the workspace menu (top right) → **In-game viewer**, turn on **Connect to the bridge**, and load a save. If the browser asks for permission to reach devices on your local network, allow it.

The status shows on the menu entry and as a dot on the workspace menu button: is the bridge running, has a game answered, and does the game know every item and recipe in your plan. **Troubleshoot…** in the same menu names the first step that is not working.

Then use **Send to Factorio** to send the plan, or turn on **Send after every change** to send it after each solve. A plan too large for the viewer is not sent. The planner reconnects on every page load until you turn **Connect to the bridge** off.

## If it does not connect

- **The badge stays on "No bridge" while the bridge runs.** The browser or an extension is blocking the connection. Allow the local network permission prompt that Chrome and Firefox show, and disable content blockers such as uBlock for the planner's site.
- **"No bridge", and the browser does not complain.** The bridge refuses web pages whose address it does not know. If you serve the planner from another address, for example `http://localhost:5173`, start the bridge with `--origin http://localhost:5173`.
- **The game says Disconnected.** Check that the bridge is running and that the game was launched with `--enable-lua-udp`. Then search `factorio-current.log` (in the game's user data folder, for example `~/Library/Application Support/factorio/` on macOS) for `Opening Lua UDP Socket failed: ... Address already in use`. That means another program holds the game's UDP port (a second Factorio, an old test listener). The game keeps running but cannot talk to the bridge. Close the other program, or pick another port with `--enable-lua-udp <PORT>` and the bridge's `--game-port <PORT>`.
- **"Game quiet" in the planner.** A paused game, a save being written and the title screen all show this: the game is not answering, which is expected.

## Bridge options

`factorio-planner-bridge --help` lists them. You rarely need any.

| Flag | Default | Meaning |
|---|---|---|
| `--game-port <PORT>` | `34198` | The UDP port the game listens on. Must match the launch option above |
| `--bridge-port <PORT>` | `34199` | The bridge's own port: the planner's WebSocket (TCP) and the mod's UDP replies. Must differ from the game port |
| `--origin <ORIGIN>` | `https://fmonniot.github.io`, `http://localhost:4000`, `http://127.0.0.1:4000`, `tauri://localhost`, `http://tauri.localhost` | A web origin allowed to open the WebSocket, written as the browser writes it (scheme, host, port, no path). Repeat the flag for several. Giving any replaces the defaults, so list the hosted planner again if you still use it |

The planner connects to `ws://127.0.0.1:34199/` by default; **Change** next to the address in the **In-game viewer** menu edits it.

If you start the bridge with another `--bridge-port`, tell the mod too: in the game, **Settings → Mod settings → Map**, set **Planner bridge port** (default `34199`). The same page has **Planner viewer: debug log**, which writes how long each send takes to `factorio-current.log`.

## For the curious

The wire formats are described in [spec/in-game-viewer-protocol.md](../spec/in-game-viewer-protocol.md), and the mod itself in [mod/README.md](../mod/README.md).
