import { Background, div, image, PathBuilder } from "gpui-kit";
import { h_flex } from "gpui-base";
import { openOverlay } from "herdr";
import { orbitOffset } from "./field-model.js";
import { programIcon } from "./provider-icon.js";
import { contextLabel, gauge } from "./orbit-context.js";
import { activateOrbitContact, selectOrbitContact } from "./orbit-navigation.js";

const art = "mods/muthur-agents/pixels/";

export const scopeInset = 14;

export const flightMotion = { duration: 940, easing: "ease-in-out" };

export const acquisitionMotion = { duration: 120, easing: "ease-out" };

export const leaderMotion = { duration: 155, easing: "ease-out" };

export const lockStage = {
  hidden: 0,
  vectors: 1,
  blink: 2,
  leader: 3,
  nameplate: 4,
};

const plate = "#04121a",
  rule = "#264451",
  dim = "#89b5c4",
  cool = "#a1e7f4";
export { plate, rule, dim, cool };

const bezel = "#101c1e",
  faceRim = "#435954",
  sage = "#b2c6b1";
export { bezel, faceRim, sage };

const pad = (n) => String(n).padStart(2, "0");

export const text = (value, size, color) =>
  div().min_w(0).truncate().text_size(size).text_color(color).child(value);

const asset = (id, size) =>
  image(art + id + ".png")
    .size(size)
    .flex_none();

export const glyph = (id, size) =>
  image("mods/muthur-console/pixels/glyphs/" + id + ".png")
    .size(size)
    .flex_none();

function flight(element, motion = flightMotion) {
  if (!motion) return element;
  return element
    .transition("left", motion)
    .transition("top", motion)
    .transition("width", motion)
    .transition("height", motion);
}

function scenery(id, name, left, top, width, height, motion) {
  return flight(
    image(art + name)
      .id(id)
      .absolute()
      .left(left)
      .top(top)
      .w(width)
      .h(height),
    motion,
  );
}

const debrisLayers = [
  {
    asset: "ring-bed.png",
    depth: 0.96,
    row: 0,
    height: 220,
  },
  {
    asset: "ring.gif",
    depth: 0.86,
    row: 116,
    height: 96,
  },
];

function tileRange(offset, size, viewport) {
  // Keep tiles mounted while their prior positions still cross the chart.
  const margin = viewport * 0.25;
  return [Math.floor((-offset - margin) / size), Math.ceil((viewport - offset + margin) / size)];
}

function horizontalTiles(asset, left, top, width, height, viewport, motion) {
  const tiles = [];
  const [first, last] = tileRange(left, width, viewport);
  for (let i = first; i < last; i++) {
    tiles.push(scenery(asset + "/" + i, asset, left + i * width, top, width, height, motion));
  }
  return tiles;
}

function debrisTiles(w, h, camera, offset, travel, motion) {
  return debrisLayers.flatMap(({ asset, depth, row, height }) => {
    const perspective = (1 + depth) / (1 / camera + depth);
    const scale = perspective * (1 + 0.62 * travel);
    const width = 896 * scale;
    const left = (w - width) / 2 + 0.45 * offset.x * w * perspective;
    const top =
      h * (0.68 + 0.09 * travel + 0.18 * (perspective - 1)) +
      0.45 * offset.y * h * perspective +
      (row - 149) * scale;
    return horizontalTiles(asset, left, top, width, height * scale, w, motion);
  });
}

const backdropTile = { width: 504, height: 864 };

export function orbitBackdrop({
  frame: { w, h },
  spaceCount,
  frontRank,
  scale,
  offset,
  stars,
  motion,
}) {
  // The grid is etched into the glass. The stars and closer debris move
  // beneath it at different speeds as the camera changes depth.
  const backdrop = [];
  const { width: tileW, height: tileH } = backdropTile;
  const depth = Math.max(0, spaceCount - 6);
  const toFront = spaceCount - 1 - frontRank;
  const distance = depth ? depth + toFront : 0;
  const zoom = 1 - 1 / (1 + 0.24 * distance);
  const manualZoom = Math.log(scale);
  const sky = 1 + 0.28 * zoom + 0.1 * manualZoom;
  const dust = 1 + 0.42 * zoom + 0.16 * manualZoom;
  const panX = offset.x * w,
    panY = offset.y * h;
  const skyX = -0.5 * w * (sky - 1) + 0.13 * panX;
  const skyY = -0.45 * h * (sky - 1) + 0.13 * panY;
  for (let top = 0; top < h; top += tileH) {
    for (let left = 0; left < w; left += tileW) {
      backdrop.push(
        image(art + "orbit.png")
          .absolute()
          .left(left)
          .top(top)
          .w(tileW)
          .h(tileH),
      );
    }
  }
  const [firstRow, lastRow] = tileRange(skyY, tileH * sky, h);
  const [firstColumn, lastColumn] = tileRange(skyX, tileW * sky, w);
  for (let row = firstRow; row < lastRow; row++) {
    for (let column = firstColumn; column < lastColumn; column++) {
      const id = column + "/" + row;
      const x = column * tileW * sky + skyX,
        y = row * tileH * sky + skyY;
      backdrop.push(
        scenery("orbit-stars-" + id, "star-systems.png", x, y, tileW * sky, tileH * sky, motion),
        ...stars.map(({ opacity, duration }, index) =>
          scenery(
            "star-glow-" + index + "-" + id,
            "star-systems-glow-" + (index + 1) + ".png",
            x,
            y,
            tileW * sky,
            tileH * sky,
            motion,
          )
            .opacity(opacity)
            .transition("opacity", { duration, easing: "ease-in-out" }),
        ),
      );
    }
  }
  if (depth > 0) backdrop.push(depthRails(w, h));
  backdrop.push(
    ...horizontalTiles(
      "star-band.png",
      (w - 768 * dust) / 2 + 0.3 * panX,
      h - 136 * dust + h * 0.04 * zoom + 0.3 * panY,
      768 * dust,
      136 * dust,
      w,
      motion,
    ),
    ...debrisTiles(w, h, scale, offset, zoom, motion),
    glassOptics(w, h),
  );
  return backdrop;
}

