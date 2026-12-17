# Nostromo user guide

Nostromo is a Herdr Desktop layout for moving between spaces and their agents. The **Navigation Panel** on the left shows where agents are working or waiting for input. The work area on the right shows the active tab’s terminal panes. Files, Changes and Activity share an optional inspector on the right edge. Space Details and the agent launcher open over the workspace.

## Install and select the layout

With Herdr Desktop installed and `herdr-app` on your PATH, run the installer from the repository root.

```sh
python3 install.py
```

The installer checks both bundled mods, installs the layout, theme, font and artwork, and merges the Nostromo shortcuts into the layout’s section of `keys.json`. It selects Nostromo if Herdr is running. Otherwise, open Herdr and choose **MU/TH/UR** in **Settings → Look**. Choose the default Herdr layout there to switch back. The command-line layout name is `nostromo`.

The installer honors `HERDR_APP_HOME` and preserves existing shortcuts in the Nostromo layout’s section of `keys.json`.

For arcade audio, run `python3 install.py --arcade-sounds`. A short rising [blip](mods/muthur-console/sounds/blip.mp3) signals that an agent finished. When an agent needs input, [three quick blips](mods/muthur-console/sounds/zap.mp3) rise in perfect fifths. Herdr shares these personal sound settings across layouts. Use **Settings → Alerts → Play** to preview either cue.

### Update an existing install

From the checkout you want to install, run `python3 install.py` again. If any installed files differ from the checkout, the installer lists them and stops before writing. Move the listed files to a backup folder outside Herdr’s configuration directory, then rerun the installer. After the update, reapply any customizations you want to keep.

## Use the Navigation Panel

When the last space closes, the work area shows the Nostromo crew insignia and a pulsing cursor. Press **⌘N** on macOS or **Ctrl+Shift+N** on Linux and Windows to create a space. In a small window, only the prompt and cursor appear.

The **USCSS NOSTROMO | NAVIGATION** masthead sits above the chart. Use **+** to create a space or the chevron to fold the Navigation Panel. The readout below the chart identifies the current lock. For a space it gives agent and pane counts. For an agent it shows the provider icon, thread title and status.

| On the chart | What it means |
| --- | --- |
| **Planet · S** | A space. At normal zoom, click the planet to focus its space. Right-click for Herdr’s space menu. |
| **Moon · A** | An agent. At normal zoom, click its moon to focus the agent. The reticle marks the lock and a vector connects the moon to its planet. |
| **Blinking cursor ▉** | A terminal without an agent. Its arrow points down toward its space’s planet. Multiple terminals form a numbered row above that planet. Click the cursor to focus that terminal. |
| **Rectangle · P** | A mod pane. Click it to focus that pane, including one on another tab. |
| **! INPUT** or **× ERROR** | Click the flag to focus the numbered agent that needs attention. The chart gives errors priority over input requests. |

Left-drag empty starfield to pull the chart horizontally or vertically. Scroll or pinch over the chart to zoom around the pointer. Scroll sideways or hold **Shift** while scrolling to pan. Nearby bodies travel farther across the glass than distant systems. Moons pass in front of and behind their planets, with thin ellipses tracing their orbits. When viewing older spaces, **↑** returns to the newest space.

A space keeps its planet and bearing across restarts. Rocky planets have tighter orbits, and some gas giants have rings. The fixed grid, starfield and drifting debris move at different rates as you pan. When you acquire an agent, its thread title, tracking reticle and parent tether identify the same moon as it moves.

## Inspect a space and launch an agent

