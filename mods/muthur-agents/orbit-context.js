import { appHome, exec, openOverlay } from "herdr";
import { providerName } from "./provider-icon.js";

const providerIds = {
  Antigravity: "agy",
  Claude: "claude",
  Codex: "codex",
  Grok: "grok",
};
export function contextTarget(contact, terminal) {
  if (!contact?.agent) return null;
  const { id, agent, cwd, tab } = contact;
  const provider = providerIds[providerName(agent.program, agent.app)];
  return {
    address: id,
    space: agent.space,
    tab,
    provider,
    pid: terminal?.foreground?.pid,
    session_id: terminal?.labels?.["agent.session"],
    title: terminal?.report?.title || agent.title || "",
    cwd: terminal?.foreground?.cwd || cwd || terminal?.cwd,
  };
}

// Keep at most one reader running. A late result can only update the lock
// that requested it, even after a quick A → B → A sequence.
export class OrbitContext {
  select(target, cx) {
    const key = JSON.stringify(target);
    if (key === this.key) return;
    this.key = key;
    this.target = target;
    const state = !target
    ? "idle"
    : target.address.includes("/")
      ? "remote"
      : !target.provider
        ? "unsupported"
        : "reading";
    this.sample = { state };
    this.generation = {};
    if (state === "reading") this.refresh(cx);
  }

  refresh(cx) {
    const state = this.sample?.state;
    if (
      this.busy ||
      this.closed ||
      !["reading", "ready", "unmatched", "unavailable", "missing"].includes(state)
    )
      return;
    if (state === "missing" && Date.now() < this.retryAfter) return;
    const generation = this.generation;
    const request = { ...this.target, signature: this.sample.signature };
    this.busy = true;
    cx.spawn(async (cx) => {
      let next;
      try {
        const r = await exec(
          "python3",
          [appHome() + "/mods/muthur-agents/orbit_context.py", JSON.stringify(request)],
          { timeout: 20000 },
        );
        next = r.code === 0 ? JSON.parse(r.stdout) : { state: "unavailable" };
      } catch {
        next = { state: "unavailable" };
      }
      this.busy = false;
      if (this.closed) return;
      if (this.generation !== generation) {
        this.refresh(cx);
        return;
      }
      if (next.state === "unchanged") return;
      this.sample = next;
      if (next.state === "missing") this.retryAfter = Date.now() + 60000;
      cx.notify();
    });
  }

  inspect() {
    openOverlay({
      mod: "herdr-context-facey",
      kind: "dialog",
      width: 1120,
      height: 760,
      props: { target: this.target, selectedPath: this.sample?.path },
    });
  }
}

export function gauge(sample) {
  if (sample?.state !== "ready" || !Number.isFinite(sample.input) || !(sample.window > 0))
    return null;
  return Math.max(0, Math.round((sample.input * 100) / sample.window));
}

export function contextLabel(sample) {
  const percent = gauge(sample);
  if (percent !== null) return percent + "%";
  if (sample?.state === "ready") {
    const n = sample.input;
    return Number.isFinite(n) ? (n < 1000 ? String(n) : Math.round(n / 1000) + "K") : "MAP";
  }
  return (
    {
      reading: "…",
      missing: "OFFLINE",
      remote: "REMOTE",
      unsupported: "N/A",
      unmatched: "SESSION",
      unavailable: "NO DATA",
    }[sample?.state] ?? "…"
  );
}
