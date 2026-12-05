import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { div, host, nodes, words } from "./support/herdr.mjs";
import "./support/register.mjs";

const { Field } = await import("../mods/muthur-agents/field.js");
const { SpaceDetails } = await import("../mods/muthur-agents/details.js");
const { activitySegments, observeActivity } =
  await import("../mods/muthur-agents/details-activity.js");
const { ActivityInspector, activityTimeline } =
  await import("../mods/muthur-agents/activity-view.js");
const { AgentDetails, agentLocationHistory, observeAgentLocations } =
  await import("../mods/muthur-agents/agent-details.js");
const { WorkspacePanels, toggleWorkspacePanel } =
  await import("../mods/muthur-agents/workspace-panel.js");
const { CrossSpaceComms } = await import("../mods/muthur-agents/comms.js");
const { commRoutes, SendTraffic, transitMs } = await import("../mods/muthur-agents/comms-model.js");
const { selectOrbitContact } = await import("../mods/muthur-agents/orbit-navigation.js");
const A = "t3",
  B = "t5";
const receipt = (source = A, dest = B, at = 1000, turn = 12) => ({
  source,
  dest,
  at,
  sent: 1,
  refused: 0,
  last: "sent",
  accepted: [
    {
      id: source + at,
      at,
      turn,
    },
  ],
});
const refusal = {
  ...receipt(),
  sent: 0,
  last: "refused",
  refused: 1,
  accepted: [],
};
const cx = {
  notify() {},

  stop_propagation() {},

  focus_handle: () => ({ focus() {} }),
  timer: { after: () => ({ cancel() {} }) },
};
let contacts;
beforeEach(() => {
  localStorage.clear();
  host.checking = false;
  host.visible = true;
  host.overlays = [];
  delete host.run;
  delete host.hc;
  delete host.props;
  delete host.closeOverlay;
  delete host.layout;
  delete host.layoutOptions;
  delete host.shared;
  host.spaces = [A, B].map((id, i) => ({
    id: "s" + id,
    name: "Space " + id,
    index: i + 1,
    tabs: [{ id: "tab" + id }],
    active: !i,
  }));
  host.agents = [A, B].map((id) => ({
    address: id,
    app: "codex",
    title: id,
    pane: "p" + id,
    space: "s" + id,
    tab: "tab" + id,
    status: "idle",
  }));
  host.panes = host.agents.map((a) => ({
    terminal: a.address,
    pane: a.pane,
    tab: a.tab,
    cwd: "/project",
  }));
  host.terminals = [A, B].map((address, i) => ({
    address,
    turn: 19,
    created_ms: 80 + i,
    foreground: { pid: 800 + i, cwd: "/project" },
  }));
  contacts = host.agents.map((a) => ({
    kind: "agent",
    id: a.address,
    code: "A" + a.address.slice(1),
    space: a.space,
    status: a.status,
  }));
});

test("activity uses the native state timestamp and shows when a done agent was seen", () => {
  const now = 1_000_000;
  const agent = {
    address: "native-timing",
    status: "working",
    since: now - 60_000,
  };
  observeActivity([agent], new Set(), now);
  observeActivity(
    [
      {
        ...agent,
        status: "done",
        since: now + 3_000,
      },
    ],
    new Set(),
    now + 4_000,
  );
  observeActivity(
    [
      {
        ...agent,
        status: "idle",
        since: now + 3_000,
      },
    ],
    new Set(),
    now + 9_000,
  );

  assert.deepEqual(activitySegments(agent.address, now + 10_000), [
    {
      from: now - 60_000,
      to: now + 3_000,
      state: "working",
    },
    {
      from: now + 3_000,
      to: now + 9_000,
      state: "done",
    },
    {
      from: now + 9_000,
      to: now + 10_000,
      state: "idle",
    },
  ]);
});

test("activity preserves a visibility gap and falls back when native timing is missing", () => {
  const now = 1_010_000;
  const agent = { address: "legacy-timing", status: "working" };
  observeActivity([agent], new Set(), now);
  observeActivity([], new Set([agent.address]), now + 1_000);
  observeActivity([{ ...agent, since: now }], new Set(), now + 3_000);

  assert.deepEqual(activitySegments(agent.address, now + 4_000), [
    {
      from: now,
      to: now + 1_000,
      state: "working",
    },
    {
      from: now + 3_000,
      to: now + 4_000,
      state: "working",
    },
  ]);
});

test("activity retains known identity across a partial report and resets when the terminal is recreated", () => {
  const now = 1_020_000;
  const agent = {
    address: "reused-terminal",
    pane: "p1",
    status: "working",
    since: now - 50,
  };
  const terminal = {
    address: agent.address,
    created_ms: 1,
    labels: { "agent.session": "same" },
  };
  const faults = new Set();
  observeActivity([agent], faults, now, [terminal]);
  observeActivity([{ ...agent, status: "idle" }], faults, now + 100, [{ address: agent.address }]);
  assert.deepEqual(activitySegments(agent.address, now + 200), [
    {
      from: now - 50,
      to: now + 100,
      state: "working",
    },
    {
      from: now + 100,
      to: now + 200,
      state: "idle",
    },
  ]);

  observeActivity([agent], faults, now + 200, [{ ...terminal, created_ms: 2 }]);
  assert.deepEqual(activitySegments(agent.address, now + 300), [
    {
      from: now + 200,
      to: now + 300,
      state: "working",
    },
  ]);
});

test("activity preserves a moving session and uses the pane to distinguish unlabeled replacements", () => {
  const now = 1_030_000;
  const reported = {
    address: "moving-session",
    pane: "p1",
    status: "working",
  };
  const unlabeled = {
    address: "unlabeled-pane",
    pane: "p2",
    status: "working",
  };
  const terminal = {
    address: reported.address,
    created_ms: 1,
    labels: { "agent.session": "session" },
  };
  const faults = new Set();
  observeActivity([reported, unlabeled], faults, now, [terminal]);
  observeActivity(
    [
      {
        ...reported,
        pane: "p3",
        status: "idle",
      },
      {
        ...unlabeled,
        pane: "p4",
        status: "idle",
      },
    ],
    faults,
    now + 100,
    [terminal],
  );

  assert.deepEqual(activitySegments(reported.address, now + 200), [
    {
      from: now,
      to: now + 100,
      state: "working",
    },
    {
      from: now + 100,
      to: now + 200,
      state: "idle",
    },
  ]);
  assert.deepEqual(activitySegments(unlabeled.address, now + 200), [
    {
      from: now + 100,
      to: now + 200,
      state: "idle",
    },
  ]);
});

test("Activity toggles independently of Herdr’s Files and Changes preferences", () => {
  host.shared = { "workspace.panels": ["changes"] };
  const body = {
    id: "panel-body",
    active: "changes",
    children: ["files", "changes", "activity"].map((id) => ({ id })),
  };
  const panel = {
    id: "panel",
    hidden: true,
    children: [body],
  };
  host.layout = { children: [panel] };
  const calls = [];
  host.run = (...args) => calls.push(args);

  toggleWorkspacePanel("files");
  toggleWorkspacePanel("activity");
  assert.deepEqual(calls.splice(0), [
    ["layout.select", { stack: "panel-body", child: "activity" }],
    ["layout.show", { id: "panel" }],
  ]);
  Object.assign(panel, { hidden: false });
  Object.assign(body, { active: "activity" });
  toggleWorkspacePanel("activity");
  assert.deepEqual(calls, [["layout.hide", { id: "panel" }]]);
});

test("switching spaces restores the saved inspector without recording the departing space’s panel", () => {
  const [flight, telemetry] = host.spaces;
  const body = {
    id: "panel-body",
    active: "activity",
    children: ["files", "changes", "activity"].map((id) => ({ id })),
  };
  const panel = {
    id: "panel",
    hidden: false,
    children: [body],
  };
  host.layout = { children: [panel] };
  const calls = [];
  host.run = (...args) => calls.push(args);
  const workspace = new WorkspacePanels();

  workspace.sync();
  flight.active = false;
  telemetry.active = true;
  workspace.sync();
  workspace.sync();
  assert.deepEqual(calls.splice(0), [["layout.hide", { id: "panel" }]]);
  assert.deepEqual(JSON.parse(localStorage.getItem("panels")), { [flight.id]: "activity" });

  panel.hidden = true;
  workspace.sync();
  panel.hidden = false;
  body.active = "files";
  workspace.sync();
  assert.deepEqual(JSON.parse(localStorage.getItem("panels")), {
    [flight.id]: "activity",
    [telemetry.id]: "files",
  });

  telemetry.active = false;
  flight.active = true;
  workspace.sync();
  assert.deepEqual(calls, [["layout.select", { stack: "panel-body", child: "activity" }]]);
});

