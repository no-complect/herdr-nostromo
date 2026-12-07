import { div, PathBuilder } from "gpui-kit";
import { h_flex, Scrollbar, ScrollHandle, v_flex } from "gpui-base";
import {
  agents,
  checking,
  closeOverlay,
  panes,
  props,
  settings,
  spaces,
  terminals,
  window as appWindow,
} from "herdr";
import {
  agentOrder,
  contacts,
  moonAngle,
  moonOrbits,
  orbitOffset,
  planetProfile,
  terminalFaults,
} from "./field-model.js";
import { agentThreadTitle, formatContactCode } from "./contact-labels.js";
import { focusOrbitAgent, openDetails, zoomOrbitTerminal } from "./orbit-navigation.js";
import { frontLines, globeProjection, spherePoint, terrainContours } from "./details-terrain.js";
import { agentStates, observeActivity } from "./details-activity.js";
import { activityTimeline, traceColor } from "./activity-view.js";
import { contextTarget, gauge, OrbitContext } from "./orbit-context.js";
import { CrossSpaceComms } from "./comms.js";
import { commAge, commRoutes } from "./comms-model.js";
import { AgentLaunch, warmLaunchOptions } from "./agent-launch.js";
import { agentDetailsButton } from "./agent-details.js";

const glass = "#061418";
const edge = "#416961";
const cyan = "#a7ebe3";
const dim = "#739e98";
const amber = "#ffcc82";
const launcherWidth = 600;
const launcherStackAt = 530;
const launcherButtonWidth = 86;
const text = (value, size, ink) =>
  div().min_w(0).truncate().text_size(size).text_color(ink).child(value);
const turn = Math.PI * 2;
const globePeriod = 116000;
const sampleInterval = 160;
const moonMotion = { duration: sampleInterval, easing: "linear" };
const points = (count, xy) => Array.from({ length: count + 1 }, (_, i) => xy(i / count));

function linePaths(lines, weight) {
  const pen = PathBuilder.stroke(weight);
  for (const line of lines) pen.add_polygon(line, false);
  return pen.build();
}

// Latitude bands are axisymmetric. Only the meridians and terrain turn.
const latitudeBands = Array.from({ length: 7 }, (_, i) =>
  points(52, (t) => spherePoint(t * turn, (i - 3) * 0.33)),
);
const longitudeBands = Array.from({ length: 18 }, (_, i) =>
  points(31, (t) => spherePoint((i * turn) / 18, Math.PI * (t - 0.5))),
);

function chartGeometry(width, height, space, members) {
  const cx = width / 2,
    cy = height * 0.47;
  const radius = Math.max(5, Math.min(width * 0.284, height * 0.32));
  const rim = points(72, (t) => [
    cx + Math.cos(t * turn) * radius,
    cy + Math.sin(t * turn) * radius,
  ]);
  const bands = latitudeBands.flatMap((band) =>
    frontLines(band, globeProjection(cx, cy, radius, 0)),
  );
  const tracks = moonOrbits(space, members, planetProfile(space));
  const farthest = Math.max(1, ...[...tracks.values()].map((orbit) => orbit.radius));
  const moons = members.map((agent, i) => {
    const track = tracks.get(agent.bearing);
    const reach = radius * (1.15 + (0.34 * track.radius) / farthest);
    const tilt = -0.32 + (i % 4) * 0.16;
    const inclination = 0.35 + track.inclination * 0.55;
    const locate = (angle) => {
      const p = orbitOffset(angle, tilt, inclination);
      return [cx + reach * p.x, cy + reach * p.y];
    };
    return {
      id: agent.id,
      track,
      locate,
      path: linePaths([points(72, (t) => locate(t * turn))], 0.88),
    };
  });
  const rule = (x, side) => [
    [x + side * 10, cy - radius * 0.69],
    [x, cy - radius * 0.69],
    [x, cy + radius * 0.69],
    [x + side * 10, cy + radius * 0.69],
  ];
  const left = cx - radius * 1.59,
    right = cx + radius * 1.59;
  const rulers = [rule(left, 1), rule(right, -1)];
  for (let i = -2; i <= 2; i++) {
    const y = cy + i * radius * 0.25;
    rulers.push(
      [
        [left, y],
        [left + 6, y],
      ],
      [
        [right, y],
        [right - 6, y],
      ],
    );
  }
  const scanlines = Array.from({ length: Math.floor(height / 5) }, (_, i) => [
    [0, 5 * i],
    [width, 5 * i],
  ]);
  return {
    radius,
    cx,
    cy,
    rim: linePaths([rim], 1),
    rimGlow: linePaths([rim], 3.3),
    latitudes: linePaths(bands, 0.65),
    rulers: linePaths(rulers, 0.85),
    scanlines: linePaths(scanlines, 0.8),
    moons,
  };
}

