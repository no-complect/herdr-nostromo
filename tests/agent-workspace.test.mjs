import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import "./support/register.mjs";
import { host, words } from "./support/herdr.mjs";
import { taskContext } from "./support/context.mjs";

const { default: Console } = await import("../mods/muthur-console/main.js");
const { AgentDetails } = await import("../mods/muthur-agents/agent-details.js");
const root = fileURLToPath(new URL("../", import.meta.url));
const exec = promisify(execFile);

function paneHeader(pane, terminal, run) {
  const cx = taskContext();
  Object.assign(host, {
    appHome: root,
    checking: false,
    visible: true,
    props: { station: "pane", pane: pane.pane },
    panes: [pane],
    terminals: [terminal],
    exec: run,
    hc: undefined,
  });
  const view = new Console();
  view.init({}, cx);
  return { cx, rendered: () => words(view.render(cx)) };
}

function workspaceReport(overrides = {}) {
  return JSON.stringify({
    version: 1,
    provider: "pi",
    session: "first",
    cwd: "/session/worktree",
    pid: 25,
    created: 1000,
    ...overrides,
  });
}

for (const [app, provider] of [
  ["pi", "pi"],
  ["grok-build", "grok"],
  ["opencode", "opencode"],
]) {
  test(`${app} shares the active session directory between the pane header and Agent Details`, () => {
    const pane = {
      pane: "p1",
      terminal: "t1",
      app,
      cwd: "/launch",
    };
    const terminal = {
      address: "t1",
      created_ms: 1000,
      state: "live",
      foreground: { pid: 25, cwd: "/process" },
      labels: { "nostromo.workspace": workspaceReport({ provider }) },
    };
    const { cx, rendered } = paneHeader(pane, terminal, () =>
      assert.fail("workspace reports require no process"),
    );
    host.agents = [
      {
        address: "t1",
        app,
        pane: "p1",
        status: "idle",
      },
    ];
    host.spaces = [];
    const details = new AgentDetails("t1", cx);

    assert.ok(rendered().includes("/session/worktree"));
    assert.ok(words(details.render(cx)).includes("/session/worktree"));
    delete pane.app;
    pane.program = { key: app };
    terminal.labels["nostromo.workspace"] = workspaceReport({
      provider,
      session: "second",
      cwd: "/session/second",
    });
    assert.ok(rendered().includes("/session/second"));
    assert.ok(words(details.render(cx)).includes("/session/second"));
  });
}

test("the session directory requires a matching process, terminal lifetime, and native session when present", () => {
  const pane = {
    pane: "p1",
    terminal: "t1",
    app: "pi",
    cwd: "/launch",
  };
  const terminal = {
    address: "t1",
    created_ms: 1000,
    foreground: { pid: 25, cwd: "/process" },
    labels: { "agent.session": "first", "nostromo.workspace": workspaceReport() },
  };
  const { rendered } = paneHeader(pane, terminal, () =>
    assert.fail("invalid reports require no process"),
  );
  assert.ok(rendered().includes("/session/worktree"));
  for (const label of [
    workspaceReport({ pid: 20 }),
    workspaceReport({ created: 999 }),
    workspaceReport({ session: "older" }),
    workspaceReport({ provider: "grok" }),
    workspaceReport({ cwd: "../relative" }),
    "{",
  ]) {
    terminal.labels["nostromo.workspace"] = label;
    assert.ok(rendered().includes("/process"), label);
  }
});