test("a delayed restore from a departed space cannot replace the active space’s saved inspector", () => {
  const [first, second] = host.spaces;
  const third = { id: "third", active: false };
  host.spaces.push(third);
  const body = {
    id: "panel-body",
    active: "activity",
    children: ["files", "changes", "activity"].map((id) => ({ id })),
  };
  const panel = {
    id: "panel",
    hidden: false,
    children: [body],
  };
  host.layout = { children: [panel] };
  const calls = [];
  host.run = (...args) => calls.push(args);
  const saved = {
    [first.id]: "activity",
    [second.id]: "changes",
    [third.id]: "activity",
  };
  localStorage.setItem("panels", JSON.stringify(saved));
  const workspace = new WorkspacePanels();

  workspace.sync();
  first.active = false;
  second.active = true;
  workspace.sync();
  assert.equal(calls[0][1].child, "changes");

  second.active = false;
  third.active = true;
  workspace.sync();
  body.active = "changes";
  workspace.sync();

  assert.deepEqual(JSON.parse(localStorage.getItem("panels")), saved);
  assert.deepEqual(calls.at(-1), ["layout.select", { stack: "panel-body", child: "activity" }]);
  body.active = "activity";
  workspace.sync();
  assert.deepEqual(JSON.parse(localStorage.getItem("panels")), saved);
});

test("the Activity inspector and compact timeline select the same contact", () => {
  const picks = [];
  contacts[0].status = "working";
  const options = {
    members: contacts,
    selected: A,
    select: (id, _cx, clicks) => picks.push([id, clicks]),
    now: Date.now(),
  };
  const inspector = activityTimeline({
    ...options,
    identify: (contact) => `Agent ${contact.code}`,
  });
  const compact = activityTimeline(options);

  assert.ok(words(inspector).includes("Agent A3"));
  assert.ok(
    nodes(inspector).some(
      (node) => node.props.source?.[0] === "mods/muthur-agents/pixels/activity-working.gif",
    ),
  );
  for (const graph of [inspector, compact]) {
    const row = nodes(graph).find((node) => node.props.id?.[0] === `activity-${A}`);
    row.props.on_click[0]({ click_count: 1 }, cx);
  }
  assert.deepEqual(picks, [
    [A, 1],
    [A, 1],
  ]);
});

test("Activity shows native agent counts, animated working state, and a persistent Timeline view", () => {
  host.checking = true;
  host.shared = { "agents.sort": "grouped" };
  Object.assign(host.agents[0], {
    status: "working",
    since: Date.now() - 180_000,
    program: { icon: "icons/herdr.png" },
  });
  Object.assign(host.agents[1], {
    status: "blocked",
    app: "other",
    program: { icon: "icons/other.png" },
  });
  const inspector = new ActivityInspector(cx);
  const render = () => inspector.render(32, () => div().child("TIMELINE TEST"));
  const view = render();
  const byId = (id) => nodes(view).find((node) => node.props.id?.[0] === id);
  assert.ok(words(view).includes("2 AGENTS"));
  assert.ok(words(view).includes("1 NEEDS YOU"));
  const working = byId(`agent-${A}`);
  assert.ok(
    nodes(working).some(
      (node) => node.props.source?.[0] === "mods/muthur-agents/pixels/providers/codex.png",
    ),
  );
  assert.ok(nodes(byId(`agent-${B}`)).some((node) => node.props.source?.[0] === "icons/other.png"));
  assert.ok(
    nodes(working).some(
      (node) => node.props.source?.[0] === "mods/muthur-agents/pixels/activity-working.gif",
    ),
  );
  assert.ok(byId(`activity-status-${A}`).props.loop);
  assert.ok(words(working).includes("3m"));
  byId("activity-agent-sort").props.on_click[0]({}, cx);
  assert.deepEqual(host.overlays[0].props, { sortMenu: true });

  byId("activity-mode-timeline").props.on_click[0]({}, cx);
  assert.ok(words(render()).includes("TIMELINE TEST"));
  const reopened = new ActivityInspector(cx);
  assert.ok(
    words(reopened.render(32, () => div().child("TIMELINE TEST"))).includes("TIMELINE TEST"),
  );
});

test("Activity keeps blocked helpers visible and opens workers without panes in peek", () => {
  host.checking = true;
  host.layoutOptions = { helpers: "folded" };
  host.agents[0].status = "working";
  host.terminals.push({
    address: "worker",
    parent: A,
    state: "live",
    status: "blocked",
    name: "Spectrometer",
    report: { app: "claude-code" },
    program: { icon: "icons/herdr.png" },
  });
  const commands = [];
  host.run = (...args) => commands.push(args);
  const inspector = new ActivityInspector(cx);
  const render = () => inspector.render(32, () => div());
  const helper = nodes(render()).find((node) => node.props.id?.[0] === `helper-${A}-worker`);
  assert.ok(helper);
  assert.ok(
    nodes(helper).some(
      (node) => node.props.source?.[0] === "mods/muthur-agents/pixels/providers/claude.png",
    ),
  );
  helper.props.on_click[0]();
  assert.deepEqual(commands, [["terminal.peek", { terminal: "worker" }]]);

  host.terminals.at(-1).status = "working";
  const folded = render();
  assert.ok(!nodes(folded).some((node) => node.props.id?.[0] === `helper-${A}-worker`));
  const toggle = nodes(folded).find((node) => node.props.id?.[0] === `helper-fold-${A}`);
  toggle.props.on_click[0]({}, cx);
  assert.ok(nodes(render()).some((node) => node.props.id?.[0] === `helper-${A}-worker`));
});

test("Activity and Space Details open the same agent metadata without changing focus", () => {
  host.checking = true;
  host.agents[0].pane_name = "Release Reviewer";
  host.agents[0].status = "working";
  host.panes[0].branch = "release";
  host.terminals[0].report = { title: "Verify launch checks", model: "Fixture Model" };
  const commands = [];
  host.run = (...args) => commands.push(args);
  const inspector = new ActivityInspector(cx);
  const roster = inspector.render(32, () => div());
  const modal = new SpaceDetails({ space: "s" + A }, cx).render(cx);

  for (const surface of [roster, modal]) {
    const info = nodes(surface).find((node) => node.props.id?.[0] === `agent-info-${A}`);
    info.props.on_click[0]({}, cx);
    assert.deepEqual(host.overlays.at(-1).props, { station: "agent-info", address: A });
  }
  assert.deepEqual(commands, []);
  const view = words(new AgentDetails(A, cx).render(cx));
  for (const value of [
    "Release Reviewer",
    "Verify launch checks",
    "A1 · t3",
    "Fixture Model",
    "release",
    "This computer",
  ]) {
    assert.ok(view.includes(value), value);
  }
});

test("agent location history follows a labeled session, and a different session starts its own history", () => {
  const agent = host.agents[0];
  const terminal = host.terminals[0];
  terminal.labels = { "agent.session": "relay-session" };
  agent.pane_name = "Patch Reviewer";
  observeAgentLocations([agent], [terminal], host.spaces, 1000);
  observeAgentLocations([agent], [terminal], host.spaces, 1100);

  const moved = {
    ...agent,
    address: B,
    space: "s" + B,
    pane_name: "Release Reviewer",
  };
  const replacement = {
    ...terminal,
    address: B,
    created_ms: 1200,
  };
  observeAgentLocations([agent, moved], [terminal, replacement], host.spaces, 1200);
  observeAgentLocations([moved], [replacement], host.spaces, 1300);
  const saved = agentLocationHistory(moved, replacement);
  assert.equal(saved.label, "Session history");
  assert.deepEqual(
    saved.entries.map((entry) => [entry.at, entry.address, entry.name]),
    [
      [1000, A, "Patch Reviewer"],
      [1300, B, "Release Reviewer"],
    ],
  );

  replacement.labels = { "agent.session": "different-session" };
  observeAgentLocations([moved], [replacement], host.spaces, 1400);
  assert.deepEqual(
    agentLocationHistory(moved, replacement).entries.map((entry) => entry.at),
    [1400],
  );
});