function paint(path, ink) {
  return window.paint_path(path, ink).absolute().inset_0().size_full();
}

function phosphor(value, size, ink) {
  const face = () => text(value, size, ink).font_semibold();
  return div()
    .relative()
    .min_w(0)
    .child(face().absolute().left(1.2).top(0.7).right(-1.2).opacity(0.43))
    .child(face().absolute().left(-0.6).top(-0.3).right(0.6).opacity(0.28))
    .child(face());
}

function control(id, name, activate) {
  return div()
    .id(id)
    .role("button")
    .accessibility_label(name)
    .tooltip(name)
    .cursor_pointer()
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click((event, cx) => {
      cx.stop_propagation();
      activate(cx, event.click_count);
    });
}

function commScroll(id, height, contents) {
  return div()
    .relative()
    .w_full()
    .h(height)
    .flex_none()
    .child(contents.id(id).absolute().inset_0().overflow_y_scroll().pr(7))
    .child(Scrollbar.vertical(id).absolute().inset_0());
}

function commPanel(routes, space, agent, spaces, monitor, selectPair, pair, height, cx) {
  const rows = routes.filter((r) =>
    agent
    ? r.from.id === agent.id || r.to.id === agent.id
    : r.from.space === space.id || r.to.space === space.id,
  );
  const exchange = pair && rows.filter((r) => pair.includes(r.source) && pair.includes(r.dest));
  const peer = exchange?.length
  ? [exchange[0].from, exchange[0].to].find((c) => c.space !== space.id)
  : null;
  const link = exchange?.[0]?.link;
  const panel = v_flex()
    .id("details-cross-space-links")
    .min_w(0)
    .w_full()
    .flex_none()
    .border(1)
    .border_color(edge)
    .bg("#091c20")
    .p(7)
    .gap(4)
    .child(
      h_flex()
        .justify_between()
        .items_center()
        .gap(6)
        .child(
          text(
            peer
            ? "EXCHANGE  /  " + exchange[0].from.code + " ⇄ " + exchange[0].to.code
            : "CROSS-SPACE LINKS",
            10,
            amber,
          ).flex_1(),
        )
        .when(!peer, (el) => el.child(text("RECEIPTS  /  24H", 9, dim)))
        .when(!!link?.open, (el) =>
          el.child(
            control("comms-stop", "Stop this connection and return to Navigation Scope", (cx) =>
              monitor.stopLink(link, cx, () => closeOverlay(props()?.overlay)),
            )
              .px(5)
              .child(text(monitor.stopping === link.key ? "STOPPING…" : "STOP LINK", 10, amber)),
          ),
        )
        .when(!!peer, (el) =>
          el
            .child(
              control("comms-open-peer", "Open peer Space Details", () =>
                openDetails(peer.space, peer.id),
              )
                .px(5)
                .child(text("PEER ›", 10, cyan)),
            )
            .child(
              control("comms-all-links", "Return to cross-space links", (cx) =>
                selectPair(null, cx),
              )
                .px(5)
                .child(text("‹ LINKS", 10, cyan)),
            ),
        ),
    );
  if (peer) {
    if (monitor.stopError) panel.child(text(monitor.stopError, 10, amber));
    if (link && !link.open) panel.child(text("LINK STOPPED", 10, dim));
    const revision = exchange.map((r) => [r.source, r.sent, r.refused, r.at]);
    monitor.readExchange(pair, revision, cx);
    const data = monitor.exchange;
    if (!data) return panel.child(text("Reading exchange…", 10, dim));
    if (data.error)
      return panel.child(
        control("comms-retry", "Retry reading exchange", (cx) => {
          monitor.forgetExchange();
          cx.notify();
        }).child(text("History unavailable · Retry", 10, amber)),
      );
    const local = exchange[0].from.space === space.id ? exchange[0].from : exchange[0].to;
    const events = data.events.slice().reverse();
    if (!events.length)
      return panel.child(text("No messages in the recent history window.", 10, dim));
    const log = v_flex()
      .w_full()
      .min_h(0)
      .gap(4)
      .children(
        events.map((e) => {
          const outbound = e.source === local.id;
          const direction = outbound
          ? local.code + " → " + peer.code
          : peer.code + " → " + local.code;
          const time = new Date(e.at).toTimeString().slice(0, 8);
          const receipt =
            e.transport === "relay-handshake"
            ? "RELAY HANDSHAKE"
            : e.kind === "refused"
              ? "REFUSED · " + e.reason
              : "ACCEPTED" +
                (e.transport === "codex"
                ? " · CODEX THREAD"
                : e.turn != null
                  ? " · TURN " + e.turn
                  : "");
          const id = e.source + "-" + e.id;
          const body =
            e.body == null
            ? "Message text unavailable"
            : e.body + (e.truncated ? " … [excerpt]" : "");
          const expanded = monitor.expandedId === id;
          const preview = body.replace(/\s+/g, " ");
          const lengthy = preview.length > 190 || body.split("\n").length > 3;
          return v_flex()
            .w_full()
            .flex_none()
            .gap(2)
            .border_l(2)
            .border_color(outbound ? amber : cyan)
            .pl(6)
            .py(3)
            .child(
              text(
                time + "   " + direction + "   " + receipt,
                10,
                e.kind === "refused" ? amber : cyan,
              ),
            )
            .child(
              div()
                .w_full()
                .min_w(0)
                .whitespace_normal()
                .text_size(11)
                .text_color("#c1dcd3")
                .child(lengthy && !expanded ? preview.slice(0, 188).trimEnd() + "…" : body),
            )
            .when(lengthy, (el) =>
              el.child(
                control("read-" + id, expanded ? "Collapse message" : "Read full message", (cx) => {
                  monitor.expandedId = expanded ? null : id;
                  cx.notify();
                }).child(text(expanded ? "‹ COLLAPSE" : "READ MESSAGE ›", 9, cyan)),
              ),
            );
        }),
      );
    return panel
      .child(text("NEWEST FIRST   /   " + events.length + " OF " + data.count, 9, dim))
      .child(
        commScroll("exchange-" + pair.join("-"), Math.max(66, Math.min(220, height * 0.32)), log),
      );
  }
  if (!rows.length)
    return panel.child(
      text(monitor.unavailable ? "Local send history unavailable" : "No observed sends", 10, dim),
    );
  return panel.child(
    commScroll(
      "details-comms-routes",
      Math.min(138, rows.length * 40),
      v_flex()
        .gap(2)
        .children(
          rows.map((r) => {
            const outbound = r.from.space === space.id,
              peer = outbound ? r.to : r.from;
            const name = spaces.find((s) => s.id === peer.space)?.name ?? peer.id;
            const path = r.from.code + " → " + r.to.code;
            const state =
              r.link?.open === false
              ? "LINK STOPPED"
              : r.active
                ? r.to.status === "blocked"
                  ? "NEEDS INPUT"
                  : "RECEIVING TURN ACTIVE"
                : r.last === "linked"
                  ? "LINK ESTABLISHED"
                  : r.last === "refused"
                    ? "LAST SEND REFUSED"
                    : "LAST SEND ACCEPTED";
            return control(
              "comms-" + r.source + "-" + r.dest,
              "Read exchange with " + name + " · " + peer.id,
              (cx) => selectPair([r.source, r.dest].sort(), cx),
            )
              .w_full()
              .min_w(0)
              .flex_none()
              .py(4)
              .border_t(1)
              .border_color(edge)
              .hover((s) => s.bg("#18332f"))
              .child(
                h_flex()
                  .min_w(0)
                  .gap(7)
                  .items_center()
                  .child(
                    text(outbound ? "OUT" : "IN", 9, dim)
                      .w(25)
                      .flex_none(),
                  )
                  .child(text(path + "   " + name, 11, cyan).flex_1())
                  .child(text(commAge(r.at) + "  ›", 9, dim).flex_none()),
              )
              .child(
                text(
                  r.sent + " accepted · " + r.refused + " refused   /   " + state,
                  9,
                  r.active || r.last === "refused" ? amber : dim,
                ),
              );
          }),
        ),
    ),
  );
}

