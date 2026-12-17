import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  focused,
  home,
  layout,
  panes,
  props,
  run,
  shared,
  terminals,
  theme,
  updates,
  window as appWindow,
} from "herdr";
import { Standby } from "./standby.js";
import Files from "./files.js";
import Changes from "./changes.js";
import { AgentWorkspace } from "./agent-workspace.js";
import { bezel, faceRim } from "./screen-chrome.js";

function screens() {
  const root = layout();
  return root?.children?.find((node) => node.id === "screens") ?? root;
}

const sidebar = () => screens()?.children?.find((child) => child.id === "sidebar");

const stop = (_event, cx) => cx.stop_propagation();
const sage = "#b2c6b1";
const lockLight = "#c9ffe4";

function orbitLock(space, pane) {
  const signal = shared("muthur.orbit.handoff");
  if (signal?.space !== space || (signal?.pane && signal.pane !== pane)) return null;
  return signal ?? null;
}

function lockBloom(id, lock) {
  const pulse = lock?.pulse && Date.now() - lock.at < 900;
  return div()
    .id(id)
    .absolute()
    .inset_0()
    .bg(lockLight)
    .opacity(pulse ? 0.92 : 0)
    .transition("opacity", { duration: pulse ? 60 : 620, easing: "ease-out" });
}

function label(value, size, color) {
  // One whole-pixel phosphor shadow leaves the pixel face readable.
  return div()
    .relative()
    .min_w(0)
    .overflow_hidden()
    .text_size(size)
    .text_color(color)
    .child(div().absolute().left(1).right(-1).top(1).truncate().opacity(0.32).child(value))
    .child(div().truncate().child(value));
}

function sign(name, size) {
  return image("mods/muthur-console/pixels/glyphs/" + name + ".png")
    .size(size)
    .flex_none();
}

function mast(t) {
  const macButtons = appWindow()?.platform === "macos" && !appWindow()?.fullscreen;
  const width = sidebar()?.size?.px ?? 304;
  const compact = width < 160;
  const leftInset = !compact && macButtons ? 74 : 7;
  const showWorkspaceTools = !compact && !panes().some((pane) => pane.focused);
  const designation = "MU/TH/UR 6000";
  const navigation = "USCSS NOSTROMO | NAVIGATION";
  const mastWidth = width - leftInset - (showWorkspaceTools ? 50 : 0);
  const mastKey = (id, glyph, hint, action) =>
    div()
      .id(id)
      .size(19)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .text_size(13)
      .text_color(sage)
      .cursor_pointer()
      .tooltip(hint)
      .hover((style) => style.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop)
      .on_click(action)
      .child(glyph);
  // Share the terminal's five-pixel screen inset and 32-pixel header.
  return v_flex()
    .size_full()
    .pt(5)
    .px(5)
    .bg(t.canvas)
    .child(
      h_flex()
        .size_full()
        .min_w(0)
        .overflow_hidden()
        .items_center()
        .gap(5)
        .pl(leftInset)
        .pr(4)
        .rounded_tl(1)
        .rounded_tr(1)
        .bg(bezel)
        .border(1)
        .border_color(faceRim)
        .when(!compact, (el) =>
          el.child(
            label(navigation, mastWidth >= 234 ? 11 : 10, sage)
              .flex_1()
              .tooltip(navigation + " · " + designation),
          ),
        )
        .when(!compact && mastWidth >= 310, (el) =>
          el.child(label(designation, 9, "#79908a").flex_none()),
        )
        .when(showWorkspaceTools, (el) =>
          el.child(h_flex().gap(2).flex_none().children(workspaceTools(t))),
        )
        .when(!compact, (el) =>
          el.child(
            mastKey("field-new-space", "+", "Create a space", () =>
              run("muthur-agents.new-space", {}),
            ),
          ),
        )
        .when(!compact || !macButtons, (el) =>
          el.child(
            mastKey(
              "rail",
              compact ? "»" : "«",
              compact ? "Expand sidebar" : "Collapse sidebar",
              () => run("muthur-agents.toggle-scope"),
            ),
          ),
        ),
    );
}

const statusMarks = {
  blocked: "INPUT",
  done: "DONE",
  error: "ERROR",
};

