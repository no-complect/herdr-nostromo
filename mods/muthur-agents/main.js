import { View, div } from "gpui-kit";
import { agents, checking, focused, layout, panes, props, spaces, terminals } from "herdr";

import { ActivityInspector, activityPaneTimeline } from "./activity-view.js";
import { AgentDetails, observeAgentLocations } from "./agent-details.js";
import { agentThreadTitle } from "./contact-labels.js";
import { observeActivity } from "./details-activity.js";
import { SpaceDetails } from "./details.js";
import { agentOrder, contacts, terminalFaults } from "./field-model.js";
import { Field } from "./field.js";
import { focusOrbitAgent, listenForOrbitCommands } from "./orbit-navigation.js";
import { WorkspacePanels, findLayoutNode } from "./workspace-panel.js";

export default class Agents extends View {
  init(_props, cx) {
    const settings = props();
    switch (settings?.station) {
      case "details":
        this.details = new SpaceDetails(settings, cx);
        break;
      case "agent-info":
        this.agentDetails = new AgentDetails(settings.address, cx);
        break;
      case "field":
        this.field = new Field();
        if (!checking()) cx.timer.every(6000, (cx) => this.field.refreshContext(cx));
        break;
      case "activity":
        this.activity = new ActivityInspector(cx);
        break;
      case "status":
        this.workspacePanels = new WorkspacePanels();
        listenForOrbitCommands(cx);
        break;
    }
  }

  close() {
    if (this.field) {
      this.field.context.closed = this.field.comms.closed = true;
      this.field.trafficTimer?.cancel();
    }
    this.details?.close();
    this.agentDetails?.close();
    if (this.workspacePanels && !checking()) observeActivity([], new Set());
  }

  activityTrace() {
    const space = spaces().find((entry) => entry.active);
    const roster = agents();
    const core = terminals();
    const faults = terminalFaults(core);
    const now = Date.now();

    if (!checking()) observeActivity(roster, faults, now, core);

    const members = space
    ? contacts([space], agentOrder(roster), panes(), faults).filter(
        (contact) => contact.kind === "agent",
      )
    : [];
    const byAddress = new Map(core.map((term) => [term.address, term]));
    return activityPaneTimeline(space, {
      members,
      now,
      selected: focused()?.terminal,
      select: (id) => focusOrbitAgent(id),

      identify: (contact) =>
        contact.agent.pane_name || agentThreadTitle(contact, byAddress.get(contact.id), space),
    });
  }

  render(cx) {
    if (this.details) return this.details.render(cx);
    if (this.agentDetails) return this.agentDetails.render(cx);
    if (this.field) return this.field.render(cx);
    if (this.activity) {
      const headerHeight = findLayoutNode(layout(), "main")?.content?.pane?.header?.height ?? 32;
      return this.activity.render(headerHeight, () => this.activityTrace());
    }
    if (this.workspacePanels) {
      if (!checking()) {
        const roster = agents(),
          core = terminals();
        const faults = terminalFaults(core);
        observeActivity(roster, faults, Date.now(), core);
        observeAgentLocations(roster, core, spaces());
      }
      this.workspacePanels.sync();
    }
    return div();
  }
}