function launcherButtonText(label, symbol, ink, leading = false) {
  const caption = text(label, 11, ink);
  const icon = text(symbol, 11, ink).w(10).flex_none().text_center();
  return h_flex()
    .w_full()
    .items_center()
    .justify_between()
    .children(leading ? [icon, caption] : [caption, icon]);
}

function readout(fields) {
  return v_flex()
    .w_full()
    .gap(6)
    .children(
      fields.map(([name, value, ink]) =>
        h_flex()
          .w_full()
          .min_w(0)
          .gap(12)
          .items_center()
          .child(text(name, 10, dim).w(66).flex_none())
          .child(phosphor(String(value).toUpperCase(), 11, ink ?? amber).flex_1()),
      ),
    );
}

const agentRowHeight = 40;
const agentRowGap = 4;
const needsAttention = (status) => status === "blocked" || status === "error";

function activityPanel(members, selected, select, now, compact) {
  return v_flex()
    .w_full()
    .min_w(0)
    .gap(compact ? 3 : 5)
    .p(compact ? 6 : 8)
    .flex_none()
    .border(1)
    .border_color(edge)
    .bg("#081a1e")
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .child(phosphor("ACTIVITY", 11, amber))
        .child(text("LAST 15 MIN", 9, dim)),
    )
    .child(
      activityTimeline({
        members,
        selected,
        select: (id, cx, clicks) => select(id)(cx, clicks),
        now,
      }),
    );
}