test("unlabeled agent history follows a pane lifetime and records a renamed space", () => {
  const agent = host.agents[0];
  const terminal = host.terminals[0];
  observeAgentLocations([agent], [terminal], host.spaces, 1000);
  host.spaces[0].name = "Release";
  observeAgentLocations([agent], [terminal], host.spaces, 1100);
  const saved = agentLocationHistory(agent, terminal);
  assert.equal(saved.label, "Pane history");
  assert.deepEqual(
    saved.entries.map((entry) => entry.spaceName),
    ["Space " + A, "Release"],
  );

  terminal.created_ms = 1200;
  observeAgentLocations([agent], [terminal], host.spaces, 1200);
  assert.deepEqual(
    agentLocationHistory(agent, terminal).entries.map((entry) => entry.at),
    [1200],
  );
});

test("Activity pins through Herdr Core and uses the native focus action", async () => {
  host.checking = true;
  host.agents[0].status = "working";
  const commands = [];
  const core = [];
  let pin;
  host.run = (...args) => commands.push(args);
  host.hc = async (args) => {
    core.push(args);
    return { code: 0 };
  };
  const inspector = new ActivityInspector(cx);
  const render = () => inspector.render(32, () => div());
  const row = nodes(render()).find((node) => node.props.id?.[0] === `agent-${A}`);
  row.props.on_click[0]();
  assert.deepEqual(commands, [["pane.focus", { pane: host.agents[0].pane }]]);
  row.props.on_hover[0](true, cx);
  const button = nodes(render()).find((node) => node.props.id?.[0] === `pin-${A}`);
  button.props.on_click[0](
    {},
    {
      ...cx,
      spawn: (worker) => {
        pin = worker(cx);
      },
    },
  );
  await pin;
  assert.deepEqual(core, [["label", A, "herdr.pinned=1"]]);
});
function scene(rows, packets = new SendTraffic()) {
  const field = new Field();
  field.holdMoonPose = true;
  field.traffic = packets;
  const points = new Map(
    contacts.map((c, i) => [
      c,
      {
        moon: {},
        x: 25 + i * 80,
        y: 35 + i * 90,
      },
    ]),
  );
  return field.commLayer(commRoutes(rows, contacts, host.terminals), points, cx);
}

const tethers = (elements) => elements.filter((el) => el.props.id?.[0]?.startsWith("comms-line-"));
test("a confirmed A3/A5 tether stays on the scope after both receiver turns finish", () => {
  const lines = tethers(scene([receipt(), receipt(B, A)]));
  assert.equal(lines.length, 1, "one standing tether between the moons");
  assert.ok(lines[0].props.loop, "the established link keeps pulsing");
  assert.equal(scene([receipt()]).length, 1, "no point appears between sends");
});
test("either direction can light the shared tether on the matching working or blocked turn", () => {
  const idle = tethers(scene([receipt(B, A)]))[0]?.props.loop?.[1];
  for (const status of ["working", "blocked"]) {
    contacts[0].status = status;
    host.terminals[0].turn = 12;
    const lines = tethers(scene([receipt(), receipt(B, A)]));
    assert.equal(lines.length, 1);
    assert.ok(lines[0].props.loop[1].to > (idle?.to ?? 0));
  }
  host.terminals[0].turn = 13;
  assert.deepEqual(tethers(scene([receipt(B, A)]))[0]?.props.loop?.[1], idle);
});
test("a refusal, same-space send, or missing peer cannot establish a tether", () => {
  assert.equal(tethers(scene([refusal])).length, 0);
  contacts[1].space = contacts[0].space;
  assert.equal(tethers(scene([receipt()])).length, 0);
  contacts.pop();
  assert.equal(tethers(scene([receipt()])).length, 0);
});
test("recent unique receipts animate once in their recorded direction; old and refused attempts stay quiet", () => {
  const track = new SendTraffic(2000),
    rows = [receipt(A, B, 1999), receipt(A, B, 2010), receipt(B, A, 2030), refusal];
  track.observe(rows, 2050);
  track.observe(rows, 2060);
  assert.deepEqual(
    track.visible(rows, 2090).map((p) => [p.source, p.dest]),
    [[A, B]],
  );
  assert.deepEqual(
    track.visible(rows, 2280).map((p) => [p.source, p.dest]),
    [
      [A, B],
      [B, A],
    ],
  );
  assert.deepEqual(track.visible(rows, 5000), []);
  track.observe(rows, 5020);
  assert.deepEqual(track.visible(rows, 5030), []);
});
test("each pair has a stable tempo and its broad heartbeat crosses the wire in both directions", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 4000 });
  const frames = (row) => tethers(scene([row]))[0];
  const line = frames(receipt());
  const period = line.props.loop[1].period;
  const third = "t7";
  contacts.push({
    kind: "agent",
    id: third,
    space: "s7",
  });
  const other = frames(receipt(A, third)).props.loop[1].period;
  assert.ok([period, other].every((ms) => ms >= 3040 && ms <= 3360));
  assert.notEqual(period, other);
  const glow = (row) =>
    frames(row)
      .items.at(-1)
      .props.vertices[0].map(([x]) => x);
  const centers = [];
  for (let ms = 0; ms <= 2 * period; ms += 100) {
    t.mock.timers.setTime(4000 + ms);
    const [left, right] = glow(receipt());
    closePoints(glow(receipt(B, A)), [right, left]);
    centers.push((left + right) / 2);
  }
  assert.ok(Math.min(...centers) < 36 && Math.max(...centers) > 94);
  assert.ok(
    centers.some((x, i) => i && x < centers[i - 1]) &&
      centers.some((x, i) => i && x > centers[i - 1]),
  );
});

test("an accepted send swells across a broad section of the stroke toward the recipient", (t) => {
  const start = 4000;
  t.mock.timers.enable({ apis: ["Date"], now: start });
  for (const [source, dest, sign] of [
    [A, B, 1],
    [B, A, -1],
  ]) {
    t.mock.timers.setTime(start);
    const row = receipt(source, dest, start),
      track = new SendTraffic(start);
    track.observe([row], start);
    const centerAt = (time) => {
      t.mock.timers.setTime(time);
      const [beam, wave, packet] = scene([row], track);
      assert.equal(packet.items[0].props.bg[0], "#fff3ce");
      const travel = (time - start) / transitMs;
      closePoints([packet.props.left[0] + 6], [(sign === 1 ? 25 : 105) + sign * 80 * travel]);
      assert.ok(beam && wave.props.opacity[0] > 0);
      assert.equal(wave.items.length, 3);
      const [a, b] = wave.items[0].props.vertices[0];
      assert.ok(Math.abs(b[0] - a[0]) > 35);
      return (a[0] + b[0]) / 2;
    };
    const early = centerAt(start + transitMs * 0.25);
    const late = centerAt(start + transitMs * 0.75);
    assert.ok((late - early) * sign > 25);
    t.mock.timers.setTime(start + transitMs);
    assert.equal(scene([row], track).length, 1);
  }
});
test("replay is explicitly marked, chronological, pair-scoped and cannot re-send anything", () => {
  const track = new SendTraffic(10000);
  const rows = [receipt(B, A, 500), receipt(A, B, 700), receipt(A, "outside", 900)];
  track.replay(rows[1], rows, 10000);
  assert.deepEqual(
    track.visible(rows, 10001).map((p) => [p.source, p.dest, p.replay]),
    [[B, A, true]],
  );
  assert.deepEqual(
    track.visible(rows, 10001 + transitMs).map((p) => [p.source, p.dest, p.replay]),
    [[A, B, true]],
  );
  assert.deepEqual(track.visible([], 10002 + transitMs), []);
  track.replay(refusal, [refusal], 15000);
  assert.deepEqual(track.visible([refusal], 15010), []);
});
function hostReads() {
  const pending = [],
    requests = [];
  host.exec = (command, args) => {
    requests.push(args);
    return new Promise((resolve) => pending.push(resolve));
  };
  const jobs = [];
  const ctx = {
    ...cx,
    spawn(fn) {
      jobs.push(fn(ctx));
    },
  };
  return {
    ctx,
    requests,
    async answer(payload, code = 0) {
      assert.ok(pending.length, "expected a history read");
      pending.shift()({ code, stdout: JSON.stringify(payload) });
      await jobs.shift();
    },
  };
}
test("help-title churn and failed polling preserve the route; replacing an endpoint invalidates even late reads", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 2000 });
  const comms = new CrossSpaceComms(),
    http = hostReads(),
    rows = [receipt()];
  const poll = () => comms.refresh(host.agents, host.terminals, http.ctx);
  poll();
  await http.answer({ rows, bindings: {} });
  for (const title of ["⠸ research | folder", "[!] Action Required | research", "research"]) {
    host.terminals[1].title = title;
    poll();
    assert.deepEqual(comms.rows, rows);
  }
  assert.equal(http.requests.length, 1);
  t.mock.timers.tick(4100);
  poll();
  await http.answer(null, 1);
  assert.equal(comms.unavailable, true);
  assert.deepEqual(comms.rows, rows);
  t.mock.timers.tick(4100);
  poll();
  host.terminals[1].foreground.pid++;
  poll();
  assert.deepEqual(comms.rows, []);
  await http.answer({ rows, bindings: {} });
  assert.deepEqual(comms.rows, []);
  poll();
  await http.answer({ rows: [], bindings: {} });
  assert.deepEqual(comms.rows, []);
});
test("exchange content is loaded on selection and a late result cannot reopen a dismissed exchange", async () => {
  const monitor = new CrossSpaceComms(),
    reads = hostReads();
  monitor.refresh(host.agents, host.terminals, reads.ctx);
  await reads.answer({ rows: [receipt()], bindings: {} });
  assert.equal(reads.requests.length, 1);
  monitor.readExchange([A, B], 1, reads.ctx);
  monitor.forgetExchange();
  await reads.answer({ events: [{ body: "discarded" }], count: 1 });
  assert.equal(monitor.exchange, null);
  monitor.readExchange([A, B], 2, reads.ctx);
  await reads.answer({ events: [{ body: "approved" }], count: 1 });
  assert.equal(monitor.exchange.events[0].body, "approved");
});

