// Keep existing saved bearings as a stable ordering for each space's satellites.
const BEARING_BANK = 12;

function hash(value) {
  let result = 2166136261;
  for (const char of value) result = Math.imul(result ^ char.charCodeAt(0), 16777619);
  return result >>> 0;
}

export class Bearings {
  constructor(entries = []) {
    this.slots = new Map();
    const occupied = new Set();
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (!Array.isArray(entry)) continue;
      const [id, slot] = entry;
      if (
        typeof id !== "string" ||
        !Number.isSafeInteger(slot) ||
        slot < 0 ||
        occupied.has(slot) ||
        this.slots.has(id)
      )
        continue;
      this.slots.set(id, slot);
      occupied.add(slot);
    }
  }

  update(contacts, keepMissing) {
    let changed = false;
    if (!keepMissing) {
      const live = new Set(contacts.map((c) => c.bearing));
      for (const id of this.slots.keys()) {
        if (!live.has(id)) {
          this.slots.delete(id);
          changed = true;
        }
      }
    }
    const occupied = new Set(this.slots.values());
    let firstFree = 0;
    for (const c of contacts) {
      if (this.slots.has(c.bearing)) continue;
      while (occupied.has(firstFree)) firstFree++;
      const seed = hash(c.bearing) % BEARING_BANK;
      const parent = c.kind === "space" ? undefined : this.slots.get("space:" + c.space);
      const bank = Math.floor((parent ?? firstFree) / BEARING_BANK);
      const start = bank * BEARING_BANK;
      let slot = firstFree,
        best = Infinity;
      // New satellites prefer a free cell near their parent. Existing contacts
      // keep their coordinates when a pane starts an agent or a space is renamed.
      for (let i = 0; i < BEARING_BANK; i++) {
        const cell = (seed + i) % BEARING_BANK;
        if (occupied.has(start + cell)) continue;
        const cost =
          parent === undefined
          ? 0
          : Math.abs(Math.floor(cell / 2) - Math.floor((parent % BEARING_BANK) / 2)) +
            Math.abs((cell % 2) - (parent % 2)) * 1.4;
        if (cost < best) {
          best = cost;
          slot = start + cell;
        }
      }
      this.slots.set(c.bearing, slot);
      occupied.add(slot);
      changed = true;
    }
    return changed;
  }
}

// Bearings spread systems across the scope. The space ID supplies jitter
// along all three axes, so two systems in the same sector have depth between them.
const sectors = [
  [0.76, 0.21],
  [0.2, 0.42],
  [0.78, 0.68],
  [0.32, 0.81],
  [0.53, 0.41],
  [0.25, 0.18],
];
const foreground = sectors.length;
const goldenAngle = Math.PI * (3 - Math.sqrt(5));
const orbitSegments = 48;
const viewerRoll = -Math.PI / 36;
const moonAspect = { minimum: 0.19, maximum: 0.26 };
const fraction = (seed) => hash(seed) / 0x100000000;

// The same two endpoints keep their rhythm as the scope pans or routes reorder.
export function tetherHeartbeat(pair, now) {
  const period = Math.round(3040 + 320 * fraction(pair + "/tempo"));
  const phase = fraction(pair + "/phase") * Math.PI * 2;
  const drift = 0.12 * Math.sin(((now % 17000) * Math.PI * 2) / 17000 + phase);
  const angle = ((now % period) * Math.PI * 2) / period + phase + drift;
  return { period, position: (1 - Math.cos(angle)) / 2 };
}

function projectPlane(x, y, tilt) {
  const c = Math.cos(tilt),
    s = Math.sin(tilt);
  return { x: c * x - s * y, y: s * x + c * y };
}

function systemPosition(id, lane) {
  const [x, y] = sectors[lane];
  return {
    x: x + (fraction(id + "/position-x") - 0.5) * 0.2,
    y: y + (fraction(id + "/position-y") - 0.5) * 0.18,
    z: 0.04 + 0.98 * fraction(id + "/position-z"),
  };
}