1. On macOS, press **⌘⌥Enter** to center the focused agent or its space. Keep **⌘⌥** held and tap **Enter** again within about two seconds to open **Space Details**. With a mouse, zoom to at least **1.5×** and click a planet or moon once its orbit vectors appear.
2. **Space Details** shows the branch, machine, tab count, agent links, a wireframe orbital view, and the last 15 minutes of observed agent activity. Click an agent row or moon to select it. Double-click to return to its terminal. Under **Terminals**, shell panes follow the same numbering as the cursors above the planet. Each row shows its name, tab, terminal address and working directory. Type a number or click a row to select it, then press **Enter** or click **Zoom** to expand that pane. Double-clicking a row opens it directly.
3. Choose **+ Start Agent**. A smaller launcher opens over the orbital view. Pick an agent from **Installed Agents** for that space’s machine. Choose **Split right** or **Split down** to place it beside the selected agent. With no agent selected, the split uses a pane in the space’s active tab. **Expanded tab** opens a new tab in the same space.
4. Under **Model / Optional**, keep **Use agent default** or select a model from the scrollable list. Use **↑** and **↓** to move through the open list and **Enter** to select. Choose **Launch Agent** to start it, or **Back** to return to the orbital view.

**Cross-space communications.** A confirmed local `hc send` from Codex or a delivered Codex thread-to-thread message establishes a pulsing tether between the sender’s and receiver’s moons. A broad amber glow travels back and forth along each open tether. Each pair beats at a slightly different tempo. Each accepted send briefly brightens the line and carries a distinct packet dot toward its recipient. When several links are open, click the **1/2 ›** counter beside **COMMS** to cycle through them. Click the displayed pair to inspect its exchange. **↻ Replay** plays the latest recorded send in each direction on the selected link. Connections survive idle turns, help prompts and restarts for the same pair of agents.

When you switch spaces or agents, each half of the tether retracts into its moon. As the new target’s orbit rings return, the halves extend and meet again. The communication link stays open throughout the move.

When Codex resumes a different conversation in the same pane, address-only sends stay with the conversation that occupied the pane when they were observed.

From a local Codex agent, address a peer by its Codex thread ID or role alias. The relay resolves both active threads to their current Herdr panes and checks them again before delivery. A replacement pane can resume the same conversation and receive later sends at its new address. To let a new conversation take over a role, update the role’s thread ID in the relay role file. These examples use an alias you would define for your own project.

```sh
python3 "${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/muthur-agents/relay.py" resolve demo/reviewer
python3 "${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/muthur-agents/relay.py" send demo/reviewer 'Review the relay timing change.'
```

Codex thread UUIDs work directly. To use aliases, create `data/nostromo-relay-roles.json` under Herdr’s app home with a JSON object that maps aliases to exact Codex thread IDs. Each participant can use the same command for replies. A successful send records the actual target thread, pane lifetime, and receiver turn so Nostromo can animate that delivery. A missing or ambiguous endpoint returns an error. The relay uses the sending Codex thread’s existing Herdr access.

An automation can also establish a tether through a matching **RELAY/1** handshake. The sender writes `RELAY/1 HELLO <source> <destination> <nonce>` on its own line in a final reply. Deliver that line to the receiver as input. The receiver replies with `RELAY/1 ACK <source> <destination> <nonce>` on its own line. Use the two active Codex thread UUIDs in the same order and a fresh 32-character lowercase hexadecimal nonce for each exchange. When Nostromo finds all three records in local Codex history, Space Details shows **RELAY HANDSHAKE**. The automation owns its own delivery and recovery state.

In **Space Details → Cross-space links**, select a row to read the exchange. Each entry shows the time, direction, message when available, and Herdr’s receipt or refusal. **Peer ›** opens the other Space. Click **COMMS** in the Navigation Panel or use **Inspect Cross-Space Exchange** in the palette to go straight to an exchange. The recent log covers the last 512 items per identified sender within 24 hours. Message text is read on demand. The connection record stores endpoint identity, the last confirmed turn and timestamps separately from that log.

**Stop link** records an explicit stop for both directions and returns you to the Navigation Panel, where the tether retracts from both moons. Both agents can keep working. A subsequent accepted send establishes a new link. An agent can signal the same stop from the shell using the two local Herdr terminal addresses. For example, to close the link between `t12` and `t21`, run this command.

```sh
python3 "${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/muthur-agents/comms.py" --stop-between t12 t21
```

The orientation shortcut and Space Details both start model discovery in the background. For supported agents, the picker can show a saved list while it refreshes. Lists are scoped to the agent, machine and launch folder. The default model can launch during discovery. A specific model becomes launchable after a current lookup confirms it. If the refresh fails, use **Retry** or launch with the agent default.