test("Codex workdir overrides scope the reader and in-place resuming discards a late exchange", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 2000 });
  const monitor = new CrossSpaceComms();
  const reads = hostReads();
  const terminal = host.terminals.find((term) => term.address === B);
  terminal.foreground.argv = [
    "/usr/local/bin/codex",
    "-C",
    "/resumed worktree",
    "resume",
    "previous-thread",
  ];
  terminal.report = { title: "Previous conversation | repo" };

  monitor.refresh(host.agents, host.terminals, reads.ctx);
  const terms = JSON.parse(reads.requests[0][1]);
  const peer = terms.find((term) => term.address === B);
  assert.equal(peer.cwd, "/resumed worktree");
  assert.equal(peer.resume, undefined);
  await reads.answer({
    rows: [receipt()],
    bindings: { [B]: { thread: "previous-thread", start: 3 } },
  });

  monitor.readExchange([A, B], 1, reads.ctx);
  assert.match(reads.requests.at(-1)[3], /nostromo-comms\.sqlite3$/);
  terminal.report = { title: "Current conversation | repo" };
  monitor.refresh(host.agents, host.terminals, reads.ctx);
  await reads.answer({ events: [{ body: "previous thread only" }] });
  assert.equal(monitor.exchange, null);

  t.mock.timers.tick(4100);
  monitor.refresh(host.agents, host.terminals, reads.ctx);
  await reads.answer({ rows: [], bindings: { [B]: { thread: "current-thread", start: 3 } } });
  assert.equal(monitor.exchangePair, null);
  assert.deepEqual(monitor.rows, []);
});
test("only an observed explicit stop retracts a tether, once; restarting or replaying old data stays closed", (t) => {
  const start = 4000;
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const track = new SendTraffic(start);
  const open = {
    ...receipt(),
    link: {
      key: "pair",
      open: true,
      confirmedAt: 1000,
      closedAt: 0,
    },
  };
  const stopped = {
    ...open,
    link: {
      ...open.link,
      open: false,
      closedAt: start + 100,
    },
  };
  track.observe([open], start);
  assert.ok(tethers(scene([open], track))[0].props.loop);
  t.mock.timers.setTime(start + 200);
  track.observe([stopped], Date.now());
  track.replay(stopped, [stopped], Date.now());
  const closing = tethers(scene([stopped], track));
  assert.equal(closing.length, 1, "the close has a visible transition");
  assert.equal(closing[0].props.loop, undefined);
  assert.deepEqual(track.visible([stopped], Date.now()), []);
  t.mock.timers.setTime(start + 600);
  const halfway = tethers(scene([stopped], track))[0];
  const [[x1, y1], [x2, y2]] = halfway.items[0].props.vertices[0];
  assert.ok(x1 > 25 && x2 < 105 && y1 > 35 && y2 < 125);
  assert.equal(x1 + x2, 130);
  assert.equal(y1 + y2, 160);
  assert.ok(halfway.props.opacity[0] > 0 && halfway.props.opacity[0] < 1);
  t.mock.timers.setTime(start + 1600);
  track.observe([stopped], Date.now());
  assert.equal(tethers(scene([stopped], track)).length, 0);
  const fresh = new SendTraffic(Date.now());
  fresh.observe([stopped], Date.now());
  assert.equal(tethers(scene([stopped], fresh)).length, 0);
  const reopened = {
    ...receipt(A, B, start + 1700),
    link: {
      ...stopped.link,
      open: true,
      confirmedAt: start + 1700,
    },
  };
  track.observe([reopened], start + 1700);
  t.mock.timers.setTime(start + 1800);
  assert.equal(tethers(scene([reopened], track)).length, 1);
  assert.equal(track.visible([reopened], Date.now()).length, 1);
});

const byId = (root, id) => nodes(root).find((n) => n.props.id?.[0] === id);