export function orbitOffset(angle, tilt, inclination) {
  return projectPlane(Math.cos(angle), Math.sin(angle) * inclination, tilt);
}
const moonDensity = 3.2; // g/cm³, representative of a rocky satellite
const planetCore = 6.9 / 9;
const moonCore = 3.2 / 5;
const rockyOrbits = {
  inner: 3.55,
  outer: 5,
  smallMoon: 0.085,
  largeMoon: 0.17,
};
const gasOrbits = {
  inner: 5.75,
  outer: 7.4,
  smallMoon: 0.024,
  largeMoon: 0.04,
};

export function planetProfile(space) {
  const gas = fraction(space + "/world-type") >= 0.55;
  const size = (gas ? 46 : 21) + (gas ? 16 : 11) * fraction(space + "/world-size");
  const shape = (gas ? 3 : 0) + (hash(space + "/world-surface") % 3);
  const density = (gas ? 0.85 : 4) + (gas ? 0.75 : 2) * fraction(space + "/gravity");
  const ringSeed = fraction(space + "/ring-material");
  const rings = gas && ringSeed < 0.42 ? "ice" : ringSeed > 0.77 ? "debris" : null;
  return {
    gas,
    size,
    shape,
    density,
    rings,
  };
}

export function moonOrbits(space, agents, planet = planetProfile(space)) {
  const { inner, outer, smallMoon, largeMoon } = planet.gas ? gasOrbits : rockyOrbits;
  // In units of the planet's radius. Keep even the closest orbit outside
  // the fluid Roche limit for the generated planet and satellite densities.
  const roche = 2.44 * Math.cbrt(planet.density / moonDensity);
  const min = Math.max(inner, roche * 1.1);
  const inclination =
    moonAspect.minimum +
    (moonAspect.maximum - moonAspect.minimum) * fraction(space + "/inclination");
  const orbits = agents.map(({ bearing }, index) => {
    const seed = space + "/" + bearing;
    const jitter = 0.2 + 0.6 * fraction(seed + "/radius");
    const radius = min + ((outer - min) * (index + jitter)) / agents.length;
    const moonRadius = smallMoon + (largeMoon - smallMoon) * fraction(seed + "/size");
    const phase = fraction(seed + "/phase") * orbitSegments;
    return {
      radius,
      moonRadius,
      inclination,
      phase,
    };
  });

  // Keep neighboring circular orbits at least four mutual Hill radii apart.
  // Limit both moon masses using a shared bound before computing their periods.
  const hillFactor = Math.cbrt((3 * planet.density) / (2 * moonDensity));
  for (let i = 1; i < orbits.length; i++) {
    const a = orbits[i - 1],
      b = orbits[i];
    const cap = (hillFactor * (b.radius - a.radius)) / (2 * (a.radius + b.radius));
    a.moonRadius = Math.min(a.moonRadius, cap);
    b.moonRadius = Math.min(b.moonRadius, cap);
  }
  return new Map(
    agents.map(({ bearing }, i) => {
      const orbit = orbits[i];
      // Kepler's relationship in planetary radii, with time scaled for the scope.
      const combinedDensity = planet.density + moonDensity * orbit.moonRadius ** 3;
      const period = (44000 * orbit.radius ** 1.5) / Math.sqrt(combinedDensity);
      return [bearing, { ...orbit, period }];
    }),
  );
}

export function moonAngle(orbit, now) {
  return (((now % orbit.period) / orbit.period + orbit.phase / orbitSegments) % 1) * (2 * Math.PI);
}

function moonWaypoint(orbit, now, tilt, holdPose) {
  const turn = 2 * Math.PI;
  const current = moonAngle(orbit, now);
  const step = turn / orbitSegments;
  let advance = (Math.floor(current / step) + 1) * step - current;
  // Also land exactly on each projected axis before the tether swaps diagonal.
  for (const crossing of [
    Math.atan2(Math.cos(tilt), Math.sin(tilt) * orbit.inclination),
    Math.atan2(-Math.sin(tilt), Math.cos(tilt) * orbit.inclination),
  ]) {
    const delta = (((crossing - current) % Math.PI) + Math.PI) % Math.PI;
    if (delta > 1e-8) advance = Math.min(advance, delta);
  }
  const angle = holdPose ? current : current + advance;
  const middle = holdPose ? current : current + advance / 2;
  const offset = orbitOffset(middle, tilt, orbit.inclination);
  const quadrant = offset.y >= 0 ? (offset.x >= 0 ? 0 : 1) : offset.x < 0 ? 2 : 3;
  const duration = Math.max(1, Math.round((advance * orbit.period) / turn));
  return {
    radius: orbit.radius,
    moonRadius: orbit.moonRadius,
    angle,
    quadrant,
    behind: Math.sin(middle) < 0,
    depth: Math.sin(angle),
    duration,
    due: now + duration,
  };
}