test("a Herdr summary can confirm a workspace report using a full terminal snapshot", async () => {
  const pane = {
    pane: "p1",
    terminal: "t1",
    app: "pi",
    cwd: "/launch",
  };
  const terminal = {
    address: "t1",
    created_ms: 1000,
    labels: { "nostromo.workspace": workspaceReport() },
  };
  const { cx, rendered } = paneHeader(pane, terminal, () =>
    assert.fail("the bridge uses only Herdr metadata"),
  );
  const request = Promise.withResolvers();
  let reads = 0;
  host.hc = (args) => {
    assert.deepEqual(args, ["get", "t1", "--json"]);
    if (reads++ === 0) return request.promise;
    return Promise.resolve({
      code: 0,
      stdout: JSON.stringify({
        ...terminal,
        state: "live",
        foreground: { pid: 25 },
      }),
    });
  };
  assert.ok(rendered().includes("/launch"));
  await Promise.resolve();
  assert.equal(reads, 1);

  terminal.labels["nostromo.workspace"] = workspaceReport({
    session: "second",
    cwd: "/session/second",
  });
  assert.ok(rendered().includes("/launch"));
  request.resolve({
    code: 0,
    stdout: JSON.stringify({
      ...terminal,
      state: "live",
      foreground: { pid: 25 },
    }),
  });
  await cx.flush();
  assert.ok(rendered().includes("/session/second"));
  assert.equal(reads, 2);
});

const providerNames = [
  "grok",
  "grok-build",
  "agy",
  "antigravity",
  "hermes",
  "pi",
  "claude",
  "opencode",
  "fixture-agent",
];

for (const app of providerNames) {
  test(`${app} follows directory changes reported by Herdr`, async () => {
    const pane = {
      pane: "p1",
      terminal: "t1",
      cwd: "/launch",
      app,
    };
    const terminal = {
      address: pane.terminal,
      labels: { "agent.session": "first" },
      cwd: "/terminal",
      foreground: { cwd: "/active" },
    };
    let reads = 0;
    const { cx, rendered } = paneHeader(pane, terminal, () => {
      reads++;
    });
    assert.ok(rendered().includes("/active"));

    delete pane.app;
    terminal.report = { app };
    terminal.labels["agent.session"] = "second";
    terminal.foreground.cwd = "/other-worktree";
    assert.ok(rendered().includes("/other-worktree"));

    delete terminal.foreground;
    assert.ok(rendered().includes("/launch"));
    delete pane.cwd;
    assert.ok(rendered().includes("/terminal"));
    await cx.flush();
    assert.equal(reads, 0);
  });
}

const piBinary = process.env.NOSTROMO_TEST_PI;