test("the orbit backdrop keeps the star and debris animations without the wave", () => {
  const field = new Field();
  field.depth.order = [];
  const callbacks = [];
  const starContext = {
    ...cx,
    timer: {
      after(_delay, callback) {
        callbacks.push(callback);
        return { cancel() {} };
      },
    },
  };
  field.syncStarPulses({ size: { px: 300 } }, starContext);
  assert.equal(callbacks.length, 4);
  const dim = field.starPulses.map((pulse) => pulse.opacity);
  for (const callback of callbacks.slice()) callback(starContext);
  assert.ok(field.starPulses.every((pulse, i) => pulse.opacity > dim[i]));
  assert.equal(callbacks.length, 8);

  const tree = field.chart([], null, null, "", {}, null, false, null, [], cx);
  const layers = byId(tree, "field-orbit").items;
  const artwork = (name) =>
    layers.findIndex((layer) => layer.props.source?.[0].endsWith("/" + name));

  const element = (id) => layers.findIndex((layer) => layer.props.id?.[0] === id);
  const ordered = [
    artwork("orbit.png"),
    artwork("star-systems.png"),
    artwork("star-band.png"),
    artwork("ring-bed.png"),
    artwork("ring.gif"),
    element("orbit-drag-surface"),
    element("orbit-contacts-viewport"),
  ];
  assert.ok(ordered.every((index, i) => index >= 0 && (i === 0 || index > ordered[i - 1])));
  assert.equal(element("orbital-wave"), -1);
  assert.equal(artwork("wave.gif"), -1);

  for (const index of [1, 2, 3, 4]) {
    const glow = layers[artwork(`star-systems-glow-${index}.png`)];
    assert.ok(glow.transitions.opacity.duration > 0);
    assert.deepEqual(glow.props.opacity, [field.starPulses[index - 1].opacity]);
  }

  const debris = layers[artwork("ring.gif")];
  assert.match(debris.props.id[0], /^ring\.gif\//);
});

test("an orbit lock blinks, extends its leader, then lights the agent nameplate", () => {
  const field = new Field();
  field.depth.order = [];
  field.resetAcquisition();
  const lock = {
    ...contacts[0],
    bearing: "pane:focus",
    name: "Focus",
    status: "blocked",
  };
  field.depth.project = () =>
    new Map([
      [
        lock,
        {
          x: 92,
          y: 150,
          moon: { duration: 2200 },
          depth: 0,
          scale: 1,
          spriteSize: 14,
          rank: 0,
          shape: 0,
          opacity: 1,
        },
      ],
    ]);
  const draw = (stage) => {
    field.lockStage = stage;
    return field.chart([lock], null, lock, "Check lock", {}, null, false, null, [], cx);
  };

  const leader = (tree) => byId(tree, "orbit-leader-pane:focus");

  const span = (tree) => Math.min(leader(tree).props.w[0], leader(tree).props.h[0]);

  const blink = draw(2);
  assert.deepEqual(byId(blink, "orbit-reticle-pane:focus").props.opacity, [0.18]);
  assert.equal(span(blink), 6);
  assert.equal(byId(blink, "agent-nameplate-light-" + A), undefined);

  const extending = draw(3);
  assert.ok(span(extending) > span(blink));
  assert.equal(byId(extending, "agent-nameplate-light-" + A), undefined);

  const acquired = draw(4);
  assert.deepEqual(byId(acquired, "orbit-reticle-pane:focus").props.opacity, [1]);
  assert.equal(span(acquired), span(extending));
  assert.ok(byId(acquired, "agent-nameplate-light-" + A).props.loop);
  assert.ok(words(acquired).includes("CHECK LOCK"));
});

test("a bare terminal space has a planet and a blinking cursor; multiple terminals form one numbered row", () => {
  host.checking = true;
  host.agents = [];
  host.spaces = host.spaces.slice(0, 1);
  const space = host.spaces[0];
  for (const count of [1, 2, 6]) {
    host.panes = Array.from({ length: count }, (_, i) => ({
      pane: "p" + i,
      terminal: "t" + i,
      tab: space.tabs[0].id,
      title: "shell " + i,
    }));
    const field = new Field();
    field.frame.w = 1000;
    const tree = field.render(cx);
    const planet = byId(tree, "contact-space-" + space.id);
    assert.ok(planet);
    const center = planet.props.left[0] + planet.props.size[0] / 2;
    const row = host.panes.map(({ pane }) => byId(tree, "orbit-terminal-" + pane));
    assert.ok(row.every(Boolean));
    const top = row[0].props.top[0];
    assert.ok(top < planet.props.top[0]);
    for (const [i, marker] of row.entries()) {
      assert.equal(marker.props.top[0], top);
      assert.equal(marker.props.left[0] + 12, center + (i - (count - 1) / 2) * 26);
      assert.ok(byId(marker, "orbit-cursor-p" + i).props.loop);
      assert.deepEqual(words(marker), count === 1 ? [] : [String(i + 1)]);
      assert.ok(marker.props.on_click);
    }
  }
});

test("terminal cursors close during planet acquisition and blink again on arrival", (t) => {
  host.agents = [];
  const previousFocus = host.focused;
  host.focused = {};
  t.after(() => {
    host.focused = previousFocus;
  });
  const [origin, destination] = host.spaces;
  const [originPane, destinationPane] = host.panes;
  const field = new Field();
  field.frame.w = 900;
  const view = {
    ...cx,
    timer: { after: (_delay, callback) => ({ fire: () => callback(view), cancel() {} }) },
  };
  const render = () => field.render(view);
  const cursor = (tree, pane) => byId(tree, "orbit-cursor-" + pane.pane);
  const select = (space) => {
    origin.active = space === origin;
    destination.active = space === destination;
    selectOrbitContact("space", space.id, true);
    return render();
  };

  render();
  field.lockTimer.fire();
  const idle = render();
  assert.ok(cursor(idle, originPane)?.props.loop);
  assert.ok(cursor(idle, destinationPane)?.props.loop);

  const scanning = select(destination);
  assert.ok(field.scan?.timer);
  assert.equal(cursor(scanning, originPane), undefined);
  assert.equal(cursor(scanning, destinationPane), undefined);

  field.scan.timer.fire();
  field.scan.timer.fire();
  const traveling = render();
  assert.ok(field.flying);
  assert.ok(byId(traveling, "contact-space-" + destination.id));
  assert.equal(cursor(traveling, destinationPane), undefined);

  const interruptedFlight = field.cameraTimer;
  select(origin);
  field.scan.timer.fire();
  field.scan.timer.fire();
  render();
  interruptedFlight.fire();
  assert.ok(field.flying);
  assert.equal(cursor(render(), originPane), undefined);

  field.cameraTimer.fire();
  const landed = render();
  const marker = byId(landed, "orbit-terminal-" + originPane.pane);
  assert.ok(marker.props.on_click);
  assert.ok(cursor(marker, originPane)?.props.loop);
});

test("a new active planet appears at its own bearing before the scope flies to it", (t) => {
  const previousFocus = host.focused;
  host.focused = {};
  t.after(() => {
    host.focused = previousFocus;
  });
  host.agents = [];
  const [origin, destination] = host.spaces;
  const [, destinationPane] = host.panes;
  host.spaces = [origin];
  const field = new Field();
  field.frame.w = 900;
  const view = {
    ...cx,
    timer: { after: (_delay, callback) => ({ fire: () => callback(view), cancel() {} }) },
  };
  const render = () => field.render(view);
  const center = (tree, space) => {
    const { props } = byId(tree, "contact-space-" + space.id);
    return [props.left[0] + props.size[0] / 2, props.top[0] + props.size[0] / 2];
  };
  const finishScan = () => {
    field.scan.timer.fire();
    field.scan.timer.fire();
    return render();
  };

  render();
  selectOrbitContact("space", origin.id, true);
  render();
  finishScan();
  field.cameraTimer.fire();
  const originalCenter = center(render(), origin);
  const zoom = field.camera.scale;

  origin.active = false;
  destination.active = true;
  host.spaces.push(destination);
  host.focused = { space: destination.id, pane: destinationPane.pane };
  const appeared = render();
  const scan = field.scan;
  assert.ok(scan?.timer, "a new pane must still acquire its planet");
  assert.deepEqual(center(appeared, origin), originalCenter);
  const bearing = center(appeared, destination);
  assert.ok(Math.hypot(bearing[0] - originalCenter[0], bearing[1] - originalCenter[1]) > 50);

  // Herdr can report the terminal and tab after it first reports the new Space.
  host.focused = { ...host.focused, tab: destinationPane.tab, terminal: destinationPane.terminal };
  render();
  assert.equal(field.scan, scan);
  assert.ok(field.flying === false);

  const traveling = finishScan();
  assert.ok(field.flying);
  assert.equal(field.camera.scale, zoom);
  assert.deepEqual(center(traveling, destination), originalCenter);
  const planet = byId(traveling, "contact-space-" + destination.id);
  assert.ok(planet.transitions.left, "the planet was mounted before the camera started moving");
});

for (const change of [
  "split during scan",
  "split during flight",
  "agent in the same pane",
  "first pane reported late",
]) {
  test(`planet acquisition handles ${change} without losing focus`, (t) => {
    const previousFocus = host.focused;
    host.focused = {};
    t.after(() => {
      host.focused = previousFocus;
    });
    host.agents = [];
    const [origin, destination] = host.spaces;
    const [, originalPane] = host.panes;
    host.spaces = [origin];
    const field = new Field();
    field.frame.w = 900;
    const view = {
      ...cx,
      timer: { after: (_delay, callback) => ({ fire: () => callback(view), cancel() {} }) },
    };
    const render = () => field.render(view);
    const focus = (pane) => {
      host.focused = { space: destination.id, ...pane };
    };

    render();
    origin.active = false;
    destination.active = true;
    host.spaces.push(destination);
    if (change !== "first pane reported late") focus(originalPane);
    render();
    const initialScan = field.scan;
    assert.ok(initialScan?.timer);

    if (change === "split during flight") {
      field.scan.timer.fire();
      field.scan.timer.fire();
      render();
      assert.ok(field.flying);
    }

    let expected;
    if (change === "first pane reported late") {
      focus(originalPane);
      expected = { kind: "space", id: destination.id };
    } else if (change === "agent in the same pane") {
      host.agents = [
        {
          address: originalPane.terminal,
          app: "pi",
          title: "Survey agent",
          pane: originalPane.pane,
          space: destination.id,
          tab: originalPane.tab,
          status: "idle",
        },
      ];
      expected = { kind: "agent", id: originalPane.terminal };
    } else {
      const split = { pane: "second", terminal: "t20", tab: originalPane.tab };
      host.panes.push(split);
      focus(split);
      expected = { kind: "pane", id: split.pane };
    }
    render();
    assert.deepEqual(field.lock, expected);
    if (change === "first pane reported late") assert.equal(field.scan, initialScan);

    for (let step = 0; step < 12; step++) {
      const timer = field.scan?.timer ?? field.cameraTimer ?? field.lockTimer;
      if (!timer) break;

      timer.fire();
      render();
    }
    assert.ok(!field.scan && !field.flying && !field.arrivingSpace);
    assert.deepEqual(field.lock, expected);
  });
}

test("dragging empty glass pans both axes at pointer speed and releasing outside ends the drag", () => {
  const field = new Field();
  field.depth.order = [];
  const tree = field.chart([], null, null, "", {}, null, false, null, [], cx);
  const surface = byId(tree, "orbit-drag-surface"),
    scope = byId(tree, "field-orbit");
  const down = surface.props.on_mouse_down[1];
  const move = (x, y) =>
    scope.props.on_window_mouse_move[0]({ position: { x, y }, pressed_button: "left" }, cx);
  down({ position: { x: 60, y: 60 } }, cx);
  move(61, 61);
  assert.deepEqual([field.camera.x, field.camera.y], [0, 0]);
  move(99, 28);
  closePoints([field.camera.x * field.frame.w, field.camera.y * field.frame.h], [39, -32]);
  move(29, 75);
  closePoints([field.camera.x * field.frame.w, field.camera.y * field.frame.h], [-31, 15]);
  scope.props.on_window_mouse_up[1]({}, cx);
  move(10, 10);
  closePoints([field.camera.x * field.frame.w, field.camera.y * field.frame.h], [-31, 15]);
});

test("simultaneous sends get one tether per pair and independent packet timing", (t) => {
  const start = 5000,
    track = new SendTraffic(start);
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const peers = Array.from({ length: 18 }, (_, i) => ({
    kind: "agent",
    id: "t" + (10 + i),
    space: "s" + (10 + i),
  }));
  contacts.push(...peers);
  const rows = peers.flatMap((peer) => [receipt(A, peer.id, start), receipt(peer.id, A, start)]);
  track.observe(rows, start);
  assert.equal(tethers(scene(rows, track)).length, peers.length);
  assert.equal(
    track.visible(rows, start).length,
    peers.length,
    "every pair can send in the same frame",
  );
  assert.equal(
    track.visible(rows, start + 200).length,
    rows.length,
    "replies follow within their own pair",
  );
});

test("the scope can select, inspect and replay a second pair when both links are open", () => {
  host.checking = true;
  const third = "t7";
  host.spaces.push({
    ...host.spaces[1],
    id: "st7",
    name: "Third",
    index: 3,
    tabs: [{ id: "tabt7" }],
  });
  host.agents.push({
    ...host.agents[1],
    address: third,
    pane: "pt7",
    space: "st7",
    tab: "tabt7",
  });
  host.panes.push({
    ...host.panes[1],
    terminal: third,
    pane: "pt7",
    tab: "tabt7",
  });
  host.terminals.push({ ...host.terminals[1], address: third });
  const field = new Field();
  field.chart = () => div();
  field.comms.rows = [receipt(), receipt(B, A), receipt(A, third)];
  let tree = field.render(cx);
  assert.ok(words(byId(tree, "scope-next-link")).includes("1/2 ›"));
  byId(tree, "scope-next-link").props.on_click[0]({}, cx);
  field.comms.rows = [receipt(A, third), receipt(), receipt(B, A)];
  tree = field.render(cx);
  byId(tree, "scope-comms-details").props.on_click[0]({}, cx);
  assert.deepEqual(host.overlays.at(-1).props.pair, [A, third].sort());
  byId(tree, "scope-replay-comms").props.on_click[0]({}, cx);
  assert.deepEqual(
    field.traffic.packets.map((p) => [p.source, p.dest]),
    [[A, third]],
  );
});

function movingScope(t) {
  const start = 50000;
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const field = new Field();
  field.flying = field.holdMoonPose = true;
  field.depth.order = [];
  const positions = [
    [0.25, 0.3],
    [0.7, 0.8],
  ];
  field.depth.project = (items, _slots, w, h) =>
    new Map(
      items.map((c, i) => [
        c,
        {
          x: positions[i][0] * w,
          y: positions[i][1] * h,
          moon: { duration: 2200, trackRadius: 10 },
          depth: 0,
          scale: 1,
          spriteSize: 8,
          opacity: 1,
          passing: !!c.passing,
        },
      ]),
    );
  const draw = (ms, rows) => {
    t.mock.timers.setTime(start + ms);
    // Herdr rebuilds the contact objects on each render.
    const items = contacts.map((c) => ({ ...c }));
    const tree = field.chart(
      items,
      null,
      null,
      "",
      {},
      null,
      false,
      null,
      commRoutes(rows, items, host.terminals),
      cx,
    );
    const beam = tethers(nodes(tree))[0];
    const centers = items.map((c) => {
      const mark = byId(tree, "contact-agent-" + c.id);
      if (!mark) return null;
      const half = mark.props.size[0] / 2;
      return [mark.props.left[0] + half, mark.props.top[0] + half];
    });
    const glow = beam?.items.slice(2).flatMap((stroke) => stroke.props.vertices[0]);
    const nativeMotion = byId(tree, "contact-agent-" + A)?.transitions.left;
    return {
      centers,
      nativeMotion,
      line: beam?.items[0].props.vertices[0],
      pulse: beam?.props.loop,
      glow,
      packet: nodes(tree).some((n) => n.props.bg?.[0] === "#fff3ce"),
    };
  };
  return {
    field,
    start,
    draw,
  };
}

function closePoints(actual, expected) {
  assert.equal(actual.length, expected.length);
  actual.forEach((value, i) =>
    assert.ok(
      Math.abs(value - expected[i]) < 0.001,
      `coordinate ${value} should match ${expected[i]}`,
    ),
  );
}

function visibleFraction(frame) {
  if (!frame.line) return 0;
  const [a, b] = frame.centers;
  const length = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1]);
  let visible = 0;
  for (let i = 0; i < frame.line.length; i += 2)
    visible += length(frame.line[i], frame.line[i + 1]);
  return visible / length(a, b);
}
test("switching scope contacts folds the line into its moons and reveals it with the destination vectors", (t) => {
  const { field, draw, start } = movingScope(t);
  const open = {
    ...receipt(A, B, start),
    link: {
      key: "pair",
      open: true,
      closedAt: 0,
    },
  };
  field.traffic.observe([open], start);
  field.syncAcquisition({ kind: "space", id: contacts[0].space });
  assert.equal(visibleFraction(draw(0, [open])), 1);
  field.syncAcquisition(contacts[1]);
  field.camera.panBy(0.1);
  draw(0, [open]);
  const fold = draw(65, [open]);
  assert.ok(visibleFraction(fold) > 0 && visibleFraction(fold) < 1);
  assert.equal(fold.line.length, 4, "each half stays fastened to its own moon");
  closePoints(fold.line[0], fold.centers[0]);
  closePoints(fold.line[3], fold.centers[1]);
  assert.ok(fold.packet);
  assert.ok(fold.glow.every(([x]) => x <= fold.line[1][0] || x >= fold.line[2][0]));
  const nearlyFolded = draw(130, [open]);
  assert.ok(nearlyFolded.line);
  assert.equal(nearlyFolded.packet, false);
  assert.ok(
    nearlyFolded.glow.every(([x]) => x <= nearlyFolded.line[1][0] || x >= nearlyFolded.line[2][0]),
  );
  const hidden = draw(240, [open]);
  assert.equal(hidden.line, undefined);
  assert.equal(hidden.glow, undefined);
  assert.equal(field.traffic.linkStates.get("pair"), true);
  field.stopScan();
  field.lockStage = 1; // Vectors are ready, but the camera is still flying.
  assert.equal(draw(300, [open]).line, undefined);
  field.flying = false;
  assert.equal(draw(310, [open]).line, undefined);
  const unfolding = visibleFraction(draw(380, [open]));
  assert.ok(unfolding > 0 && unfolding < 1);
  assert.equal(visibleFraction(draw(700, [open])), 1);
  const restored = draw(700, [open]);
  assert.ok(restored.pulse);
  assert.ok(restored.packet);
  assert.ok(restored.glow.length > 0, "the heartbeat returns on the restored tether");
  assert.equal(field.traffic.packets.length, 1, "navigation never replays a send");
  field.syncAcquisition({ ...contacts[1], status: "blocked" });
  assert.equal(visibleFraction(draw(800, [open])), 1, "status churn keeps the same lock");
});
test("rapid agent switches reverse a partial reveal and a link stopped in transit stays closed on arrival", (t) => {
  const { field, draw, start } = movingScope(t);
  const open = {
    ...receipt(),
    link: {
      key: "pair",
      open: true,
      closedAt: 0,
    },
  };
  field.traffic.observe([open], start);
  field.syncAcquisition(contacts[0]);
  draw(0, [open]);
  field.syncAcquisition(contacts[1]);
  draw(10, [open]);
  assert.equal(draw(240, [open]).line, undefined);
  field.stopScan();
  field.flying = false;
  field.lockStage = 1;
  draw(260, [open]);
  const partial = visibleFraction(draw(350, [open]));
  assert.ok(partial > 0 && partial < 1);
  field.syncAcquisition(contacts[0]);
  assert.equal(visibleFraction(draw(350, [open])), partial, "reverses at the displayed length");
  const refolding = visibleFraction(draw(375, [open]));
  assert.ok(refolding < partial);
  const stopped = {
    ...open,
    link: {
      ...open.link,
      open: false,
      closedAt: start + 380,
    },
  };
  field.traffic.observe([stopped], start + 380);
  assert.ok(visibleFraction(draw(390, [stopped])) <= refolding);
  assert.equal(draw(560, [stopped]).line, undefined);
  field.stopScan();
  field.lockStage = 1;
  draw(580, [stopped]);
  for (const ms of [650, 950, 1400]) assert.equal(draw(ms, [stopped]).line, undefined);
});
test("tether stays on both moving moons through a flight, interrupted pan, zoom and resize", (t) => {
  const { field, draw, start } = movingScope(t);
  const rows = [receipt(B, A, start)];
  field.traffic.observe(rows, start);
  const aligned = (ms) => {
    const frame = draw(ms, rows);
    closePoints(frame.line[0], frame.centers[1]);
    closePoints(frame.line[1], frame.centers[0]);
    assert.equal(
      frame.nativeMotion,
      undefined,
      "a second renderer cannot shift the moon away from the stroke",
    );
    assert.ok(frame.pulse);
    const [a, b] = frame.line;
    assert.ok(frame.glow.length > 0);
    for (const [x, y] of frame.glow) {
      const fraction = (x - a[0]) / (b[0] - a[0]);
      assert.ok(fraction >= -1e-8 && fraction <= 1 + 1e-8);
      closePoints([y], [a[1] + fraction * (b[1] - a[1])]);
    }
    return frame.centers[0];
  };
  const initial = aligned(0);
  field.camera.zoomAt(2, 0.5, 0.5);
  closePoints(aligned(10), initial);
  const mid = aligned(320);
  assert.ok(
    mid[0] < initial[0] && mid[0] > 0,
    "moon is in flight between the old and new positions",
  );
  field.camera.panBy(0.15);
  field.frame.w += 40;
  field.wheelUntil = start + 520;
  closePoints(aligned(320), mid);
  const panning = aligned(350);
  assert.notDeepEqual(panning, mid);
  const settled = aligned(520);
  assert.notDeepEqual(settled, panning);
  closePoints(aligned(1600), settled);
});
test("an incoming link attaches mid-flight and an unlinked scope keeps native camera movement", (t) => {
  const { field, draw } = movingScope(t);
  const initial = draw(0, []);
  field.camera.zoomAt(2, 0.5, 0.5);
  const native = draw(10, []);
  assert.equal(native.nativeMotion.easing, "ease-in-out");
  assert.equal(native.line, undefined);
  const linked = draw(340, [receipt()]);
  assert.ok(linked.line[0][0] > native.centers[0][0] && linked.line[0][0] < initial.centers[0][0]);
  closePoints(linked.line[0], linked.centers[0]);
});
test("a passing moon carries its tether while drawn and an explicit close retracts on moving endpoints", (t) => {
  const { field, start, draw } = movingScope(t);
  const open = {
    ...receipt(),
    link: {
      key: "pair",
      open: true,
      closedAt: 0,
    },
  };
  field.traffic.observe([open], start);
  draw(0, [open]);
  contacts[1].passing = true;
  field.camera.panBy(0.1);
  const passing = draw(10, [open]);
  assert.ok(passing.line, "the passing contact is still mounted during camera flight");
  closePoints(passing.line[1], passing.centers[1]);
  const stopped = {
    ...open,
    link: {
      ...open.link,
      open: false,
      closedAt: start + 20,
    },
  };
  field.traffic.observe([stopped], start + 20);
  const closing = draw(440, [stopped]);
  for (const axis of [0, 1]) {
    const [a, b] = closing.centers.map((p) => p[axis]);
    closePoints(
      closing.line.map((p) => p[axis]),
      [a + (b - a) / 4, b - (b - a) / 4],
    );
  }
  assert.equal(draw(1000, [stopped]).line, undefined);
  field.flying = false;
  assert.equal(draw(1100, [open]).line, undefined, "no floating line to an unmounted moon");
  contacts[1].passing = false;
  assert.ok(draw(1200, [open]).line, "the open link returns when both contacts are drawn");
});