export class OrbitDepth {
  constructor(saved) {
    this.lanes = new Map();
    for (const entry of Array.isArray(saved) ? saved : []) {
      if (!Array.isArray(entry)) continue;
      const [id, lane] = entry;
      if (typeof id === "string" && Number.isInteger(lane) && lane >= 0 && lane < foreground)
        this.lanes.set(id, lane);
    }
  }

  update(spaces, lock, acquired, keepMissing) {
    let changed = false,
      added = false;
    const current = new Set(spaces.map((space) => space.id));
    if (!keepMissing)
      for (const id of this.lanes.keys()) {
        if (current.has(id)) continue;
        this.lanes.delete(id);
        changed = true;
      }

    this.order = [...this.lanes.keys()].filter((id) => current.has(id));
    for (const { id } of spaces) {
      if (this.lanes.has(id)) continue;
      const occupied = new Set(this.order.slice(1 - foreground).map((id) => this.lanes.get(id)));
      const lane = sectors.findIndex((_, i) => !occupied.has(i));
      this.lanes.set(id, lane);
      this.order.push(id);
      changed = added = true;
    }

    const newest = this.order.at(-1);
    const focus = this.order.indexOf(lock?.space);
    const oldFront = this.order.indexOf(this.front);
    if (added && this.initialized) this.front = newest;
    else if (oldFront < 0 || this.focus !== lock?.space || acquired) {
      this.front = focus >= 0 && focus < this.order.length - foreground ? lock.space : newest;
    }
    if (this.order.length <= foreground) this.front = newest;
    this.focus = lock?.space;
    this.initialized = true;
    this.frontRank = this.order.indexOf(this.front);
    return changed;
  }

