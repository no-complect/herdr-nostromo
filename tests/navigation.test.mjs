import assert from "node:assert/strict";
import { test } from "node:test";
import "./support/register.mjs";
import { taskContext } from "./support/context.mjs";
import { host } from "./support/herdr.mjs";

const { agentThreadTitle } = await import("../mods/muthur-agents/contact-labels.js");
const { listenForOrbitCommands } = await import("../mods/muthur-agents/orbit-navigation.js");

test("agent title retains meaningful pipes and removes a known project suffix", () => {
  const contact = {
    code: "A1",
    cwd: "/work/project",
    agent: { app: "claude", title: "Review | notes" },
  };
  const space = { name: "Project", folder: "/work/project" };
  assert.equal(agentThreadTitle(contact, { title: "Review | notes" }, space), "Review | notes");

  contact.agent.app = "codex";
  const terminal = {
    report: { title: "Review | notes | project" },
    title: "Review | previous-project",
  };
  assert.equal(agentThreadTitle(contact, terminal, space), "Review | notes");
  delete terminal.report;
  assert.equal(agentThreadTitle(contact, terminal, space), "Review");
});

test("toggle scope folds the rail and restores its previous width on the next command", async () => {
  const cx = taskContext();
  const sidebar = { id: "sidebar", size: { px: 376 } };
  const widths = [];
  const done = new Error("end of fixture commands");
  const commands = ["toggle-scope", "toggle-scope"];
  Object.assign(host, {
    platform: "macos",
    layout: { children: [{ id: "screens", children: [sidebar] }] },
    shared: {},
    nextCommand: () => (commands.length ? commands.shift() : Promise.reject(done)),

    run: (command, args) => {
      assert.equal(command, "layout.resize");
      assert.equal(args.id, "sidebar");
      sidebar.size.px = args.px;
      widths.push(args.px);
    },
  });

  listenForOrbitCommands(cx);
  await assert.rejects(cx.flush(), (error) => error === done);

  assert.deepEqual(widths, [76, 376]);
  assert.deepEqual(host.shared, { "sidebar.width": 376 });
});

test("toggle scope shows a hidden compact rail at the default width when there is no saved width", async () => {
  const cx = taskContext();
  const sidebar = {
    id: "sidebar",
    size: { px: 44 },
    hidden: true,
  };
  const calls = [];
  const done = new Error("end of fixture commands");
  const commands = ["toggle-scope"];
  Object.assign(host, {
    layout: { children: [sidebar] },
    shared: { "sidebar.collapsed": true },
    nextCommand: () => (commands.length ? commands.shift() : Promise.reject(done)),

    run: (...args) => calls.push(args),
  });

  listenForOrbitCommands(cx);
  await assert.rejects(cx.flush(), (error) => error === done);

  assert.deepEqual(calls, [
    ["layout.show", { id: "sidebar" }],
    ["layout.resize", { id: "sidebar", px: 304 }],
  ]);
  assert.deepEqual(host.shared, { "sidebar.collapsed": true });
});

test("the command listener cycles numbered contacts and opens details on the second orient press", async (t) => {
  const cx = taskContext();
  const calls = [];
  const commands = ["agent-0", "agent-0", "orient-agent", "orient-agent", "toggle-activity"];
  const done = new Error("end of fixture commands");
  const space = {
    id: "flight",
    index: 1,
    active: true,
    tabs: [],
  };
  const body = {
    id: "panel-body",
    active: "files",
    children: [{ id: "files" }, { id: "activity" }],
  };
  const panel = {
    id: "panel",
    hidden: true,
    children: [body],
  };
  const sidebar = { id: "sidebar", size: { px: 304 } };
  t.mock.method(Date, "now", () => 5000);
  Object.assign(host, {
    agents: Array.from({ length: 11 }, (_, index) => ({
      address: `t${index + 1}`,
      space: space.id,
    })),
    spaces: [space],
    focused: { pane: "p1", terminal: "t1" },
    layout: { children: [sidebar, panel] },
    overlays: [],
    shared: {},
    nextCommand: () => (commands.length ? commands.shift() : Promise.reject(done)),

    run: (...args) => calls.push(args),
  });

  listenForOrbitCommands(cx);
  await assert.rejects(cx.flush(), (error) => error === done);
  // Drain the model preflight scheduled by the first orient press.
  await cx.flush();

  assert.deepEqual(calls, [
    ["agent.focus", { terminal: "t10" }],
    ["agent.focus", { terminal: "t11" }],
    ["agent.focus", { terminal: "t1" }],
    ["layout.select", { stack: "panel-body", child: "activity" }],
    ["layout.show", { id: "panel" }],
  ]);
  assert.equal(host.overlays.length, 1);
  assert.deepEqual(host.overlays[0].props, {
    station: "details",
    space: "flight",
    agent: "t1",
    launcher: null,
    pair: null,
  });
});