function agentReadout(contact, title, selected, context, select, rowHeight) {
  const alert = needsAttention(contact.status);
  const color = alert ? "#ff9b6d" : selected ? amber : cyan;
  const provider = contact.agent.program?.name || contact.agent.app || "AGENT";
  return control(
    "details-link-" + contact.id,
    "Select " + formatContactCode(contact.code) + " " + title,
    select(contact.id),
  )
    .relative()
    .w_full()
    .min_w(0)
    .h(rowHeight)
    .flex_none()
    .flex()
    .items_center()
    .px(8)
    .border(1)
    .border_color(alert ? "#b56949" : selected ? "#b48655" : "#28453e")
    .bg(alert ? "#312119" : selected ? "#30281c" : "#0a1c20")
    .hover((s) => s.bg("#233833"))
    .when(alert, (el) =>
      el.child(
        div()
          .id("details-alert-" + contact.id)
          .absolute()
          .inset_0()
          .border(1)
          .border_color("#ff9b6d")
          .loop("opacity", {
            from: 0.2,
            to: 0.88,
            period: 2200,
          }),
      ),
    )
    .child(
      v_flex()
        .w_full()
        .min_w(0)
        .gap(1)
        .child(
          h_flex()
            .h(16)
            .items_center()
            .min_w(0)
            .gap(7)
            .child(
              text(formatContactCode(contact.code), 10, traceColor(contact))
                .font_semibold()
                .flex_none(),
            )
            .child(text(title.toUpperCase(), 11, color).font_semibold().flex_1())
            .child(text(agentStates[contact.status] ?? "UNKNOWN", 9, color).flex_none()),
        )
        .child(
          h_flex()
            .h(14)
            .items_center()
            .min_w(0)
            .gap(6)
            .child(text(provider.toUpperCase() + " / " + contact.id.toUpperCase(), 9, dim).flex_1())
            .when(context !== null, (row) =>
              row.child(text("CTX " + context + "%", 9, "#cbb8ed").flex_none()),
            ),
        ),
    );
}

export class SpaceDetails {
  constructor(spec, cx) {
    this.space = spec.space;
    this.agent = spec.agent ?? null;
    this.pair = spec.pair;
    this.launcher = spec.launcher;
    this.width = this.launcher ? launcherWidth : 900;
    this.height = 700;
    const space = spaces().find((space) => space.id === this.space);
    if (this.launcher) {
      if (space)
        this.launch = new AgentLaunch(space, spec.overlay, this.launcher.parentOverlay, cx);
      return;
    }

    this.focus = cx.focus_handle();
    this.focus.focus();
    this.terminalScroll = ScrollHandle.new();
    this.terrain = terrainContours(this.space);
    this.context = new OrbitContext();
    this.comms = new CrossSpaceComms();
    this.contextValues = new Map();
    this.nextContextRead = 0;
    this.agentListHeight = Infinity;
    this.plot = { width: 520, height: 470 };
    const preferred = agents().find((agent) => agent.address === this.agent)?.pane;
    warmLaunchOptions(space, cx, () => !this.context.closed, preferred);
  }

  close() {
    if (this.context) this.context.closed = this.comms.closed = true;
    this.clock?.cancel();
    this.launch?.close();
  }

