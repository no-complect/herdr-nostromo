import { workspacePublisher } from "./report.js";

export default function (pi) {
  const report = workspacePublisher("pi");
  if (!report) return;

  pi.on("session_start", (_event, ctx) => report(ctx.sessionManager.getSessionId(), ctx.cwd));
  pi.on("session_shutdown", () => report());
}