export function traces(lines, color, weight) {
  const pen = PathBuilder.stroke(weight);
  for (const [first, ...rest] of lines) {
    pen.move_to(...first);
    for (const point of rest) pen.line_to(...point);
  }
  return window.paint_path(pen.build(), color).absolute().inset_0().size_full();
}

export const relayStrokeWidth = 0.4824;

// Broad overlapping strokes keep the phosphor on the wire. Clip each one to
// the visible halves so even a wide swell cannot bridge a folded tether.
export function tetherGlow(segments, along, center, color) {
  const strokes = [];
  for (const radius of [0.36, 0.27, 0.18]) {
    const lines = [];
    for (const [start, end] of segments) {
      const left = Math.max(start, center - radius),
        right = Math.min(end, center + radius);
      if (right > left) lines.push([along(left), along(right)]);
    }
    if (lines.length) strokes.push(traces(lines, color, relayStrokeWidth * 1.5));
  }
  return strokes;
}

export function key(id, value, hint, action) {
  return div()
    .id(id)
    .flex_none()
    .w(25)
    .h(24)
    .flex()
    .items_center()
    .justify_center()
    .text_size(14)
    .text_color(cool)
    .cursor_pointer()
    .hover((s) => s.bg(rule))
    .tooltip(hint)
    .on_click(action)
    .child(value);
}

function shade(angle, from, to) {
  const rect = PathBuilder.fill().add_polygon(
    [
      [0, 0],
      ["100%", 0],
      ["100%", "100%"],
      [0, "100%"],
    ],
    true,
  );
  return window.paint_path(rect.build(), Background.linear_gradient(angle, from, to)).absolute();
}

function glassOptics(w, h) {
  const radius = 8;
  const corners = PathBuilder.fill();
  for (const [x, y, dx, dy] of [
    [0, 0, 1, 1],
    [w, 0, -1, 1],
    [0, h, 1, -1],
    [w, h, -1, -1],
  ]) {
    corners
      .move_to(x, y)
      .line_to(x + dx * radius, y)
      .curve_to(x, y + dy * radius, x + dx, y + dy)
      .close();
  }
  const gleamX = Math.round(w * 0.77),
    gleamDepth = Math.min(92, Math.round(h * 0.25));
  const reflection = PathBuilder.fill().add_polygon(
    [
      [gleamX, 3],
      [gleamX + 12, 3],
      [gleamX + 8, gleamDepth],
      [gleamX - 4, gleamDepth],
    ],
    true,
  );

  return div()
    .absolute()
    .inset_0()
    .child(shade(90, "#02080dcc", "#02080d00").left(0).top(0).w(25).h_full())
    .child(shade(270, "#02080dd6", "#02080d00").right(0).top(0).w(31).h_full())
    .child(shade(180, "#02080dc5", "#02080d00").top(0).left(0).h(19).w_full())
    .child(shade(0, "#02080ded", "#02080d00").bottom(0).left(0).h(22).w_full())
    .child(
      window
        .paint_path(reflection.build(), Background.linear_gradient(180, "#bac4a522", "#bac4a500"))
        .absolute()
        .inset_0()
        .size_full(),
    )
    .child(window.paint_path(corners.build(), bezel).absolute().inset_0().size_full())
    .child(div().absolute().inset_0().rounded(radius).border(1).border_color(faceRim))
    .child(
      traces(
        [
          [
            [radius, 1],
            [w - radius, 1],
          ],
          [
            [1, radius],
            [1, h - radius],
          ],
        ],
        "#8aa59b48",
        1,
      ),
    );
}