  terminalPanel(shells, selected, space, byAddress, compact) {
    const zoom = (contact) => zoomOrbitTerminal(contact, props()?.overlay);
    const rows = shells.map((contact, i) => {
      const number = i + 1;
      const tab = space.tabs.find((t) => t.id === contact.tab);
      const directory = byAddress.get(contact.terminal)?.foreground?.cwd || contact.cwd;
      const location = [
        tab?.name || "Tab " + (space.tabs.indexOf(tab) + 1),
        contact.terminal,
        directory,
      ]
        .filter(Boolean)
        .join(" · ");
      const active = contact === selected;
      return control(
        "details-terminal-" + contact.pane,
        "Terminal " + number + " · " + contact.name + " · " + location,
        (cx, clicks) => {
          if (clicks === 2 && zoom(contact)) return;
          this.numberDeadline = 0;
          this.selectTerminal(contact, cx);
        },
      )
        .h(35)
        .w_full()
        .flex_none()
        .px(6)
        .border_l(2)
        .border_color(active ? amber : edge)
        .bg(active ? "#30291f" : "#0c201f")
        .hover((s) => s.bg("#233833"))
        .child(
          h_flex()
            .size_full()
            .items_center()
            .gap(7)
            .child(
              text(String(number), 12, active ? amber : cyan)
                .font_semibold()
                .flex_none(),
            )
            .child(
              v_flex()
                .min_w(0)
                .flex_1()
                .child(text(contact.name, 11, active ? amber : cyan))
                .child(text(location, 9, dim)),
            ),
        );
    });
    return v_flex()
      .id("details-terminals")
      .flex_none()
      .gap(3)
      .child(
        h_flex()
          .justify_between()
          .items_center()
          .child(text("TERMINALS  /  " + shells.length, 10, dim))
          .when(!!selected, (el) =>
            el.child(
              control("details-zoom-terminal", "Zoom into selected terminal", () =>
                zoom(selected),
              ).child(text("ZOOM " + (shells.indexOf(selected) + 1) + "  ↵", 10, amber)),
            ),
          )
          .when(!selected, (el) => el.child(text("TYPE # TO SELECT", 9, dim))),
      )
      .child(
        v_flex()
          .id("details-terminal-list")
          .h(Math.min(compact ? 2 : 3, rows.length) * 38)
          .gap(3)
          .overflow_y_scrollbar()
          .track_scroll(this.terminalScroll)
          .children(rows),
      );
  }

  selectTerminal(contact, cx) {
    this.selectedTerminal = contact.terminal;
    this.agent = null;
    this.pair = null;
    this.comms.forgetExchange();
    this.focus.focus();
    cx.notify();
  }

  readContexts(agent, members, terminals, now, cx) {
    if (checking() || !appWindow()?.visible) return;
    const reading = agent ?? members[0];
    const target = contextTarget(reading, terminals.get(reading?.id));
    this.context.select(target, cx);
    if (!target) return;

    const value = gauge(this.context.sample);
    if (value !== null) this.contextValues.set(this.context.key, value);
    for (const key of this.contextValues.keys()) {
      if (
        !members.some(
          (member) => JSON.stringify(contextTarget(member, terminals.get(member.id))) === key,
        )
      )
        this.contextValues.delete(key);
    }
    if (now >= this.nextContextRead) {
      this.nextContextRead = now + 6000;
      this.context.refresh(cx);
    }
  }

  updateClock(space, cx) {
    const visible = space && appWindow()?.visible;
    if (!visible) {
      this.clock?.cancel();
      this.clock = null;
    } else if (!this.clock) {
      // The host can tween marker positions. Projected contour geometry needs
      // new samples as it passes the horizon, only while this dialog is visible.
      this.clock = cx.timer.after(sampleInterval, (cx) => {
        this.clock = null;
        if (appWindow()?.visible) cx.notify();
      });
    }
  }

