// A send owns one receiver turn. A later, unrelated turn cannot keep its link lit.
export function commRoutes(rows, contacts, terminals) {
  const agents = new Map(contacts.filter((c) => c.kind === "agent").map((c) => [c.id, c]));
  const terminal = new Map(terminals.map((t) => [t.address, t]));
  return rows.flatMap((row) => {
    const from = agents.get(row.source),
      to = agents.get(row.dest);
    if (!from || !to || from.space === to.space) return [];
    const turn = terminal.get(to.id)?.turn;
    const linked = row.link?.open ?? row.sent > 0;
    const active =
      linked &&
      Number.isInteger(turn) &&
      ["working", "blocked"].includes(to.status) &&
      (row.accepted.some((event) => event.turn === turn && event.at > (row.link?.closedAt ?? 0)) ||
        (row.link?.source === from.id && row.link.turn === turn));
    return [
      {
        ...row,
        from,
        to,
        linked,
        active,
      },
    ];
  });
}

export function commAge(at) {
  const minutes = Math.max(0, Math.floor((Date.now() - at) / 60000));
  return minutes < 1
  ? "<1m ago"
  : minutes < 60
    ? minutes + "m ago"
    : Math.floor(minutes / 60) + "h ago";
}

export const transitMs = 1400;
export const closingMs = 840;

export const commPair = ({ source, dest }) =>
  source < dest ? source + "-" + dest : dest + "-" + source;

export class SendTraffic {
  constructor(now = Date.now()) {
    this.since = now;
    this.seen = new Map();
    this.packets = [];
    this.linkStates = new Map();
    this.closures = new Map();
  }

  observe(rows, now) {
    const arrivals = [];
    const cutoff = Math.max(this.since, now - 20000);
    for (const [key, at] of this.seen) if (at < cutoff) this.seen.delete(key);
    const linkStates = new Map();
    for (const { source, dest, accepted, link } of rows) {
      if (link) {
        linkStates.set(link.key, link.open);
        if (link.open) this.closures.delete(link.key);
        else if (this.linkStates.get(link.key) && !this.closures.has(link.key))
          this.closures.set(link.key, now);
      }
      for (const event of accepted) {
        if (link && (!link.open || event.at <= link.closedAt)) continue;
        const key = JSON.stringify([source, dest, event.id]);
        if (event.at < cutoff || this.seen.has(key)) continue;
        this.seen.set(key, event.at);
        arrivals.push({
          source,
          dest,
          at: event.at,
        });
      }
    }
    this.linkStates = linkStates;
    for (const [id, start] of this.closures) {
      if (!linkStates.has(id) || now >= start + closingMs) this.closures.delete(id);
    }
    arrivals.sort((a, b) => a.at - b.at);
    const due = new Map();
    for (const p of this.packets) {
      if (!p.replay) due.set(commPair(p), Math.max(due.get(commPair(p)) ?? now, p.start + 200));
    }
    for (const p of arrivals) {
      const pair = commPair(p),
        start = due.get(pair) ?? now;
      this.packets.push({ ...p, start });
      due.set(pair, start + 200);
    }
  }

  replay(route, routes, now) {
    if (!route || route.link?.open === false) return;
    const pair = routes.filter(
      (r) =>
        r.sent &&
        ((r.source === route.source && r.dest === route.dest) ||
          (r.source === route.dest && r.dest === route.source)),
    );
    const last = pair.flatMap((r) => {
      const current = r.accepted.filter((e) => e.at > (r.link?.closedAt ?? 0));
      return current.length
      ? [
          {
            source: r.source,
            dest: r.dest,
            at: Math.max(...current.map((e) => e.at)),
          },
        ]
      : [];
    });
    this.packets = this.packets.filter((p) => !p.replay);
    last
      .sort((a, b) => a.at - b.at)
      .forEach((p, i) =>
        this.packets.push({
          ...p,
          start: now + i * transitMs,
          replay: true,
        }),
      );
  }

  visible(routes, now) {
    const open = new Map(
      routes
        .filter((r) => r.link?.open !== false)
        .map((r) => [r.source + ">" + r.dest, r.link?.closedAt ?? 0]),
    );
    this.packets = this.packets.filter(
      (p) => now < p.start + transitMs && p.at > open.get(p.source + ">" + p.dest),
    );
    return this.packets.filter((p) => p.start <= now);
  }
}