export function fieldScale(w, h) {
  const brackets = [],
    ticks = [];
  const edge = 12,
    top = 13,
    bottom = h - 14;
  const reach = Math.min(29, Math.floor(w * 0.18));
  for (const [x, sign] of [
    [edge, 1],
    [w - edge, -1],
  ]) {
    brackets.push([
      [x, top + 24],
      [x, top],
      [x + sign * reach, top],
    ]);
    brackets.push([
      [x, bottom - 24],
      [x, bottom],
      [x + sign * reach, bottom],
    ]);
    for (let y = top + 35, i = 0; y < bottom - 26; y += 18, i++) {
      ticks.push([
        [x, y],
        [x + sign * (i % 4 === 0 ? 7 : 3), y],
      ]);
    }
  }
  return div()
    .absolute()
    .inset_0()
    .child(traces(brackets, "#829f8d35", 3))
    .child(traces(brackets, "#a4bba7", 1))
    .when(ticks.length > 0, (el) => el.child(traces(ticks, "#7d9783b8", 0.8)));
}

function depthRails(w, h) {
  const front = [
    [13, 14],
    [w - 13, 14],
    [w - 13, h - 14],
    [13, h - 14],
  ];
  const x = w * 0.5,
    y = h * 0.45;
  const back = front.map(([u, v]) => [x + (u - x) * 0.58, y + (v - y) * 0.58]);
  return traces([...front.map((point, i) => [point, back[i]]), [...back, back[0]]], "#709eac20", 1);
}

export function alarmKey(alarm, t, position) {
  const { agent, code, fault } = alarm;
  const { left, top, width, compact } = position;
  const ink = fault ? t.ansi1 : t.blocked;
  const name = agent.pane_name || agent.title || agent.program?.name || agent.address;
  const hint = [fault ? "Agent error" : "Agent needs input", agent.space_name, name, agent.address]
    .filter(Boolean)
    .join(" · ");
  return h_flex()
    .id("field-alarm")
    .absolute()
    .top(top)
    .left(left)
    .w(width)
    .h(20)
    .items_center()
    .bg("#1b1b14")
    .border(1)
    .border_color(ink)
    .cursor_pointer()
    .tooltip(hint)
    .hover((s) => s.bg("#323024"))
    .on_click(() => selectOrbitContact("agent", agent.address))
    .child(
      div()
        .w(19)
        .h_full()
        .flex()
        .items_center()
        .justify_center()
        .bg(ink)
        .text_size(12)
        .text_color(plate)
        .font_bold()
        .child(fault ? "×" : "!"),
    )
    .child(
      text(compact ? code : (fault ? "ERROR" : "INPUT") + "  " + code, 10, ink)
        .px(5)
        .font_semibold(),
    );
}

export const calloutLimit = 20;

const commandGreen = "#a6ffad";

export const shellIcon = (size) =>
  programIcon({ icon: "icons/shell.svg", tint: true }, null, size, commandGreen);

export const calloutAmber = "#edb565";

const calloutInk = "#160f08";

const nameplatePeriod = 2600;

export const agentTitleScrolls = (title) => Array.from(title).length > calloutLimit;

export function titleFrames(characters, columns) {
  const track = [...characters, " ", " ", " ", " ", " "];
  const wrapped = track.concat(track.slice(0, columns - 1));
  const frames = track.map((_, index) => wrapped.slice(index, index + columns).join(""));
  // Let the opening words sit for a moment on every pass.
  return [...Array(6).fill(frames[0]), ...frames];
}