test("the scope footer keeps its height for empty, offline, active, refused and stopped reads", () => {
  host.checking = true;
  const field = new Field();
  field.chart = () => div(); // Geometry is exercised by the commLayer tests.
  for (const rows of [
    [],
    [receipt()],
    [refusal],
    [
      {
        ...receipt(),
        link: {
          open: false,
          closedAt: 2000,
          key: "link",
        },
      },
    ],
  ]) {
    field.comms.rows = rows;
    const tree = field.render(cx),
      footer = byId(tree, "scope-cross-space-comms");
    assert.deepEqual(footer.props.h, [26]);
    assert.equal(
      !!byId(footer, "scope-replay-comms"),
      rows.length === 1 && rows[0].last === "sent" && !rows[0].link,
    );
  }
  field.comms.rows = [];
  field.comms.unavailable = true;
  assert.ok(
    words(byId(field.render(cx), "scope-cross-space-comms")).includes("COMMS  ·  HISTORY OFFLINE"),
  );
});
test("Space Details drills into both directions, expands a long message, and exposes stop only on an open link", () => {
  host.checking = true;
  const link = {
    key: "known-pair",
    open: true,
    closedAt: 0,
    confirmedAt: 1000,
  };
  const view = new SpaceDetails({ space: "s" + A, agent: A }, cx);
  view.chart = () => div();
  view.comms.rows = [
    { ...receipt(), link },
    { ...receipt(B, A), link },
  ];
  view.comms.readExchange = () => {};
  let screen = view.render(cx);
  const route = byId(screen, "comms-" + A + "-" + B);
  assert.ok(route);
  route.props.on_click[0]({ click_count: 1 }, cx);
  const message = "Evidence received. ".repeat(25);
  view.comms.exchange = {
    events: [
      {
        source: A,
        dest: B,
        id: "m",
        kind: "sent",
        at: 1000,
        turn: 12,
        body: message,
      },
      {
        source: B,
        dest: A,
        id: "r",
        kind: "refused",
        at: 2000,
        reason: "blocked",
        body: "try again",
      },
      {
        source: B,
        dest: A,
        id: "h",
        kind: "sent",
        at: 2100,
        transport: "relay-handshake",
        body: "Relay handshake acknowledged",
      },
    ],
    count: 3,
  };
  screen = view.render(cx);
  assert.ok(words(screen).some((s) => s.includes("REFUSED · blocked")));
  assert.ok(words(screen).some((s) => s.includes("ACCEPTED · TURN 12")));
  assert.ok(words(screen).some((s) => s.includes("RELAY HANDSHAKE")));
  assert.ok(words(screen).includes("Relay handshake acknowledged"));
  assert.ok(!words(screen).includes(message));
  byId(screen, "read-" + A + "-m").props.on_click[0]({ click_count: 1 }, cx);
  assert.ok(words(view.render(cx)).includes(message));
  let requested;
  view.comms.stopLink = (target) => {
    requested = target.key;
  };
  byId(screen, "comms-stop").props.on_click[0]({ click_count: 1 }, cx);
  assert.equal(requested, link.key);
  link.open = false;
  link.closedAt = 2200;
  screen = view.render(cx);
  assert.equal(byId(screen, "comms-stop"), undefined);
  byId(screen, "comms-open-peer").props.on_click[0]({ click_count: 1 }, cx);
  assert.equal(host.overlays.at(-1).props.space, "s" + B);
});
test("Space Details selects terminals by their orbit numbers and zooms the same live pane", () => {
  host.checking = true;
  const tab = host.spaces[0].tabs[0];
  tab.name = "Build";
  host.panes.push({
    pane: "inspector",
    mod: "files",
    tab: tab.id,
  });
  const shells = Array.from({ length: 10 }, (_, i) => ({
    pane: "p-" + i,
    terminal: "shell-" + i,
    tab: tab.id,
    title: "zsh",
    cwd: "/repo/Build",
  }));
  host.panes.push(...shells, {
    pane: "remote",
    terminal: "elsewhere",
    tab: host.spaces[1].tabs[0].id,
  });
  host.panes[0].zoomed = true;
  const calls = [];
  host.run = (command, args) => calls.push([command, args.pane]);
  const view = new SpaceDetails({ space: host.spaces[0].id }, cx);
  view.chart = () => div();
  let screen = view.render(cx);
  assert.ok(words(screen).includes("TERMINALS  /  10"));
  const tenth = byId(screen, "details-terminal-p-9");
  assert.ok(words(tenth).includes("Build · shell-9 · /repo/Build"));
  const press = (key) => screen.props.on_key_down[0]({ key, keystroke: key }, cx);
  press("cmd-1");
  assert.equal(view.selectedTerminal, null);
  press("1");
  press("0");
  assert.equal(view.terminalScroll.index, 9);
  assert.equal(calls.length, 0);
  host.panes.splice(host.panes.indexOf(shells[0]), 1);
  screen = view.render(cx);
  assert.ok(words(screen).includes("ZOOM 9  ↵"));
  press("enter");
  assert.deepEqual(calls.splice(0), [
    ["pane.zoom", host.panes[0].pane],
    ["pane.focus", "p-9"],
    ["pane.zoom", "p-9"],
  ]);
  host.panes[0].zoomed = false;
  shells[9].zoomed = true;
  tenth.props.on_click[0]({ click_count: 2 }, cx);
  assert.deepEqual(calls.splice(0), [["pane.focus", "p-9"]]);
  host.agents.push({ address: "shell-9" });
  byId(screen, "details-zoom-terminal").props.on_click[0]({ click_count: 1 }, cx);
  assert.deepEqual(calls, []);
});

