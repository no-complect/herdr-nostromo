import { appHome, checking, exec, setShared, shared, window as appWindow } from "herdr";

const reader = () => appHome() + "/mods/muthur-agents/comms.py";

const linkCache = () => appHome() + "/data/nostromo-comms.sqlite3";
const changeKey = "muthur.comms.stop";

function terminalCwd(agent, terminal) {
  const [program, flag, directory] = terminal?.foreground?.argv ?? [];
  const binary = program?.split(/[/\\]/).at(-1)?.toLowerCase();
  if (
    agent.app === "codex" &&
    (binary === "codex" || binary === "codex.exe") &&
    (flag === "-C" || flag === "--cd") &&
    /^(?:[A-Za-z]:)?[/\\]/.test(directory ?? "")
  ) {
    return directory;
  }
  return terminal?.foreground?.cwd || terminal?.cwd;
}

function exchangeCaptions(terms, pair) {
  return JSON.stringify(
    pair.map((id) => {
      const term = terms.find((entry) => entry.address === id);
      if (term?.app !== "codex" || term.session) return null;
      return term.title
        .replace(/^[\s\u2800-\u28ff✳✻]+/u, "")
        .replace(/^(?:\[[^\]]{0,8}\]\s*)?Action Required\s*\|\s*/i, "")
        .trim();
    }),
  );
}

// A route is scoped to current local terminals. Never reuse a row across a
// change of identity, including when a foreground process replaces another.
export class CrossSpaceComms {
  rows = [];
  next = 0;
  identities = new Map();
  bindings = {};

  requestTerms() {
    return JSON.stringify(this.terms.map((t) => ({ ...t, binding: this.bindings[t.address] })));
  }

  readExchange(pair, revision, cx) {
    const captions = exchangeCaptions(this.terms, pair);
    const key = JSON.stringify([
      pair,
      pair.map((id) => this.identities.get(id)),
      revision,
      captions,
    ]);
    if (key === this.exchangeKey) return;
    this.exchangeKey = key;
    const match =
      captions === this.captionKey && pair.every((id) => this.exchangePair?.includes(id));
    this.exchangePair = pair;
    this.captionKey = captions;
    if (!match) this.exchange = null;
    const terms = this.requestTerms();
    cx.spawn(async (cx) => {
      let result;
      try {
        const r = await exec("python3", [reader(), terms, JSON.stringify(pair), linkCache()], {
          timeout: 7000,
        });
        if (r.code === 0) result = JSON.parse(r.stdout);
      } catch {
        /* The history may no longer be accessible. */
      }
      if (
        this.closed ||
        this.exchangeKey !== key ||
        captions !== exchangeCaptions(this.terms, pair)
      )
        return;
      this.exchange = result ?? { error: true };
      cx.notify();
    });
  }

  forgetExchange() {
    this.expandedId = this.exchangeKey = this.exchangePair = this.exchange = null;
    this.captionKey = null;
    this.stopError = null;
  }

  stopLink(link, cx, onStopped) {
    if (!link?.open || !link.key || this.stopping) return;
    this.stopping = link.key;
    this.stopError = null;
    const exchange = this.exchangeKey;
    cx.notify();
    cx.spawn(async (cx) => {
      let stopped = false;
      try {
        const r = await exec("python3", [reader(), "--stop", linkCache(), link.key], {
          timeout: 7000,
        });
        stopped = r.code === 0 && JSON.parse(r.stdout).stopped === true;
      } catch {
        /* Keep the exchange open for a retry. */
      }
      this.stopping = null;
      if (stopped) setShared(changeKey, Date.now());
      if (this.closed || this.exchangeKey !== exchange) return;
      if (stopped) onStopped();
      else this.stopError = "Could not stop this link. Try again.";
      cx.notify();
    });
  }

  refresh(agents, terminals, cx) {
    if (checking() || !appWindow()?.visible || this.closed) return;
    const change = shared(changeKey);
    if (change !== this.change) {
      this.change = change;
      this.next = 0;
    }
    const byAddress = new Map(terminals.map((t) => [t.address, t]));
    const terms = agents
      .filter((a) => !a.address.includes("/"))
      .map((a) => {
        const t = byAddress.get(a.address);
        return {
          address: a.address,
          space: a.space,
          app: a.app,
          session: t?.labels?.["agent.session"],
          cwd: terminalCwd(a, t),
          pid: t?.foreground?.pid,
          title: t?.report?.title || t?.title || a.title || "",
          born: t?.created_ms,
        };
      });
    this.terms = terms;
    // Tool spinners and permission prompts rewrite terminal titles. They are
    // hints for the initial lookup, never the identity of an established link.
    const identities = new Map(
      terms.map((t) => [
        t.address,
        JSON.stringify([
          t.space,
          t.app,
          t.born,
          t.session ? ["session", t.session] : ["process", t.cwd, t.pid],
        ]),
      ]),
    );
    const same = (id) => identities.has(id) && identities.get(id) === this.identities.get(id);
    if (identities.size !== this.identities.size || terms.some((t) => !same(t.address))) {
      if (this.exchangePair?.some((id) => !same(id))) this.forgetExchange();
      this.rows = this.rows.filter((r) => same(r.source) && same(r.dest));
      this.bindings = Object.fromEntries(Object.entries(this.bindings).filter(([id]) => same(id)));
      this.identities = identities;
      this.next = 0;
    }
    if (this.busy || Date.now() < this.next || new Set(terms.map((t) => t.space)).size < 2) return;
    this.busy = true;
    this.next = Date.now() + 4000;
    const roster = this.identities,
      request = this.requestTerms();
    cx.spawn(async (cx) => {
      let snapshot;
      try {
        const r = await exec("python3", [reader(), request, "--snapshot", linkCache()], {
          timeout: 7000,
        });
        if (r.code === 0) snapshot = JSON.parse(r.stdout);
      } catch {
        /* Retry with the last confirmed snapshot still on screen. */
      }
      this.busy = false;
      if (this.closed) return;
      if (roster === this.identities && change === this.change) {
        this.unavailable = !Array.isArray(snapshot?.rows) || !!snapshot.historyUnavailable;
        if (snapshot?.historyUnavailable) {
          const durable = new Map(snapshot.rows.map((r) => [r.link.key, r]));
          const known = new Set(this.rows.map((r) => r.link?.key));
          this.rows = this.rows
            .map((r) => {
              const saved = durable.get(r.link?.key);
              return saved ? { ...r, link: saved.link } : r;
            })
            .concat(snapshot.rows.filter((r) => !known.has(r.link.key)));
        } else if (!this.unavailable) {
          const bindings = snapshot.bindings ?? {};
          if (this.exchangePair?.some((id) => this.bindings[id]?.thread !== bindings[id]?.thread)) {
            this.forgetExchange();
          }
          this.rows = snapshot.rows;
          this.bindings = bindings;
        }
      }
      cx.notify();
    });
  }
}