function lockOverlay({
  contact,
  title: rawTitle,
  selected,
  points,
  frame: { w, h },
  theme: t,
  needsInput,
  warning,
  stage,
  bearing,
}) {
  const { x, y } = selected;
  const inward = x < w / 2 ? 1 : -1,
    towardMiddle = y < h / 2 ? 1 : -1;
  const frameSize = reticleSize(selected);
  const reach = Math.max(0, (frameSize - 38) / 2);
  const agentLock = contact.kind === "agent";
  const framed = agentLock || contact.kind === "space";
  const title = framed ? rawTitle.toUpperCase() : rawTitle;
  const characters = Array.from(title);
  const badge = agentLock ? "A" + pad(contact.code.slice(1)) : "";
  const badgeWidth = agentLock ? badge.length * 7 + 9 : 0;
  const height = framed ? 20 : 15;
  const padding = framed ? 5 : 2;
  const columnWidth = framed ? 8 : 7;
  const desired =
    (framed ? Math.min(characters.length, calloutLimit) : title.length) * columnWidth +
    padding * 2 +
    badgeWidth;
  const edge = scopeInset + 3;
  const minimum = agentLock
  ? Math.min(desired, Math.max(0, w - 2 * edge), badgeWidth + 2 * padding + 4 * columnWidth)
  : 0;
  const occupied = [...points.values()]
    .filter((p) => p !== selected)
    .map((p) => {
      const radius = Math.max(18, Math.round(((p.planet?.size ?? 36) * p.scale) / 2));
      return {
        left: p.x - radius,
        top: p.y - radius - 2,
        width: radius * 2 + 16,
        height: radius * 2 + 2,
      };
    });
  if (warning) occupied.push({ ...warning, height: 20 });

  let best, preferred;
  const readable = Math.min(desired, badgeWidth + 2 * padding + 4 * columnWidth);
  // Measure four possible callouts against the other live symbols and codes.
  // Keep the title available on hover even on a very narrow chart.
  for (const dx of [inward, -inward])
    for (const dy of [towardMiddle, -towardMiddle]) {
      const end = x + dx * (32 + reach),
        baseline = y + dy * (25 + reach);
      const room = Math.max(0, dx > 0 ? w - edge - end : end - edge);
      const width = Math.max(minimum, Math.min(room, desired));
      const left = Math.max(edge, Math.min(w - edge - width, dx > 0 ? end : end - width));
      const preferredTop = baseline - Math.floor(height / 2) + (width > room ? dy * 6 : 0);
      const top = Math.max(edge, Math.min(h - edge - height, preferredTop));
      let cost = (desired - width) * 15 + Math.abs(top - preferredTop) * desired;
      for (const box of occupied) {
        const overlapX = Math.min(left + width, box.left + box.width) - Math.max(left, box.left);
        const overlapY = Math.min(top + height, box.top + box.height) - Math.max(top, box.top);
        if (overlapX > 0 && overlapY > 0) cost += overlapX * overlapY * 2;
      }
      const choice = {
        dx,
        dy,
        left,
        top,
        width,
        cost,
      };
      if (!best || cost < best.cost) best = choice;
      if (bearing.dx === dx && bearing.dy === dy && width >= readable) preferred = choice;
    }
  // Keep the leader pointed at the same side as the orbit resumes.
  const { dx, dy, left, top, width } = preferred ?? best;
  bearing.dx = dx;
  bearing.dy = dy;
  const columns = Math.min(
    calloutLimit,
    Math.max(1, Math.floor((width - badgeWidth - padding * 2) / columnWidth)),
  );
  const scrolling = agentLock ? agentTitleScrolls(rawTitle) : framed && characters.length > columns;
  const label = div()
    .relative()
    .w_full()
    .min_w(0)
    .text_size(framed ? 12 : 11)
    .text_color(framed ? calloutInk : t.foreground)
    .when(framed, (el) => el.font_bold());
  const content = scrolling
  ? label.whitespace_nowrap().frames(titleFrames(characters, columns), 140)
  : label
      .truncate()
      .when(dx < 0 && !agentLock, (el) => el.text_right())
      .child(title);
  const box = div()
    .absolute()
    .left(left)
    .top(top)
    .w(width)
    .h(height)
    .flex()
    .items_center()
    .overflow_hidden()
    .when(!framed, (el) => el.bg("#06171de0"))
    .tooltip(needsInput ? title + " · INPUT" : title)
    .when(agentLock, (el) =>
      el.child(
        div()
          .w(badgeWidth)
          .h_full()
          .flex_none()
          .bg(calloutInk)
          .flex()
          .items_center()
          .justify_center()
          .child(
            text(badge, 11, "#ffe5b1")
              .font_bold()
              .id("agent-badge-ink-" + contact.id)
              .loop("opacity", {
                from: 1,
                to: 0.79,
                period: nameplatePeriod,
              }),
          ),
      ),
    )
    .child(
      div()
        .flex_1()
        .min_w(0)
        .h_full()
        .px(padding)
        .flex()
        .items_center()
        .overflow_hidden()
        .when(agentLock, (el) =>
          el.id("agent-title-ink-" + contact.id).loop("opacity", {
            from: 0.84,
            to: 1,
            period: nameplatePeriod,
          }),
        )
        .child(content),
    )
    .when(framed, (el) => el.child(div().absolute().inset_0().border(1).border_color("#ffd58d")))
    .when(needsInput, (el) =>
      el.child(
        div()
          .id("orbit-input-glow-" + contact.code)
          .absolute()
          .inset_0()
          .border(1)
          .border_color("#b65d31")
          .loop("opacity", {
            from: 0.08,
            to: 0.85,
            period: 2500,
          }),
      ),
    );
  const beamStart = selected.moon
  ? [x + dx * frameSize * 0.43, y + dy * frameSize * 0.36]
  : [x + dx * (17 + reach), y + dy * (14 + reach)];
  const side = dx > 0 ? left : left + width;
  const beamEnd =
    (side - beamStart[0]) * dx >= 0
    ? [side, top + height / 2]
    : [Math.max(left, Math.min(left + width, beamStart[0])), dy > 0 ? top : top + height];
  const beam = [[beamStart, beamEnd]];
  const horizontal = Math.abs(beamEnd[0] - beamStart[0]) >= Math.abs(beamEnd[1] - beamStart[1]);
  const axis = horizontal ? 0 : 1;
  const start = beamStart[axis];
  const end = stage === lockStage.blink ? start : beamEnd[axis];
  const clipStart = Math.min(start, end) - 3;
  const clipSize = Math.abs(end - start) + 6;
  const clipLeft = horizontal ? clipStart : 0,
    clipTop = horizontal ? 0 : clipStart;
  const leader = flight(
    div()
      .id("orbit-leader-" + contact.bearing)
      .absolute()
      .left(clipLeft)
      .top(clipTop)
      .w(horizontal ? clipSize : w)
      .h(horizontal ? h : clipSize)
      .overflow_hidden(),
    leaderMotion,
  ).child(
    div()
      .id("orbit-leader-path")
      .absolute()
      .left(-clipLeft)
      .top(-clipTop)
      .w(w)
      .h(h)
      .transition("left", leaderMotion)
      .transition("top", leaderMotion)
      .child(traces(beam, "#86db9f30", 4.5))
      .child(traces(beam, "#86db9f55", 2.5))
      .child(traces(beam, "#9ce3ad", 1)),
  );
  const bloom = agentLock ? "#edab53b3" : "#edab5370",
    clear = "#edab5300";
  const halo = agentLock ? 10 : 7;
  const showNameplate = stage === lockStage.nameplate;
  return div()
    .absolute()
    .inset_0()
    .child(leader)
    .when(showNameplate && framed && width > 0, (el) =>
      el
        .child(
          div()
            .absolute()
            .left(left)
            .top(top)
            .w(width)
            .h(height)
            .bg(agentLock ? "#b87a39" : calloutAmber),
        )
        .child(
          div()
            .absolute()
            .left(left - halo)
            .top(top - halo)
            .w(width + halo * 2)
            .h(height + halo * 2)
            .when(agentLock, (light) =>
              light
                .id("agent-nameplate-light-" + contact.id)
                .loop("opacity", {
                  from: 0.06,
                  to: 0.96,
                  period: nameplatePeriod,
                })
                .child(div().absolute().left(halo).top(halo).w(width).h(height).bg("#ffda8f")),
            )
            .child(shade(180, clear, bloom).left(halo).top(0).w(width).h(halo))
            .child(
              shade(0, clear, bloom)
                .left(halo)
                .top(halo + height)
                .w(width)
                .h(halo),
            )
            .child(shade(90, clear, bloom).left(0).top(halo).w(halo).h(height))
            .child(
              shade(270, clear, bloom)
                .left(halo + width)
                .top(halo)
                .w(halo)
                .h(height),
            ),
        ),
    )
    .when(showNameplate, (el) => el.child(box));
}

