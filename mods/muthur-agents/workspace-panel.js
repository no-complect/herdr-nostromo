// Panel selection and per-space memory adapted from Herdr's tab strip (Apache-2.0).
import { layout, run, shared, spaces } from "herdr";

export function findLayoutNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findLayoutNode(child, id);
    if (found) return found;
  }
  return null;
}

function workspacePanel(root) {
  const panel = findLayoutNode(root, "panel");
  const body = findLayoutNode(panel, "panel-body");
  const preferences = shared("workspace.panels") ?? ["files", "changes"];
  // Herdr's panel preferences cover its shipped inspectors.
  const enabled = (body?.children ?? [])
    .map((child) => child.id)
    .filter((id) => id === "activity" || preferences.includes(id));
  return {
    panel,
    body,
    enabled,
  };
}

export function toggleWorkspacePanel(id) {
  const { panel, body, enabled } = workspacePanel(layout());
  if (!enabled.includes(id)) return;

  if (!panel.hidden && body.active === id) {
    run("layout.hide", { id: "panel" });
    return;
  }

  run("layout.select", { stack: "panel-body", child: id });
  if (panel.hidden) run("layout.show", { id: "panel" });
}

export class WorkspacePanels {
  constructor() {
    try {
      this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    } catch {
      this.panels = {};
    }
    if (!this.panels || typeof this.panels !== "object" || Array.isArray(this.panels))
      this.panels = {};
  }

  sync() {
    const root = layout();
    const space = spaces().find((space) => space.active);
    const work = findLayoutNode(root, "work");
    const child = space ? "work-body" : "standby";
    if (work?.type === "stack" && work.active !== child && findLayoutNode(work, "standby"))
      run("layout.select", { stack: "work", child });

    const { panel, body, enabled } = workspacePanel(root);
    if (!space || !panel) return;

    const current = panel.hidden ? null : (body?.active ?? null);
    // Finish one restore before reconciling another space's saved choice.
    if (this.pending) {
      if (this.pending.want !== current && Date.now() < this.pending.until) return;
      this.pending = null;
    }

    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id;
      // Honor the open inspector on the first visit if the space has no saved choice.
      if (!first || space.id in this.panels) {
        const stored = this.panels[space.id] ?? null;
        const want = enabled.includes(stored) ? stored : null;
        if (want !== current) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) {
            run("layout.select", { stack: "panel-body", child: want });
            if (panel.hidden) run("layout.show", { id: "panel" });
          } else {
            run("layout.hide", { id: "panel" });
          }
          return;
        }
      }
    }

    if (this.panels[space.id] === current) return;
    this.panels[space.id] = current;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }
}
