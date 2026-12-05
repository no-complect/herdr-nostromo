import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  agents,
  checking,
  focused,
  machines,
  panes,
  setAgentOrder,
  setShared,
  settings,
  shared,
  spaces,
  terminals,
  theme,
  window as appWindow,
} from "herdr";
import {
  Bearings,
  OrbitDepth,
  ScopeCamera,
  ScopeMotion,
  agentOrder,
  alarmPlacement,
  contacts,
  focusLock,
  tetherHeartbeat,
  terminalFaults,
} from "./field-model.js";
import { programIcon } from "./provider-icon.js";
import { contextTarget, OrbitContext } from "./orbit-context.js";
import { agentThreadTitle } from "./contact-labels.js";
import {
  openDetails,
  orbitSelectionKey,
  orbitSidebar,
  orbitToken,
  revealOrbit,
  selectOrbitContact,
} from "./orbit-navigation.js";
import { CrossSpaceComms } from "./comms.js";
import { closingMs, commAge, commPair, commRoutes, SendTraffic, transitMs } from "./comms-model.js";
import {
  acquisitionMotion,
  agentTitleScrolls,
  alarmKey,
  bezel,
  calloutAmber,
  calloutLimit,
  commandPlateHeight,
  commandTerminal,
  contextKey,
  cool,
  dim,
  faceRim,
  fieldScale,
  flightMotion,
  glyph,
  key,
  leaderMotion,
  lockMarkers,
  lockStage,
  mark,
  moonTarget,
  moonTrack,
  orbitBackdrop,
  orbitEllipse,
  orbitTether,
  paneBadge,
  paneBadgeBounds,
  plate,
  relayStrokeWidth,
  reticleSize,
  ringPaths,
  rule,
  sage,
  scanPulse,
  scopeInset,
  shellIcon,
  shortcut,
  states,
  terminalCursor,
  tetherGlow,
  text,
  titleFrames,
  traces,
} from "./orbit-drawing.js";

// An installed entry point can still import these while this file is upgraded.
export { agentThreadTitle, openDetails };
export {
  focusOrbitAgent,
  listenForOrbitCommands as listenForBearings,
  zoomOrbitTerminal,
} from "./orbit-navigation.js";

const lockDelays = {
  [lockStage.hidden]: acquisitionMotion.duration + 24,
  [lockStage.vectors]: 85,
  [lockStage.blink]: 70,
  [lockStage.leader]: leaderMotion.duration + 24,
};

const starRhythms = [
  {
    dim: 0.04,
    bright: 0.36,
    min: 1000,
    max: 5000,
  },
  {
    dim: 0.06,
    bright: 0.42,
    min: 3000,
    max: 10000,
  },
  {
    dim: 0.08,
    bright: 0.38,
    min: 1000,
    max: 3000,
  },
  {
    dim: 0.03,
    bright: 0.34,
    min: 5000,
    max: 10000,
  },
];

const handoffKey = "muthur.orbit.handoff";

const count = (n, singular) => n + " " + singular + (n === 1 ? "" : "s");

const starFieldVisible = (side) =>
  !checking() && !side?.hidden && side?.size?.px >= 160 && appWindow()?.visible;

function contextAgent(lock, focus, items) {
  if (lock?.kind !== "space") return lock?.kind === "agent" ? lock : null;

  const members = items.filter((contact) => contact.kind === "agent" && contact.space === lock.id);
  return (
    members.find((agent) => agent.pane === focus?.pane) ??
    (members.length === 1 ? members[0] : null)
  );
}

export class Field {
  constructor() {
    let saved, depths;
    try {
      saved = JSON.parse(localStorage.getItem("orbit-bearings"));
      if (!Array.isArray(saved)) {
        const legacy = new Bearings(JSON.parse(localStorage.getItem("bearings")));
        saved = [...legacy.slots].map(([id, slot]) => ["space:" + id, slot]);
      }
    } catch {
      /* A new or interrupted installation can start with a blank chart. */
    }
    try {
      depths = JSON.parse(localStorage.getItem("orbit-space-depth"));
    } catch {
      /* Rebuild the depth order. */
    }
    this.bearings = new Bearings(saved);
    this.depth = new OrbitDepth(depths);
    this.camera = new ScopeCamera();
    this.motion = new ScopeMotion();
    this.lockStage = lockStage.hidden;
    this.orbitPaths = new Map();
    this.planetRings = new Map();
    this.context = new OrbitContext();
    this.comms = new CrossSpaceComms();
    this.traffic = new SendTraffic();
    this.tetherSweep = {
      from: 1,
      to: 1,
      start: 0,
      end: 0,
    };
    this.stoppedSpans = new Map();
    this.replaySignal = shared("muthur.comms.replay");
    this.inspectSignal = shared("muthur.comms.inspect");
    this.starPulses = starRhythms.map(({ dim }) => ({
      opacity: dim,
      duration: 1,
      rising: false,
      timer: null,
    }));
    this.frame = { w: 304, h: 540 };
    // A number key may have just reopened a hidden rail.
    const token = shared(orbitSelectionKey)?.token;
    if (token && Date.now() - Number(token.split("/")[0]) > 1500) this.lastIntent = token;
  }

  refreshContext(cx) {
    const side = orbitSidebar();
    if (!side?.hidden && side?.size?.px >= 160) {
      this.context.refresh(cx);
      this.comms.refresh(agents(), terminals(), cx);
    }
  }