export const commandPlateHeight = 22;

function commandPlate(id, label, width, iconWidth, fontSize, pulse = true) {
  const height = commandPlateHeight,
    halo = 8;
  const bloom = "#74e78990",
    clear = "#74e78900";
  return div()
    .id(id)
    .absolute()
    .w(width)
    .h(height)
    .bg("#122c1c")
    .when(pulse, (el) =>
      el.child(
        div()
          .id(id + "-light")
          .absolute()
          .inset_0()
          .loop("opacity", {
            from: 0.2,
            to: 0.86,
            period: 2700,
          })
          .child(div().absolute().inset_0().bg("#2b5f33"))
          .child(shade(180, clear, bloom).left(0).top(-halo).w(width).h(halo))
          .child(shade(0, clear, bloom).left(0).top(height).w(width).h(halo))
          .child(shade(90, clear, bloom).left(-halo).top(0).w(halo).h(height))
          .child(shade(270, clear, bloom).left(width).top(0).w(halo).h(height)),
      ),
    )
    .child(
      h_flex()
        .relative()
        .w_full()
        .h_full()
        .overflow_hidden()
        .items_center()
        .child(
          div()
            .w(iconWidth)
            .h_full()
            .flex_none()
            .flex()
            .items_center()
            .justify_center()
            .bg("#08180e")
            .child(shellIcon(15)),
        )
        .child(text(label, fontSize, commandGreen).flex_1().px(5).font_bold()),
    )
    .child(div().absolute().inset_0().border(1).border_color("#73cb7e"));
}

export function commandTerminal(space, w, h) {
  const width = Math.max(0, Math.min(174, w - 16));
  const compact = width < 158;
  return commandPlate(
    "orbit-command-" + space.id,
    "COMMAND TERMINAL",
    width,
    compact ? 23 : 30,
    compact ? 10 : 12,
  )
    .left((w - width) / 2)
    .top((h - commandPlateHeight) / 2);
}

export function paneBadgeBounds(contact, point, w, h, occupied = []) {
  const edge = scopeInset + 8;
  const width = Math.max(0, Math.min(34 + contact.code.length * 8, w - 2 * edge));
  const preferred = point.x <= w / 2 ? point.x + 18 : point.x - 18 - width;
  const left = Math.max(edge, Math.min(w - edge - width, preferred));
  const centeredTop = point.y - commandPlateHeight / 2;
  const lastTop = Math.max(edge, h - edge - commandPlateHeight);
  const top = Math.max(edge, Math.min(lastTop, centeredTop));
  const gap = 4,
    spacing = commandPlateHeight + gap;
  const neighbors = occupied.filter(
    (box) => left < box.left + box.width + gap && box.left < left + width + gap,
  );

  // Use the nearest open vertical position on this side of the contact.
  const candidates = [
    top,
    edge,
    lastTop,
    ...neighbors.flatMap((box) => [box.top - spacing, box.top + spacing]),
  ];
  const open = candidates.filter(
    (y) => y >= edge && y <= lastTop && neighbors.every((box) => Math.abs(y - box.top) >= spacing),
  );
  open.sort((a, b) => Math.abs(a - top) - Math.abs(b - top));
  return {
    left,
    top: open[0] ?? top,
    width,
  };
}

