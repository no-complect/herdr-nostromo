import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  agents, checking, closeOverlay, openOverlay, panes, props, setShared, shared, spaces, terminals,
  window as appWindow
} from "herdr";
import { AgentWorkspace } from "./agent-workspace.js";
import { agentThreadTitle } from "./contact-labels.js";
import { agentStates } from "./details-activity.js";
import { agentOrder } from "./field-model.js";
import { contextLabel, contextTarget, OrbitContext } from "./orbit-context.js";
import { programIcon, providerName } from "./provider-icon.js";

const historyKey = "muthur.agent.locations";
const maxAgents = 128;
const maxEntries = 8;
const amber = "#ffcc82";
const ink = "#c8f3df";
const dim = "#89b5ab";
const edge = "#416961";
const text = (value, size, color) => div().min_w(0).truncate().text_size(size).text_color(color).child(value);

function history() {
  const entries = shared(historyKey);
  return new Map(Array.isArray(entries) ? entries : []);
}

function locationKey(agent, terminal) {
  const session = terminal?.labels?.["agent.session"];
  const machine = agent.address.includes("/") ? agent.address.split("/")[0] : null;
  if (typeof session === "string" && session) {
    return ["Session history", machine, providerName(agent.program, agent.app) ?? agent.app, session];
  }
  const lifetime = terminal?.created_ms ?? agent.pane;
  return lifetime ? ["Pane history", agent.address, lifetime] : [];
}

export function observeAgentLocations(roster, core, allSpaces, now = Date.now()) {
  const byAddress = new Map(core.map(terminal => [terminal.address, terminal]));
  const bySpace = new Map(allSpaces.map(space => [space.id, space]));
  const current = new Map();
  for (const agent of roster) {
    const [scope, ...identity] = locationKey(agent, byAddress.get(agent.address));
    const space = bySpace.get(agent.space);
    if (!scope || !space) continue;
    const tab = space.tabs.find(tab => tab.id === agent.tab);
    const value = {
      name: agent.pane_name || (tab?.named ? tab.name : null),
      space: space.id,
      spaceName: space.name,
      address: agent.address,
    };
    const id = JSON.stringify([scope, ...identity]);
    // A session can have multiple open panes. Wait until it has a single location.
    current.set(id, current.has(id) ? null : value);
  }
  const saved = history();
  let changed = false;
  for (const [id, value] of current) {
    if (!value) continue;
    const entries = saved.get(id) ?? [];
    const previous = entries.at(-1);
    if (previous && Object.keys(value).every(key => value[key] === previous[key])) continue;
    saved.delete(id);
    saved.set(id, [...entries.slice(1 - maxEntries), { ...value, at: now }]);
    changed = true;
  }
  if (!changed) return;
  while (saved.size > maxAgents) saved.delete(saved.keys().next().value);
  setShared(historyKey, [...saved]);
}

export function agentLocationHistory(agent, terminal) {
  const identity = locationKey(agent, terminal);
  return { label: identity[0], entries: history().get(JSON.stringify(identity)) ?? [] };
}

function control(id, label, activate) {
  return div().id(id).role("button").accessibility_label(label).tooltip(label)
    .flex_none().cursor_pointer().tab_stop(true).focus(s => s.bg("#243833"))
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click((_event, cx) => {
      cx.stop_propagation();
      activate();
    })
    .on_key_down((event, cx) => {
      if (event.key !== "enter" && event.key !== "space") return;
      cx.stop_propagation();
      activate();
    });
}

export function agentDetailsButton(address) {
  return control(`agent-info-${address}`, "Inspect agent metadata and history", () =>
    openOverlay({ mod: "muthur-agents", kind: "dialog", frame: "none", width: 446, height: .6,
      props: { station: "agent-info", address } }))
    .px(4).py(2).border(1).border_color(edge).hover(s => s.bg("#243833"))
    .child(text("INFO", 9, dim));
}

function field(label, value) {
  return h_flex().min_w(0).gap(8).items_center()
    .child(text(label, 9, dim).w(76).flex_none())
    .child(text(value, 11, ink).tooltip(value).flex_1());
}