  syncCamera(spaces, target, acquired, incomplete, cx) {
    if (this.scan || this.pending) {
      target = { space: this.depth.focus };
      acquired = false;
    }
    if (this.depth.update(spaces, target, acquired, incomplete)) {
      localStorage.setItem("orbit-space-depth", JSON.stringify([...this.depth.lanes]));
      for (const id of this.orbitPaths.keys())
        if (!this.depth.lanes.has(id)) this.orbitPaths.delete(id);
      for (const id of this.planetRings.keys())
        if (!this.depth.lanes.has(id)) this.planetRings.delete(id);
    }
    const frame = this.depth.order.length > 6 ? this.depth.frontRank : -1;
    if (!checking() && this.cameraFrame !== undefined && frame !== this.cameraFrame)
      this.beginFlight(cx);
    this.cameraFrame = frame;
  }

  resetAcquisition() {
    if (this.cameraTarget !== undefined) this.sweepTethers(0, Date.now());
    this.lockTimer?.cancel();
    this.lockTimer = null;
    this.lockStage = lockStage.hidden;
    this.calloutBearing = {};
    if (!this.holdMoonPose || this.moonTime === undefined) this.moonTime = Date.now();
    this.holdMoonPose = true;
    this.stopMoonTimer();
  }

  stopScan() {
    this.scan?.timer?.cancel();
    this.scan = null;
  }

  syncAcquisition(target) {
    const key = JSON.stringify([target?.kind, target?.id, this.lastIntent]);
    const canScan = target?.kind === "space" || target?.kind === "agent";
    if (key !== this.cameraTarget) {
      this.stopScan();
      this.resetAcquisition();
      this.acquireCamera = true;
      if (
        this.cameraTarget !== undefined &&
        starFieldVisible(orbitSidebar()) &&
        (this.pending || canScan)
      )
        this.scan = { key };
      this.cameraTarget = key;
    }
    if (this.scan && (!starFieldVisible(orbitSidebar()) || (!this.pending && !canScan)))
      this.stopScan();
  }

  startScan(point, w, h, cx) {
    const scan = this.scan;
    if (!scan || scan.timer || this.pending || !point) return;

    // A contact beyond the glass is intercepted at the edge along its bearing.
    const dx = point.x - w / 2,
      dy = point.y - h / 2;
    const edge = Math.max(
      1,
      Math.abs(dx) / Math.max(1, w / 2 - scopeInset),
      Math.abs(dy) / Math.max(1, h / 2 - scopeInset),
    );
    scan.radius = Math.max(15, Math.hypot(dx, dy) / edge);
    scan.duration = Math.min(275, Math.round(115 + scan.radius * 0.54));
    scan.timer = cx.timer.after(24, (cx) => {
      if (this.scan !== scan) return;
      scan.expanding = true;
      scan.timer = cx.timer.after(scan.duration + 16, (cx) => {
        if (this.scan !== scan) return;
        this.scan = null;
        if (!this.flying && !this.pending) this.lockStage = lockStage.vectors;
        cx.notify();
      });
      cx.notify();
    });
  }

  beginFlight(cx) {
    this.cameraTimer?.cancel();
    if (this.lockStage !== lockStage.hidden || this.lockTimer) this.resetAcquisition();
    this.flying = true;
    const timer = cx.timer.after(flightMotion.duration + 34, (cx) => {
      if (this.cameraTimer !== timer) return;
      this.cameraTimer = null;
      this.flying = false;
      if (!this.pending && !this.scan) this.lockStage = lockStage.vectors;
      cx.notify();
    });
    this.cameraTimer = timer;
  }

  scheduleAcquisition(cx) {
    if (
      checking() ||
      this.pending ||
      this.scan ||
      this.flying ||
      this.lockTimer ||
      this.lockStage === lockStage.nameplate
    )
      return;
    const timer = cx.timer.after(lockDelays[this.lockStage], (cx) => {
      if (this.lockTimer !== timer) return;
      this.lockTimer = null;
      this.lockStage++;
      cx.notify();
    });
    this.lockTimer = timer;
  }

  stopMoonTimer() {
    this.moonTimer?.cancel();
    this.moonTimer = null;
    this.moonDue = null;
  }

  scheduleMoonWaypoints(points, cx) {
    let due = Infinity;
    if (
      !this.pending &&
      !this.flying &&
      this.lockStage === lockStage.nameplate &&
      starFieldVisible(orbitSidebar())
    ) {
      for (const point of points.values()) {
        if (point.moon && !point.passing)
          due = Math.min(due, this.holdMoonPose ? this.moonTime : point.moon.due);
      }
    }
    if (due === this.moonDue) return;
    this.stopMoonTimer();
    if (!Number.isFinite(due)) return;
    this.moonDue = due;
    const delay = this.holdMoonPose ? 24 : Math.max(1, Math.ceil(due - Date.now()) + 3);
    const timer = cx.timer.after(delay, (cx) => {
      if (this.moonTimer !== timer) return;
      this.moonTimer = null;
      this.moonDue = null;
      this.holdMoonPose = false;
      this.moonTime = Date.now();
      if (starFieldVisible(orbitSidebar())) cx.notify();
      else this.moonTime = undefined;
    });
    this.moonTimer = timer;
  }

  syncStarPulses(side, cx) {
    const visible = starFieldVisible(side);
    for (const [index, pulse] of this.starPulses.entries()) {
      if (!visible) {
        pulse.timer?.cancel();
        pulse.timer = null;
      } else if (!pulse.timer) {
        pulse.opacity = starRhythms[index].dim;
        pulse.duration = 1;
        pulse.rising = false;
        pulse.timer = cx.timer.after(120 + index * 95, (cx) => this.advanceStarPulse(index, cx));
      }
    }
  }

  advanceStarPulse(index, cx) {
    const pulse = this.starPulses[index];
    pulse.timer = null;
    if (!starFieldVisible(orbitSidebar())) return;

    const { min, max, dim, bright } = starRhythms[index];
    pulse.rising = !pulse.rising;
    // Pick a duration once per full cycle. GPUI interpolates each half natively.
    if (pulse.rising) pulse.duration = Math.round((min + Math.random() * (max - min)) / 2);
    pulse.opacity = pulse.rising ? bright : dim;
    pulse.timer = cx.timer.after(pulse.duration, (cx) => this.advanceStarPulse(index, cx));
    cx.notify();
  }

