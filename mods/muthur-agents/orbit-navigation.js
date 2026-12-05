import {
  agents,
  checking,
  closeOverlay,
  focused,
  layout,
  nextCommand,
  openOverlay,
  panes,
  run,
  setShared,
  shared,
  spaces,
  window as appWindow,
} from "herdr";

import { warmLaunchOptions } from "./agent-launch.js";
import { agentOrder } from "./field-model.js";
import { toggleWorkspacePanel } from "./workspace-panel.js";

export const orbitSelectionKey = "muthur.field.selection";
const inspectInterval = 2400;

let serial = 0;
let overflow = null;
let orientPress = null;

export function orbitSidebar() {
  const root = layout();
  const screens = root?.children?.find((node) => node.id === "screens") ?? root;
  return screens?.children?.find((node) => node.id === "sidebar");
}

export function orbitToken(now = Date.now()) {
  return now + "/" + ++serial;
}

export function revealOrbit() {
  const side = orbitSidebar();
  if (side?.hidden) run("layout.show", { id: "sidebar" });
  if (side?.size?.px < 160) {
    run("layout.resize", { id: "sidebar", px: shared("sidebar.width") || 304 });
  }
}

function toggleOrbit() {
  const side = orbitSidebar();
  if (!side) return;

  const width = side.size?.px ?? 304;
  if (side.hidden || width < 160) {
    revealOrbit();
    return;
  }

  setShared("sidebar.width", width);
  const window = appWindow();
  const macButtons = window?.platform === "macos" && !window.fullscreen;
  run("layout.resize", { id: "sidebar", px: macButtons ? 76 : 44 });
}

export function selectOrbitContact(kind, id, orient = false) {
  overflow = null;
  orientPress = null;
  revealOrbit();

  const commands = {
    space: ["space.select", { id }],
    agent: ["agent.focus", { terminal: id }],
    pane: ["pane.focus", { pane: id }],
  };
  const [command, args] = commands[kind];
  const token = orbitToken();

  setShared(orbitSelectionKey, {
    kind,
    id,
    orient,
    token,
  });
  run(command, args);
  return token;
}

export function focusOrbitAgent(address, overlay) {
  const agent = agents().find((entry) => entry.address === address);
  if (!agent) return false;

  if (overlay) closeOverlay(overlay);
  const sibling = panes().find(
    (pane) => pane.tab === agent.tab && pane.zoomed && pane.pane !== agent.pane,
  );
  if (sibling) run("pane.zoom", { pane: sibling.pane });
  selectOrbitContact("agent", address);
  return true;
}

export function zoomOrbitTerminal(contact, overlay) {
  const all = panes();
  const target = all.find((p) => p.pane === contact.pane && p.terminal === contact.terminal);
  if (!target || agents().some((a) => a.address === target.terminal)) return false;
  if (
    !spaces()
      .find((s) => s.id === contact.space)
      ?.tabs.some((tab) => tab.id === target.tab)
  )
    return false;

  if (overlay) closeOverlay(overlay);
  const siblings = all.filter((p) => p.tab === target.tab && p.pane !== target.pane);
  const zoomed = siblings.find((p) => p.zoomed);
  if (zoomed) run("pane.zoom", { pane: zoomed.pane });
  selectOrbitContact("pane", target.pane);
  if (siblings.length && !target.zoomed) run("pane.zoom", { pane: target.pane });
  return true;
}

function cycleOrbitAgent(direction) {
  const order = agentOrder(agents());
  if (!order.length) return;

  const focus = focused();
  const address = focus?.terminal ?? focus?.agent;
  const current = order.findIndex((agent) => agent.address === address);
  const next =
    current < 0
    ? direction > 0
      ? 0
      : order.length - 1
    : (current + direction + order.length) % order.length;

  focusOrbitAgent(order[next].address);
}

