# Nostromo

Nostromo puts you at the navigation console of a modified Lockmart CM-88B Bison M-Class star freighter. On the blue CRT, a field of nebular debris drifts past distant stars. Planets mark your spaces, moons mark your agents, and amber signals show when agents communicate across spaces. Live terminals fill the right side, with a retractable inspector for Files, Changes and Activity. The chart’s lock and alert flags let you move between agents while keeping their workspace in view.


![Nostromo promotional artwork showing the Navigation Panel on a retro spacecraft console](preview.png)

## What you see

- **Navigation Panel.** Start at 304 px wide, with a 37 px masthead marked **USCSS NOSTROMO | NAVIGATION**. Give the masthead a new-space button and a fold control. Set the chart into rounded blue-black glass (`#04121a`) with cyan (`#a1e7f4`) marks, a faint depth grid and layered star and debris artwork. Below it, reserve space for a COMMS strip and a readout showing the current lock, contact name and status. Show the provider mark for an agent and counts of agents and panes for a space.

- **Terminal workspace.** Set Departure Mono for both terminal and interface text. Use a near-black green base (`#010703`), phosphor text (`#a6ffae`) and transparent terminal surfaces over one shared scan-lined texture. Inset the workspace 5 px, separate panes with 4 px gaps and paint a mint border (`#66c377`) on the focused pane. Give each pane a persistent 32 px header showing its address, program or pane name, working directory and state. Keep split, zoom and close controls in the header, with Files, Changes, Activity, Settings and Add machine on the focused pane.

- **Inspector and overlays.** Start with the right inspector hidden. When open, it occupies 368 px by default, with a 280–900 px resize range. Files shows a directory tree and a read-only file preview. Changes shows Git status, line counts and a diff. Activity opens on the Agents list across all spaces. Its Timeline tab shows one stepped trace per agent in the active space. Space Details overlays the workspace with an orbital diagram, machine and branch details, compact activity traces and terminal rows. Agent Launch opens over Space Details.

## How it behaves

- Click a planet to focus its space, a moon to focus its agent, a blinking cursor to focus a shell, or a rectangular contact to focus a mod pane. Right-click a planet for the space menu. Empty-glass drag pans the chart. Scroll or pinch to zoom around the pointer, and scroll horizontally or hold Shift while scrolling to pan. At 1.5× zoom, once orbit vectors appear, clicking a planet or moon opens Space Details. Hover a contact for its label.

- Keep planet profiles and bearings stable across restarts. Draw moons in front of or behind their parent as they orbit, and move foreground debris more than distant stars during a pan. When the lock changes, move the camera to the contact and stage its reticle, leader and nameplate. Scroll selected agent titles longer than 20 characters. Fold the Navigation Panel to 76 px on macOS or 44 px elsewhere and restore its last expanded width on the next toggle.

- A selected working agent reads **WORKING** in bright green. An idle agent reads **IDLE** in muted green. A finished agent reads **DONE** in pale green and gets a pane badge until Herdr marks it seen. A blocked agent reads **INPUT** in orange. An error reads **ERROR** in red. Show a clickable `! INPUT` or `× ERROR` flag for the highest-priority alert, with errors first. The flag focuses that agent.

- Toggle the active Files, Changes or Activity button to close the inspector. Click another button to switch its contents. Open a file or diff with a click. Select an Activity row to focus its agent. In Space Details, select an agent from the list, its moon or its activity trace, then double-click to return to its terminal. Shell rows use the same numbering as the cursors on the chart. Select one by click or number, then use **Zoom** or Enter. Use **+ Start Agent** to pick an installed agent, an optional startup model, and a split or new tab.

- Give the Agents list Herdr’s Priority and Grouped by space views, counts, state marks and elapsed times. Mark working agents with a pulsing status bar and a phosphor box. Its four lines dim from bottom to top until one is lit, then relight together. Use the same box on working rows in Timeline. Hover for pin and unpin controls. Keep helper trees foldable and automatically show helpers waiting for input. Click a worker to focus its pane or peek at its terminal. Remember the Activity tab selection and helper folds.

- Bind Ctrl+1–9 to spaces and Ctrl+Shift+1–9 to agents. On macOS, add Command+Option+1–9 for spaces and Ctrl+Option+1–9 for agents, with the corresponding 0 shortcut cycling contacts 10 and above. Command+Option+[ and ] cycle agents. Command+Option+F, C and A toggle Files, Changes and Activity. Command+Option+Enter centers the current contact. A second press on the same contact within about two seconds opens Space Details.

- An accepted send from a local Codex CLI agent to an identifiable agent in another space opens a tether that stays up through idle turns. The receiving agent can use any provider Herdr runs. A heartbeat travels in both directions, and each accepted send animates a packet toward its recipient. Cycle active pairs at COMMS, then inspect an exchange or replay its latest sends. Stop link retracts the tether until another accepted send opens it.

## Built from

