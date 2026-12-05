import { Plugin } from "@opencode/plugin/tui";
import { createEffect, createRoot } from "solid-js";
import { workspacePublisher } from "../report.js";

export default Plugin.define({
  id: "nostromo.workspace",
  setup(context) {
    const report = workspacePublisher("opencode");
    if (!report) return;

    return createRoot((dispose) => {
      createEffect(() => {
        const route = context.ui.router.current();
        const session =
          route.type === "session" ? context.data.session.get(route.sessionID) : undefined;
        const directory = session?.location?.directory;
        if (session?.id && directory) void report(session.id, directory);
        else void report();
      });
      return () => {
        dispose();
        void report();
      };
    });
  },
});