  beginSpaceArrival(active, pane, contact) {
    if (!active || !this.depth.lanes.size || this.depth.lanes.has(active.id)) return;

    this.arrivingSpace = { id: active.id, pane, contact };
    this.lock = { kind: "space", id: active.id };
  }

  track(active, focus, local) {
    const observed = focusLock(active, focus, local);
    const contact = observed?.kind === "space" ? null : observed;
    const pane = contact || (active && focus?.space === active.id) ? focus?.pane : null;
    const focusId = JSON.stringify([
      active?.id,
      focus?.tab,
      focus?.pane,
      focus?.terminal,
      observed?.kind,
      observed?.id,
    ]);
    const intent = shared(orbitSelectionKey);
    if (intent && intent.token !== this.lastIntent) {
      this.lastIntent = intent.token;
      this.pending = intent;
      this.orientRequested = false;
      this.arrivingSpace = null;
    }
    const arrival = this.arrivingSpace;
    if (arrival) {
      const changedPane = pane && arrival.pane && pane !== arrival.pane;
      const changedContact =
        contact &&
        arrival.contact &&
        (contact.kind !== arrival.contact.kind || contact.id !== arrival.contact.id);
      if (arrival.id !== active?.id || changedPane || changedContact) {
        this.arrivingSpace = null;
      } else {
        // The initial pane and its contact can be reported on separate frames.
        arrival.pane ??= pane;
        arrival.contact ??= contact;
      }
    }
    if (focusId !== this.lastFocus) {
      // A newly mounted scope can already have a terminal focused by Next Agent.
      const atSpaceEntry = this.lastFocus === undefined && active && observed?.kind !== "agent";
      if (!this.arrivingSpace)
        this.lock = atSpaceEntry ? { kind: "space", id: active.id } : observed;
      this.lastFocus = focusId;
    }
    // A space switch can land on an agent. Keep the explicitly acquired space
    // locked until a subsequent focus change. Never lock a stale/no-longer-live target.
    const want = this.pending;
    if (!want) {
      this.beginSpaceArrival(active, pane, contact);
      return;
    }
    if (want.kind === "new-space") {
      if (Date.now() - Number(want.token.split("/")[0]) > 12000) this.pending = null;
      else if (active && !want.existing.includes(active.id)) {
        this.lock = { kind: "space", id: active.id };
        if (focus?.space === active.id && observed && observed.kind !== "space") {
          this.pending = null;
          this.beginSpaceArrival(active, pane, contact);
          return true;
        }
      }
      return;
    }
    const arrived =
      want.kind === "space"
      ? active?.id === want.id
      : observed?.kind === want.kind && observed.id === want.id;
    if (arrived) {
      this.lock = { kind: want.kind, id: want.id };
      this.orientRequested = !!want.orient;
      this.pending = null;
      return true;
    } else if (Date.now() - Number(want.token.split("/")[0]) > 1500) this.pending = null;
  }

  publishLock(target, focus, acquired, cx) {
    if (checking()) return;
    const identity = target ? target.kind + "/" + target.id : null;
    const pane = target?.pane ?? (target && focus?.space === target.space ? focus.pane : null);
    const key = JSON.stringify([identity, target?.code, pane]);
    if (key === this.publishedLock && !acquired) return;

    const pulse =
      !!target &&
      (acquired || (this.publishedTarget !== undefined && this.publishedTarget !== identity));
    this.publishedTarget = identity;
    this.publishedLock = key;
    const at = Date.now();
    const token = orbitToken(at);
    const signal = target
    ? {
        code: target.code,
        space: target.space,
        pane,
        token,
        pulse,
        at,
      }
    : null;
    setShared(handoffKey, signal);
    if (pulse)
      cx.timer.after(180, () => {
        if (shared(handoffKey)?.token === token) setShared(handoffKey, { ...signal, pulse: false });
      });
  }

  tetherSpan(now) {
    const { from, to, start, end } = this.tetherSweep;
    if (now >= end || start === end) return to;
    const t = Math.max(0, (now - start) / (end - start));
    return from + (to - from) * t * t * (3 - 2 * t);
  }

  sweepTethers(to, now) {
    if (to === this.tetherSweep.to) return;
    const from = this.tetherSpan(now);
    const duration = to
    ? acquisitionMotion.duration + leaderMotion.duration
    : leaderMotion.duration;
    this.tetherSweep = {
      from,
      to,
      start: now,
      end: now + duration * Math.abs(to - from),
    };
  }

  drawableRoutes(routes, points, now) {
    const mounted = (p) => p?.moon && (this.flying || !p.passing);
    return routes.filter((r) => {
      const stopped = this.traffic.closures.get(r.link?.key);
      const closing = stopped !== undefined && now < stopped + closingMs;
      return (r.linked || closing) && mounted(points.get(r.from)) && mounted(points.get(r.to));
    });
  }

