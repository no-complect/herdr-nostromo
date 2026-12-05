import assert from "node:assert/strict";
import { test } from "node:test";

import "./support/register.mjs";
import { host, nodes } from "./support/herdr.mjs";
import { taskContext } from "./support/context.mjs";
import { Bearings, ScopeCamera } from "../mods/muthur-agents/field-model.js";
import {
  frontLines,
  globeProjection,
  spherePoint,
  terrainContours,
} from "../mods/muthur-agents/details-terrain.js";

const { Field } = await import("../mods/muthur-agents/field.js");
const { flightMotion, mark, ringPaths } = await import("../mods/muthur-agents/orbit-drawing.js");
const { OrbitContext, contextTarget, contextLabel } =
  await import("../mods/muthur-agents/orbit-context.js");
const { programIcon } = await import("../mods/muthur-agents/provider-icon.js");

test("restored bearings reserve one slot per contact and release a departed contact", () => {
  const space = { bearing: "space:flight", kind: "space" };
  const agent = {
    bearing: "pane:agent",
    kind: "agent",
    space: "flight",
  };
  const bearings = new Bearings([
    [space.bearing, 3],
    [agent.bearing, 3],
    ["departed", 11],
    ["invalid", -1],
  ]);

  assert.equal(bearings.update([space, agent], true), true);
  const slot = bearings.slots.get(agent.bearing);
  assert.equal(bearings.slots.get(space.bearing), 3);
  assert.notEqual(slot, 3);
  assert.notEqual(slot, 11);
  assert.equal(bearings.slots.has("departed"), true);

  assert.equal(bearings.update([agent, space], false), true);
  assert.deepEqual(
    [...bearings.slots],
    [
      [space.bearing, 3],
      [agent.bearing, slot],
    ],
  );
  assert.equal(bearings.update([space, agent], false), false);
});

test("camera zoom preserves the point under the cursor before reaching the pan bounds", () => {
  const camera = new ScopeCamera();
  const anchor = { x: 0.25, y: 0.75 };
  assert.equal(camera.zoomAt(2, anchor.x, anchor.y), true);
  assert.equal(anchor.x * camera.scale + camera.x, anchor.x);
  assert.equal(anchor.y * camera.scale + camera.y, anchor.y);

  assert.equal(camera.panBy(100, -100), true);
  const edge = { x: camera.x, y: camera.y };
  assert.equal(camera.panBy(100, -100), false);
  assert.deepEqual({ x: camera.x, y: camera.y }, edge);
});

test("both halves of a planet ring follow its center throughout camera zoom", () => {
  const rings = { kind: "ice", tilt: 0.2, radius: 144 };
  const contact = { kind: "space", id: "ringed", code: "S1", name: "Ringed planet" };
  const point = { x: 300, y: 230, spriteSize: 120, scale: 2.45, shape: 3, opacity: 1, rings };
  const body = mark(contact, point, true, true, {}, flightMotion, ringPaths(rings), false, false);
  const ringHalves = body.items.filter((child) => child.items?.some((layer) => layer.props.vertices));
  assert.equal(ringHalves.length, 2);

  const pixels = (length, size) =>
    typeof length === "string" ? (parseFloat(length) * size) / 100 : length;
  for (const size of [48, 84, 120]) {
    for (const ring of ringHalves) {
      const diameter = pixels(ring.props.size[0], size);
      for (const axis of ["left", "top"]) {
        const center = pixels(ring.props[axis][0], size) + diameter / 2;
        assert.ok(Math.abs(center - size / 2) < 1e-6, `${axis} center at size ${size}`);
      }
    }
  }
});

test("orbit acquisition keeps each phase on schedule and ignores a cancelled timer", (t) => {
  const field = new Field();
  const timers = [];
  const cx = {
    timer: {
      after(delay, fire) {
        const timer = {
          delay,
          fire,
          cancel: t.mock.fn(),
        };
        timers.push(timer);
        return timer;
      },
    },
    notify: t.mock.fn(),
  };

  field.scheduleAcquisition(cx);
  const cancelled = timers.shift();
  field.resetAcquisition();
  assert.equal(cancelled.cancel.mock.callCount(), 1);
  cancelled.fire(cx);
  assert.equal(cx.notify.mock.callCount(), 0);

  for (const [index, delay] of [144, 85, 70, 179].entries()) {
    field.scheduleAcquisition(cx);
    field.scheduleAcquisition(cx);
    assert.equal(timers.length, index + 1);
    assert.equal(timers[index].delay, delay);
    timers[index].fire(cx);
  }

  field.scheduleAcquisition(cx);
  assert.equal(timers.length, 4);
  assert.equal(cx.notify.mock.callCount(), 4);
});

test("terrain is reproducible and projected strokes stop at the limb", () => {
  const first = terrainContours("flight");
  assert.ok(first.intermediate.length > 0 && first.index.length > 0);
  assert.deepEqual(terrainContours("flight"), first);
  assert.notDeepEqual(terrainContours("telemetry"), first);

  const project = globeProjection(100, 100, 50, 0);
  assert.ok(project(spherePoint(0, 0))[2] > 0);
  assert.ok(project(spherePoint(Math.PI, 0))[2] < 0);
  assert.deepEqual(
    frontLines(
      [
        [0, 0, -1],
        [2, 2, 1],
        [4, 0, -1],
      ],
      (point) => point,
    ),
    [
      [
        [1, 1],
        [2, 2],
        [3, 1],
      ],
    ],
  );
});

test("provider aliases select bundled artwork and native program icons remain usable", () => {
  const bundled = programIcon({ key: "claude-code", icon: "native.svg" }, "", 14, "#fff");
  assert.ok(
    nodes(bundled).some(
      (node) => node.props.source?.[0] === "mods/muthur-agents/pixels/providers/claude.png",
    ),
  );

  const fallback = programIcon({ icon: "native.png" }, "other", 14, "#fff");
  assert.deepEqual(fallback.props.source, ["native.png"]);
  assert.equal(programIcon({}, "other", 14, "#fff"), null);
});

test("context completion after switching A to B to A belongs only to the current selection", async () => {
  const cx = taskContext();
  const context = new OrbitContext();
  const first = Promise.withResolvers(),
    second = Promise.withResolvers();
  const firstStarted = Promise.withResolvers(),
    secondStarted = Promise.withResolvers();
  const requests = [];
  host.exec = async (_program, [_script, json]) => {
    requests.push(JSON.parse(json));
    const initial = requests.length === 1;
    (initial ? firstStarted : secondStarted).resolve();
    return (initial ? first : second).promise;
  };

  const a = contextTarget(
    { id: "t1", agent: { app: "codex", space: "flight" } },
    { labels: { "agent.session": "session-a" } },
  );
  const b = {
    ...a,
    address: "t2",
    session_id: "session-b",
  };
  context.select(a, cx);
  await firstStarted.promise;
  context.select(b, cx);
  context.select(a, cx);
  assert.equal(requests.length, 1);
  first.resolve({
    code: 0,
    stdout: JSON.stringify({
      state: "ready",
      input: 25,
      window: 100,
    }),
  });
  await secondStarted.promise;

  assert.equal(contextLabel(context.sample), "…");
  assert.deepEqual(
    requests.map((request) => request.session_id),
    ["session-a", "session-a"],
  );
  second.resolve({
    code: 0,
    stdout: JSON.stringify({
      state: "ready",
      input: 75,
      window: 100,
    }),
  });
  await cx.flush();
  assert.equal(contextLabel(context.sample), "75%");
});