  chart(space, members, select) {
    const { width, height } = this.plot;
    const key = JSON.stringify([space.id, width, height, members.map((agent) => agent.id)]);
    if (key !== this.chartKey) {
      this.geometry = chartGeometry(width, height, space.id, members);
      this.chartKey = key;
    }
    const {
      radius,
      cx: x,
      cy: y,
      rim,
      rimGlow,
      latitudes,
      rulers,
      scanlines,
      moons,
    } = this.geometry;
    const now = Date.now();
    const project = globeProjection(x, y, radius, ((now % globePeriod) / globePeriod) * turn);
    const terrain = this.terrain.intermediate.flatMap((line) => frontLines(line, project));
    const indexLines = this.terrain.index.flatMap((line) => frontLines(line, project));
    const meridians = longitudeBands.flatMap((band) => frontLines(band, project));
    return div()
      .id("space-details-plot")
      .relative()
      .flex_1()
      .min_w(0)
      .min_h(0)
      .overflow_hidden()
      .bg("#061a1d")
      .border(1)
      .border_color(edge)
      .on_size_change((size, cx) => {
        const zoom = settings().zoom || 1;
        const width = Math.round(size.width / zoom),
          height = Math.round(size.height / zoom);
        if (width < 1 || height < 1 || (width === this.plot.width && height === this.plot.height))
          return;
        this.plot = { width, height };
        cx.notify();
      })
      .child(
        text(formatContactCode(space.code) + " / ORBITAL VIEW", 10, cyan)
          .absolute()
          .left(14)
          .top(12),
      )
      .child(paint(scanlines, "#20303b50"))
      .children(
        moons.map((item) => paint(item.path, item.id === this.agent ? "#ffbb70b8" : "#c4814c7b")),
      )
      .child(paint(rimGlow, "#52f4dc38"))
      .child(paint(latitudes, "#90d7cf79"))
      .child(paint(linePaths(meridians, 0.65), "#90d7cf79"))
      .child(paint(linePaths(terrain, 0.8), "#9cd688a1"))
      .child(paint(linePaths(indexLines, 2.8), "#a7f46835"))
      .child(paint(linePaths(indexLines, 1.05), "#c7f1a9dc"))
      .child(paint(rim, "#a7ebe3d9"))
      .child(paint(rulers, "#82b5a99c"))
      .child(
        control("details-space", "Select " + space.name, select(null))
          .absolute()
          .left(x - radius * 0.55)
          .top(y - radius * 0.55)
          .size(radius * 1.1),
      )
      .children(
        moons.map((item, i) => {
          const contact = members[i];
          const active = this.agent === contact.id;
          const alert = needsAttention(contact.status);
          const ink = alert ? "#ff9b6d" : active ? amber : "#9cc5bf";
          const phase = moonAngle(item.track, now);
          const [mx, my] = item.locate(phase);
          const behind = Math.sin(phase) < 0 && Math.hypot(mx - x, my - y) < radius;
          const labelOnLeft = mx > width - 46;
          return control(
            "details-moon-" + contact.id,
            "Select " + formatContactCode(contact.code) + " " + contact.name,
            select(contact.id),
          )
            .absolute()
            .left(mx - 14)
            .top(my - 14)
            .size(28)
            .opacity(behind ? 0.42 : 1)
            .transition("left", moonMotion)
            .transition("top", moonMotion)
            .transition("opacity", moonMotion)
            .child(
              div()
                .id("details-moon-frame-" + contact.id)
                .absolute()
                .left(7)
                .top(7)
                .size(14)
                .rounded(3)
                .border(active ? 1.5 : 1)
                .border_color(ink)
                .bg(alert ? "#bd532f60" : active ? "#ffb4504a" : "#101e1de4")
                .when(alert, (el) =>
                  el.loop("opacity", {
                    from: 0.44,
                    to: 1,
                    period: 2200,
                  }),
                ),
            )
            .child(div().absolute().left(12).top(12).size(4).rounded_full().bg(ink))
            .child(
              phosphor(formatContactCode(contact.code), 10, ink)
                .absolute()
                .w(33)
                .left(labelOnLeft ? -26 : 24)
                .top(6),
            );
        }),
      );
  }

