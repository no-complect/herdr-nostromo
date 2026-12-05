const turn = Math.PI * 2;
const meridians = 64;
const parallels = 32;

export function spherePoint(longitude, latitude) {
  const ring = Math.cos(latitude);
  return [Math.sin(longitude) * ring, Math.sin(latitude), Math.cos(longitude) * ring];
}

function terrainWaves(id) {
  let seed = 2166136261;
  for (const char of id) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  // Broad shelves set the landmass. Finer bands break up its ridges and valleys.
  return [
    [2.4, 0.42],
    [4.5, 0.28],
    [7.5, 0.15],
    [12, 0.085],
    [19, 0.036],
  ]
    .map(([frequency, amplitude]) =>
      Array.from({ length: 3 }, () => {
        const axis = spherePoint(random() * turn, Math.asin(random() * 2 - 1));
        return {
          axis: axis.map((component) => component * frequency),
          phase: random() * turn,
          amplitude,
        };
      }),
    )
    .flat();
}

function elevation([x, y, z], waves) {
  let height = 0;
  for (const {
    axis: [a, b, c],
    phase,
    amplitude,
  } of waves)
    height += Math.sin(x * a + y * b + z * c + phase) * amplitude;
  return height;
}

function contour(vertices, triangles, level) {
  const crossings = new Map();
  for (const [a, b, c] of triangles) {
    const ends = [];
    for (const [from, to] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const start = vertices[from],
        end = vertices[to];
      if (start.height < level === end.height < level) continue;

      const key = Math.min(from, to) * vertices.length + Math.max(from, to);
      let crossing = crossings.get(key);
      if (!crossing) {
        const t = (level - start.height) / (end.height - start.height);
        crossing = {
          point: start.point.map((value, i) => value + (end.point[i] - value) * t),
          links: [],
        };
        crossings.set(key, crossing);
      }
      ends.push(crossing);
    }
    if (ends.length === 2) {
      ends[0].links.push(ends[1]);
      ends[1].links.push(ends[0]);
    }
  }

  // The sphere is closed, so each crossing belongs to a closed contour.
  const lines = [];
  const visited = new Set();
  for (const start of crossings.values()) {
    if (visited.has(start)) continue;
    const line = [];
    let previous = null,
      current = start;
    while (current && !visited.has(current)) {
      line.push(current.point);
      visited.add(current);
      const next = current.links.find((neighbor) => neighbor !== previous);
      previous = current;
      current = next;
    }
    if (current === start) line.push(start.point);
    if (line.length >= 5) lines.push(line);
  }
  return lines;
}

export function terrainContours(id) {
  const waves = terrainWaves(id);
  const vertices = [];
  const add = (point) => vertices.push({ point, height: elevation(point, waves) }) - 1;
  const south = add([0, -1, 0]);
  for (let row = 1; row < parallels; row++)
    for (let col = 0; col < meridians; col++)
      add(spherePoint((turn * col) / meridians, Math.PI * (row / parallels - 0.5)));
  const north = add([0, 1, 0]);
  const at = (row, col) => 1 + (row - 1) * meridians + (col % meridians);
  const triangles = [];
  for (let col = 0; col < meridians; col++) {
    triangles.push([south, at(1, col), at(1, col + 1)]);
    for (let row = 1; row < parallels - 1; row++) {
      const a = at(row, col),
        b = at(row, col + 1);
      const c = at(row + 1, col),
        d = at(row + 1, col + 1);
      triangles.push([a, b, c], [b, d, c]);
    }
    triangles.push([at(parallels - 1, col), north, at(parallels - 1, col + 1)]);
  }

  const intermediate = [-0.44, -0.26, 0.075, 0.25, 0.6].flatMap((level) =>
    contour(vertices, triangles, level),
  );
  const index = [-0.1, 0.425].flatMap((level) => contour(vertices, triangles, level));
  return { intermediate, index };
}

export function globeProjection(cx, cy, radius, rotation) {
  const tilt = 0.56;
  const pitchCos = Math.cos(tilt),
    pitchSin = Math.sin(tilt);
  const turnCos = Math.cos(rotation),
    turnSin = Math.sin(rotation);
  return ([x, y, z]) => {
    const across = x * turnCos + z * turnSin;
    const forward = z * turnCos - x * turnSin;
    return [
      cx + radius * across,
      cy + radius * (-y * pitchCos + forward * pitchSin),
      y * pitchSin + forward * pitchCos,
    ];
  };
}

export function frontLines(points, project) {
  // Clip each stroke at the limb, including the last edge of closed contours.
  const lines = [];
  let line = [],
    previous;
  for (const point of points) {
    const current = project(point);
    const visible = current[2] >= 0;
    if (previous && previous[2] >= 0 !== visible) {
      const t = previous[2] / (previous[2] - current[2]);
      line.push([
        previous[0] + (current[0] - previous[0]) * t,
        previous[1] + (current[1] - previous[1]) * t,
      ]);
    }
    if (visible) line.push(current.slice(0, 2));
    else {
      if (line.length > 1) lines.push(line);
      line = [];
    }
    previous = current;
  }
  if (line.length > 1) lines.push(line);
  return lines;
}
