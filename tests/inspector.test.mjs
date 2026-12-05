import assert from "node:assert/strict";
import { test } from "node:test";
import { host } from "./support/herdr.mjs";
import "./support/register.mjs";

const { focusedFolder, refreshInspectorIfDue, watchInspectorFolder } =
  await import("../mods/muthur-console/inspector-folder.js");

test("inspector folders follow the focused pane or a remote terminal awaiting its pane", () => {
  host.spaces = [
    {
      id: "orbit",
      active: true,
      folder: "/space",
    },
  ];
  host.panes = [{ pane: "p1", cwd: "/pane" }];
  host.focused = { pane: "p1", cwd: "/focus" };

  assert.deepEqual(focusedFolder(), {
    cwd: "/pane",
    on: null,
    space: "orbit",
  });

  host.focused = {
    pane: null,
    terminal: "remote/t1",
    cwd: "/repo",
  };
  assert.deepEqual(focusedFolder(), {
    cwd: "/repo",
    on: "remote",
    space: "orbit",
  });
});

test("replacing a folder watch ignores an event delivered after cancellation", async () => {
  const requests = [];
  host.watchFolder = (root) => {
    const { promise, resolve } = Promise.withResolvers();
    const request = {
      root,
      resolve,
      cancelled: false,
    };
    requests.push(request);
    return Object.assign(promise, {
      cancel: () => {
        request.cancelled = true;
      },
    });
  };

  const tasks = [];
  const cx = { spawn: (task) => tasks.push(task(cx)) };
  const context = {
    dirtyAt: 0,
    pollAt: Infinity,
    watchAt: 0,
  };
  const inspector = { context, current: (value) => value === inspector.context };
  let refreshes = 0;
  inspector.refresh = () => {
    refreshes++;
  };

  watchInspectorFolder(inspector, "/first", context, cx);
  watchInspectorFolder(inspector, "/second", context, cx);
  assert.equal(requests[0].cancelled, true);
  requests[0].resolve(["/first/edit"]);
  await tasks[0];
  assert.equal(context.dirtyAt, 0);

  host.active = false;
  requests[1].resolve(["/second/edit"]);
  await Promise.resolve();
  assert.ok(context.dirtyAt > 0);
  assert.equal(refreshes, 0);

  host.active = true;
  refreshInspectorIfDue(inspector, cx);
  assert.equal(refreshes, 1);
  inspector.context = null;
  requests[2].resolve([]);
  await tasks[1];
});