  commLayer(
    routes,
    points,
    cx,
    now = Date.now(),
    delay = Infinity,
    drawn = this.drawableRoutes(routes, points, now),
  ) {
    const packets = this.traffic.visible(routes, now);
    const elements = [],
      lines = new Set();
    const active = new Set(routes.filter((r) => r.active).map(commPair));
    const byDirection = new Map();
    for (const p of packets) {
      const key = p.source + ">" + p.dest;
      if (!byDirection.has(key)) byDirection.set(key, []);
      byDirection.get(key).push(p);
    }
    const span = this.tetherSpan(now);
    if (drawn.length && now < this.tetherSweep.end) delay = Math.min(delay, 24);

    // A stopped route can continue retracting during navigation. Its visible
    // length can only decrease, even when the other links begin to unfold.
    for (const key of this.stoppedSpans.keys())
      if (!this.traffic.closures.has(key)) this.stoppedSpans.delete(key);
    for (const [key, at] of this.traffic.closures) {
      const prior = this.stoppedSpans.get(key);
      const limit = prior?.at === at ? prior.span : this.tetherSpan(at);
      this.stoppedSpans.set(key, { at, span: Math.min(limit, span) });
    }
    let retracting = false;
    for (const r of drawn) {
      const stopped = this.traffic.closures.get(r.link?.key);
      const closing = stopped !== undefined && now - stopped < closingMs;
      const extent = closing ? this.stoppedSpans.get(r.link.key).span : span;
      if (extent <= 0) continue;
      retracting ||= closing;
      const a = points.get(r.from),
        b = points.get(r.to);
      const along = (t) => [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t];
      const progress = closing ? Math.max(0, (now - stopped) / closingMs) : 0;
      const inset = progress / 2;
      const half = ((1 - progress) * extent) / 2;
      const segments =
        extent === 1
        ? [[inset, 1 - inset]]
        : [
            [inset, inset + half],
            [1 - inset - half, 1 - inset],
          ];
      const pair = commPair(r);
      if (!lines.has(pair)) {
        lines.add(pair);
        const line = segments.map(([start, end]) => [along(start), along(end)]);
        const lit = active.has(pair);
        const beam = div()
          .id("comms-line-" + pair)
          .absolute()
          .inset_0()
          .child(traces(line, "#ffb45b30", relayStrokeWidth * 3))
          .child(traces(line, "#eabd82", relayStrokeWidth));
        if (closing) {
          elements.push(beam.opacity(1 - progress));
        } else {
          const beat = tetherHeartbeat(pair, now);
          const center = r.source < r.dest ? beat.position : 1 - beat.position;
          beam.children(tetherGlow(segments, along, center, "#fff0c144"));
          elements.push(
            beam.loop("opacity", {
              from: lit ? 0.68 : 0.52,
              to: lit ? 0.85 : 0.68,
              period: beat.period,
            }),
          );
          delay = Math.min(delay, 64);
        }
      }
      for (const p of byDirection.get(r.source + ">" + r.dest) ?? []) {
        const travel = (now - p.start) / transitMs;
        const wave = div()
          .absolute()
          .inset_0()
          .opacity(0.55 * Math.sin(Math.PI * travel))
          .children(tetherGlow(segments, along, travel, "#ffe1ab55"));
        elements.push(wave);
        if (segments.some(([start, end]) => travel >= start && travel <= end)) {
          const [x, y] = along(travel);
          elements.push(
            div()
              .absolute()
              .left(x - 6)
              .top(y - 6)
              .size(12)
              .rounded_full()
              .bg("#ffc26768")
              .child(div().absolute().left(3).top(3).size(6).rounded_full().bg("#fff3ce")),
          );
        }
      }
    }
    if (this.traffic.packets.length || retracting) delay = Math.min(delay, 40);
    if (Number.isFinite(delay) && (!this.trafficTimer || now + delay < this.trafficDue)) {
      this.trafficTimer?.cancel();
      this.trafficDue = now + delay;
      this.trafficTimer = cx.timer.after(Math.max(1, Math.ceil(delay)), (cx) => {
        this.trafficTimer = null;
        if (!this.comms.closed && starFieldVisible(orbitSidebar())) cx.notify();
      });
    }
    return elements;
  }