  project(items, bearings, w, h, now = Date.now(), holdMoonPose = false) {
    const groups = new Map(this.order.map((id) => [id, []]));
    for (const item of items) groups.get(item.space)?.push(item);
    const points = new Map();
    const cx = w * 0.5,
      cy = h * 0.45;
    const density = Math.max(0.72, Math.min(1, w / 248, h / 475));
    const radiusX = Math.min(56, w * 0.16);
    const radiusY = Math.min(86, h * 0.125);
    for (const [rank, id] of this.order.entries()) {
      const position = systemPosition(id, this.lanes.get(id));
      const homeX = position.x * w,
        homeY = position.y * h;
      const tilt = viewerRoll + (fraction(id + "/node") - 0.5) * 0.07;
      const direction = Math.atan2(h * 0.5 - homeY, w * 0.5 - homeX);
      const planet = planetProfile(id);
      const contacts = groups.get(id);
      // Herdr supplies tab and split order before we sort the orbital bearings.
      const terminalNumbers = new Map(
        contacts.filter((c) => c.kind === "pane" && c.terminal).map((c, i) => [c.id, i + 1]),
      );
      contacts.sort(
        (a, b) =>
          (a.kind === "space" ? -1 : (bearings.get(a.bearing) ?? 0)) -
          (b.kind === "space" ? -1 : (bearings.get(b.bearing) ?? 0)),
      );
      const orbits = moonOrbits(
        id,
        contacts.filter((item) => item.kind === "agent"),
        planet,
      );
      const { outer, largeMoon } = planet.gas ? gasOrbits : rockyOrbits;
      // In world units, the nominal view has extra room beyond a distant
      // system's position because perspective draws it toward the center.
      const edgeX = Math.min(homeX, w - homeX) + (w * position.z) / 2;
      const edgeY = Math.min(homeY, h - homeY) + (h * position.z) / 2;
      const orbitLimit = planet.gas
      ? Math.min(124, w * 0.25, h * 0.19)
      : Math.min(47, w * 0.105, h * 0.13);
      // Fit the entire system with one scale for the planet, moons and tracks.
      const cos = Math.cos(tilt),
        sin = Math.sin(tilt);
      const extent = Math.min(
        orbitLimit,
        (edgeX * 0.91) / Math.hypot(cos, moonAspect.maximum * sin),
        (edgeY * 0.91) / Math.hypot(sin, moonAspect.maximum * cos),
      );
      const sizeVariation = 0.72 + 0.28 * fraction(id + "/world-size");
      const bodyRadius = Math.min(
        ((planet.size * planetCore) / 2) * density,
        (extent / (outer + largeMoon)) * sizeVariation,
      );

      const relativeRank = this.frontRank - rank;
      const behind = Math.max(0, relativeRank - foreground + 1);
      const passing = relativeRank < 0;
      const depth = passing ? 0 : position.z + 0.32 * behind;
      const blur = Math.min(2, behind);
      const opacity = Math.max(0.09, 0.74 ** behind / (1 + 0.28 * position.z));
      // Move the whole system through the same projection, so a moon and
      // its tether travel together even when the camera passes that system.
      const boundary = Math.max(
        0.08,
        (Math.abs(homeX - cx) - Math.max(radiusX, extent)) / (cx + 56),
        (Math.abs(homeY - cy) - Math.max(radiusY, extent)) / ((homeY < cy ? cy : h - cy) + 56),
      );
      const zoom = passing
      ? Math.max(2.7, (1.12 + Math.min(0.3, -relativeRank * 0.025)) / boundary)
      : 1;
      for (const [index, item] of contacts.entries()) {
        const satellite = item.kind !== "space";
        const moonOrbit = orbits.get(item.bearing);
        const moon = moonOrbit ? moonWaypoint(moonOrbit, now, tilt, holdMoonPose) : null;
        const angle = moon?.angle ?? direction + Math.max(0, index - 1) * goldenAngle;
        const orbit = satellite ? (index <= 1 ? 1 : 0.48 + (index % 4) * 0.14) : 0;
        const radius = moon ? moon.radius * bodyRadius : 0;
        const offset = moon ? orbitOffset(angle, tilt, moonOrbit.inclination) : null;
        let x = homeX + (moon ? offset.x * radius : Math.cos(angle) * orbit * radiusX);
        let y = homeY + (moon ? offset.y * radius : Math.sin(angle) * orbit * radiusY);
        const terminalNumber = terminalNumbers.get(item.id);
        if (terminalNumber) {
          x = homeX;
          y = homeY - bodyRadius;
        }
        points.set(item, {
          x: Math.round(cx + (x - cx) * zoom),
          y: Math.round(cy + (y - cy) * zoom),
          scale: Math.max(0.3, Math.min(2.8, zoom * density)),
          spriteSize: moon
          ? (2 * moon.moonRadius * bodyRadius * zoom) / moonCore
          : (2 * bodyRadius * zoom) / planetCore,
          shape: moon ? hash(item.bearing + "/bearing") % 2 : planet.shape,
          planet: item.kind === "space" ? planet : null,
          terminalNumber: terminalNumbers.size > 1 ? terminalNumber : null,
          cursorSlot: terminalNumber ? terminalNumber - (terminalNumbers.size + 1) / 2 : null,
          opacity: opacity * (moon ? 0.9 + 0.1 * moon.depth : 1),
          blur,
          passing,
          rank,
          depth,
          rings:
            item.kind === "space" && planet.rings
            ? {
                kind: planet.rings,
                tilt,
                radius: bodyRadius * zoom * (planet.rings === "ice" ? 2.31 : 2.12),
              }
            : null,
          moon: moon && {
            ...moon,
            tilt,
            inclination: moonOrbit.inclination,
            trackRadius: radius * zoom,
          },
        });
      }
    }
    return points;
  }
}

// Native contact transitions don't expose their current position to paint_path.
// Keep the projected endpoints between renders so strokes and their contacts can
// share one presentation frame, including when a new flight interrupts a tween.
const poseKeys = ["x", "y", "scale", "spriteSize"];
function samplePose(move, now) {
  if (!move.from || now >= move.end) return move.to;
  let t = Math.max(0, (now - move.start) / (move.end - move.start));
  if (move.easing === "ease-out") t = 1 - (1 - t) ** 2;
  if (move.easing === "ease-in-out") t = t * t * (3 - 2 * t);
  const pose = {};
  for (const k of poseKeys) pose[k] = move.from[k] + (move.to[k] - move.from[k]) * t;
  return pose;
}