export function terminalCursor(contact, point, planet, motion, focused) {
  const dx = planet.x - point.x,
    dy = planet.y - point.y;
  const length = Math.hypot(dx, dy) || 1;
  const u = dx / length,
    v = dy / length;
  const arrow = (along, across = 0) => [12 + along * u - across * v, 10 + along * v + across * u];
  const ink = focused ? "#c9ffe4" : commandGreen;
  return flight(
    div()
      .id("orbit-terminal-" + contact.id)
      .absolute()
      .size(24)
      .left(point.x - 12)
      .top(point.y - 10),
    motion,
  )
    .opacity(focused ? 1 : point.opacity)
    .cursor_pointer()
    .role("button")
    .accessibility_label("Focus terminal " + contact.name)
    .tooltip(contact.code + " · " + contact.name)
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click(() => selectOrbitContact("pane", contact.id))
    .child(
      div()
        .id("orbit-cursor-" + contact.id)
        .absolute()
        .left(9)
        .top(5)
        .w(6)
        .h(10)
        .bg(ink)
        .loop("opacity", {
          from: 1,
          to: 0.12,
          period: 1050,
        }),
    )
    .when(point.terminalNumber != null, (el) =>
      el.child(text(String(point.terminalNumber), 8, ink).absolute().left(16).top(0)),
    )
    .child(
      traces(
        [
          [arrow(6), arrow(13)],
          [arrow(10, -3), arrow(13), arrow(10, 3)],
        ],
        ink,
        1,
      ),
    );
}

export function paneBadge(contact, { left, top, width }, motion, focused = true, opacity = 1) {
  return flight(
    commandPlate("orbit-pane-badge-" + contact.id, contact.code, width, 23, 12, focused)
      .left(left)
      .top(top),
    motion,
  )
    .opacity(opacity)
    .transition("opacity", acquisitionMotion)
    .cursor_pointer()
    .on_click(() => selectOrbitContact("pane", contact.id));
}

export const states = {
  working: "WORKING",
  idle: "IDLE",
  done: "DONE",
  blocked: "INPUT",
  error: "ERROR",
};

export function shortcut(c) {
  if (!c || c.kind === "pane" || !/^[SA][1-9]$/.test(c.code)) return "";
  return (c.kind === "space" ? "Ctrl+" : "Ctrl+Shift+") + c.code.slice(1);
}

export function contextKey(ctx, code) {
  const s = ctx.sample;
  const open = ["ready", "unmatched", "unavailable"].includes(s.state);
  const usage = gauge(s);
  const tip =
    {
      reading: "Reading the locked agent’s session",
      remote: "Session history is available on the local machine only",
      unsupported: "This provider has no context reader",
      missing: "Install Herdr Context Facey to map session history",
      unmatched: "Select a session in Context Facey",
      unavailable: "No session reading · open the inspector for details",
    }[s.state] ??
    (Number.isFinite(s.input)
    ? (s.estimated ? "Provider estimate" : "Last reported input") +
      " · " +
      s.input +
      " tokens" +
      (usage !== null ? " / " + s.window + " capacity" : " · capacity unknown")
    : "Captured context · provider usage unavailable");
  return h_flex()
    .id("orbit-context")
    .h(21)
    .px(6)
    .items_center()
    .flex_none()
    .rounded(2)
    .bg(open ? "#231d2c" : bezel)
    .border(1)
    .border_color(open ? "#745987" : faceRim)
    .tooltip(open ? "Open Context Explorer for " + code + " · " + tip : tip)
    .when(open, (el) =>
      el
        .role("button")
        .accessibility_label("Open Context Explorer for " + code)
        .cursor_pointer()
        .hover((q) => q.bg("#3a2948").border_color("#c69de4"))
        .on_click(() => ctx.inspect()),
    )
    .child(text("CTX " + contextLabel(s) + (open ? " ›" : ""), 10, open ? "#e5b4ff" : dim));
}

const quadrants = [
  [1, 1],
  [-1, 1],
  [-1, -1],
  [1, -1],
];

let orbitDiagonals;

export function orbitEllipse({ tilt, inclination }, strokeWidth = 1) {
  const axes = quadrants.map((_, i) => orbitOffset((i * Math.PI) / 2, tilt, inclination));
  const percent = (n) => (50 + 50 * n).toFixed(3) + "%";
  const pen = PathBuilder.stroke(strokeWidth).move_to(percent(axes[0].x), percent(axes[0].y));
  const k = 0.552285; // Bézier tangent for a quarter circle, projected onto the orbital plane.
  for (const [i, a] of axes.entries()) {
    const b = axes[(i + 1) % 4];
    pen.cubic_bezier_to(
      percent(b.x),
      percent(b.y),
      percent(a.x + k * b.x),
      percent(a.y + k * b.y),
      percent(b.x + k * a.x),
      percent(b.y + k * a.y),
    );
  }
  return pen.close().build();
}

let scanCircle;