  chart(items, active, lock, title, t, alarm, pulse, commandSpace, routes, cx) {
    const frame = this.frame,
      { w, h } = frame;
    const points = this.depth.project(
      items,
      this.bearings.slots,
      w,
      h,
      (this.moonTime ??= Date.now()),
      this.holdMoonPose,
    );
    const target = points.get(lock);
    const ready = !this.pending && !this.scan;
    const followingNewPlanet = this.acquireCamera && lock?.id === this.arrivingSpace?.id;
    const centerTarget =
      ready && target && !target.passing && (this.orientRequested || followingNewPlanet);
    const { x, y } = this.camera;
    if (centerTarget) {
      this.camera.centerOn(target, w, h, this.orientRequested ? undefined : this.camera.scale);
      this.wheelUntil = 0;
    }
    this.camera.project(points, w, h, ready && !centerTarget && this.acquireCamera && target);
    if (ready) {
      this.acquireCamera = false;
      this.orientRequested = false;
    }
    this.startScan(target, w, h, cx);
    if (!checking() && (centerTarget || x !== this.camera.x || y !== this.camera.y))
      this.beginFlight(cx);
    this.scheduleAcquisition(cx);
    this.scheduleMoonWaypoints(points, cx);
    const now = Date.now();
    const dragging = !!this.drag?.moving;
    const wheelMotion = now < this.wheelUntil ? { duration: 65, easing: "ease-out" } : null;
    const sceneryMotion = dragging ? null : (wheelMotion ?? flightMotion);
    const targetMotion = (point) => {
      if (dragging) return { duration: 0, easing: "linear" };
      if (wheelMotion) return wheelMotion;
      if (this.flying || !point.moon) return flightMotion;
      if (this.holdMoonPose) return acquisitionMotion;
      return { duration: point.moon.duration, easing: "linear" };
    };
    const scopeVisible = starFieldVisible(orbitSidebar());
    const drawn = scopeVisible ? this.drawableRoutes(routes, points, now) : [];
    const sharedFrame = drawn.length > 0;
    const delay = this.motion.present(points, targetMotion, sharedFrame, now);
    const motionFor = sharedFrame || dragging ? () => null : targetMotion;
    const stage = checking() ? lockStage.nameplate : this.lockStage;
    const showVectors = ready && !this.flying && stage >= lockStage.vectors;
    if (showVectors) {
      this.arrivingSpace = null;
      this.sweepTethers(1, now);
    }
    const inspect = showVectors && this.camera.scale >= 1.5;
    const acquirePulse = pulse || stage === lockStage.vectors;
    const visible = [...points.keys()].filter((c) => !points.get(c).passing);
    const placed = visible.map((c) => points.get(c));
    const onGlass = (p) =>
      p && p.x >= scopeInset && p.x <= w - scopeInset && p.y >= scopeInset && p.y <= h - scopeInset;
    const paneLock = lock?.kind === "pane";
    const lockOnGlass = visible.includes(lock) && onGlass(target);
    const selected = !paneLock && showVectors && lockOnGlass && target;
    const z = (point) => (point.moon ? (point.moon.behind ? -1 : 1) : 0);
    const bodies = [...points]
      .filter(([, p]) => this.flying || !p.passing)
      .sort(([, a], [, b]) => b.depth - a.depth || a.rank - b.rank || z(a) - z(b));
    for (const [contact, point] of bodies) {
      if (point.rings && !this.planetRings.has(contact.id))
        this.planetRings.set(contact.id, ringPaths(point.rings));
    }
    const planets = new Map(
      [...points].filter(([c]) => c.kind === "space").map(([c, point]) => [c.id, point]),
    );
    const traffic = scopeVisible ? this.commLayer(routes, points, cx, now, delay, drawn) : [];
    const tracks = [],
      tethers = [],
      moonTargets = [];
    for (const [c, point] of showVectors ? bodies : []) {
      const parent = planets.get(c.space);
      if (!point.moon || !parent) continue;
      const highlighted = (lock?.kind === "space" && lock.id === c.space) || c === lock;
      const ink = highlighted ? (acquirePulse ? "#9be5c0" : "#5d917b") : "#365760";
      const trackInk = highlighted ? "#a5dac6" : c.space === lock?.space ? "#79aeb8" : "#527783";
      let ellipse = this.orbitPaths.get(c.space);
      if (!ellipse || ellipse.tilt !== point.moon.tilt) {
        ellipse = { tilt: point.moon.tilt, path: orbitEllipse(point.moon, 1.4) };
        this.orbitPaths.set(c.space, ellipse);
      }
      tracks.push(moonTrack(c, point, parent, trackInk, ellipse.path, motionFor(parent)));
      tethers.push(
        ...orbitTether("moon-tether-" + c.bearing, point, parent, motionFor(point), ink),
      );
      if (lock?.kind === "space" && lock.id === c.space)
        moonTargets.push(moonTarget(c, point, motionFor(point), inspect));
    }
    const paneBadges = [],
      occupiedBadges = [];
    let focusedPane = null;
    for (const c of visible) {
      if (c.kind !== "pane") continue;
      const point = points.get(c),
        parent = planets.get(c.space);
      if (!parent || !onGlass(point)) continue;
      if (c.terminal) {
        if (!showVectors) continue;

        const cursor = terminalCursor(c, point, parent, motionFor(point), c === lock);
        if (c === lock) focusedPane = cursor;
        else paneBadges.push(cursor);
        continue;
      }
      const bounds = paneBadgeBounds(c, point, w, h, occupiedBadges);
      occupiedBadges.push(bounds);
      const focused = c === lock;
      const motion = motionFor(point);
      const opacity = focused ? 1 : 0.68 * point.opacity;
      const badge = paneBadge(c, bounds, motion, focused, opacity);
      if (focused) focusedPane = badge;
      else paneBadges.push(badge);

      const anchor = {
        x: bounds.left + bounds.width / 2,
        y: bounds.top + commandPlateHeight / 2,
        opacity: point.opacity,
      };
      tethers.push(
        ...orbitTether(
          "orbit-pane-tether-" + c.id,
          anchor,
          parent,
          motion,
          focused ? "#5d917b" : "#365760",
        ),
      );
    }

    const tabLines = [],
      folderLines = [];
    const previous = new Map();
    const line = (a, b) => [
      [a.x, a.y],
      [b.x, b.y],
    ];
    for (const c of showVectors ? visible : []) {
      if (c.kind !== "agent") continue;
      const point = points.get(c);
      if (point.blur > 1) continue;
      if (paneLock || c.space !== lock?.space) continue;
      if (previous.has(c.tab)) tabLines.push(line(previous.get(c.tab), point));
      previous.set(c.tab, point);
      if (selected && lock.kind === "agent" && lock.cwd && c !== lock && c.cwd === lock.cwd)
        folderLines.push(line(selected, point));
    }

    const alarmPoint =
      alarm &&
      showVectors &&
      points.get(visible.find((c) => c.kind === "agent" && c.id === alarm.agent.address));
    const warning =
      alarm &&
      showVectors &&
      alarmPlacement(onGlass(alarmPoint) ? alarmPoint : null, placed, w, h, false, alarm.code);
    const needsInput =
      lock?.kind === "space"
      ? items.some((c) => c.kind === "agent" && c.space === lock.space && c.status === "blocked")
      : lock?.kind === "agent" && lock.status === "blocked";
    const backdrop = orbitBackdrop({
      frame,
      spaceCount: this.depth.order.length,
      frontRank: this.depth.frontRank,
      scale: this.camera.scale,
      offset: this.camera.translation(),
      stars: this.starPulses,
      motion: sceneryMotion,
    });
    const newest = this.depth.order.at(-1);
    const contactsLayer = div()
      .id("orbit-contacts-viewport")
      .absolute()
      .inset(scopeInset)
      .overflow_hidden()
      .child(
        div()
          .absolute()
          .left(-scopeInset)
          .top(-scopeInset)
          .w(w)
          .h(h)
          .children(tracks)
          .children(tethers)
          .when(tabLines.length > 0, (el) => el.child(traces(tabLines, "#426673", 1)))
          .when(folderLines.length > 0, (el) =>
            el.child(traces(folderLines, "#2e5357", 3)).child(traces(folderLines, "#82b8b0", 1)),
          )
          .when(!!selected, (el) => {
            const { x, y } = selected;
            const size = reticleSize(selected);
            const edge = selected.moon ? size * 0.43 : size / 2 + 4;
            const arm = selected.moon ? Math.max(2, Math.round(size * 0.16)) : 8;
            const corners = [
              [1, 1],
              [-1, 1],
              [1, -1],
              [-1, -1],
            ].map(([dx, dy]) => [
              [x + dx * edge, y + dy * (edge - arm)],
              [x + dx * edge, y + dy * edge],
              [x + dx * (edge - arm), y + dy * edge],
            ]);
            const path = [...folderLines, ...corners];
            return el.child(
              div()
                .id("orbit-lock-bloom")
                .absolute()
                .inset_0()
                .opacity(acquirePulse ? 1 : 0)
                .transition("opacity", { duration: acquirePulse ? 60 : 620, easing: "ease-out" })
                .child(traces(path, "#8ce6c054", 4))
                .child(traces(path, "#c9ffe4", 1.3)),
            );
          })
          .children(
            bodies
              .filter(([c]) => c.kind !== "pane")
              .map(([c, point]) =>
                mark(
                  c,
                  point,
                  c === lock,
                  c.kind === "space" && c.id === active?.id,
                  t,
                  motionFor(point),
                  point.rings && this.planetRings.get(c.id),
                  showVectors,
                  inspect,
                ),
              ),
          )
          .children(traffic)
          .children(moonTargets)
          .children(paneBadges)
          .when(!!focusedPane, (el) => el.child(focusedPane))
          .when(!!selected, (el) =>
            el.children(
              lockMarkers(
                {
                  contact: lock,
                  title,
                  selected,
                  points: placed,
                  frame,
                  theme: t,
                  needsInput,
                  warning,
                  stage,
                  bearing: this.calloutBearing,
                },
                motionFor(selected),
              ),
            ),
          ),
      );
    const manualMove = (cx) => {
      this.stopScan();
      this.orientRequested = this.acquireCamera = false;
      this.calloutBearing = {};
      this.wheelUntil = Date.now() + 180;
      cx.notify();
    };

    const zoomAtPointer = (factor, event, cx) => {
      const pos = event.local_position;
      const zoom = settings().zoom || 1;
      const width = event.bounds?.width || w * zoom;
      const height = event.bounds?.height || h * zoom;
      const u = pos ? pos.x / width : 0.5,
        v = pos ? pos.y / height : 0.5;
      if (this.camera.zoomAt(factor, u, v)) manualMove(cx);
    };
    const dragSurface = div()
      .id("orbit-drag-surface")
      .absolute()
      .inset_0()
      .when(dragging, (el) => el.cursor_grabbing())
      .when(!dragging, (el) => el.cursor_grab())
      .on_mouse_down("left", (event, cx) => {
        this.drag = { last: event.position, moving: false };
        cx.stop_propagation();
      });
    const scope = div()
      .id("field-orbit")
      .relative()
      .w_full()
      .min_h(0)
      .flex_1()
      .overflow_hidden()
      .bg(plate)
      .on_window_mouse_move((event, cx) => {
        const drag = this.drag;
        if (!drag) return;
        if (event.pressed_button !== "left") {
          this.drag = null;
          cx.notify();
          return;
        }
        const dx = event.position.x - drag.last.x,
          dy = event.position.y - drag.last.y;
        const zoom = settings().zoom || 1;
        if (!drag.moving && Math.hypot(dx, dy) < 3 * zoom) return;
        drag.last = event.position;
        drag.moving = true;
        if (this.camera.panBy(dx / (w * zoom), dy / (h * zoom))) manualMove(cx);
      })
      .on_window_mouse_up("left", (_event, cx) => {
        if (!this.drag) return;
        this.drag = null;
        cx.notify();
      })
      .on_scroll_wheel((event, cx) => {
        const wheel = event.delta_lines ?? event.delta;
        if (event.touch_phase === "cancelled" || (!wheel.x && !wheel.y)) return;
        cx.stop_propagation();
        const across = Math.abs(wheel.x) > Math.abs(wheel.y);
        if (across || event.modifiers.shift) {
          const delta = across ? wheel.x : wheel.y;
          const zoom = settings().zoom || 1;
          const pixels = event.delta_lines ? delta * 36 : delta / zoom;
          if (this.camera.panBy(pixels / w)) manualMove(cx);
        } else {
          const delta = wheel.y * (event.delta_lines ? 0.14 : 1 / 300);
          zoomAtPointer(Math.exp(Math.max(-1, Math.min(1, delta))), event, cx);
        }
      })
      .on_pinch((event, cx) => {
        if (event.touch_phase === "cancelled" || !Number.isFinite(event.delta) || event.delta === 0)
          return;
        cx.stop_propagation();
        zoomAtPointer(Math.max(0.2, 1 + event.delta), event, cx);
      })
      .on_size_change((size, cx) => {
        const zoom = settings().zoom || 1;
        const width = Math.round(size.width / zoom),
          height = Math.round(size.height / zoom);
        if (width > 0 && height > 0 && (width !== w || height !== h)) {
          frame.w = width;
          frame.h = height;
          this.calloutBearing = {};
          cx.notify();
        }
      })
      .children(backdrop)
      .child(dragSurface)
      .child(contactsLayer)
      .when(!!this.scan?.radius, (el) => el.child(scanPulse(this.scan, w, h)))
      .child(fieldScale(w, h))
      .when(!!warning, (el) => el.child(alarmKey(alarm, t, warning)))
      .when(!!commandSpace, (el) => el.child(commandTerminal(commandSpace, w, h)))
      .when(!items.length && !commandSpace, (el) =>
        el.child(text("No spaces", 12, dim).absolute().left(12).top(12)),
      )
      .when(!!newest && this.depth.front !== newest, (el) =>
        el.child(
          key("orbit-front", "↑", "Return to the newest space", () =>
            selectOrbitContact("space", newest),
          )
            .absolute()
            .top(4)
            .left(5)
            .bg(plate),
        ),
      );
    return v_flex().w_full().min_h(0).flex_1().px(4).py(4).child(scope);
  }

