import { div, image, svg, PathBuilder } from "gpui-kit";
import {
  h_flex,
  v_flex,
  Popup,
  Scrollbar,
  VirtualListScrollHandle,
  v_virtual_list,
} from "gpui-base";
import { checking, closeOverlay, exec, panes, run, settings, spaces, terminals } from "herdr";

import {
  agentModels,
  catalogIsLoaded,
  catalogKey,
  defaultModel,
  installedAgents,
  loadSavedAgentModels,
  modelProvider,
  recentAgentModels,
  recentInstalledAgents,
  savedAgentModels,
  shellArgv,
  warmAgentModels,
} from "./agent-catalog.js";

const cyan = "#a7ebe3";
const dim = "#739e98";
const amber = "#ffcc82";
const edge = "#416961";
const face = "#081a1e";
const agentRowHeight = 34;
const agentRowGap = 5;
const agentHeadingHeight = 16;
const agentHeadingGap = 5;
const agentColumnWidth = 166;
// Keep the dialog sized for seven rows when the installed roster is shorter.
const fullRosterRows = 7;
const fullRosterHeight = fullRosterRows * agentRowHeight + (fullRosterRows - 1) * agentRowGap;
const modelRowHeight = 32;
const positions = [
  {
    id: "right",
    label: "Split right",
    cut: [
      [19, 1],
      [19, 24],
    ],
    fill: [20, 2, 15, 21],
  },
  {
    id: "down",
    label: "Split down",
    cut: [
      [1, 13],
      [36, 13],
    ],
    fill: [2, 14, 33, 9],
  },
  {
    id: "tab",
    label: "Expanded tab",
    fill: [2, 2, 33, 21],
  },
];

function splitTarget(space, preferred) {
  const all = panes();
  const selected = all.find(
    (pane) => pane.pane === preferred && space.tabs.some((tab) => tab.id === pane.tab),
  );
  if (selected) return selected;

  const tab = space.tabs.find((tab) => tab.active);
  const visible = all.filter((pane) => pane.tab === tab?.id);
  return visible.find((pane) => pane.focused || pane.zoomed) ?? visible[0];
}

function launchFolder(space, preferred) {
  return splitTarget(space, preferred)?.cwd || space.folder || null;
}

async function openCodeArgv(agent, id, machine, cwd) {
  const [command] = agent.run;
  const call = async (args) => {
    const [shell, ...argv] = shellArgv([command, ...args], machine);
    const result = await exec(shell, argv, {
      cwd,
      on: machine,
      timeout: 10000,
    });
    if (result.code) throw new Error("OpenCode command failed.");

    return result.stdout;
  };
  const help = await call(["--help"]);
  if (/(?:^|\s)--model(?=[\s,]|$)/m.test(help)) return [...agent.run, "--model", id];

  // OpenCode 2 accepts the model when creating a session, then opens it by ID.
  const separator = id.indexOf("/");
  const model = { providerID: id.slice(0, separator), id: id.slice(separator + 1) };
  if (separator < 1 || !model.id) throw new Error("Invalid OpenCode model.");

  const body = { model };
  if (cwd) body.location = { directory: cwd };
  const output = await call(["api", "session.create", "--data", JSON.stringify(body)]);
  const session = JSON.parse(output.trimEnd().split("\n").at(-1)).data;
  if (
    typeof session?.id !== "string" ||
    !session.id.startsWith("ses_") ||
    session.model?.providerID !== model.providerID ||
    session.model?.id !== model.id
  ) {
    throw new Error("OpenCode did not confirm the selected model.");
  }
  return [...agent.run, "--session", session.id];
}

export function warmLaunchOptions(space, cx, active, preferred) {
  if (!space || checking()) return;

  warmAgentModels(
    space.machine,
    () => new Set([launchFolder(space), launchFolder(space, preferred)]),
    cx,
    active,
  );
}

const label = (value, size, color) =>
  div().min_w(0).truncate().text_size(size).text_color(color).child(value);