Startup model discovery supports Claude Code, Codex, Pi, OpenCode, Grok, Antigravity and Hermes when installed. Hermes needs ACP support to report its catalog. Other agents with a launch command in Herdr use their configured defaults.

## Work in a terminal or inspector

Each pane has a header with its address, name and working directory. For agents, the header uses the foreground directory Herdr reports when available. A local Codex session’s saved workspace takes precedence when the lookup succeeds. A green edge marks keyboard focus. Use the header controls to **Split right**, **Split down**, **Zoom** or **Restore**, and **Close pane**. A pane can also display an **INPUT**, **ERROR** or **DONE** badge.

### Show the active agent session’s workspace

The pane header and the **Directory** field in Agent Details share the same workspace lookup. Pi, Grok Build and OpenCode can report their session’s workspace when it differs from the terminal’s working directory. Their optional adapters ship in `mods/muthur-console/workspace` under `HERDR_APP_HOME` (usually `~/.config/herdr-app`). Use that installed directory for the paths below. The adapters require `hc` and `python3` on the agent’s PATH.

- **Pi.** Start Pi with `pi --extension /absolute/path/to/workspace/pi-workspace.js`, or add that path to the `extensions` array in Pi’s settings. The extension reports when a session opens or switches. [Pi extensions](https://docs.pi.dev/latest/extensions)
- **Grok Build.** In `~/.grok/config.toml`, configure the command status line shown below. If you already use a command status line, keep its configuration before making this change. Restart Grok to load the command. [Grok status line](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/25-status-line.md)
- **OpenCode 2.** Add the full path to the installed `workspace/opencode` directory to the `plugins` array in `~/.config/opencode/cli.json` (or `$XDG_CONFIG_HOME/opencode/cli.json`). The plugin follows the session selected in that terminal. [OpenCode CLI plugins](https://opencode.ai/docs/cli/plugins)

```toml
[ui.status_line]
type = "command"
command = 'exec python3 -B "/absolute/path/to/workspace/grok-workspace.py"'
```

The adapters share the session ID and working directory with Herdr for display. Files and Changes continue to use the focused terminal’s folder.

The focused pane’s header also has **Files**, **Changes**, **Activity**, a gear for **Settings** and a computer icon for **Add machine**. When no pane has focus, Settings and Add machine appear in the expanded navigation masthead. **Toggle Activity** is also available in the command palette.

- **Files** opens a tree rooted at the focused pane’s working directory, with a fallback to the space folder. Expand a directory or select a file for a read-only text preview.
- **Changes** shows the working tree’s changed files and line counts. Select a file to inspect its diff. Entering a message and choosing **Commit** runs `git add -A` at the repository root, then commits all staged changes.
- **Activity → Agents** shows agents across your spaces with status indicators, provider icons and elapsed state times. Working agents have a phosphor box whose four lines dim one by one, then relight together. Switch between **Priority** and **Grouped by space** with the sort button. Hover a row to pin or unpin it, click an agent to focus its pane, and expand a helper tree to focus or peek at its workers. The **Helpers** setting in **Settings → Look** sets the starting fold state on Herdr 0.1.19. A helper waiting for input stays visible.
- **Activity → Timeline** shows the current space’s agent states over the last 15 minutes. Select a row to focus its agent. Space Details shows the same traces in a compact chart. Herdr 0.1.19 can supply the start time of a reported state. Earlier builds and cores without a timestamp use the time Nostromo observed the state.
- Select **INFO** on an agent row in Activity or Space Details to see its task, terminal, provider, machine and working directory. Branch, reported model and context usage appear when available. An assigned pane name leads the row. Details also show recently observed names and spaces. A Herdr session label lets this history follow a session between panes. Otherwise the history follows the pane's lifetime.
- Select the active inspector control again to close it, or select another control to switch views. The terminal and inspector share one scan-lined background, and their headers line up as the inspector is resized.

## Read an agent’s context

With **Herdr Context Facey** installed, select a supported local agent and look for **CTX** in the Navigation Panel readout. For a selected space, the readout uses its focused agent or its only agent. Click the reading to open **Context Explorer**. [Context Facey installation](https://github.com/no-complect/herdr-context-facey)

A percentage is the last reported input as a share of the model’s known context window. When only the token count is available, the readout shows that count. **SESSION** lets you choose a transcript when automatic matching is ambiguous. **REMOTE** identifies a session on another machine. This context integration recognizes Claude, Codex, Grok and Antigravity.

## Keyboard reference

| Action | Default shortcut |
| --- | --- |
| Focus spaces S1–S9 | **Ctrl + 1–9**. On macOS, **⌘⌥1–9** also works. |
| Focus agents A1–A9, pinned agents first | **Ctrl + Shift + 1–9**. On macOS, **Ctrl + ⌥ + 1–9** also works. |
| Reach contacts numbered 10 and above | On macOS, **⌘⌥0** for spaces or **Ctrl + ⌥ + 0** for agents. Repeat to advance. After the last contact, the sequence returns to 1. |
| Previous or next agent across tabs and split panes | On macOS, **⌘⌥[** or **⌘⌥]**. |
| Orient, then open Space Details | On macOS, **⌘⌥Enter**, then repeat on the same contact. **Orient Agent** in the command palette also centers a contact. |
| Fold or reopen the Navigation Panel | On macOS, **⌘⌥S**. |
| Toggle Files or Changes | On macOS, **⌘⌥F** or **⌘⌥C**. |
| Toggle Activity | On macOS, **⌘⌥A**. |
| Create a space | On macOS, **⌘N**, or use **+** in the navigation masthead on any platform. |
| Open the command palette | **⌘⇧P** on macOS or **Ctrl + Shift + P** with the standard keymap. |

## Rendering and artwork

The layout supports the Herdr Desktop 0.1.18 mod interface and uses agent state timestamps when available from 0.1.19. It bundles **Departure Mono** for interface text, terminals, file previews and diffs. Terminal size follows your Herdr settings. [Font license](mods/muthur-console/fonts/LICENSE) · [Provider icon license](mods/muthur-agents/providers/LICENSE)

The shared CRT glass ships with the layout. Per-glyph terminal bloom requires the optional renderer patch, a rebuilt Herdr Desktop 0.1.18, and `HERDR_CRT_BLOOM=1`. The installer includes the rendered pixel artwork. To regenerate those assets from `tools/artwork/`, run `python3 tools/render-pixel-art.py` with Pillow and the `resvg` CLI installed. [Native CRT bloom patch](patches/native-crt-bloom.patch)

## Run the test suite

From the repository root, run the unit and integration tests with Python 3.9+, Node.js 22.15+ and Git on your PATH. The tests use disposable Herdr profiles, temporary Git repositories, fixture agent CLIs, and a simulated Herdr window.

```sh
python3 tests/run.py
```

On a Mac with a graphical session and `herdr-app` on your PATH, add `--native` to run Herdr's native checks and install into a temporary profile. GitHub Actions runs the portable suite on macOS and Linux.

To check workspace switching against an installed Pi CLI, run the pane-header tests with `NOSTROMO_TEST_PI=pi` or set it to the executable's absolute path. The probe starts Pi offline with a disposable profile and reports whether opening and switching sessions also changed the process directory.

```sh
NOSTROMO_TEST_PI=pi node --test tests/agent-workspace.test.mjs
```

On macOS with `hc` and the provider CLI on your PATH, run the native workspace probes to compare the agent's active workspace with Herdr Core's foreground directory. The probes use disposable Git worktrees, a separate Core session, and provider profiles with external networking blocked. OpenCode uses a private loopback server.

```sh
python3 tests/provider_workspace_probe.py pi
python3 tests/provider_workspace_probe.py grok
python3 tests/provider_workspace_probe.py opencode
```

A `MISMATCH` exits with status 1. Pi and OpenCode cross-worktree resume, Pi's in-place session switch, and Grok's provider-created worktree reproduce a mismatch in Herdr’s foreground data. Add `--reports` to verify the corresponding adapter’s reports against the live foreground process and the actual session. Grok’s fresh launch controls can use Herdr’s directory when it already matches. An incomplete probe exits with status 2.
