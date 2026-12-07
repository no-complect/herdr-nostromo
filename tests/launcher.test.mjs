import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import "./support/register.mjs";
import { host } from "./support/herdr.mjs";
import { taskContext } from "./support/context.mjs";

const { AgentLaunch, warmLaunchOptions } = await import("../mods/muthur-agents/agent-launch.js");

function launcher(machine, command) {
  const cx = taskContext();
  const space = {
    id: "selected",
    active: true,
    machine,
    tabs: [{ id: "tab1", active: true }],
  };
  const agent = {
    key: command,
    run: [command],
    installed: true,
  };
  const actions = [];
  Object.assign(host, {
    checking: false,
    spaces: [space],
    platform: "linux",
    panes: [
      {
        pane: "p1",
        tab: "tab1",
        cwd: "/work here",
        focused: true,
      },
    ],
    knownAgents: async () => [
      agent,
      { key: "missing", installed: false },
      {
        key: "missing-command",
        installed: true,
        run: [],
      },
      {
        key: "cursor",
        installed: true,
        run: ["cursor"],
      },
      {
        key: "cursor-alias",
        installed: true,
        run: ["/opt/agents/cursor-agent"],
      },
      {
        key: "custom-agent",
        installed: true,
        run: ["custom-agent"],
      },
    ],

    run: (action, args) => actions.push([action, args]),

    closeOverlay() {},
    appHome: "/fixture",
    readTextFile: async (file) => (file.endsWith(".json") ? null : "# catalog reader"),

    writeTextFile: async () => {},
  });
  const view = new AgentLaunch(space, "launch", "details", cx);
  return {
    view,
    space,
    agent,
    cx,
    actions,
  };
}

test("default launch hides Cursor and can open Grok Build once", async () => {
  const { view, cx, agent, actions } = launcher("default-machine", "grok-build");
  await cx.flush();
  assert.deepEqual(
    view.agents.map((entry) => entry.key),
    ["grok-build", "custom-agent"],
  );
  view.agent = agent;
  view.start(null, cx);
  view.start(null, cx);
  assert.deepEqual(actions, [["tab.new", { space: "selected", argv: ["grok-build"] }]]);
});

test("an installed agent without a model adapter can launch with its own command", async () => {
  const { view, cx, space, actions } = launcher("provider-default", "codex");
  const reads = [];
  host.exec = async (...args) => {
    reads.push(args);
    return { code: 1 };
  };
  await cx.flush();
  view.agent = view.agents.find((entry) => entry.key === "custom-agent");
  view.refreshModels(space, null, cx);
  view.start(null, cx);
  await cx.flush();

  assert.deepEqual(reads, []);
  assert.deepEqual(actions, [["tab.new", { space: "selected", argv: ["custom-agent"] }]]);
});

test("the launcher reuses a verified model catalog preloaded for its folder", async () => {
  const { view, cx, agent, space } = launcher("warm-catalog", "grok");
  const model = { id: "fixture-model", name: "Fixture model" };
  const reads = [];
  host.exec = async (_command, _args, { cwd, on }) => {
    reads.push([on, cwd]);
    return { code: 0, stdout: JSON.stringify([model]) };
  };

  warmLaunchOptions(space, cx, () => true, "p1");
  await cx.flush();
  view.agent = agent;
  view.refreshModels(space, "p1", cx);
  assert.equal(view.catalog.state, "ready");
  await cx.flush();

  assert.deepEqual(reads, [[space.machine, "/work here"]]);
  assert.deepEqual(
    view.catalog.models.map(({ id }) => id),
    [null, model.id],
  );
});

test("explicit model requires a current catalog for the selected launch folder", async () => {
  const { view, space, agent, cx, actions } = launcher("catalog-machine", "grok");
  await cx.flush();
  view.agent = agent;
  view.position = "right";
  const model = { id: "fixture-model", name: "Fixture model" };
  host.exec = async (_cmd, _args, options) => {
    assert.equal(options.cwd, "/work here");
    assert.equal(options.on, space.machine);
    return { code: 0, stdout: JSON.stringify([model]) };
  };
  view.refreshModels(space, "p1", cx);
  view.selectModel(model, cx);
  view.start("p1", cx);
  assert.equal(actions.length, 0);
  await cx.flush();
  assert.equal(view.catalog.state, "ready");
  view.start("p1", cx);
  assert.equal(actions[0][0], "pane.split");
  const payload = actions[0][1];
  assert.equal(payload.pane, "p1");
  assert.equal(payload.direction, "right");
  assert.deepEqual(payload.argv.slice(-3), ["grok", "--model", "fixture-model"]);
});

