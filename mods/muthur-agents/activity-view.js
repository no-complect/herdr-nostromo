import { div, PathBuilder, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, checking, openOverlay, theme, window as appWindow } from "herdr";
import { AgentList, groupedBySpace, workingIndicator } from "./activity-agents.js";
import { activitySegments, activityWindow, agentStates } from "./details-activity.js";
import { formatContactCode } from "./contact-labels.js";
import { agentDetailsButton } from "./agent-details.js";

const traceColors = ["#ffcc82", "#86d9e0", "#c7b4f0", "#a4d992", "#faab9c", "#a3b6ef"];
const traceHeight = 21;
const labelWidth = 37;
const level = { blocked: 4, error: 4, working: 9, done: 14, idle: 18 };
const dim = "#89b5ab";
const amber = "#ffcc82";
const stateInk = { working: "#a4d992", done: "#bfdfab", blocked: "#ff9b6d", error: "#ff786b" };
const text = (value, size, ink) => div().min_w(0).truncate().text_size(size).text_color(ink).child(value);

export const traceColor = contact => traceColors[(Number(contact.code.slice(1)) - 1) % traceColors.length];

function paint(lines, weight, ink) {
  const pen = PathBuilder.stroke(weight);
  for (const line of lines) pen.add_polygon(line, false);
  return window.paint_path(pen.build(), ink).absolute().inset_0().size_full();
}

function trace(contact, now, ink, selected) {
  const x = at => (1 + 98 * (at - (now - activityWindow)) / activityWindow).toFixed(3) + "%";
  const rails = [1, 33.667, 66.333, 99].map(p => [[p + "%", 0], [p + "%", traceHeight]]);
  const baseline = [["1%", traceHeight - 1], ["99%", traceHeight - 1]];
  const lane = div().relative().flex_1().min_w(0).h(traceHeight).overflow_hidden()
    .child(paint([...rails, baseline], .65, "#395c606f"));
  const segments = activitySegments(contact.id, now);
  const lines = [];
  let previous;
  for (const { from, to, state } of segments) {
    const y = level[state];
    if (previous?.to === from && previous.y !== y) lines.push([[x(from), previous.y], [x(from), y]]);
    if (to > from) lines.push([[x(from), y], [x(to), y]]);
    previous = { to, y };
  }
  if (lines.length) lane.child(paint(lines, 3.1, ink + (selected ? "40" : "26")))
    .child(paint(lines, selected ? 1.3 : .95, ink));

  const current = segments.at(-1);
  if (current?.to === now) lane.child(div().id("activity-now-" + contact.id)
    .absolute().right("1%").top(level[current.state] - 1.5).size(3).bg(ink)
    .when(current.state === "working", mark => mark.loop("opacity", { from: .3, to: 1, period: 1100 })));
  return lane;
}

export function activityTimeline({ members, selected, select, now, identify }) {
  const graph = v_flex().w_full().min_w(0).min_h(0).gap(3);
  if (!members.length) return graph.child(text("NO ACTIVE AGENTS", 10, dim));

  const lanes = v_flex().id("activity-lanes").gap(identify ? 6 : 0)
    .when(!!identify, el => el.flex_1().min_h(0).overflow_y_scrollbar())
    .when(!identify, el => el.h(Math.min(4, members.length) * traceHeight).flex_none()
      .when(members.length > 4, list => list.overflow_y_scrollbar()));

  for (const contact of members) {
    const active = contact.id === selected;
    const ink = traceColor(contact);
    const name = identify?.(contact);
    const designation = formatContactCode(contact.code);
    const state = agentStates[contact.status] ?? "UNKNOWN";
    const description = [designation, name, state].filter(Boolean).join(" · ");
    const row = div().id("activity-" + contact.id).role("button")
      .accessibility_label(description).tooltip(description)
      .cursor_pointer().w_full().flex_none().bg(active ? "#1b2a27" : "#0a191d")
      .hover(s => s.bg("#243833")).tab_stop(true).focus(s => s.bg("#243833"))
      .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
      .on_click((event, cx) => {
        cx.stop_propagation();
        select(contact.id, cx, event.click_count);
      })
      .on_key_down((event, cx) => {
        if (event.key !== "enter" && event.key !== "space") return;
        cx.stop_propagation();
        select(contact.id, cx, 1);
      });
    const tag = text(designation, 10, ink).font_semibold().w(labelWidth).px(3).flex_none();
    const lane = trace(contact, now, ink, active);
    if (identify) {
      row.flex().flex_col().gap(3).px(5).py(4).border(1).border_color(active ? "#598976" : "#28453e")
        .child(h_flex().min_w(0).items_center().gap(5).child(tag)
          .child(text(name, 11, "#b9ead1").flex_1())
          .when(contact.status === "working", el => el.child(workingIndicator(12)))
          .child(text(state, 9, stateInk[contact.status] ?? dim).flex_none())
          .child(agentDetailsButton(contact.id)))
        .child(lane.w_full().flex_none());
    } else {
      row.flex().items_center().h(traceHeight).child(tag).child(lane);
    }
    lanes.child(row);
  }
  const axis = h_flex().w_full().pl(identify ? 6 : labelWidth).pr(identify ? 6 : 0).justify_between().flex_none()
    .children(["−15M", "−10M", "−5M", "NOW"].map(label => text(label, 8, dim)));
  const legend = text("IDLE ↑ DONE ↑ WORK ↑ INPUT", 9, dim).flex_none();
  if (identify) return graph.flex_1().child(legend).child(axis).child(lanes);
  return graph.child(lanes).child(axis).child(legend);
}