  render(cx) {
    const all = spaces();
    const core = terminals();
    const faults = terminalFaults(core);
    const now = Date.now();
    const liveAgents = agents();
    if (!checking()) observeActivity(liveAgents, faults, now, core);
    const spaceInfo = all.find((space) => space.id === this.space);
    const allContacts = contacts(all, agentOrder(liveAgents), panes(), faults);
    const group = allContacts.filter((contact) => contact.space === this.space);
    const space = group.find((contact) => contact.kind === "space");
    if (!this.launcher) this.updateClock(space, cx);
    const members = group.filter((contact) => contact.kind === "agent");
    const agent = members.find((contact) => contact.id === this.agent);
    if (!agent) this.agent = null;
    const byAddress = new Map(core.map((terminal) => [terminal.address, terminal]));
    const threadName = (contact) =>
      contact.agent.pane_name || agentThreadTitle(contact, byAddress.get(contact.id), spaceInfo);
    const title = space?.name.toUpperCase() ?? "SPACE UNAVAILABLE";
    const closeName = this.launcher ? "Close Agent Launch" : "Close Space Details";
    const close = control("details-close", closeName, () => closeOverlay(props()?.overlay))
      .px(10)
      .py(4)
      .flex_none()
      .border(1)
      .border_color("#aa784c")
      .when(Boolean(this.launcher), (el) => el.w(launcherButtonWidth))
      .hover((s) => s.bg("#433020"))
      .child(
        this.launcher ? launcherButtonText("CLOSE", "×", amber) : text("CLOSE   ×", 11, amber),
      );
    const toggleLaunch = () => {
      const overlay = props().overlay;
      if (this.launcher) {
        closeOverlay(overlay);
        return;
      }

      openDetails(this.space, this.agent, {
        parentOverlay: overlay,
      });
    };
    const launch = control(
      "details-launch",
      this.launcher ? "Back to space details" : "Start agent",
      toggleLaunch,
    )
      .px(10)
      .py(4)
      .flex_none()
      .border(1)
      .border_color(edge)
      .when(Boolean(this.launcher), (el) => el.w(launcherButtonWidth))
      .tab_stop(true)
      .focus((s) => s.border_color(amber))
      .on_key_down((event, cx) => {
        if (event.key !== "enter" && event.key !== "space") return;
        cx.stop_propagation();
        toggleLaunch();
      })
      .hover((s) => s.bg("#243833"))
      .child(
        this.launcher
        ? launcherButtonText("BACK", "‹", cyan, true)
        : text("+  START AGENT", 11, cyan),
      );
    const compact = this.launcher || this.height < 640;
    const frame = v_flex()
      .id("space-details")
      .w_full()
      .min_w(0)
      .min_h(0)
      .when(Boolean(this.launcher), (el) => el.max_w(launcherWidth))
      .when(!this.launcher, (el) => el.h_full())
      .p(compact ? 12 : 14)
      .gap(compact ? 7 : 10)
      .border(1)
      .border_color("#52887b")
      .bg(glass)
      .on_size_change((size, cx) => {
        const zoom = settings().zoom || 1;
        const width = Math.round(size.width / zoom),
          height = Math.round(size.height / zoom);
        if (width === this.width && height === this.height) return;
        this.width = width;
        this.height = height;
        cx.notify();
      })
      .child(
        h_flex()
          .w_full()
          .items_center()
          .gap(14)
          .border_b(1)
          .border_color("#ab7849")
          .pb(8)
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .gap(3)
              .child(
                phosphor(
                  (this.launcher ? "AGENT LAUNCH" : "SPACE DETAILS") +
                    (space ? " / " + formatContactCode(space.code) : ""),
                  11,
                  amber,
                ),
              )
              .child(phosphor(title, 21, "#c8f3df")),
          )
          .when(Boolean(space), (row) => row.child(launch))
          .child(close),
      );
    if (!space || (this.launcher && !this.launch)) {
      return frame.child(text("This space was closed or disconnected.", 12, dim));
    }

    if (this.launcher) {
      const zoom = settings().zoom || 1;
      // Herdr caps fit-to-content dialogs at 85% of the window. Leave room for the header.
      const bodyLimit = Math.max(100, Math.floor((window.viewport_size().height * 0.85) / zoom) - 90);
      const form = this.launch.render(
        spaceInfo,
        agent?.agent.pane,
        this.width < launcherStackAt,
        bodyLimit,
      );
      return h_flex()
        .w_full()
        .justify_center()
        .on_mouse_down("left", ({ bounds, local_position }) => {
          if (!bounds || !local_position) return;
          if (Math.abs(local_position.x - bounds.width / 2) > (launcherWidth * zoom) / 2)
            closeOverlay(props()?.overlay);
        })
        .child(frame.child(form));
    }