- Build the JSON tree as `root → screens(sidebar, work), workspace-controls`. Within `sidebar`, use `brand` and `field`. Within `work → work-body`, place the active tab in `main` beside `panel → panel-body(files, changes, activity)`. Make `panel-body` a stack and keep the inspector hidden initially. Keep `workspace-controls` at zero height to collect activity and remember which inspector each space opened. The layout uses `themes/nostromo.json`. The installer copies `preview.png` to `layouts/nostromo.png` in the app home for the layout picker. [Layout](layouts/nostromo.json) · [Inspector state](mods/muthur-agents/workspace-panel.js)
- `muthur-agents` uses `station: field` for the Navigation Panel, `status` for workspace activity and `details` for the overlay. Its `field-model.js` computes bearings, camera movement and contact geometry. `field.js` owns the chart state and `orbit-drawing.js` builds the visual layers. `orbit-navigation.js` handles contact focus, keyboard commands and opening Space Details. `details.js`, `agent-launch.js` and `comms.js` handle the overlay, launcher and communications. `agent-catalog.js` discovers agents and caches their available models. Use `agents()`, `spaces()`, `terminals()`, `panes()`, `focused()` and `layout()` as live inputs. Send focus and launch actions through `agent.focus`, `space.select`, `pane.focus`, `pane.zoom`, `pane.split` and `tab.new`. Use `openOverlay` for details and the shipped `menu` mod’s space view. [Agents mod](mods/muthur-agents/)

- Add the `activity` station to `muthur-agents`. Adapt Herdr 0.1.19’s shipped agent list and sort menu for the inspector. Use Nostromo’s provider artwork for recognized agents and helpers. Give Agents and Timeline their own views in that inspector. Share the 15-minute history and stepped traces with Space Details. Use native `agents().since` when it corresponds to the observed state. Fall back to the observation time and break the trace when the agent disappears. [Activity view](mods/muthur-agents/activity-view.js) · [Agents list adaptation](mods/muthur-agents/activity-agents.js)

- Give Activity and Space Details the same **INFO** control and agent details view. Show the assigned name, task, status, provider, terminal, space and machine, with branch, directory, model and context usage when available. Record observed name and space changes against the session label when supplied, or the pane's lifetime. [Agent details](mods/muthur-agents/agent-details.js)

- `muthur-console` uses `station: mast`, `pane`, `files` and `changes`, with `panel_tools: true` on pane headers. Use `layout.select`, `layout.show` and `layout.hide` for the inspector stack. Use the shipped Add machine mod and the shipped pane, tabs and settings icons. Use the Navigation Panel for space navigation. [Console mod](mods/muthur-console/)

- Ship the pixel planet, moon, star and debris layers under `mods/muthur-agents/pixels/` and the CRT texture, glyphs, font and audio under `mods/muthur-console/`. Use the tracked assets for a regular installation. The artwork regeneration tools are for development. [Font license](mods/muthur-console/fonts/LICENSE) · [Provider icon license](mods/muthur-agents/providers/LICENSE)

- Files and Changes use `readTextFile`, `watchFolder`, Git and the machine’s shell to inspect the focused workspace, including connected machines. Changes stages and commits the whole Git working tree when the user chooses Commit. The launcher uses Herdr’s `exec` to query the installed agent CLIs on the launch machine and caches the catalog under the app home. The Codex helpers invoke `python3`, `ps` and `hc` and read local Codex state and history databases. The communications view loads message bodies when someone selects a pair and keeps link identities and timestamps in the app home. The optional Context Facey mod reads supported local transcripts. The Nostromo mods make no direct HTTP requests. Installed agent commands can use their own network connections.

## Watch out

- The build uses the Herdr Desktop 0.1.18 mod interface and can use native activity timestamps on 0.1.19. For a complete install, use `python3 install.py` from the repository root with `herdr-app` on `PATH`. The installer stages and checks the bundled mods, copies the layout and theme, and merges layout-scoped shortcuts. Keep the shipped font and theme alongside the mods. In Settings → Look the layout title is **MU/TH/UR**. The command-line name is `nostromo`. [Installation](README.md#install)

- The chart is driven by live Herdr data. Keep shell and mod panes distinct from agents. Persist bearings by contact identity and keep the status readout height stable as extra context or COMMS data arrives. Test interaction and later renders in the window as well as the initial `herdr-app check`.

- Communications depend on local Codex receipts and identifiable endpoints. Use the launcher’s **Use agent default** while a model catalog loads or when a provider offers no catalog. The context meter requires Context Facey. Native per-glyph bloom requires the optional renderer patch. Arcade sounds are an opt-in that updates Herdr’s app-wide alert settings. [User guide](GUIDE.md)

## Done when

- A clean install loads both mods and selects Nostromo without layout errors. The bundled theme, Departure Mono and its three main regions render in the desktop window.

- With two spaces and several terminals, planet, moon and shell selection follows live Herdr focus. A blocked agent’s flag stays reachable, and opening Space Details lets you select its agent and shell rows.

- Files and Changes use the focused pane’s directory and switch within the shared inspector. Activity sorts agents by priority or space, opens workers in peek, and focuses or pins an agent. Its Timeline follows the active space and uses the same traces as Space Details. All three launch placements open in the intended space.

- Open the same agent details from Activity and Space Details. Verify that a renamed pane shows its new name and that a labeled session retains its history when opened in another pane on the same machine.

- Accepted cross-space sends animate in the correct direction. Replay never sends a message, and Stop link retracts only the selected pair. Run the unit and integration tests for the full layout. [Test commands](GUIDE.md#run-the-test-suite)