export function activityPaneTimeline(space, options) {
  return v_flex().flex_1().min_h(0).gap(6)
    .child(h_flex().items_center().justify_between().gap(6).flex_none()
      .child(text(space?.name ?? "", 11, "#b9ead1").flex_1())
      .child(text("LAST 15 MIN", 9, dim).flex_none()))
    .child(activityTimeline(options));
}

function control(id, name, action) {
  return h_flex().id(id).role("button").accessibility_label(name).tooltip(name).cursor_pointer()
    .items_center().justify_center().flex_none().tab_stop(true).focus(s => s.bg("#243833"))
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click((_event, cx) => action(cx))
    .on_key_down((event, cx) => {
      if (event.key !== "enter" && event.key !== "space") return;
      cx.stop_propagation();
      action(cx);
    });
}

export class ActivityInspector {
  constructor(cx) {
    this.mode = localStorage.getItem("activity.view") === "Timeline" ? "Timeline" : "Agents";
    this.agents = new AgentList(cx, !checking());
    if (!checking()) cx.timer.every(1000, cx => {
      if (this.mode === "Timeline" && appWindow()?.visible) cx.notify();
    });
  }

  selector(t, mode) {
    const active = this.mode === mode;
    return control("activity-mode-" + mode.toLowerCase(), mode, cx => {
      if (this.mode === mode) return;
      this.mode = mode;
      localStorage.setItem("activity.view", mode);
      cx.notify();
    }).h(21).px(6).rounded(2).bg(active ? t.selected : "#101c1e")
      .text_color(active ? t.foreground : t.dim).text_size(10).hover(s => s.bg(t.hover)).child(mode.toUpperCase());
  }

  roster(t) {
    const list = agents();
    const grouped = groupedBySpace();
    const needs = grouped ? list.filter(agent => agent.status === "blocked").length : 0;
    const sort = control("activity-agent-sort", `Sort agents: ${grouped ? "Grouped by space" : "Priority"}`, () =>
      openOverlay({ mod: "agents", kind: "popup", width: 200, height: 140, props: { sortMenu: true } }))
      .size(23).rounded(2).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .child(svg(`mods/workspace-chrome/${grouped ? "layers" : "clock"}.svg`).size(14));
    return v_flex().flex_1().min_h(0).text_size(12)
      .child(h_flex().h(27).min_w(0).px(4).gap(6).items_center().flex_none()
        .child(text(`${list.length} ${list.length === 1 ? "AGENT" : "AGENTS"}`, 10, dim))
        .when(needs > 0, row => row.child(text(`${needs} ${needs === 1 ? "NEEDS" : "NEED"} YOU`, 10, t.blocked)))
        .child(div().flex_1()).child(sort))
      .when(!list.length, el => el.child(text("Agents appear here when they report status.", 11, dim).px(4)))
      .child(v_flex().id("activity-agents").flex_1().min_h(0).overflow_y_scrollbar().mode("hover")
        .children(this.agents.rows(t)));
  }

  render(headerHeight, timeline) {
    const t = theme();
    const content = this.mode === "Agents" ? this.roster(t) : timeline();
    return v_flex().id("activity-inspector").size_full().min_h(0).overflow_hidden()
      .border_t(1).border_r(1).border_b(1).border_color("#435954")
      .child(h_flex().h(headerHeight).flex_none().px(14).gap(5).items_center()
        .bg("#101c1e").border_b(1).border_color("#435954")
        .child(text("ACTIVITY", 11, amber).font_semibold().flex_1())
        .child(this.selector(t, "Agents")).child(this.selector(t, "Timeline")))
      .child(v_flex().flex_1().min_h(0).px(10).py(8).child(content));
  }
}