export class ScopeMotion {
  moves = new Map();

  present(points, motionFor, sharedFrame, now) {
    const next = new Map();
    let delay = Infinity;
    for (const [contact, point] of points) {
      const id = contact.kind + "/" + contact.id;
      let move = this.moves.get(id);
      if (!move || poseKeys.some((k) => point[k] !== move.to[k])) {
        const { duration, easing } = motionFor(point);
        const from = move && samplePose(move, now);
        const to = {
          x: point.x,
          y: point.y,
          scale: point.scale,
          spriteSize: point.spriteSize,
        };
        move = {
          from,
          to,
          start: now,
          end: now + (from ? duration : 0),
          easing,
        };
      }
      next.set(id, move);
      if (!sharedFrame || now >= move.end) continue;

      const pose = samplePose(move, now);
      const ratio = pose.spriteSize / point.spriteSize;
      if (point.moon) point.moon.trackRadius *= ratio;
      if (point.rings) point.rings.radius *= ratio;
      Object.assign(point, pose);

      // Slow orbital drift needs fewer samples than a camera move across the glass.
      const distance = Math.max(1, Math.hypot(move.to.x - move.from.x, move.to.y - move.from.y));
      delay = Math.min(
        delay,
        move.end - now,
        Math.max(32, Math.min(160, (move.end - move.start) / distance)),
      );
    }
    this.moves = next;
    return delay;
  }
}

// Translation is a fraction of the viewport, so resizing preserves the view.
const panGutter = 0.5;
const maximumZoom = 6;

function scopePosition(point, w, h, depthScale) {
  return {
    x: 0.5 + (point.x / w - 0.5) * depthScale,
    y: 0.5 + (point.y / h - 0.5) * depthScale,
  };
}

export class ScopeCamera {
  scale = 1;
  x = 0;
  y = 0;

  constrain(offset, gutter = 0) {
    const edge = 1 - this.scale;
    return Math.max(Math.min(0, edge) - gutter, Math.min(Math.max(0, edge) + gutter, offset));
  }

  panBy(dx, dy = 0) {
    const x = dx ? this.constrain(this.x + dx, panGutter) : this.x;
    const y = dy ? this.constrain(this.y + dy, panGutter) : this.y;
    if (x === this.x && y === this.y) return false;
    this.x = x;
    this.y = y;
    return true;
  }

  zoomAt(factor, u, v) {
    const next = Math.max(0.6, Math.min(maximumZoom, this.scale * factor));
    if (next === this.scale) return false;
    const ratio = next / this.scale;
    this.scale = next;
    this.x = this.constrain(u + (this.x - u) * ratio, panGutter);
    this.y = this.constrain(v + (this.y - v) * ratio, panGutter);
    return true;
  }

  centerOn(point, w, h, scale = Math.max(this.scale, 2.45)) {
    const position = scopePosition(point, w, h, 1 / (1 + point.depth));
    this.scale = scale;
    this.x = 0.5 - this.scale * position.x;
    this.y = 0.5 - this.scale * position.y;
  }

  translation() {
    const center = (this.scale - 1) / 2;
    return { x: (this.x + center) / this.scale, y: (this.y + center) / this.scale };
  }

  project(points, w, h, acquire) {
    // Keep the perspective depth cue in the base view. Manual zoom is an
    // optical magnification of that image, so distant systems zoom in too.
    if (acquire && this.scale > 1) {
      const position = scopePosition(acquire, w, h, 1 / (1 + acquire.depth));
      if (
        Math.abs(position.x * this.scale + this.x - 0.5) > 0.4 ||
        Math.abs(position.y * this.scale + this.y - 0.5) > 0.4
      ) {
        this.x = this.constrain(0.5 - position.x * this.scale, panGutter);
        this.y = this.constrain(0.5 - position.y * this.scale, panGutter);
      }
    }
    for (const p of points.values()) {
      const depthScale = 1 / (1 + p.depth);
      const position = scopePosition(p, w, h, depthScale);
      const magnification = this.scale * depthScale;
      p.x = Math.round(w * (position.x * this.scale + this.x));
      p.y = Math.round(h * (position.y * this.scale + this.y));
      // Cursor hit targets and their corner numbers stay readable at any zoom.
      if (p.cursorSlot != null) {
        p.x += p.cursorSlot * 26;
        p.y -= 23;
      }
      p.scale *= magnification;
      p.spriteSize *= magnification;
      if (p.moon) p.moon.trackRadius *= magnification;
      if (p.rings) p.rings.radius *= magnification;
    }
  }
}