function historyRows(entries) {
  return entries.map((entry, index) => {
    const previous = entries[index - 1];
    const place = entry.spaceName || entry.address;
    const name = entry.name || "Unnamed";
    const facts = previous ? [
      previous.name !== entry.name && `${previous.name || "Unnamed"} → ${name}`,
      previous.space !== entry.space && `Moved to ${place}`,
      previous.space === entry.space && previous.spaceName !== entry.spaceName && `${previous.spaceName} → ${place}`,
      previous.address !== entry.address && `Opened in ${entry.address}`,
    ].filter(Boolean) : [`${name} · ${place}`];
    return h_flex().min_w(0).gap(8).items_start()
      .child(text(new Date(entry.at).toLocaleString(), 9, dim).flex_none())
      .child(v_flex().min_w(0).flex_1().gap(2)
        .children(facts.map(fact => text(fact, 10, ink).tooltip(fact))));
  }).reverse();
}

export class AgentDetails {
  constructor(address, cx) {
    this.address = address;
    this.context = new OrbitContext();
    this.workspace = new AgentWorkspace(cx);
    if (!checking()) cx.timer.every(6000, cx => {
      if (appWindow()?.visible) this.context.refresh(cx);
    });
  }

  close() {
    this.context.closed = true;
    this.workspace.close();
  }

  render(cx) {
    const address = this.address;
    const terminal = terminals().find(term => term.address === address);
    const roster = agentOrder(agents());
    const index = roster.findIndex(agent => agent.address === address);
    const agent = roster[index];
    const frame = v_flex().id("agent-details").size_full().min_h(0).p(14).gap(10)
      .bg("#061418").border(1).border_color(edge)
      .child(h_flex().gap(8).items_center().justify_between().flex_none()
        .child(text("AGENT DETAILS", 11, amber))
        .child(control("agent-info-close", "Close agent details", () => closeOverlay(props()?.overlay))
          .px(6).py(3).border(1).border_color(edge).child(text("CLOSE  ×", 10, amber))));
    if (!agent && terminal?.state !== "live") return frame.child(text("Agent is unavailable.", 11, dim));

    const space = spaces().find(space => space.id === agent?.space);
    const pane = panes().find(pane => pane.terminal === address);
    const tab = space?.tabs.find(tab => tab.id === agent?.tab);
    const folder = terminal?.foreground?.cwd || pane?.cwd || terminal?.cwd;
    const subject = agent ?? { address, app: terminal.report?.app, program: terminal.program, status: terminal.status };
    const workspace = this.workspace.directory(pane, terminal, cx, subject.app);
    const contact = { id: address, agent: subject, tab: agent?.tab, cwd: folder, code: address };
    const task = agent ? agentThreadTitle(contact, terminal, space) : terminal.report?.title;
    const name = agent?.pane_name || (tab?.named ? tab.name : null) || terminal?.name || task || subject.program?.name || address;
    const titleIcon = programIcon(subject.program, subject.app, 19, ink);
    const designation = agent && pane ? `A${index + 1}` : null;
    const place = agent ? agentLocationHistory(agent, terminal) : {};
    const status = terminal?.status === "error" ? "error" : subject.status;
    const machine = space?.machine ?? (address.includes("/") ? address.split("/")[0] : "This computer");
    if (!checking() && appWindow()?.visible) this.context.select(contextTarget(contact, terminal), cx);
    const model = terminal?.report?.model || this.context.sample?.model;
    const fields = [
      ["Task", task !== name ? task : null], ["Status", agentStates[status]],
      ["Terminal", designation ? `${designation} · ${address}` : address],
      ["Provider", providerName(subject.program, subject.app) ?? subject.program?.name ?? subject.app],
      ["Model", typeof model === "string" ? model : null], ["Space", space?.name], ["Tab", tab?.name], ["Machine", machine],
      ["Branch", !workspace || workspace === folder || workspace === pane?.cwd ? pane?.branch : null],
      ["Directory", workspace || folder], ["Parent", terminal?.parent],
      ["Context", this.context.sample?.state === "ready" ? contextLabel(this.context.sample) : null],
    ];
    return frame.child(h_flex().items_center().gap(8).flex_none()
      .when(!!titleIcon, row => row.child(titleIcon))
      .child(text(name, 17, ink).tooltip(name)))
      .child(v_flex().id("agent-details-scroll").flex_1().min_h(0).gap(10).overflow_y_scrollbar()
        .child(v_flex().gap(6).flex_none().children(fields.filter(([, value]) => value).map(([label, value]) => field(label, value))))
        .when(!!place.label, el => el.child(v_flex().gap(6).flex_none().pt(8).border_t(1).border_color(edge)
          .child(text(place.label.toUpperCase(), 10, amber))
          .when(!place.entries.length, history => history.child(text("Waiting for an observation.", 10, dim)))
          .children(historyRows(place.entries)))));
  }
}
