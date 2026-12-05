import { appHome, checking, exec, hc, window as appWindow } from "herdr";

const workspaceLabel = "nostromo.workspace";
const reportingProviders = new Set(["pi", "grok", "opencode"]);

function workspaceReport(provider, terminal) {
  if (provider === "grok-build") provider = "grok";
  const serialized = terminal?.labels?.[workspaceLabel];
  if (
    !reportingProviders.has(provider) ||
    typeof serialized !== "string" ||
    serialized.length > 8192 ||
    (terminal.state && terminal.state !== "live")
  )
    return null;

  try {
    const report = JSON.parse(serialized);
    const session = terminal.labels["agent.session"];
    if (
      report?.version !== 1 ||
      report.provider !== provider ||
      typeof report.session !== "string" ||
      !report.session ||
      !Number.isSafeInteger(report.pid) ||
      report.pid <= 0 ||
      !Number.isSafeInteger(report.created) ||
      report.created <= 0 ||
      (terminal.created_ms != null && report.created !== terminal.created_ms) ||
      (session && session !== report.session) ||
      typeof report.cwd !== "string" ||
      !/^(?:\/|[a-z]:[\\/]|\\\\)/i.test(report.cwd) ||
      /[\x00-\x1f\x7f]/.test(report.cwd)
    )
      return null;
    return report;
  } catch {
    return null;
  }
}

export class AgentWorkspace {
  constructor(cx) {
    if (!checking())
      cx.timer.every(2000, (cx) => {
        if (this.lookup && Date.now() >= this.lookup.next && appWindow()?.visible) cx.notify();
      });
  }

  directory(pane, terminal, cx, agentApp) {
    const provider = pane?.app || terminal?.report?.app || agentApp;
    const directory = (provider && terminal?.foreground?.cwd) || pane?.cwd || terminal?.cwd;
    const address = pane?.terminal || terminal?.address;
    const reportProvider = provider || pane?.program?.key || terminal?.program?.key;
    const report = workspaceReport(reportProvider, terminal);
    if (report && terminal.foreground?.pid != null && terminal.created_ms != null) {
      this.lookup = null;
      return report.pid === terminal.foreground.pid ? report.cwd : directory;
    }
    if (report && address && !address.includes("/") && !checking()) {
      const label = terminal.labels[workspaceLabel];
      return (
        this.read(
          [address, label],
          4000,
          async () => {
            const result = await hc(["get", address, "--json"]);
            if (result.code !== 0) return undefined;

            const current = JSON.parse(result.stdout);
            if (
              current.address === address &&
              current.state === "live" &&
              current.created_ms === report.created &&
              current.foreground?.pid === report.pid &&
              current.labels?.[workspaceLabel] === label &&
              workspaceReport(reportProvider, current)
            )
              return report.cwd;
          },
          cx,
        ) || directory
      );
    }
    if (provider !== "codex" || !address || address.includes("/") || checking()) {
      this.lookup = null;
      return directory;
    }

    const session = terminal?.labels?.["agent.session"] || "";
    const title = (pane?.title || terminal?.report?.title || terminal?.title || "")
      .replace(/^[\s\u2800-\u28ff✳✻]+/, "")
      .replace(/^(?:\[[^\]]{0,8}\]\s*)?Action Required\s*\|\s*/i, "");
    if (!session && !title.includes(" | ")) {
      this.lookup = null;
      return directory;
    }

    return (
      this.read(
        [address, terminal?.created_ms, terminal?.foreground?.pid, session, session ? "" : title],
        15000,
        async () => {
          const reader = appHome() + "/mods/muthur-console/codex-workspace.py";
          const result = await exec("python3", [reader, session, title], { timeout: 2500 });
          if (result.code === 0) return result.stdout.trim();
        },
        cx,
      ) || directory
    );
  }

  read(identity, interval, readDirectory, cx) {
    const key = JSON.stringify(identity);
    if (this.lookup?.key !== key) this.lookup = { key, next: 0 };
    const lookup = this.lookup;
    if (appWindow()?.visible && Date.now() >= lookup.next) {
      lookup.next = Infinity;
      cx.spawn(async (cx) => {
        const path = await readDirectory().catch(() => undefined);
        if (this.lookup !== lookup) return;
        lookup.path = path;
        lookup.next = Date.now() + interval;
        cx.notify();
      });
    }
    return lookup.path;
  }

  close() {
    this.lookup = null;
  }
}
