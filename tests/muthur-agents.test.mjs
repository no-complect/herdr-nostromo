import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import "./support/register.mjs";
import { host, nodes, words } from "./support/herdr.mjs";
import { taskContext } from "./support/context.mjs";

const { default: Agents } = await import("../mods/muthur-agents/main.js");
const { CrossSpaceComms } = await import("../mods/muthur-agents/comms.js");
const { findLayoutNode } = await import("../mods/muthur-agents/workspace-panel.js");
const exec = promisify(execFile);
const root = fileURLToPath(new URL("../", import.meta.url));
const byId = (view, id) => nodes(view).find((node) => node.props.id?.[0] === id);

test("the background layout station records data before Activity opens and INFO reads it", async (t) => {
  const layout = JSON.parse(await readFile(path.join(root, "layouts/nostromo.json"), "utf8"));
  const space = {
    id: "flight",
    name: "Flight",
    index: 1,
    active: true,
    tabs: [{ id: "tab", active: true }],
  };
  const agent = {
    address: "t1",
    pane: "p1",
    tab: "tab",
    space: space.id,
    app: "codex",
    status: "working",
    pane_name: "Calibrate",
  };
  const cx = { ...taskContext(), stop_propagation() {} };
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  Object.assign(host, {
    layout,
    spaces: [space],
    agents: [agent],
    shared: {},
    overlays: [],
    checking: false,
    panes: [
      {
        pane: "p1",
        terminal: "t1",
        tab: "tab",
        cwd: "/flight",
      },
    ],
    terminals: [
      {
        address: "t1",
        created_ms: 1,
        labels: { "agent.session": "flight-chat" },
      },
    ],
    nextCommand: () => new Promise(() => {}),
  });

  function mount(props) {
    host.props = props;
    const view = new Agents();
    view.init({}, cx);
    t.after(() => view.close());
    return view;
  }

  const statusBlock = findLayoutNode(layout, "workspace-controls").content;
  const activityBlock = findLayoutNode(layout, "activity").content;
  assert.equal(statusBlock.mod, "muthur-agents");
  assert.equal(activityBlock.mod, "muthur-agents");
  const status = mount(statusBlock.props);
  status.render(cx);
  t.mock.timers.tick(1000);
  host.agents = [
    {
      ...agent,
      status: "idle",
      pane_name: "Verify calibration",
    },
  ];
  status.render(cx);

  localStorage.setItem("activity.view", "Timeline");
  const activity = mount(activityBlock.props).render(cx);
  const lane = byId(activity, "activity-t1");
  assert.match(lane.props.accessibility_label[0], /Verify calibration.*IDLE/);
  assert.ok(nodes(lane).some((node) => node.props.vertices?.[0].some(([, y]) => y === 9)));
  byId(lane, "agent-info-t1").props.on_click[0]({}, cx);
  const info = host.overlays[0];
  assert.equal(info.mod, "muthur-agents");
  host.checking = true;
  const text = words(mount(info.props).render(cx));
  assert.ok(text.includes("Verify calibration"));
  assert.ok(text.includes("Calibrate → Verify calibration"));
});

test("a replacement session in the same terminal starts a fresh timeline", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  localStorage.setItem("activity.view", "Timeline");
  const space = {
    id: "replacement",
    index: 1,
    name: "Fixture",
    active: true,
    tabs: [{ id: "tab", active: true }],
  };
  const agent = {
    address: "t1",
    space: space.id,
    tab: "tab",
    pane: "p1",
    app: "codex",
    pane_name: "Old chat",
    status: "working",
  };
  const terminal = {
    address: "t1",
    created_ms: 1,
    labels: { "agent.session": "old" },
  };
  const cx = taskContext();
  Object.assign(host, {
    spaces: [space],
    agents: [agent],
    terminals: [terminal],
    checking: false,
    panes: [
      {
        pane: "p1",
        terminal: "t1",
        tab: "tab",
      },
    ],
    props: { station: "activity" },
    shared: {},
  });
  const activity = new Agents();
  activity.init({}, cx);
  const lane = () => byId(activity.render(cx), "activity-t1");

  const hasStroke = (row, level) =>
    nodes(row).some((node) => node.props.vertices?.[0].some(([, y]) => y === level));

  lane();
  t.mock.timers.tick(1000);
  assert.equal(hasStroke(lane(), 9), true);

  host.agents = [
    {
      ...agent,
      pane_name: "New chat",
      status: "idle",
    },
  ];
  host.terminals = [{ ...terminal, labels: { "agent.session": "new" } }];
  lane();
  t.mock.timers.tick(1000);
  const replacement = lane();
  assert.match(replacement.props.accessibility_label[0], /New chat.*IDLE/);
  assert.equal(hasStroke(replacement, 18), true, "The new session should have an idle segment");
  assert.equal(
    hasStroke(replacement, 9),
    false,
    "The previous session must not supply a working segment",
  );
});