test(
  "installed Pi opens and switches to the workspace saved in each session",
  { skip: !piBinary },
  async (t) => {
    const fixture = await mkdtemp(path.join(tmpdir(), "nostromo-pi-workspace-"));
    t.after(() => rm(fixture, { recursive: true, force: true }));
    const launch = await realpath(fixture);
    const workspaces = ["first-worktree", "second-worktree"].map((name) => path.join(launch, name));
    const sessions = await Promise.all(
      workspaces.map(async (cwd) => {
        await mkdir(cwd);
        const file = path.join(cwd, "session.jsonl");
        const header = {
          type: "session",
          version: 3,
          id: randomUUID(),
          timestamp: new Date().toISOString(),
          cwd,
        };
        await writeFile(file, JSON.stringify(header) + "\n");
        return file;
      }),
    );

    const observations = path.join(launch, "observations.jsonl");
    const extension = path.join(launch, "probe.mjs");
    await writeFile(
      extension,
      `
import { appendFileSync } from 'node:fs';

export default function(pi) {
  pi.on('session_start', (_event, context) => {
    appendFileSync(${JSON.stringify(observations)}, JSON.stringify({
      workspace: context.cwd, process: process.cwd()
    }) + '\\n');
  });
}
`,
    );

    const execution = exec(
      piBinary,
      [
        "--mode",
        "rpc",
        "--session",
        sessions[0],
        "--no-extensions",
        "--extension",
        extension,
        "--no-skills",
        "--no-prompt-templates",
        "--no-themes",
      ],
      {
        cwd: launch,
        env: {
          PATH: process.env.PATH,
          PI_CODING_AGENT_DIR: path.join(launch, "profile"),
          PI_OFFLINE: "1",
        },
        timeout: 10000,
      },
    );
    const completion = execution.catch((error) => error);
    const { stdin, stdout } = execution.child;
    const replies = createInterface({ input: stdout });
    stdin.on("error", () => {
      /* The child result reports startup failures. */
    });
    stdin.write(JSON.stringify({ type: "switch_session", sessionPath: sessions[1] }) + "\n");

    let switched;
    try {
      for await (const line of replies) {
        const reply = JSON.parse(line);
        if (reply.type !== "response" || reply.command !== "switch_session") continue;
        switched = reply.success && !reply.data?.cancelled;
        break;
      }
    } finally {
      stdin.end();
      const result = await completion;
      if (result instanceof Error) throw result;
    }
    assert.equal(switched, true);

    const observed = (await readFile(observations, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.deepEqual(
      observed.map((event) => event.workspace),
      workspaces,
    );
    t.diagnostic(
      `Pi process cwd matched the session cwd on ${observed.filter((event) => event.process === event.workspace).length} of ${observed.length} events.`,
    );
  },
);

test("a remote Codex pane uses Herdr metadata without a local history lookup", async () => {
  const pane = {
    pane: "p1",
    app: "codex",
    terminal: "box/t1",
    cwd: "/launch",
  };
  const terminal = {
    address: pane.terminal,
    labels: { "agent.session": "remote" },
    foreground: { cwd: "/remote" },
  };
  let reads = 0;
  const { cx, rendered } = paneHeader(pane, terminal, () => {
    reads++;
  });
  assert.ok(rendered().includes("/remote"));
  await cx.flush();
  assert.equal(reads, 0);
});

test("local Codex workspace lookup runs the packaged reader and falls back when the session is missing", async (t) => {
  const codex = await mkdtemp(path.join(tmpdir(), "nostromo-agent-workspace-"));
  t.after(() => rm(codex, { recursive: true, force: true }));
  const env = {
    ...process.env,
    CODEX_HOME: codex,
    PYTHONDONTWRITEBYTECODE: "1",
  };
  await exec(
    "python3",
    [
      "-B",
      "-c",
      `
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

with closing(sqlite3.connect(Path(sys.argv[1]) / 'state_5.sqlite')) as db, db:
    db.execute('CREATE TABLE threads (id, cwd)')
    db.execute('INSERT INTO threads VALUES (?, ?)', ('restored-session', '/worktree'))
`,
      codex,
    ],
    { env, timeout: 5000 },
  );
  const pane = {
    pane: "p1",
    app: "codex",
    terminal: "t1",
    cwd: "/launch",
  };
  const terminal = {
    address: "t1",
    labels: { "agent.session": "restored-session" },
    foreground: { cwd: "/shell" },
  };
  const run = async (program, args) => ({
    code: 0,
    ...(await exec(program, args, { env, timeout: 5000 })),
  });
  const { cx, rendered } = paneHeader(pane, terminal, run);

  rendered();
  await cx.flush();
  assert.ok(rendered().includes("/worktree"));
  terminal.labels["agent.session"] = "missing";
  rendered();
  await cx.flush();
  assert.ok(rendered().includes("/shell"));
});

test("a late workspace lookup cannot replace the directory of a newly created terminal", async () => {
  const pane = {
    pane: "p1",
    app: "codex",
    terminal: "t1",
    cwd: "/launch",
  };
  const terminal = {
    address: "t1",
    created_ms: 1000,
    labels: { "agent.session": "resumed" },
    foreground: { pid: 5, cwd: "/shell" },
  };
  const first = Promise.withResolvers();
  let reads = 0;
  const { cx, rendered } = paneHeader(pane, terminal, () => {
    if (reads++ === 0) return first.promise;
    return Promise.resolve({ code: 0, stdout: "/current-worktree\n" });
  });

  rendered();
  await Promise.resolve();
  assert.equal(reads, 1);
  host.terminals = [{ ...terminal, created_ms: 2000 }];
  rendered();
  first.resolve({ code: 0, stdout: "/previous-worktree\n" });
  await cx.flush();
  assert.equal(reads, 2);
  assert.ok(rendered().includes("/current-worktree"));
});