function key(id, name, action, { selected = false, enabled = true, onKey } = {}) {
  return h_flex()
    .id(id)
    .role("button")
    .accessibility_label(name)
    .gap(8)
    .items_center()
    .border(1)
    .border_color(selected ? amber : edge)
    .bg(selected ? "#30281c" : "#0a1c20")
    .text_color(enabled ? (selected ? amber : cyan) : dim)
    .when(enabled, (el) =>
      el
        .tab_stop(true)
        .cursor_pointer()
        .hover((s) => s.bg("#243833"))
        .focus((s) => s.border_color(amber))
        .on_click((_event, cx) => action(cx))
        .on_key_down((event, cx) => {
          if (onKey?.(event.key, cx)) {
            cx.stop_propagation();
            return;
          }
          if (event.key !== "enter" && event.key !== "space") return;
          cx.stop_propagation();
          action(cx);
        }),
    )
    .when(!enabled, (el) => el.opacity(0.54));
}

function diagram(position, selected) {
  const pen = PathBuilder.stroke(1);
  pen.add_polygon(
    [
      [1, 1],
      [36, 1],
      [36, 24],
      [1, 24],
    ],
    true,
  );
  if (position.cut) pen.add_polygon(position.cut, false);

  const [x, y, w, h] = position.fill;
  const ink = selected ? amber : cyan;
  return div()
    .relative()
    .w(37)
    .h(25)
    .flex_none()
    .child(
      div()
        .absolute()
        .left(x)
        .top(y)
        .w(w)
        .h(h)
        .bg(ink + "36"),
    )
    .child(window.paint_path(pen.build(), ink).absolute().inset_0().size_full());
}

export class AgentLaunch {
  constructor(space, overlay, parentOverlay, cx) {
    this.overlay = overlay;
    this.parentOverlay = parentOverlay;
    this.space = space.id;
    this.position = "tab";
    this.model = defaultModel;
    this.modelPickerOpen = false;
    this.modelPickerWidth = 280;
    this.modelTrigger = cx.focus_handle();
    this.modelScroll = VirtualListScrollHandle.new();
    this.load(space.machine, cx);
  }

  close() {
    this.closed = true;
    this.modelScroll.release();
  }

