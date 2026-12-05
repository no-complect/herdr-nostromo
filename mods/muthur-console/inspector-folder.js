import { focused, panes, spaces, watchFolder, window } from "herdr";

export function focusedFolder() {
  const space = spaces().find((space) => space.active);
  const focus = focused();
  const pane = focus?.pane ? panes().find((pane) => pane.pane === focus.pane) : null;
  const cwd = pane?.cwd || focus?.cwd || space?.folder;

  // A remote terminal can be focused before its pane appears in the layout.
  let on;
  if (focus?.pane === null) {
    const { terminal } = focus;
    on = terminal?.includes("/") ? terminal.split("/")[0] : null;
  } else {
    on = space?.machine ?? null;
  }

  return {
    cwd,
    on,
    space: space?.id,
  };
}

export function refreshInspectorIfDue(inspector, cx) {
  const active = window()?.active !== false;
  const refocused = active && inspector.windowActive === false;
  inspector.windowActive = active;

  const { context } = inspector;
  if (!context) return;
  if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
  if (!active || inspector.loading || inspector.busy) return;

  const now = Date.now();
  if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) {
    inspector.refresh(cx);
  }
}

export function watchInspectorFolder(inspector, root, context, cx) {
  if (context.on || context.watch?.root === root) return;
  context.watch?.pending?.cancel();

  const watch = { root };
  context.watch = watch;
  cx.spawn(async (cx) => {
    try {
      while (inspector.context === context && context.watch === watch) {
        watch.pending = watchFolder(root);
        const paths = await watch.pending;
        if (paths.length && context.watch === watch && inspector.current(context)) {
          context.dirtyAt = Date.now() + 1;
          refreshInspectorIfDue(inspector, cx);
        }
      }
    } catch {
      if (context.watch === watch) context.watch = null;
    }
  });
}
