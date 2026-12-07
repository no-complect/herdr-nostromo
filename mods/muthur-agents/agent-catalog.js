import {
  appHome,
  exec,
  knownAgents,
  readTextFile,
  window as appWindow,
  writeTextFile,
} from "herdr";

const modelCommands = new Map([
  ["claude", "claude"],
  ["codex", "codex"],
  ["pi", "pi"],
  ["opencode", "opencode"],
  ["grok", "grok"],
  ["grok-build", "grok"],
  ["agy", "antigravity"],
  ["antigravity", "antigravity"],
  ["hermes", "hermes"],
]);
const cursorAgentNames = ["cursor", "cursor-agent"];
export const defaultModel = { id: null, name: "Use agent default" };
const launchCacheTtl = 60000;
const launchCacheLimit = 32;
const installedCache = new Map();
const catalogCache = new Map();
let savedCatalogs;

function commandName(bin) {
  return bin
    .split(/[/\\]/)
    .at(-1)
    .replace(/\.(exe|cmd)$/i, "")
    .toLowerCase();
}

export function modelProvider(agent) {
  if (!agent) return null;

  const [bin, ...args] = agent.run;
  const name = commandName(bin);
  if (args.length && !(name === "codex" && args.length === 1 && args[0] === "--no-daemon"))
    return null;

  return modelCommands.get(name);
}

export function shellArgv(argv, machine, keepOpen = false) {
  // Match Herdr's installed-agent check so the lookup and launch share the
  // terminal's PATH and provider configuration.
  const platform = appWindow()?.platform;
  if (!machine && platform === "windows") {
    const quoted = argv.map((arg) => "'" + arg.replaceAll("'", "''") + "'");
    const mode = keepOpen ? ["-NoExit"] : [];
    const command = "& " + quoted.join(" ") + (keepOpen ? "" : "; exit $LASTEXITCODE");
    return ["powershell.exe", "-NoLogo", ...mode, "-Command", command];
  }

  const interactive = machine || platform === "macos" ? "-li" : "-i";
  const fish = keepOpen ? "command $argv[2..]; exec $argv[1] " + interactive : "exec $argv[2..]";
  const posix = keepOpen ? '"$@"; exec "$0" ' + interactive : 'exec "$@"';
  const fallback = keepOpen ? '"$@"; exec "$shell" -i' : 'exec "$@"';
  const script = `shell=\${SHELL:-/bin/sh}
case "\${shell##*/}" in
  fish) exec "$shell" ${interactive}c '${fish}' "$shell" "$@" ;;
  sh|bash|zsh|dash|ksh) exec "$shell" ${interactive}c '${posix}' "$shell" "$@" ;;
  *) ${fallback} ;;
esac`;
  // Herdr's remote Windows fallback expects the command to start at argv[4].
  return ["sh", "-c", script, "sh", ...argv];
}

function recent(cache, key) {
  const entry = cache.get(key);
  return entry?.expires > Date.now() ? entry.value : undefined;
}

async function readCached(cache, key, read, cx, active, retry = false) {
  while (active()) {
    let entry = cache.get(key);
    const value = recent(cache, key);
    if (!retry && value !== undefined) return value;

    if (!entry || entry.task.is_done()) {
      for (const [id, item] of cache) {
        if (
          item.task.is_done() &&
          (!(item.expires > Date.now()) || cache.size >= launchCacheLimit)
        ) {
          cache.delete(id);
        }
      }
      const job = {};
      job.task = cx.spawn(async (cx) => {
        try {
          job.value = await read(cx);
          job.expires = Date.now() + launchCacheTtl;
        } catch (error) {
          job.error = error;
        }
      });
      cache.set(key, job);
      entry = job;
    }

    // A warmup task may belong to the orbital view. Wait from this copy and
    // restart the lookup if the copy that owned the task has closed.
    while (active() && !entry.task.is_done()) await cx.sleep(40);
    if (!active()) return undefined;
    if (entry.error) throw entry.error;
    if (entry.value !== undefined) return entry.value;
  }
}