function terminalDialog() {
  host.checking = true;
  const space = host.spaces[0];
  const tab = { id: "build-tab", name: "Build" };
  space.tabs.push(tab);
  const pane = {
    pane: "build-pane",
    terminal: "build-shell",
    tab: tab.id,
    title: "Build shell",
  };
  host.panes.push(pane);
  const events = [];
  host.props = { overlay: "details" };
  host.closeOverlay = (id) => events.push(["close", id]);
  host.run = (command, args) => events.push([command, args.pane]);
  const view = new SpaceDetails({ space: space.id }, cx);
  view.chart = () => div();
  const render = () => view.render(cx);

  const click = (id) => byId(render(), id).props.on_click[0]({ click_count: 1 }, cx);
  return {
    pane,
    events,
    render,
    click,
  };
}

test("clicking a shell and Zoom opens its single-pane tab and dismisses Space Details", () => {
  const { pane, events, render, click } = terminalDialog();
  assert.equal(byId(render(), "details-zoom-terminal"), undefined);
  click("details-terminal-" + pane.pane);
  assert.deepEqual(events, []);
  assert.ok(words(render()).includes("ZOOM 1  ↵"));
  click("details-zoom-terminal");
  assert.deepEqual(events, [
    ["close", "details"],
    ["pane.focus", pane.pane],
  ]);
});