export function alarmPlacement(point, points, w, h, hasPager, code = "A1") {
  const compact = w < 194;
  // Keep every digit visible beside the fixed symbol tile in Departure Mono.
  const width = (compact ? 51 : 91) + Math.max(0, code.length - 2) * 7;
  const height = 20;
  const top = hasPager ? 33 : 10;
  const edge = 10;
  const fallback = {
    left: w - width - edge,
    top,
    width,
    compact,
  };
  if (!point) return fallback;

  const contacts = [...points];
  const centered = Math.max(edge, Math.min(w - width - edge, point.x - width / 2));
  const positions = [
    { left: point.x + 54, top: point.y - 11 },
    { left: point.x - width - 25, top: point.y - 11 },
    { left: centered, top: point.y + 24 },
    { left: centered, top: point.y - height - 24 },
  ];
  for (const pos of positions) {
    if (
      pos.left < edge ||
      pos.top < top ||
      pos.left + width > w - edge ||
      pos.top + height > h - edge
    )
      continue;
    const overlaps = contacts.some(
      (p) =>
        pos.left < p.x + 45 &&
        pos.left + width > p.x - 19 &&
        pos.top < p.y + 19 &&
        pos.top + height > p.y - 19,
    );
    if (!overlaps)
      return {
        ...pos,
        width,
        compact,
      };
  }
  return fallback;
}

export function agentOrder(crew) {
  return [...crew.filter((a) => a.pinned), ...crew.filter((a) => !a.pinned)];
}

export function terminalFaults(terminals) {
  return new Set(
    terminals.filter((terminal) => terminal.status === "error").map((terminal) => terminal.address),
  );
}

export function contacts(allSpaces, ordered, allPanes, faults) {
  const byTab = new Map();
  for (const pane of allPanes) {
    if (!byTab.has(pane.tab)) byTab.set(pane.tab, []);
    byTab.get(pane.tab).push(pane);
  }
  const agents = new Map(ordered.map((agent, i) => [agent.address, { agent, number: i + 1 }]));
  const items = [];
  for (const space of allSpaces) {
    const cloud = {
      id: space.id,
      bearing: "space:" + space.id,
      kind: "space",
      space: space.id,
      code: "S" + space.index,
      name: space.name,
      status: space.status,
      agentCount: 0,
      paneCount: 0,
      folder: space.folder,
      detail: [space.machine, space.branch].filter(Boolean).join(" · "),
    };
    items.push(cloud);
    for (const tab of space.tabs ?? []) {
      for (const p of byTab.get(tab.id) ?? []) {
        const entry = agents.get(p.terminal),
          agent = entry?.agent;
        cloud.paneCount++;
        if (agent) cloud.agentCount++;
        items.push({
          id: agent?.address ?? p.pane,
          bearing: "pane:" + p.pane,
          pane: p.pane,
          terminal: p.terminal,
          tab: tab.id,
          space: space.id,
          kind: agent ? "agent" : "pane",
          code: agent
          ? "A" + entry.number
          : "P" + String(cloud.paneCount - cloud.agentCount).padStart(2, "0"),
          name: p.name || p.title || agent?.title || p.program?.name || p.mod || p.pane,
          cwd: p.cwd || "",
          detail: [cloud.code + " " + space.name, tab.name, p.terminal || p.mod]
            .filter(Boolean)
            .join(" · "),
          status: faults.has(p.terminal) ? "error" : agent?.status,
          agent,
        });
      }
    }
  }
  return items;
}

export function focusLock(space, focus, items) {
  const hit = focus?.pane && items.find((c) => c.space === space?.id && c.pane === focus.pane);
  return hit ? { kind: hit.kind, id: hit.id } : space ? { kind: "space", id: space.id } : null;
}