export function installedAgents(machine, cx, active, retry) {
  return readCached(
    installedCache,
    machine,
    async () => {
      const list = await knownAgents({ on: machine });
      return list.filter(
        (agent) =>
          agent.installed &&
          Array.isArray(agent.run) &&
          agent.run.length &&
          !cursorAgentNames.includes(agent.key) &&
          !cursorAgentNames.includes(commandName(agent.run[0])),
      );
    },
    cx,
    active,
    retry,
  );
}

export function catalogKey(machine, cwd, agent) {
  return JSON.stringify([machine, cwd, agent.key, agent.run]);
}

function readCatalogEntries(text) {
  try {
    const stored = new Map(JSON.parse(text ?? "[]"));
    return new Map(
      [...stored].filter(
        ([key, models]) =>
          typeof key === "string" &&
          Array.isArray(models) &&
          models[0]?.id === null &&
          models.every(
            (model) =>
              typeof model?.name === "string" &&
              (model.id === null || typeof model.id === "string"),
          ),
      ),
    );
  } catch {
    return new Map();
  }
}

const catalogFile = () => appHome() + "/nostromo-models-v1.json";

async function loadSavedCatalogs() {
  if (savedCatalogs) return savedCatalogs;

  let text;
  try {
    text = await readTextFile(catalogFile());
  } catch {
    // A missing or unreadable cache must not block the live lookup.
  }
  return (savedCatalogs ??= readCatalogEntries(text));
}

async function saveCatalog(key, models) {
  const saved = await loadSavedCatalogs();
  saved.delete(key);
  saved.set(key, models);
  while (saved.size > launchCacheLimit) saved.delete(saved.keys().next().value);

  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const text = await readTextFile(catalogFile());
      const merged = readCatalogEntries(text);
      for (const [id, catalog] of saved) {
        merged.delete(id);
        merged.set(id, catalog);
      }
      // Leave room for multi-byte names under Herdr's 1 MiB text limit.
      let encoded = JSON.stringify([...merged]);
      while (merged.size > launchCacheLimit || encoded.length > 240000) {
        merged.delete(merged.keys().next().value);
        encoded = JSON.stringify([...merged]);
      }
      if (encoded === text) return;

      try {
        await writeTextFile(catalogFile(), encoded, text);
        return;
      } catch {
        // Another concurrent catalog write may have replaced this snapshot.
      }
    }
  } catch {
    // Keep the in-memory copy when persistence is unavailable.
  }
}

export function agentModels(machine, cwd, agent, cx, active, retry) {
  const key = catalogKey(machine, cwd, agent);
  return readCached(
    catalogCache,
    key,
    async (cx) => {
      const script = await readTextFile(appHome() + "/mods/muthur-agents/agent-models.py");
      if (!script) throw new Error("Missing model catalog reader.");

      const [shell, ...args] = shellArgv(
        ["python3", "-c", script, modelProvider(agent), agent.run[0]],
        machine,
      );
      const result = await exec(shell, args, {
        cwd,
        on: machine,
        timeout: 17000,
      });
      if (result.code) throw new Error("Could not read model catalog.");

      const models = [defaultModel, ...JSON.parse(result.stdout.trimEnd().split("\n").at(-1))];
      cx.spawn(async () => await saveCatalog(key, models));
      return models;
    },
    cx,
    active,
    retry,
  );
}

export function recentInstalledAgents(machine) {
  return recent(installedCache, machine);
}

export function recentAgentModels(key) {
  return recent(catalogCache, key);
}

export function savedAgentModels(key) {
  return savedCatalogs?.get(key);
}

export function catalogIsLoaded() {
  return savedCatalogs !== undefined;
}

export async function loadSavedAgentModels(key) {
  return (await loadSavedCatalogs()).get(key);
}

export function warmAgentModels(machine, resolveFolders, cx, active) {
  if (!savedCatalogs) cx.spawn(async () => await loadSavedCatalogs());
  cx.spawn(async (cx) => {
    let agents;
    try {
      agents = await installedAgents(machine, cx, active);
    } catch {
      return;
    }
    if (!agents || !active()) return;

    const warm = agents.filter(modelProvider);
    await Promise.allSettled(
      [...resolveFolders()].flatMap((cwd) =>
        warm.map((agent) => agentModels(machine, cwd, agent, cx, active)),
      ),
    );
  });
}