for (const [scenario, change] of [
  ["closed", (pane) => host.panes.splice(host.panes.indexOf(pane), 1)],
  [
    "reused for a different terminal",
    (pane) => {
      pane.terminal = "replacement";
    },
  ],
  [
    "moved to another space",
    (pane) => {
      pane.tab = host.spaces[1].tabs[0].id;
    },
  ],
  [
    "claimed by an agent",
    (pane) =>
      host.agents.push({
        ...host.agents[0],
        address: pane.terminal,
        pane: pane.pane,
        tab: pane.tab,
      }),
  ],
]) {
  test("Space Details keeps the dialog open when the selected pane is " + scenario, () => {
    const { pane, events, render, click } = terminalDialog();
    click("details-terminal-" + pane.pane);
    const screen = render();
    change(pane);

    // Both inputs can reach the old frame before Herdr delivers the next render.
    byId(screen, "details-zoom-terminal").props.on_click[0]({ click_count: 1 }, cx);
    screen.props.on_key_down[0]({ keystroke: "enter" }, cx);
    assert.deepEqual(events, []);
    assert.equal(byId(render(), "details-zoom-terminal"), undefined);
  });
}

test("unassigned numbers, held digits and modified shortcuts leave shell selection empty", () => {
  const { render, events } = terminalDialog();
  const keyDown = render().props.on_key_down[0];
  for (const key of ["0", "2", "cmd-1", "alt-1"]) keyDown({ keystroke: key }, cx);
  keyDown({ keystroke: "1", is_held: true }, cx);
  keyDown({ keystroke: "enter" }, cx);
  assert.deepEqual(events, []);
  assert.equal(byId(render(), "details-zoom-terminal"), undefined);
});

test("offline history keeps the exchange while honoring a newer explicit stop", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 2000 });
  const monitor = new CrossSpaceComms(),
    http = hostReads();
  const link = {
    key: "pair",
    open: true,
    confirmedAt: 1000,
    closedAt: 0,
  };
  const rows = [
    { ...receipt(), link },
    { ...receipt(B, A), link },
  ];
  monitor.refresh(host.agents, host.terminals, http.ctx);
  await http.answer({ rows, bindings: {} });
  t.mock.timers.tick(4100);
  monitor.refresh(host.agents, host.terminals, http.ctx);
  await http.answer({
    rows: [
      {
        ...rows[0],
        sent: 0,
        accepted: [],
        link: {
          ...link,
          open: false,
          closedAt: 5000,
        },
      },
    ],
    historyUnavailable: true,
    bindings: {},
  });
  assert.equal(monitor.unavailable, true);
  assert.deepEqual(
    monitor.rows.map((r) => r.sent),
    [1, 1],
  );
  assert.ok(monitor.rows.every((r) => !r.link.open));
});
test("Stop link waits for acknowledgment, ignores duplicate clicks and permits retry after failure", async () => {
  const monitor = new CrossSpaceComms(),
    http = hostReads(),
    link = { key: "one", open: true };
  let finished = 0;
  const stop = () =>
    monitor.stopLink(link, http.ctx, () => {
      finished++;
    });
  stop();
  stop();
  assert.equal(http.requests.length, 1);
  await http.answer({}, 1);
  assert.equal(finished, 0);
  assert.ok(monitor.stopError);
  stop();
  await http.answer({ stopped: true });
  assert.equal(finished, 1);
  assert.deepEqual(http.requests[1].slice(1), [
    "--stop",
    "/mock-herdr/data/nostromo-comms.sqlite3",
    "one",
  ]);
});

test("renumbering the visible moons preserves their connection and uses the new labels", () => {
  const open = {
    ...receipt(),
    link: {
      key: "same-lifetimes",
      open: true,
      closedAt: 0,
    },
  };
  const line = tethers(scene([open]))[0].props.id;
  contacts[1].code = "A4";
  contacts.reverse();
  const [route] = commRoutes([open], contacts, host.terminals);
  assert.deepEqual([route.from.code, route.to.code], ["A3", "A4"]);
  assert.deepEqual(tethers(scene([open]))[0].props.id, line);
});