test("OpenCode 2 requires confirmation of the requested route before dispatch", async () => {
  const { view, space, agent, cx, actions } = launcher("opencode-machine", "opencode");
  const model = { id: "provider/model", name: "Fixture model" };
  let confirmed = false;
  host.exec = async (_cmd, args) => {
    if (args.includes("session.create")) {
      const body = JSON.parse(args.at(-1));
      assert.deepEqual(body.model, { providerID: "provider", id: "model" });
      assert.equal(body.location.directory, "/work here");
      return {
        code: 0,
        stdout: JSON.stringify({
          data: {
            id: "ses_test",
            model: { ...body.model, id: confirmed ? "model" : "unexpected" },
          },
        }),
      };
    }
    if (args.includes("--help")) return { code: 0, stdout: "opencode --session" };
    return { code: 0, stdout: JSON.stringify([model]) };
  };
  await cx.flush();
  view.agent = agent;
  view.refreshModels(space, null, cx);
  await cx.flush();
  view.selectModel(model, cx);
  view.start(null, cx);
  await cx.flush();
  assert.equal(actions.length, 0);
  assert.match(view.message, /Could not start OpenCode/);
  confirmed = true;
  view.start(null, cx);
  await cx.flush();
  assert.deepEqual(actions, [
    [
      "tab.new",
      {
        space: "selected",
        argv: ["opencode", "--session", "ses_test"],
        folder: "/work here",
      },
    ],
  ]);
});

for (const [change, update] of Object.entries({
  "the split pane closes": () => {
    host.panes = [];
  },

  "the split pane is reused": (target) => {
    host.panes = [{ ...target, terminal: "t2" }];
  },

  "the split terminal is recreated": () => {
    host.terminals = [{ address: "t1", created_ms: 2 }];
  },

  "the split directory changes": (target) => {
    host.panes = [{ ...target, cwd: "/other" }];
  },
})) {
  test(`OpenCode keeps the launcher open when ${change} during setup`, async () => {
    const { view, space, agent, cx, actions } = launcher(change, "opencode");
    const model = { id: "provider/model", name: "Fixture model" };
    const preparing = Promise.withResolvers();
    const session = Promise.withResolvers();
    const dismissed = [];
    const target = { ...host.panes[0], terminal: "t1" };
    Object.assign(host, {
      panes: [target],
      terminals: [{ address: "t1", created_ms: 1 }],
      closeOverlay: (id) => dismissed.push(id),

      exec: async (_command, args) => {
        if (args.includes("--help")) return { code: 0, stdout: "opencode --session" };
        if (args.includes("session.create")) {
          preparing.resolve();
          return session.promise;
        }
        return { code: 0, stdout: JSON.stringify([model]) };
      },
    });

    await cx.flush();
    view.agent = agent;
    view.position = "right";
    view.refreshModels(space, "p1", cx);
    await cx.flush();
    view.selectModel(model, cx);
    view.start("p1", cx);
    await preparing.promise;

    update(target);
    session.resolve({
      code: 0,
      stdout: JSON.stringify({
        data: { id: "ses_fixture", model: { providerID: "provider", id: "model" } },
      }),
    });
    await cx.flush();

    assert.deepEqual(actions, []);
    assert.deepEqual(dismissed, []);
    assert.equal(view.preparing, false);
    assert.match(view.message, /split pane changed/);
  });
}

test("a late catalog from the previous agent cannot replace the active model list", async () => {
  const { view, cx, agent, space } = launcher("switch-machine", "pi");
  await cx.flush();
  const oldLookup = Promise.withResolvers();
  const started = Promise.withResolvers();
  host.exec = async (_cmd, args) => {
    if (args.at(-1) === "pi") {
      started.resolve();
      return oldLookup.promise;
    }
    return { code: 0, stdout: '[{"id":"new","name":"New provider model"}]' };
  };
  view.agent = agent;
  view.refreshModels(space, null, cx);
  await started.promise;
  view.agent = {
    key: "claude",
    run: ["claude"],
    installed: true,
  };
  view.refreshModels(space, null, cx);
  oldLookup.resolve({ code: 0, stdout: '[{"id":"old","name":"Previous provider model"}]' });
  await cx.flush();
  assert.deepEqual(
    view.catalog.models.map((m) => m.id),
    [null, "new"],
  );
  assert.equal(view.model.id, null);
});

test("JavaScript catalog lookup runs the packaged Python reader through a real shell", async (t) => {
  const { cx, view, agent, space, actions } = launcher(null, "grok");
  const temp = await mkdtemp(path.join(tmpdir(), "nostromo catalog "));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const executable = path.join(temp, "grok");
  await copyFile(new URL("./support/catalog-cli.py", import.meta.url), executable);
  await chmod(executable, 0o755);
  space.folder = temp;
  agent.run = [executable];
  host.panes = [];
  const packageRoot = fileURLToPath(new URL("../", import.meta.url));
  host.appHome = packageRoot;
  host.readTextFile = (file) => (file.endsWith(".json") ? null : readFile(file, "utf8"));
  host.exec = async (cmd, args, { cwd, timeout }) => {
    assert.equal(cmd, "sh");
    assert.equal(cwd, temp);
    const result = await promisify(execFile)(cmd, args, {
      cwd,
      timeout,
      env: {
        HOME: temp,
        PATH: process.env.PATH,
        SHELL: "/bin/sh",
        FIXTURE_PROVIDER: "grok",
      },
    });
    return { code: 0, ...result };
  };
  await cx.flush();
  view.agent = agent;
  view.refreshModels(space, null, cx);
  await cx.flush();
  assert.deepEqual(
    view.catalog.models.map((m) => m.id),
    [null, "alpha"],
  );
  view.selectModel(view.catalog.models[1], cx);
  view.start(null, cx);
  assert.deepEqual(actions, [
    ["tab.new", { space: "selected", argv: [executable, "--model", "alpha"] }],
  ]);
});