  render(cx) {
    const t = theme(),
      all = spaces(),
      active = all.find((s) => s.active);
    const order = agentOrder(agents());
    setAgentOrder(order.map((a) => a.address));
    const allTerminals = terminals();
    const faults = terminalFaults(allTerminals);
    const caller =
      order.find((a) => faults.has(a.address)) ?? order.find((a) => a.status === "blocked");
    const alarm = caller && {
      agent: caller,
      code: "A" + (order.indexOf(caller) + 1),
      fault: faults.has(caller.address),
    };
    const items = contacts(all, order, panes(), faults);
    const incomplete = !all.length || machines().some((machine) => machine.layout !== "ready");
    if (this.bearings.update(items, incomplete))
      localStorage.setItem("orbit-bearings", JSON.stringify([...this.bearings.slots]));
    const focus = focused();
    const acquired = this.track(active, focus, items);
    const target = items.find((c) => c.kind === this.lock?.kind && c.id === this.lock?.id);
    const pending = this.pending;
    const commandSpace =
      active &&
      pending?.kind === "new-space" &&
      !pending.existing.includes(active.id) &&
      !items.find((c) => c.kind === "space" && c.id === active.id)?.paneCount
      ? active
      : null;
    const orbitItems = commandSpace ? items.filter((c) => c.space !== commandSpace.id) : items;
    const orbitSpaces = commandSpace ? all.filter((space) => space.id !== commandSpace.id) : all;
    const orbitTarget = commandSpace ? { space: this.depth.focus } : target;
    this.syncAcquisition(orbitItems.includes(target) ? target : null);
    this.syncCamera(
      orbitSpaces,
      orbitTarget,
      !commandSpace && (acquired || this.acquireCamera),
      incomplete,
      cx,
    );
    const watchedAgent = contextAgent(target, focus, items);
    const terminal = watchedAgent && allTerminals.find((term) => term.address === watchedAgent.id);
    this.publishLock(target, focus, acquired, cx);
    const signal = shared(handoffKey);
    const pulse = !!signal?.pulse && Date.now() - signal.at < 900;
    const side = orbitSidebar();
    if (!side?.hidden && side?.size?.px >= 160) this.comms.refresh(order, allTerminals, cx);
    const routes = commRoutes(this.comms.rows, items, allTerminals);
    const now = Date.now();
    if (this.sampledRows !== this.comms.rows) {
      this.traffic.observe(this.comms.rows, now);
      this.sampledRows = this.comms.rows;
    }
    const openPairs = new Map();
    for (const route of routes) {
      const pair = commPair(route);
      if (route.linked && !openPairs.has(pair)) openPairs.set(pair, route);
    }
    const choices = [...openPairs.values()];
    const local = (r) => r.from.space === target?.space || r.to.space === target?.space;
    if (!openPairs.has(this.selectedCommsPair)) this.selectedCommsPair = null;
    const latest =
      openPairs.get(this.selectedCommsPair) ??
      choices.find(local) ??
      choices[0] ??
      routes.find(local) ??
      routes[0];
    const pair = latest && commPair(latest);
    const index = choices.indexOf(latest);
    const replay = routes.find(
      (r) =>
        r.linked && commPair(r) === pair && r.accepted.some((e) => e.at > (r.link?.closedAt ?? 0)),
    );
    const signalTime = shared("muthur.comms.replay");
    if (signalTime !== this.replaySignal && replay) {
      this.replaySignal = signalTime;
      if (now - signalTime < 8000) this.traffic.replay(replay, routes, now);
    }
    const playback = this.traffic
      .visible(routes, now)
      .find((p) => p.replay && commPair(p) === pair);
    const playing =
      playback && routes.find((r) => r.source === playback.source && r.dest === playback.dest);
    const displayRoute = playing ?? latest;
    const inspectRoute = (r) =>
      openDetails(
        target?.space === r.to.space ? r.to.space : r.from.space,
        target?.space === r.to.space ? r.dest : r.source,
        null,
        [r.source, r.dest].sort(),
      );
    const inspectTime = shared("muthur.comms.inspect");
    if (inspectTime !== this.inspectSignal && latest) {
      this.inspectSignal = inspectTime;
      if (now - inspectTime < 8000) cx.timer.after(1, () => inspectRoute(displayRoute));
    }
    this.syncStarPulses(side, cx);
    if (!starFieldVisible(side)) {
      this.stopMoonTimer();
      this.moonTime = undefined;
    }
    if (!checking()) {
      const watched =
        !side?.hidden && side?.size?.px >= 160 ? contextTarget(watchedAgent, terminal) : null;
      this.context.select(watched, cx);
    }
    const pic = target?.agent && programIcon(target.agent.program, target.agent.app, 26, t.accent);
    const paneLock = target?.kind === "pane";
    const icon =
      commandSpace || paneLock
      ? shellIcon(26)
      : pic || glyph(target?.kind === "agent" ? "agent" : "space-selected", 26);
    if (orbitSidebar()?.size?.px < 160) {
      return v_flex()
        .size_full()
        .items_center()
        .gap(5)
        .pt(6)
        .bg(plate)
        .child(key("expand-field", "»", "Expand navigation field", revealOrbit))
        .when(!!target, (el) => el.child(icon).child(text(target.code, 10, cool)));
    }
    const status = states[target?.status];
    const title =
      target?.kind === "agent" ? agentThreadTitle(target, terminal, active) : target?.name;
    const displayTitle = title?.toUpperCase();
    const scrollTitle = target?.kind === "agent" && agentTitleScrolls(displayTitle);
    const keyLabel = shortcut(target).toUpperCase();
    const hasContext = !!this.context.target && !!this.context.sample;
    const detail =
      target?.kind === "space"
      ? [count(target.agentCount, "agent"), count(target.paneCount, "pane"), target.detail]
          .filter(Boolean)
          .join(" · ")
      : target?.kind === "pane"
        ? target.detail
        : "";
    const readout = v_flex()
      .relative()
      .w_full()
      .flex_none()
      .px(8)
      .py(4)
      .gap(2)
      .bg(bezel)
      .border_t(1)
      .border_color(faceRim)
      .child(
        div()
          .id("orbit-readout-bloom")
          .absolute()
          .left(0)
          .right(0)
          .top(0)
          .h(2)
          .bg("#9fe9bf")
          .opacity(pulse ? 0.8 : 0)
          .transition("opacity", { duration: pulse ? 60 : 620, easing: "ease-out" }),
      )
      .child(
        h_flex()
          .h(14)
          .flex_none()
          .gap(5)
          .items_center()
          .when(!paneLock, (row) =>
            row
              .child(
                text(
                  target ? "LOCK / " + target.kind.toUpperCase() + " " + target.code : "NO CONTACT",
                  9,
                  target ? t.accent : sage,
                ),
              )
              .child(div().flex_1())
              .when(!!keyLabel, (el) => el.child(text(keyLabel, 9, dim)))
              .when(!!status, (el) =>
                el.child(
                  text(status, 9, target.status === "error" ? t.ansi1 : (t[target.status] ?? dim)),
                ),
              ),
          ),
      )
      .child(
        h_flex()
          .h(30)
          .flex_none()
          .gap(6)
          .items_center()
          .when(!!target && !paneLock, (row) =>
            row
              .child(icon)
              .child(
                v_flex()
                  .flex_1()
                  .min_w(0)
                  .child(
                    div()
                      .min_w(0)
                      .text_size(13)
                      .text_color(t.foreground)
                      .font_semibold()
                      .tooltip(title)
                      .when(scrollTitle, (el) =>
                        el
                          .whitespace_nowrap()
                          .overflow_hidden()
                          .frames(titleFrames(Array.from(displayTitle), calloutLimit), 140),
                      )
                      .when(!scrollTitle, (el) => el.truncate().child(displayTitle)),
                  )
                  .when(!!detail, (column) =>
                    column.child(text(detail.toUpperCase(), 10, dim).tooltip(detail)),
                  ),
              )
              .when(hasContext, (row) => row.child(contextKey(this.context, watchedAgent.code))),
          ),
      );
    return v_flex()
      .size_full()
      .min_h(0)
      .px(5)
      .pb(5)
      .bg(t.canvas)
      .child(
        v_flex()
          .id("field-scroll")
          .w_full()
          .min_h(0)
          .flex_1()
          .overflow_y_scrollbar()
          .bg(bezel)
          .border_l(1)
          .border_r(1)
          .border_b(1)
          .border_color(faceRim)
          .rounded_bl(1)
          .rounded_br(1)
          .child(
            this.chart(
              orbitItems,
              active,
              target,
              title,
              t,
              alarm,
              pulse,
              commandSpace,
              routes,
              cx,
            ),
          )
          .child(
            h_flex()
              .id("scope-cross-space-comms")
              .w_full()
              .h(26)
              .flex_none()
              .px(8)
              .items_center()
              .gap(5)
              .bg(bezel)
              .border_t(1)
              .border_color(faceRim)
              .when(!displayRoute, (bar) =>
                bar.child(
                  text(
                    this.comms.unavailable
                    ? "COMMS  ·  HISTORY OFFLINE"
                    : "COMMS  ·  NO OBSERVED SENDS",
                    10,
                    dim,
                  ),
                ),
              )
              .when(!!displayRoute, (bar) =>
                bar.child(
                  text(
                    (playing ? "REPLAY  " : "COMMS  ") +
                      displayRoute.from.code +
                      " → " +
                      displayRoute.to.code,
                    10,
                    calloutAmber,
                  )
                    .flex_1()
                    .id("scope-comms-details")
                    .cursor_pointer()
                    .tooltip(
                      displayRoute.source +
                        " → " +
                        displayRoute.dest +
                        " · Inspect exchange · " +
                        commAge(displayRoute.at) +
                        (this.comms.unavailable ? " · Last confirmed snapshot" : ""),
                    )
                    .on_click(() => inspectRoute(displayRoute)),
                ),
              )
              .when(choices.length > 1, (bar) =>
                bar.child(
                  text(index + 1 + "/" + choices.length + " ›", 10, cool)
                    .id("scope-next-link")
                    .px(4)
                    .role("button")
                    .cursor_pointer()
                    .tooltip("Select next open connection")
                    .on_click((_event, cx) => {
                      this.selectedCommsPair = commPair(choices[(index + 1) % choices.length]);
                      cx.notify();
                    }),
                ),
              )
              .when(!!replay, (bar) =>
                bar.child(
                  text("↻ REPLAY", 10, cool)
                    .id("scope-replay-comms")
                    .px(5)
                    .py(2)
                    .role("button")
                    .accessibility_label("Replay cross-space sends")
                    .border(1)
                    .border_color(rule)
                    .cursor_pointer()
                    .hover((s) => s.bg(rule))
                    .tooltip("Replay the last confirmed send in each direction")
                    .on_click((_event, cx) => {
                      this.traffic.replay(replay, routes, Date.now());
                      cx.notify();
                    }),
                ),
              ),
          )
          .child(readout),
      );
  }
}