const seedHistory = `
from contextlib import closing
import json
from pathlib import Path
import shutil
import sqlite3
import sys

import install

app, codex = map(Path, sys.argv[1:3])
source, dest, timestamp = sys.argv[3:]
at = int(timestamp)
codex.mkdir()
for relative in install.package_files():
    if relative.parts[:2] == ('mods', 'muthur-agents') and relative.suffix == '.py':
        installed = app / relative
        installed.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(install.ROOT / relative, installed)
with closing(sqlite3.connect(codex / 'state_5.sqlite')) as db, db:
    db.execute('CREATE TABLE threads(id, name, cwd, created_at_ms)')
payload = f'{source} {dest} ' + 'a' * 32
hello, ack = f'RELAY/1 HELLO {payload}', f'RELAY/1 ACK {payload}'
with closing(sqlite3.connect(codex / 'thread_history_1.sqlite')) as db, db:
    db.execute('CREATE TABLE thread_items(thread_id, item_id, item_type, item_json, '
               'rollout_ordinal, created_at_ms, completed_at_ms)')
    rows = [
        (source, 'agentMessage', {'phase': 'final_answer', 'text': hello}),
        (dest, 'userMessage', {'content': [{'type': 'text', 'text': hello}]}),
        (dest, 'agentMessage', {'phase': 'final_answer', 'text': ack}),
    ]
    for ordinal, (thread, kind, item) in enumerate(rows):
        db.execute('INSERT INTO thread_items VALUES (?,?,?,?,?,?,?)',
                   (thread, str(ordinal), kind, json.dumps(item), ordinal, at + ordinal, None))
`;

test("the communications view loads and stops a link through the packaged Python reader", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "nostromo-comms-integration-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const app = path.join(directory, "herdr"),
    codex = path.join(directory, "codex");
  const source = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
    dest = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
  const at = Date.now() - 1000;
  const env = {
    ...process.env,
    HERDR_APP_HOME: app,
    CODEX_HOME: codex,
    PYTHONDONTWRITEBYTECODE: "1",
  };
  await exec("python3", ["-B", "-c", seedHistory, app, codex, source, dest, String(at)], {
    cwd: root,
    env,
    timeout: 5000,
  });
  Object.assign(host, {
    appHome: app,
    checking: false,
    visible: true,
    shared: {},
    exec: async (program, args) => ({
      code: 0,
      ...(await exec(program, args, {
        cwd: root,
        env,
        timeout: 5000,
      })),
    }),
  });
  const agents = [
    {
      address: "t1",
      app: "codex",
      space: "flight",
    },
    {
      address: "t2",
      app: "codex",
      space: "telemetry",
    },
  ];
  const terminals = [source, dest].map((thread, i) => ({
    address: agents[i].address,
    created_ms: at - 5000,
    labels: { "agent.session": thread },
  }));
  const cx = taskContext();
  const monitor = new CrossSpaceComms();
  monitor.refresh(agents, terminals, cx);
  await cx.flush();
  assert.equal(monitor.unavailable, false);
  assert.equal(monitor.rows.filter((row) => row.link?.open).length, 2);
  assert.ok(
    monitor.rows.every((row) => row.accepted.every((event) => !Object.hasOwn(event, "body"))),
  );

  monitor.readExchange(["t1", "t2"], 1, cx);
  await cx.flush();
  assert.deepEqual(
    monitor.exchange.events.map((event) => event.body),
    ["Relay handshake sent", "Relay handshake acknowledged"],
  );

  let stopped = false;
  monitor.stopLink(monitor.rows[0].link, cx, () => {
    stopped = true;
  });
  await cx.flush();
  assert.equal(stopped, true);
  monitor.refresh(agents, terminals, cx);
  await cx.flush();
  assert.equal(monitor.rows.filter((row) => row.link?.open === false).length, 2);
});
