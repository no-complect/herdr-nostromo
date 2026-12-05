# Herdr Nostromo

Take the navigator’s seat aboard a modified Lockmart CM-88B Bison M-Class star freighter. Distant stars glow through blue CRT glass, a field of nebular debris drifts across the grid, and amber signals travel between moons.

**Nostromo** is a Herdr Desktop layout inspired by 1970s industrial science fiction. Your spaces are planets and your agents are their moons. Select a contact in the Navigation Panel to jump to its terminal, or open Activity beside Files and Changes to see what the crew is doing.

Nostromo works with the agent CLIs Herdr recognizes. The demos feature Claude Code and Codex CLI, and the launcher also supports tools such as Pi and OpenCode. [Agent launcher and model support](GUIDE.md#inspect-a-space-and-launch-an-agent)

[Watch the full flight demo (MP4)](media/space-to-agent.mp4?raw=1) · [Explore the feature clips](#explore-nostromo)

![Nostromo promotional artwork showing the Navigation Panel on a retro spacecraft console](preview.png)

## Install

Use Herdr Desktop 0.1.18 or newer. Herdr 0.1.19 supplies native agent state timestamps for Activity and Space Details. Install Python 3.9 or newer and make sure `herdr-app` is on your PATH.

```sh
git clone https://github.com/no-complect/herdr-nostromo.git
cd herdr-nostromo
python3 install.py
```

The installer checks both bundled mods, installs the layout, theme, artwork and shortcuts, and selects Nostromo if Herdr is running. If Herdr was closed, open it and select **MU/TH/UR** in **Settings → Look**. The command-line layout name is `nostromo`.

The mods run local programs and can inspect files in the active workspace, including on a connected machine. On-demand model discovery calls installed agent CLIs. The local Codex CLI integration reads thread and receipt databases and shows message text when you inspect a pair. See the recipe for program and data access details. [Nostromo recipe](RECIPE.md#built-from)

## Explore Nostromo

### Fly the Navigation Panel

Center the current contact with **Cmd + Option + Enter**. Scroll or pinch to pull back and watch the starfield open up. Nearby nebular debris slides faster than the distant stars, and moons pass in front of or behind their planets.

![The view pulls back from a ringed planet and its agent moon as the stars and debris move at different speeds](media/navigation-parallax.webp)

[Watch the Navigation Panel fly-out (MP4)](media/navigation-parallax.mp4?raw=1)

### Open Space Details

1. Focus a space by clicking its planet at normal zoom or pressing **Ctrl + 1–9**. To zoom in on the planet, focus a shell in that space and press **Cmd + Option + Enter** on macOS. With an agent focused, the same shortcut centers and zooms in on its moon.
2. Keep **Cmd + Option** held and tap **Enter** again within about two seconds, without changing focus. **Space Details** opens with a wireframe globe, agent links, a 15-minute activity trace, and any cross-space exchanges. With a mouse or trackpad, scroll or pinch to zoom in until orbit lines appear (at least **1.5×**), then click a planet or moon to open the same view.
3. Select an agent row or its moon in Space Details. Choose **INFO** to see its task, workspace, and recent name and space changes, or double-click the agent to jump to its terminal.

![The Space Details wireframe globe rotates while a Claude Code agent travels in orbit beside its activity trace](media/space-details.webp)

[Watch the Space Details globe (MP4)](media/space-details.mp4?raw=1)

Drag the empty starfield to pan. When you focus a contact, its reticle flashes, a line extends toward its label, and the nameplate lights up.

### Watch agents communicate across spaces

Herdr's `hc send` works with any agent provider. Note the receiving terminal's address in its pane header and use it in place of `t21`. The `--json` flag returns the receipt as JSON.

```sh
hc send --json t21 "The handoff is ready."
```

To see Nostromo's amber tether and moving packet, run the command from a local Codex CLI agent to an agent in another space. Nostromo reads the confirmed send from the sender's local Codex history. Any agent CLI running in Herdr can receive the send, as Claude Code does in the demo.

If the moons are offscreen, zoom out and pan until you can see both. Click the pair beside **COMMS** to read the exchange or choose **↻ Replay** to watch the packet again. Use the counter to cycle between pairs. You can also inspect the pair under **Space Details → Cross-space links**. [More ways to connect agents](GUIDE.md#inspect-a-space-and-launch-an-agent)

![Three amber tethers light up as message packets travel between agent moons in different spaces](media/cross-space-links.webp)

[Watch the cross-space message exchange (MP4)](media/cross-space-links.mp4?raw=1)

### Check agent activity

Press **Cmd + Option + A** or click the Activity icon next to Files and Changes. In **Agents**, watch the four lines of a working agent’s phosphor indicator dim one by one and relight together. **Timeline** shows the current space’s last 15 minutes of agent state changes. Click an agent to return to its terminal, or click **! INPUT** in the Navigation Panel to jump to an agent waiting for input.

![Activity shows Claude Code and Codex CLI agents in the same roster, then the selected space’s fifteen-minute timeline](media/activity.webp)

[Watch Agents and Timeline in Activity (MP4)](media/activity.mp4?raw=1)

## Keyboard shortcuts

**Option (⌥)** is labeled **Alt** on some keyboards. Nostromo installs the Cmd and Option shortcuts on macOS.

| Action | Shortcut |
| --- | --- |
| Zoom and center the focused planet or moon | **Cmd + Option + Enter** |
| Open Space Details | **Cmd + Option + Enter**, then repeat on the same contact |
| Fold or reopen the Navigation Panel | **Cmd + Option + S** |
| Toggle Activity, Files, or Changes | **Cmd + Option + A**, **F**, or **C** |
| Focus a numbered space | **Ctrl + 1–9**, or **Cmd + Option + 1–9** on macOS |
| Focus a numbered agent | **Ctrl + Shift + 1–9**, or **Ctrl + Option + 1–9** on macOS |
| Cycle to the previous or next agent | **Cmd + Option + [** or **Cmd + Option + ]** |
| Create a space | **Cmd + N**, or click **+** in the Navigation Panel |
| Open the command palette | **Cmd + Shift + P** on macOS or **Ctrl + Shift + P** with the standard keymap |

The command palette also offers **Orient Agent**, **Toggle Activity**, and **Replay Cross-Space Sends**. [Full keyboard reference](GUIDE.md#keyboard-reference)

## Launch your first agent

1. Open **Space Details** for the target space and choose **+ Start Agent**.
2. Choose an installed agent, then pick **Split right**, **Split down**, or **Expanded tab**.
3. Pick a startup model or keep **Use agent default**, then select **Launch Agent**. Its moon appears in the Navigation Panel.

![From Space Details, Start Agent opens a chooser for the agent CLI, pane placement, and startup model](media/agent-launch.webp)

[Watch the Space Details launcher (MP4)](media/agent-launch.mp4?raw=1)

The launcher lists the agent CLIs installed on the selected machine. The clip shows Claude Code, Codex CLI, Pi, OpenCode, Cursor, Grok, Antigravity, and Hermes.

Earth, Calpamos, and Alpha Caeli V each acquire a planet lock. Luna and LV-426 enter orbit as Codex CLI agents, and Alpha Caeli Vb joins them as a Claude Code agent. Watch their signals travel across all three tethers. The clips use scripted agents, sample model catalogs, and sample activity history in Herdr.

![Nostromo creates three named spaces and acquires their Codex CLI and Claude Code agent moons](media/space-to-agent.webp)

## Optional additions

### Arcade notification sounds

The standard install keeps your current Herdr sounds. To use Nostromo’s cues, run this from the repository root.

```sh
python3 install.py --arcade-sounds
```

This sets Herdr’s **agent finished** and **agent needs input** sounds across all layouts. Preview them in **Settings → Alerts**.

### Context meter and terminal bloom

For the **CTX** meter and Context Explorer, install [Herdr Context Facey](https://github.com/no-complect/herdr-context-facey).

The optional terminal renderer patch adds phosphor glow to individual glyphs. Apply it to the Herdr Desktop 0.1.18 source with `git apply /path/to/native-crt-bloom.patch`, build Herdr, and run that build with `HERDR_CRT_BLOOM=1`. [Native CRT patch](patches/native-crt-bloom.patch)
