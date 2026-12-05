export const activityWindow = 15 * 60 * 1000;
export const agentStates = {
  idle: "IDLE",
  done: "DONE",
  working: "WORKING",
  blocked: "NEEDS INPUT",
  error: "ERROR",
};

const history = new Map();
const maxTransitions = 180;

export function observeActivity(agents, faults, now = Date.now(), terminals = []) {
  const live = new Map(agents.map((agent) => [agent.address, agent]));
  const byAddress = new Map(terminals.map((terminal) => [terminal.address, terminal]));
  const cutoff = now - activityWindow;

  for (const [id, { entries }] of history) {
    while (entries.length > 1 && entries[1].at <= cutoff) entries.shift();
    if (!live.has(id) && entries.at(-1).state === null && entries.at(-1).at <= cutoff)
      history.delete(id);
    else if (!live.has(id)) live.set(id, null);
  }

  for (const [id, agent] of live) {
    const status = agent?.status;
    const state =
      agent && faults.has(id) ? "error" : Object.hasOwn(agentStates, status) ? status : null;
    const terminal = byAddress.get(id);
    const pane = agent?.pane;
    const created = terminal?.created_ms;
    const session = terminal?.labels?.["agent.session"] || undefined;
    const prior = history.get(id);
    const hasLifetime = created != null && prior?.created != null;
    const hasSession = session != null && prior?.session != null;
    const replaced =
      prior &&
      ((hasLifetime && created !== prior.created) ||
        (hasSession && session !== prior.session) ||
        (!hasLifetime && !hasSession && pane != null && prior.pane != null && pane !== prior.pane));
    const record = prior && !replaced ? prior : { entries: [] };
    // A partial terminal report shouldn't discard an identity we've already seen.
    if (pane != null) record.pane = pane;
    if (created != null) record.created = created;
    if (session != null) record.session = session;
    if (record !== prior) history.set(id, record);

    const { entries } = record;
    if (entries.at(-1)?.at > now) entries.length = 0;
    const previous = entries.at(-1);
    if (previous?.state === state) continue;

    // Herdr keeps the reported timestamp when viewing a done agent turns it idle.
    // An explicit observation gap also takes precedence over backdating.
    const since = agent?.since;
    const reported =
      !replaced &&
      state &&
      state !== "idle" &&
      previous?.state !== null &&
      Number.isFinite(since) &&
      since > 0 &&
      since <= now &&
      (!previous || since > previous.at);
    entries.push({ at: reported ? Math.max(since, cutoff) : now, state });
    if (entries.length > maxTransitions) entries.shift();
  }
}

export function activitySegments(id, now) {
  const entries = history.get(id)?.entries ?? [];
  const start = now - activityWindow;
  return entries.flatMap(({ at, state }, index) => {
    const from = Math.max(start, at);
    const to = Math.min(now, entries[index + 1]?.at ?? now);
    return state && to >= from
    ? [
        {
          from,
          to,
          state,
        },
      ]
    : [];
  });
}