function orientContact(repeatable, cx) {
  const focus = focused();
  const space = spaces().find((entry) => entry.active);

  // The agent block can still show a contact from a different space.
  const address = focus?.shown ?? focus?.terminal ?? focus?.agent;
  const agent = agents().find((entry) => entry.space === space?.id && entry.address === address);
  const kind = agent ? "agent" : "space";
  const id = agent?.address ?? space?.id;
  const spaceId = agent?.space ?? space?.id;

  const now = Date.now();
  const previous = orientPress;
  orientPress = null;
  if (!id || !spaceId) return;

  // Layout commands receive a command name only. Treat two close presses
  // on the same target and pane as one gesture.
  if (
    repeatable &&
    previous &&
    now - previous.at <= inspectInterval &&
    previous.token === shared(orbitSelectionKey)?.token &&
    previous.id === id &&
    previous.kind === kind &&
    previous.pane === focus?.pane
  ) {
    openDetails(spaceId, agent?.address);
    return;
  }

  const token = selectOrbitContact(kind, id, true);
  if (repeatable) {
    orientPress = {
      kind,
      id,
      pane: focus?.pane,
      at: now,
      token,
    };
    warmLaunchOptions(space, cx, () => true, focus?.pane);
  }
}

function selectOverflow(kind, ids) {
  if (ids.length < 10) {
    overflow = null;
    return;
  }
  const previous = overflow?.kind === kind ? ids.indexOf(overflow.id) : -1;
  const next = previous >= 9 ? (previous + 1) % ids.length : 9;
  const id = ids[next];
  selectOrbitContact(kind, id);
  // Wrapping to the first contact ends the run.
  if (next >= 9) overflow = { kind, id };
}

// The status tools stay mounted when the field is hidden.
export function listenForOrbitCommands(cx) {
  if (checking()) return;
  cx.spawn(async (cx) => {
    for (;;) {
      const command = await nextCommand();
      if (command === "toggle-scope") {
        toggleOrbit();
        continue;
      }
      if (
        command === "toggle-files" ||
        command === "toggle-changes" ||
        command === "toggle-activity"
      ) {
        toggleWorkspacePanel(command.slice("toggle-".length));
        continue;
      }
      if (command === "replay-comms" || command === "inspect-comms") {
        revealOrbit();
        setShared(
          command === "replay-comms" ? "muthur.comms.replay" : "muthur.comms.inspect",
          Date.now(),
        );
        continue;
      }
      if (command === "new-space") {
        revealOrbit();
        setShared(orbitSelectionKey, {
          kind: "new-space",
          existing: spaces().map((s) => s.id),
          token: orbitToken(),
        });
        run("space.new", {});
        continue;
      }
      if (command === "next-contact" || command === "previous-contact") {
        cycleOrbitAgent(command === "next-contact" ? 1 : -1);
        continue;
      }
      if (command === "orient-agent" || command === "orient-once") {
        orientContact(command === "orient-agent", cx);
        continue;
      }

      const key = /^(space|agent)-([0-9])$/.exec(command);
      if (!key) continue;

      const [, kind, digit] = key;
      const n = Number(digit);
      if (n === 0) {
        const ids =
          kind === "space"
          ? spaces()
              .sort((a, b) => a.index - b.index)
              .map((s) => s.id)
          : agentOrder(agents()).map((a) => a.address);
        selectOverflow(kind, ids);
      } else if (kind === "space") {
        const space = spaces().find((s) => s.index === n);
        if (space) selectOrbitContact("space", space.id);
      } else {
        const agent = agentOrder(agents())[n - 1];
        if (agent) selectOrbitContact("agent", agent.address);
      }
    }
  });
}

export function openDetails(space, agent = null, launcher = null, pair = null) {
  const size = launcher ? { width: launcher.width } : { width: 0.84, height: 0.92 };
  openOverlay({
    mod: "muthur-agents",
    kind: "dialog",
    frame: "none",
    ...size,
    props: {
      station: "details",
      space,
      agent,
      launcher,
      pair,
    },
  });
}

export function activateOrbitContact(c, inspect) {
  if (!inspect || c.kind === "pane") return selectOrbitContact(c.kind, c.id);
  orientPress = null;
  openDetails(c.space, c.kind === "agent" ? c.id : null);
}