  load(machine, cx, retry = false) {
    if (checking() || this.state === "loading") return;

    const cached = recentInstalledAgents(machine);
    if (!retry && cached) {
      this.agents = cached;
      this.state = "ready";
      return;
    }
    this.state = "loading";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const agents = await installedAgents(machine, cx, () => !this.closed, retry);
        if (this.closed) return;

        this.agents = agents;
        this.state = "ready";
      } catch {
        if (this.closed) return;

        this.state = "error";
      }
      cx.notify();
    });
  }

  modelLocation(space, preferred) {
    return launchFolder(space, this.position === "tab" ? undefined : preferred);
  }

  refreshModels(space, preferred, cx, retry = false) {
    const provider = modelProvider(this.agent);
    const cwd = this.modelLocation(space, preferred);
    const agent = this.agent;
    const key = provider ? catalogKey(space.machine, cwd, agent) : null;
    const previous = this.catalog?.key === key ? this.catalog : null;
    if (previous && (!retry || previous.state === "loading")) return;

    if (!previous) {
      this.model = defaultModel;
      this.modelIndex = 0;
      this.modelPickerOpen = false;
      this.catalog = null;
    }
    if (!provider || checking()) return;

    const cached = recentAgentModels(key);
    if (cached && !retry) {
      this.catalog = {
        key,
        state: "ready",
        models: cached,
      };
      return;
    }

    const job = {
      key,
      state: "loading",
      models: previous?.models ?? savedAgentModels(key),
    };
    this.catalog = job;
    const active = () => !this.closed && this.catalog === job;
    if (!job.models && !catalogIsLoaded()) {
      cx.spawn(async (cx) => {
        const saved = await loadSavedAgentModels(key);
        if (!saved || !active() || job.models) return;

        job.models = saved;
        cx.notify();
      });
    }
    cx.spawn(async (cx) => {
      try {
        const models = await agentModels(space.machine, cwd, agent, cx, active, retry);
        if (!active()) return;

        this.applyModels(job, models);
      } catch {
        job.state = "error";
      }
      if (active()) cx.notify();
    });
  }

  applyModels(catalog, models) {
    const selected = models.find((model) => model.id === this.model.id);
    const highlighted = catalog.models?.[this.modelIndex]?.id;
    const index = models.findIndex((model) => model.id === highlighted);
    if (!selected)
      this.message = "That model is no longer available. Choose another or use the default.";
    this.model = selected ?? defaultModel;
    this.modelIndex = index >= 0 ? index : models.indexOf(this.model);
    this.modelPickerOpen &&= models.length > 1;
    catalog.models = models;
    catalog.state = "ready";
  }

  start(preferred, cx) {
    if (!this.agent || this.closed || this.started || this.preparing) return;

    const space = spaces().find((space) => space.id === this.space);
    const target = space && splitTarget(space, preferred);
    this.message = null;
    if (!space) this.message = "Space unavailable.";
    else if (this.position !== "tab" && !target)
      this.message = "No pane to split. Select Expanded tab.";
    else if (this.model.id) {
      const id = this.model.id;
      this.refreshModels(space, preferred, cx);
      if (this.model.id !== id) this.message = "The launch folder changed. Select a model again.";
      else if (this.catalog?.state !== "ready") return;
      else {
        const verified = recentAgentModels(this.catalog.key);
        if (!verified) {
          this.refreshModels(space, preferred, cx, true);
          cx.notify();
          return;
        }
        if (!verified.some((model) => model.id === id)) {
          this.applyModels(this.catalog, verified);
          cx.notify();
          return;
        }
      }
    }
    if (this.message) {
      cx.notify();
      return;
    }

    const agent = this.agent;
    const id = this.model.id;
    const { position } = this;
    const split =
      position === "tab"
      ? null
      : {
          pane: target.pane,
          tab: target.tab,
          terminal: target.terminal,
          created: target.terminal
          ? terminals().find((term) => term.address === target.terminal)?.created_ms
          : undefined,
        };
    const request = {
      spaceId: space.id,
      machine: space.machine,
      position,
      split,
    };
    if (id && modelProvider(agent) === "opencode") {
      const cwd = this.modelLocation(space, preferred);
      this.preparing = true;
      this.modelPickerOpen = false;
      cx.notify();
      cx.spawn(async (cx) => {
        try {
          const argv = await openCodeArgv(agent, id, space.machine, cwd);
          if (!this.closed) this.launch({ ...request, folder: cwd }, argv, cx);
        } catch {
          if (this.closed) return;

          this.preparing = false;
          this.message = "Could not start OpenCode with this model. Retry or use the default.";
          cx.notify();
        }
      });
      return;
    }

    this.launch(request, id ? [...agent.run, "--model", id] : agent.run, cx);
  }

  launch({ spaceId, machine, position, split, folder }, argv, cx) {
    const space = spaces().find((space) => space.id === spaceId && space.machine === machine);
    const target =
      space &&
      split &&
      panes().find(
        (pane) =>
          pane.pane === split.pane &&
          pane.tab === split.tab &&
          pane.terminal === split.terminal &&
          space.tabs.some((tab) => tab.id === pane.tab),
      );
    const sameLifetime =
      split?.created == null ||
      terminals().some(
        (term) => term.address === split.terminal && term.created_ms === split.created,
      );
    const sameFolder = folder === undefined || (target?.cwd || space?.folder || null) === folder;
    if (!space || (split && (!target || !sameLifetime || !sameFolder))) {
      this.preparing = false;
      this.message = space
      ? "The split pane changed. Choose a pane or select Expanded tab."
      : "Space unavailable.";
      cx.notify();
      return;
    }

    this.started = true;
    closeOverlay(this.overlay);
    if (this.parentOverlay) closeOverlay(this.parentOverlay);
    if (!split) {
      run("tab.new", {
        space: space.id,
        argv,
        ...(folder && { folder }),
      });
      return;
    }

    if (!space.active || !space.tabs.some((tab) => tab.active && tab.id === target.tab)) {
      run("tab.select", { id: target.tab });
    }
    run("pane.split", {
      pane: target.pane,
      direction: position,
      argv: shellArgv(argv, machine, true),
    });
  }

  openModelPicker(cx) {
    const models = this.catalog.models;
    this.modelIndex = Math.max(
      0,
      models.findIndex((model) => model.id === this.model.id),
    );
    this.modelPickerOpen = true;
    this.modelScroll.scroll_to_item(this.modelIndex, "center");
    this.modelTrigger.focus();
    cx.notify();
  }

  selectModel(model, cx) {
    this.model = model;
    this.message = null;
    this.modelPickerOpen = false;
    this.modelTrigger.focus();
    cx.notify();
  }

  modelKey(key, cx) {
    if (!this.modelPickerOpen) return false;

    const models = this.catalog.models;
    if (key === "escape") {
      this.selectModel(this.model, cx);
    } else if (key === "enter" || key === "space") {
      this.selectModel(models[this.modelIndex], cx);
    } else if (key === "down" || key === "up") {
      const step = key === "down" ? 1 : -1;
      this.modelIndex = Math.max(0, Math.min(models.length - 1, this.modelIndex + step));
      const offset = this.modelScroll.offset().y;
      const end = offset + this.modelScroll.viewport_size().height;
      const top = this.modelIndex * modelRowHeight;
      if (top < offset || top + modelRowHeight > end) {
        this.modelScroll.scroll_to_item(this.modelIndex, "center");
      }
      cx.notify();
    } else {
      return false;
    }
    return true;
  }

  modelPicker(space, preferred) {
    const catalog = this.catalog;
    const state = catalog?.state;
    const models = catalog?.models ?? [];
    const open = this.modelPickerOpen;
    const retry = state === "error" && models.length < 2;
    const enabled = !this.preparing && (models.length > 1 || retry);
    const trigger = key(
      "launch-model",
      "Select a model",
      (cx) => {
        if (retry) this.refreshModels(space, preferred, cx, true);
        else if (open) this.selectModel(this.model, cx);
        else this.openModelPicker(cx);
        cx.notify();
      },
      { enabled, onKey: (key, cx) => this.modelKey(key, cx) },
    )
      .w_full()
      .h(34)
      .px(8)
      .bg("#061418")
      .when(enabled, (el) => el.track_focus(this.modelTrigger))
      .on_size_change((size, cx) => {
        const width = Math.round(size.width / (settings().zoom || 1));
        if (!width || width === this.modelPickerWidth) return;

        this.modelPickerWidth = width;
        cx.notify();
      })
      .child(label(this.model.name, 12, enabled ? cyan : dim).flex_1())
      .child(label(retry ? "RETRY" : this.modelPickerOpen ? "▴" : "▾", 11, dim));

    const popup = Popup.new("launch-model-popup", trigger).anchor("top_left");
    if (!open || models.length < 2) return popup;

    const listId = "launch-models-" + catalog.key;
    const row = (model, index) => {
      const selected = this.model.id === model.id;
      return h_flex()
        .role("list_box_option")
        .aria_selected(selected)
        .when(index === this.modelIndex, (el) => el.aria_active_descendant().bg("#253833"))
        .h(modelRowHeight)
        .items_center()
        .gap(8)
        .px(8)
        .cursor_pointer()
        .hover((s) => s.bg("#253833"))
        .child(
          label(selected ? "▸" : "", 11, amber)
            .w(14)
            .flex_none(),
        )
        .child(label(model.name, 12, selected ? amber : cyan).flex_1())
        .when(Boolean(model.id) && model.id !== model.name, (el) =>
          el.child(label(model.id, 10, dim).max_w("42%")),
        );
    };
    const visibleHeight = Math.min(256, models.length * modelRowHeight);
    const list = v_virtual_list(
      listId,
      models.length,
      modelRowHeight,
      (index) => models[index].id ?? "",
      (range) =>
        models.slice(range.start, range.end).map((model, index) => row(model, range.start + index)),
    )
      .size_full()
      .track_scroll(this.modelScroll)
      .on_item_click((id, cx) => {
        if (!this.modelPickerOpen || this.catalog !== catalog) return;

        const model = catalog.models.find((model) => (model.id ?? "") === id);
        if (model) this.selectModel(model, cx);
      });

    return popup.content(
      v_flex()
        .id("launch-model-options")
        .w(this.modelPickerWidth)
        .p(4)
        .role("list_box")
        .accessibility_label("Available models")
        .border(1)
        .border_color(edge)
        .bg(face)
        // Dismiss on release so the same click can select a different agent.
        .on_window_mouse_up("left", (event, cx) => {
          const bounds = event.bounds;
          const point = event.local_position;
          if (!bounds || !point || this.catalog !== catalog || !this.modelPickerOpen) return;
          if (point.x >= 0 && point.x < bounds.width && point.y >= 0 && point.y < bounds.height)
            return;

          this.modelPickerOpen = false;
          cx.notify();
        })
        .child(
          div()
            .relative()
            .w_full()
            .h(visibleHeight)
            .child(list)
            .when(models.length * modelRowHeight > visibleHeight, (el) =>
              el.child(Scrollbar.vertical(listId).mode("always").absolute().inset_0()),
            ),
        ),
    );
  }

  render(space, preferred, stacked, bodyLimit) {
    const target = splitTarget(space, preferred);
    const count = this.agents?.length ?? 0;
    const rowsHeight = count * agentRowHeight + Math.max(0, count - 1) * agentRowGap;
    const listLimit = Math.max(agentRowHeight, bodyLimit - agentHeadingHeight - agentHeadingGap);
    const scrollAgents = !stacked && rowsHeight > listLimit;
    const fillAgentColumn = !stacked && !scrollAgents && count >= fullRosterRows;
    const agents = v_flex()
      .id("launch-agent-list")
      .gap(agentRowGap)
      .min_w(0)
      .min_h(0)
      .when(stacked, (el) => el.min_h(fullRosterHeight))
      .when(scrollAgents, (el) => el.max_h(listLimit).overflow_y_scrollbar())
      .flex_none()
      .when(!stacked, (el) => el.w(agentColumnWidth));
    if (this.state === "error") {
      agents.child(label("Could not check installed agents.", 12, amber)).child(
        key("launch-retry", "Retry", (cx) => this.load(space.machine, cx, true))
          .p(8)
          .child("RETRY"),
      );
    } else if (this.state !== "ready") {
      agents.child(label("Checking installed agents…", 12, cyan));
    } else if (!this.agents.length) {
      agents.child(label("No agents installed on this machine.", 12, cyan));
    } else {
      agents.children(
        this.agents.map((agent) => {
          const selected = this.agent?.key === agent.key;
          const icon =
            agent.icon &&
            (agent.tint ? svg(agent.icon).text_color(selected ? amber : cyan) : image(agent.icon));
          return key(
            "launch-agent-" + agent.key,
            agent.name,
            (cx) => {
              if (this.agent?.key === agent.key) return;

              this.agent = agent;
              this.message = null;
              this.refreshModels(space, preferred, cx);
              cx.notify();
            },
            { selected, enabled: !this.preparing },
          )
            .h(agentRowHeight)
            .px(10)
            .flex_none()
            .when(fillAgentColumn, (el) => el.flex_grow_1())
            .when(Boolean(icon), (el) => el.child(icon.size(16).flex_none()))
            .child(label(agent.name.toUpperCase(), 12, selected ? amber : cyan).flex_1())
            .when(selected, (el) => el.child("◂"));
        }),
      );
    }
    const canLaunch =
      Boolean(this.agent) && !this.preparing && (!this.model.id || this.catalog?.state === "ready");
    const hasSavedOptions = (this.catalog?.models?.length ?? 0) > 1;
    const hints = {
      loading: this.model.id
      ? "Verifying the selected model…"
      : hasSavedOptions
        ? "Updating saved models…"
        : "Loading models from the agent…",
      ready:
        this.catalog?.models?.length > 1
        ? "Choose a startup model or use the agent default."
        : "The agent reported no selectable models.",
      error: hasSavedOptions
      ? "Saved list shown. Retry to verify a model."
      : "Could not load models. Retry or launch with the agent default.",
    };
    const hint = this.preparing
    ? "Preparing OpenCode session…"
    : (this.message ??
      hints[this.catalog?.state] ??
      (this.agent
      ? "This agent uses its configured model."
      : "Select an agent to check model availability."));
    const options = v_flex()
      .w_full()
      .min_w(0)
      .gap(12)
      .p(12)
      .border(1)
      .border_color(edge)
      .bg(face)
      .when(!stacked, (el) => el.flex_1())
      .child(label("PANE PLACEMENT", 11, dim))
      .child(
        h_flex()
          .gap(6)
          .flex_wrap()
          .children(
            positions.map((position) => {
              const selected = this.position === position.id;
              return key(
                "launch-place-" + position.id,
                position.label,
                (cx) => {
                  this.position = position.id;
                  this.message = null;
                  this.refreshModels(space, preferred, cx);
                  cx.notify();
                },
                {
                  selected,
                  enabled: !this.preparing && (position.id === "tab" || Boolean(target)),
                },
              )
                .flex_1()
                .min_w(92)
                .flex_col()
                .py(8)
                .gap(5)
                .child(diagram(position, selected))
                .child(label(position.label.toUpperCase(), 10, selected ? amber : cyan));
            }),
          ),
      )
      .child(
        v_flex()
          .gap(5)
          .flex_none()
          .child(label("MODEL  /  OPTIONAL", 11, dim))
          .child(this.modelPicker(space, preferred))
          .child(
            h_flex()
              .h(15)
              .items_center()
              .gap(6)
              .child(
                label(hint, 10, this.message ? amber : dim)
                  .flex_1()
                  .tooltip(hint),
              )
              .when(this.catalog?.state === "error" && hasSavedOptions, (el) =>
                el.child(
                  key("launch-model-retry", "Retry model refresh", (cx) => {
                    this.refreshModels(space, preferred, cx, true);
                    cx.notify();
                  })
                    .h_full()
                    .px(4)
                    .text_size(9)
                    .flex_none()
                    .child("RETRY"),
                ),
              ),
          ),
      )
      .child(div().flex_1().min_h(0))
      .child(
        v_flex()
          .w_full()
          .pt(8)
          .border_t(1)
          .border_color(edge)
          .flex_none()
          .child(
            key("launch-start", "Launch agent", (cx) => this.start(preferred, cx), {
              selected: canLaunch,
              enabled: canLaunch,
            })
              .w_full()
              .px(14)
              .h(36)
              .justify_center()
              .text_size(12)
              .child("LAUNCH AGENT   ▷"),
          ),
      );

    const form = (stacked ? v_flex() : h_flex())
      .w_full()
      .gap(12)
      .flex_none()
      .items_stretch()
      .when(!stacked, (el) => el.min_h(scrollAgents ? listLimit : Math.min(fullRosterHeight, listLimit)))
      .child(agents)
      .child(options);
    const body = v_flex()
      .w_full()
      .flex_none()
      .gap(agentHeadingGap)
      .on_size_change((size, cx) => {
        const height = Math.ceil(size.height / (settings().zoom || 1));
        if (this.bodyHeight === height) return;

        this.bodyHeight = height;
        cx.notify();
      })
      .child(label("INSTALLED AGENTS", 11, dim).h(agentHeadingHeight).flex_none())
      .child(form);
    return v_flex()
      .id("launch-form")
      .w_full()
      .when(this.bodyHeight > bodyLimit, (el) => el.h(bodyLimit).overflow_y_scrollbar())
      .child(body);
  }
}
