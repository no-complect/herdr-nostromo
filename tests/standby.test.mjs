import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import "./support/register.mjs";
import { host, nodes, words } from "./support/herdr.mjs";
import { taskContext } from "./support/context.mjs";

const { default: Console } = await import("../mods/muthur-console/main.js");
const { WorkspacePanels, findLayoutNode } = await import("../mods/muthur-agents/workspace-panel.js");
const layout = JSON.parse(await readFile(new URL("../layouts/nostromo.json", import.meta.url)));

test("standby follows the space list, including a saved standby selection at startup", () => {
  const work = findLayoutNode(layout, "work");
  const panels = new WorkspacePanels();
  const calls = [];
  Object.assign(host, {
    layout,
    spaces: [],
    run(command, args) {
      calls.push([command, args]);
      work.active = args.child;
    },
  });
  assert.equal(work.active, "work-body");
  panels.sync();
  panels.sync();
  assert.equal(work.active, "standby");

  host.spaces = [{ id: "one", active: true }];
  new WorkspacePanels().sync();
  assert.equal(work.active, "work-body");
  assert.equal(findLayoutNode(work, "main").content.tab, "active");
  host.spaces = [];
  panels.sync();
  assert.deepEqual(calls, ["standby", "work-body", "standby"].map(child =>
    ["layout.select", { stack: "work", child }]));
});

test("standby shows the crew insignia and only the prompt cursor pulses", () => {
  const station = findLayoutNode(layout, "standby");
  assert.equal(station.content.mod, "muthur-console");
  host.props = station.content.props;
  host.platform = "macos";
  const view = new Console();
  const cx = taskContext();
  view.init({}, cx);
  const tree = view.render(cx);
  const content = words(tree).join(" ");
  assert.match(content, /N O S T R O M O/);
  assert.match(content, /1 8 0 2 8 6/);
  assert.match(content, /Press Cmd\+N to Start/);
  const loops = nodes(tree).filter(node => node.props.loop);
  assert.equal(loops.length, 1);
  assert.equal(loops[0].props.id[0], "standby-cursor");
  assert.deepEqual(loops[0].props.loop, ["opacity", { from: 1, to: 0.3, period: 1050 }]);

  tree.props.on_size_change[0]({ width: 230, height: 120 }, cx);
  const compact = words(view.render(cx)).join(" ");
  assert.doesNotMatch(compact, /N O S T R O M O/);
  assert.match(compact, /Press Cmd\+N to Start/);
});