export function scanPulse(scan, w, h) {
  scanCircle ??= orbitEllipse({ tilt: 0, inclination: 1 });
  const radius = scan.expanding ? scan.radius : 4;
  const motion = { duration: scan.duration, easing: "linear" };
  return div()
    .absolute()
    .inset(scopeInset)
    .overflow_hidden()
    .child(
      flight(
        div()
          .id("orbit-scan-" + scan.key)
          .absolute()
          .left(w / 2 - radius - scopeInset)
          .top(h / 2 - radius - scopeInset)
          .size(2 * radius),
        motion,
      )
        .opacity(scan.expanding ? 0.35 : 0.9)
        .transition("opacity", motion)
        .child(window.paint_path(scanCircle, "#8cd4ba45").absolute().inset_0().size_full())
        .child(div().absolute().inset(2).rounded(radius).border(1).border_color("#8cd4ba2e")),
    );
}

export function moonTrack(contact, point, planet, ink, path, motion) {
  const r = point.moon.trackRadius;
  return flight(
    div()
      .id("moon-track-" + contact.bearing)
      .absolute()
      .left(planet.x - r)
      .top(planet.y - r)
      .w(r * 2)
      .h(r * 2),
    motion,
  )
    .opacity(point.opacity * 0.86)
    .child(window.paint_path(path, ink).absolute().inset_0().size_full());
}

export function ringPaths({ kind, tilt }) {
  const ice = kind === "ice";
  const aspect = ice ? 0.3 : 0.23;
  const percent = (n) => (50 + 50 * n).toFixed(3) + "%";

  const trace = (start, pen, bands, grain) => {
    for (const [i, radius] of bands.entries()) {
      for (let step = 0; step <= 48; step++) {
        const angle = start + (Math.PI * step) / 48;
        const { x, y } = orbitOffset(angle, tilt, aspect);
        const scatter = grain ? radius + 0.018 * Math.sin(angle * 13 + i) : radius;
        const gap = grain && (step * 7 + i * 4) % 17 < (ice ? 6 : 9);
        const point = [percent(scatter * x), percent(scatter * y)];
        if (!step || gap) pen.move_to(...point);
        else pen.line_to(...point);
      }
    }
    return pen.build();
  };
  return [Math.PI, 0].map((start) => ({
    halo: trace(start, PathBuilder.stroke(4.2), [0.76, 0.87], false),
    mist: trace(start, PathBuilder.stroke(2.2), [0.73, 0.84, 0.91], false),
    grains: trace(start, PathBuilder.stroke(0.7), [0.65, 0.72, 0.79, 0.87, 0.96], true),
  }));
}

function paintRing(paths, { kind, radius }, front, size) {
  const ink = kind === "ice" ? "#91b7b8" : "#ae9873";
  // Resolve the ring against the planet's current animated size on each frame.
  const radiusFraction = radius / size;
  const inset = `${(0.5 - radiusFraction) * 100}%`;
  const diameter = `${radiusFraction * 200}%`;
  const stroke = (path, alpha) =>
    window
      .paint_path(path, ink + alpha)
      .absolute()
      .inset_0()
      .size_full();
  return div()
    .absolute()
    .left(inset)
    .top(inset)
    .size(diameter)
    .child(stroke(paths.halo, front ? "19" : "0f"))
    .child(stroke(paths.mist, front ? "24" : "18"))
    .child(stroke(paths.grains, front ? "48" : "2a"));
}

export function orbitTether(id, point, planet, motion, ink) {
  // Each transition stays in one quadrant. The next diagonal is already
  // positioned on the shared axis when the visible stroke changes over.
  orbitDiagonals ??= quadrants.map(([sx, sy]) => {
    const x = sx < 0 ? "100%" : 0,
      y = sy < 0 ? "100%" : 0;
    return PathBuilder.stroke(1)
      .move_to(x, y)
      .line_to(sx < 0 ? 0 : "100%", sy < 0 ? 0 : "100%")
      .build();
  });
  const dx = point.x - planet.x,
    dy = point.y - planet.y;
  const quadrant =
    (motion && point.moon?.quadrant) ?? (dy >= 0 ? (dx >= 0 ? 0 : 1) : dx < 0 ? 2 : 3);
  return quadrants.map(([sx, sy], index) => {
    const width = Math.max(1, sx * dx);
    const height = Math.max(1, sy * dy);
    const left = sx < 0 ? planet.x - width : planet.x;
    const top = sy < 0 ? planet.y - height : planet.y;
    return flight(
      div()
        .id(id + "-" + index)
        .absolute()
        .left(left)
        .top(top)
        .w(width)
        .h(height),
      motion,
    )
      .opacity(quadrant === index ? point.opacity : 0)
      .child(window.paint_path(orbitDiagonals[index], ink).absolute().inset_0().size_full());
  });
}

function followMoon(contact, point, motion, width, height, children) {
  if (!point.moon || !motion) return div().absolute().inset_0().children(children);
  return div()
    .id("orbit-details-" + contact.bearing)
    .absolute()
    .left(point.x)
    .top(point.y)
    .transition("left", motion)
    .transition("top", motion)
    .child(div().absolute().left(-point.x).top(-point.y).w(width).h(height).children(children));
}