function headerTool(t, id, name, icon, action, selected = false) {
  return div()
    .id(id)
    .size(22)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(2)
    .bg(selected ? t.selected : bezel)
    .text_color(selected ? t.foreground : t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .cursor_pointer()
    .role("button")
    .accessibility_label(name)
    .tooltip(name)
    .on_mouse_down("left", stop)
    .on_click((event, cx) => {
      stop(event, cx);
      action();
    })
    .child(icon);
}

function workspaceTools(t) {
  const ready = !!updates().app.ready;
  const gear = headerTool(
    t,
    "workspace-settings",
    ready ? "Settings · Update ready" : "Settings",
    svg("mods/workspace-chrome/settings.svg").size(14),
    () => run("app.settings"),
  );
  const computer = headerTool(
    t,
    "workspace-add-machine",
    "Add machine",
    svg("mods/muthur-console/apple-ii.svg").size(18),
    () => run("mod.open", { name: "machine-add" }),
  );
  return [
    gear
      .relative()
      .when(ready, (el) =>
        el.child(div().absolute().top(2).right(2).size(4).rounded_full().bg(t.accent)),
      ),
    computer,
  ];
}

function workBody() {
  const work = screens()?.children?.find((node) => node.id === "work");
  return work?.children?.find((node) => node.id === "work-body");
}

function paneHeaderTools(t) {
  const panel = workBody()?.children?.find((node) => node.id === "panel");
  const body = panel?.children?.find((node) => node.id === "panel-body");
  const active = panel?.hidden ? null : body?.active;
  const enabled = shared("workspace.panels") ?? ["files", "changes"];
  const tools = [
    ["files", "Files", "mods/files/file.svg"],
    ["changes", "Changes", "mods/changes/changes.svg"],
    ["activity", "Activity", "mods/muthur-agents/field/activity.svg"],
  ];
  return h_flex()
    .gap(2)
    .flex_none()
    .children(
      tools
        .filter(
          ([id]) =>
            (id === "activity" || enabled.includes(id)) &&
            body?.children?.some((child) => child.id === id),
        )
        .map(([id, name, icon]) =>
          headerTool(
            t,
            "pane-panel-" + id,
            name,
            svg(icon).size(14),
            () => run("muthur-agents.toggle-" + id),
            active === id,
          ),
        ),
    )
    .children(workspaceTools(t));
}

function windowTools(t, w) {
  return [
    headerTool(t, "minimize-window", "Minimize window", svg("mods/tabs/win-min.svg").size(14), () =>
      run("window.minimize"),
    ),
    headerTool(
      t,
      "maximize-window",
      "Maximize or restore window",
      svg("mods/tabs/" + (w.maximized ? "win-restore" : "win-max") + ".svg").size(14),
      () => run("window.maximize"),
    ),
    headerTool(t, "close-window", "Close window", svg("mods/tabs/win-close.svg").size(14), () =>
      run("window.close"),
    ),
  ];
}

function paneHeader(t, p, directory, terminal) {
  const focus = p.focused ? focused() : null;
  const w = appWindow();
  const lock = focus?.pane === p.pane ? orbitLock(focus.space, p.pane) : null;
  const hasError = p.status === "blocked" && terminal?.status === "error";
  const status = hasError ? "error" : p.status;
  const state = statusMarks[status];
  const tone = status === "error" ? t.ansi1 : (t[status] ?? t.muted);
  const name = p.name || p.program?.name || p.title || p.mod;
  const pathHome = home();
  const cwd =
    directory === pathHome
    ? "~"
    : directory?.startsWith(pathHome + "/")
      ? "~" + directory.slice(pathHome.length)
      : directory;
  const tools = [
    ["split-right", "Split right", "pane.split", { direction: "right" }],
    ["split-down", "Split down", "pane.split", { direction: "down" }],
    [p.zoomed ? "unzoom" : "zoom", p.zoomed ? "Restore" : "Zoom", "pane.zoom", {}],
    ["close", "Close pane", "pane.close", {}],
  ];
  return h_flex()
    .id("head-" + p.pane)
    .size_full()
    .min_w(0)
    .overflow_hidden()
    .items_center()
    .gap(7)
    .bg(bezel)
    .border_b(1)
    .border_color(faceRim)
    .pr(6)
    .on_click(() => run("pane.focus", { pane: p.pane }))
    .child(
      div()
        .w(3)
        .h_full()
        .flex_none()
        .bg(p.focused ? t.accent : t.border),
    )
    .child(
      label(p.terminal || "MOD", 11, p.focused ? t.accent : t.dim)
        .max_w(110)
        .tooltip(p.terminal || p.mod),
    )
    .when(!!lock, (el) =>
      el.child(
        div()
          .id("header-lock-" + p.pane)
          .relative()
          .flex_none()
          .h(15)
          .px(4)
          .flex()
          .items_center()
          .border(1)
          .border_color("#598976")
          .bg("#142723")
          .tooltip("Local Orbit lock " + lock.code)
          .child(label(lock.code, 9, "#aed7bf"))
          .child(
            div()
              .absolute()
              .left(0)
              .right(0)
              .bottom(0)
              .h(1)
              .child(lockBloom("header-lock-bloom-" + p.pane, lock)),
          ),
      ),
    )
    .child(label(name, 12, t.foreground).font_semibold().max_w(190))
    .child(label(cwd || "", 11, t.dim).flex_1())
    .when(!!state, (el) =>
      el.child(
        h_flex()
          .items_center()
          .gap(2)
          .flex_none()
          .child(sign("agent-" + status, 20))
          .child(label(state, 10, tone)),
      ),
    )
    .when(!!props()?.panel_tools && p.focused, (el) => el.child(paneHeaderTools(t)))
    .child(
      h_flex()
        .gap(2)
        .flex_none()
        .children(
          tools.map(([icon, hint, cmd, args]) =>
            headerTool(t, hint, hint, svg(`mods/pane/${icon}.svg`).size(14), () =>
              run(cmd, { ...args, pane: p.pane }),
            ),
          ),
        ),
    )
    .when(!!props()?.panel_tools && p.focused && !!w?.buttons, (el) =>
      el.child(h_flex().gap(2).flex_none().children(windowTools(t, w))),
    );
}

export default class MuthurConsole extends View {
  init(_props, cx) {
    const station = props()?.station;
    if (station === "standby") this.standby = new Standby();
    if (station === "pane") this.workspace = new AgentWorkspace(cx);
    if (station === "files" || station === "changes") {
      this.inspector = station === "files" ? new Files() : new Changes();
      this.inspector.init(cx);
    }
  }

  render(cx) {
    if (this.standby) return this.standby.render();
    if (this.inspector) {
      const main = workBody()?.children?.find((node) => node.id === "main");
      return this.inspector.render(cx, main?.content?.pane?.header?.height ?? 32);
    }

    const t = theme();
    switch (props()?.station) {
      case "mast":
        return mast(t);
      case "pane": {
        const pane = panes().find((p) => p.pane === props()?.pane);
        const terminal =
          pane?.terminal && terminals().find((term) => term.address === pane.terminal);
        const directory = this.workspace.directory(pane, terminal, cx);
        return pane ? paneHeader(t, pane, directory, terminal) : div();
      }
      default:
        return div();
    }
  }
}