    const shells = group.filter((c) => c.kind === "pane" && c.terminal);
    const selected = shells.find((c) => c.terminal === this.selectedTerminal);
    if (!selected) this.selectedTerminal = null;
    frame.track_focus(this.focus).on_key_down((event, cx) => {
      const key = event.keystroke ?? event.key;
      if (event.is_held) return;
      const target = shells.find((c) => c.terminal === this.selectedTerminal);
      if (key === "enter" && target) {
        cx.stop_propagation();
        zoomOrbitTerminal(target, props()?.overlay);
      } else if (/^\d$/.test(key) && shells.length) {
        const now = Date.now();
        const next = now < this.numberDeadline ? Number(this.numberPrefix + key) : Number(key);
        const number = next <= shells.length ? next : Number(key);
        if (!number || number > shells.length) return;
        cx.stop_propagation();
        this.numberPrefix = String(number);
        this.numberDeadline = now + 900;
        this.terminalScroll.scroll_to_item(number - 1);
        this.selectTerminal(shells[number - 1], cx);
      }
    });
    const stacked = this.width < 650;
    this.readContexts(agent, members, byAddress, now, cx);
    const tally = {
      working: 0,
      input: 0,
      idle: 0,
      done: 0,
    };
    for (const contact of members) {
      if (needsAttention(contact.status)) tally.input++;
      else if (Object.hasOwn(tally, contact.status)) tally[contact.status]++;
    }
    const summary = v_flex()
      .w_full()
      .flex_none()
      .gap(5)
      .p(8)
      .border(1)
      .border_color(edge)
      .bg("#0d211f")
      .child(
        h_flex()
          .w_full()
          .justify_between()
          .items_center()
          .gap(6)
          .child(phosphor("SPACE TELEMETRY", 11, amber))
          .child(
            text(
              spaceInfo.tabs.length + (spaceInfo.tabs.length === 1 ? " TAB" : " TABS"),
              9,
              dim,
            ).flex_none(),
          ),
      )
      .child(
        readout([
          ["BRANCH", spaceInfo.branch ?? "—"],
          ["MACHINE", spaceInfo.machine ?? "THIS COMPUTER"],
        ]),
      )
      .child(
        h_flex()
          .w_full()
          .gap(9)
          .flex_wrap()
          .border_t(1)
          .border_color(edge)
          .pt(5)
          .child(text(tally.working + " WORK", 9, cyan))
          .child(text(tally.input + " INPUT", 9, tally.input ? "#ff9b6d" : dim))
          .child(text(tally.idle + " IDLE", 9, dim))
          .when(tally.done > 0, (row) => row.child(text(tally.done + " DONE", 9, "#aece93"))),
      );
    const select = (id) => (cx, clicks) => {
      if (id && clicks === 2 && focusOrbitAgent(id, props()?.overlay)) return;

      this.agent = id;
      this.selectedTerminal = null;
      this.numberDeadline = 0;
      this.pair = null;
      this.comms.forgetExchange();
      cx.notify();
    };
    const rowHeight = compact ? 37 : agentRowHeight;
    const rowsHeight = members.length * rowHeight + Math.max(0, members.length - 1) * agentRowGap;
    const agentList = v_flex()
      .id("details-agent-list")
      .min_w(0)
      .min_h(0)
      .gap(agentRowGap)
      .when(stacked, (el) => el.flex_none())
      .when(!stacked, (el) =>
        el.flex_1().on_size_change((size, cx) => {
          const height = Math.floor(size.height / (settings().zoom || 1));
          if (height === this.agentListHeight) return;
          this.agentListHeight = height;
          cx.notify();
        }),
      )
      .when(!stacked && rowsHeight > this.agentListHeight, (el) => el.overflow_y_scrollbar())
      .when(!members.length, (el) => el.child(text("NO AGENTS IN THIS SPACE", 10, cyan)))
      .children(
        members.map((contact) => {
          const target = contextTarget(contact, byAddress.get(contact.id));
          const percent = this.contextValues.get(JSON.stringify(target)) ?? null;
          return h_flex()
            .w_full()
            .min_w(0)
            .items_center()
            .gap(4)
            .flex_none()
            .child(
              agentReadout(
                contact,
                threadName(contact),
                agent?.id === contact.id,
                percent,
                select,
                rowHeight,
              ).flex_1(),
            )
            .child(agentDetailsButton(contact.id));
        }),
      );
    const info = v_flex()
      .id("details-instruments")
      .min_w(0)
      .min_h(0)
      .gap(compact ? 7 : 9)
      .when(stacked, (el) => el.flex_1().w_full().overflow_y_scrollbar())
      .when(!stacked, (el) => el.w(Math.min(315, Math.round(this.width * 0.33))).flex_none())
      .child(summary)
      .child(text("AGENT LINKS  /  " + members.length, 10, dim).flex_none())
      .child(agentList)
      .when(shells.length > 0, (el) =>
        el.child(this.terminalPanel(shells, selected, spaceInfo, byAddress, compact)),
      )
      .child(activityPanel(members, this.agent, select, now, compact));
    this.comms.refresh(liveAgents, core, cx);
    const routes = commRoutes(this.comms.rows, allContacts, core);
    const chart = v_flex()
      .min_w(0)
      .min_h(0)
      .flex_1()
      .gap(6)
      .child(this.chart(space, members, select))
      .child(
        commPanel(
          routes,
          space,
          agent,
          all,
          this.comms,
          (pair, cx) => {
            this.pair = pair;
            this.comms.forgetExchange();
            cx.notify();
          },
          this.pair,
          this.height,
          cx,
        ),
      );
    const content = stacked ? v_flex().child(chart).child(info) : h_flex().child(info).child(chart);
    return frame.child(content.w_full().flex_1().min_h(0).gap(14).items_stretch());
  }
}