export function reticleSize(point) {
  if (point.moon) return Math.max(14, Math.ceil(point.spriteSize + 4));
  return point.planet ? Math.max(30, Math.round(point.spriteSize + 6 * point.scale)) : 38;
}

function trackingReticle(contact, point, motion, blinking) {
  const size = reticleSize(point);
  return flight(
    asset("lock", size)
      .id("orbit-reticle-" + contact.bearing)
      .absolute()
      .left(point.x - size / 2)
      .top(point.y - size / 2),
    motion,
  )
    .opacity(blinking ? 0.18 : 1)
    .transition("opacity", { duration: 40, easing: "ease-out" });
}

export function lockMarkers(lock, motion) {
  const {
    contact,
    selected,
    stage,
    frame: { w, h },
  } = lock;
  const reticle = trackingReticle(contact, selected, motion, stage === lockStage.blink);
  if (stage >= lockStage.blink)
    return [reticle, followMoon(contact, selected, motion, w, h, [lockOverlay(lock)])];
  return [reticle];
}

export function moonTarget(c, point, motion, inspect) {
  const hitSize = Math.max(30, Math.ceil(point.spriteSize + 8));
  return flight(
    div()
      .id("moon-target-" + c.id)
      .absolute()
      .size(hitSize)
      .left(point.x - hitSize / 2)
      .top(point.y - hitSize / 2),
    motion,
  )
    .flex()
    .items_center()
    .justify_center()
    .cursor_pointer()
    .tooltip(c.code + " · " + c.name)
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click((_event, cx) => {
      cx.stop_propagation();
      activateOrbitContact(c, inspect);
    })
    .child(asset("lock", reticleSize(point)).hover((s) => s.bg("#92f6ce26")));
}

export function mark(c, point, locked, currentSpace, t, motion, rings, showVectors, inspect) {
  const sprite = (c.kind === "space" ? "planet-" : "moon-") + point.shape;
  const defocus = point.blur ? "-depth-" + point.blur : "";
  // Give tiny moons a usable contact target without enlarging the physical sprite.
  const size = Math.max(point.spriteSize, Math.round(24 * point.scale));
  const inset = (size - point.spriteSize) / 2;
  const bracket = point.moon ? reticleSize(point) : size;
  const bracketInset = (size - bracket) / 2;
  const tone =
    c.status === "error" ? t.ansi1 : c.status === "blocked" ? t.blocked : locked ? t.accent : cool;
  const body = point.planet
  ? point.planet.gas
    ? "Gas giant"
    : "Rocky planet"
  : c.agent?.program?.name;
  const belt = { ice: "Ice rings", debris: "Debris rings" }[point.planet?.rings];
  const title = [
    c.code,
    c.name,
    body,
    belt,
    c.detail || c.folder,
    c.cwd,
    states[c.status],
    shortcut(c),
    inspect ? "Open Space Details" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return flight(
    div()
      .id("contact-" + c.kind + "-" + c.id)
      .absolute()
      .left(point.x - size / 2)
      .top(point.y - size / 2)
      .size(size),
    motion,
  )
    .opacity(point.opacity)
    .transition("opacity", flightMotion)
    .flex()
    .items_center()
    .justify_center()
    .cursor_pointer()
    .hover((s) => s.bg("#4a827d20"))
    .tooltip(title)
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click(() => activateOrbitContact(c, inspect))
    .when(c.kind === "space", (el) =>
      el.on_mouse_down("right", () =>
        openOverlay({
          mod: "menu",
          kind: "popup",
          width: 200,
          height: 260,
          props: { tab: "space", target: { id: c.id } },
        }),
      ),
    )
    .when(!!rings, (el) => el.child(paintRing(rings[0], point.rings, false, size)))
    .child(
      div()
        .absolute()
        .inset_0()
        .p(inset)
        .child(image(art + sprite + defocus + ".png").size_full()),
    )
    .when(!!rings, (el) => el.child(paintRing(rings[1], point.rings, true, size)))
    .when(showVectors && !currentSpace && !locked && point.blur === 0, (el) =>
      el.child(asset("lock", bracket).absolute().left(bracketInset).top(bracketInset).opacity(0.3)),
    )
    .when(showVectors && currentSpace && !locked && point.blur === 0, (el) =>
      el.child(
        image(art + "fix.png")
          .absolute()
          .inset_0()
          .size_full()
          .loop("opacity", {
            from: 0.55,
            to: 1,
            period: 3200,
          }),
      ),
    )
    .when(showVectors && point.opacity >= 0.2, (el) =>
      el.child(
        text(c.code, Math.max(6, Math.min(9, 9 * point.scale)), tone)
          .absolute()
          .left(point.moon ? bracketInset + bracket + 2 : size - 4)
          .top(bracketInset + 1)
          .w(28),
      ),
    )
    .when(showVectors && (c.status === "blocked" || c.status === "error"), (el) =>
      el.child(
        text(c.status === "error" ? "×" : "!", 12, tone)
          .absolute()
          .left(2)
          .top(0)
          .font_bold(),
      ),
    );
}
