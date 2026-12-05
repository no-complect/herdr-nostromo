import { registerHooks } from "node:module";

registerHooks({
  resolve(name, context, resolve) {
    if (["herdr", "gpui-kit", "gpui-base"].includes(name)) {
      return { url: new URL("./herdr.mjs", import.meta.url).href, shortCircuit: true };
    }
    if (
      name === "./agent-workspace.js" &&
      context.parentURL?.endsWith("/mods/muthur-agents/agent-details.js")
    ) {
      // The installer copies this module into each native mod's directory.
      return resolve("../../mods/muthur-console/agent-workspace.js", {
        ...context,
        parentURL: import.meta.url,
      });
    }
    return resolve(name, context);
  },
});
