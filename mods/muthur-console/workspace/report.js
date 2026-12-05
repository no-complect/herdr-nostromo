import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const script = fileURLToPath(new URL("./workspace_report.py", import.meta.url));

export function workspacePublisher(provider) {
  if (!process.env.HC_TERMINAL_ID) return;

  let pending = Promise.resolve();
  let reported;
  let desired;
  return (session = "", cwd = "") => {
    const key = JSON.stringify([session, cwd]);
    desired = key;
    pending = pending.then(async () => {
      if (desired !== key || reported === key) return;

      try {
        await exec("python3", ["-B", script, provider, String(process.pid), session, cwd], {
          timeout: 4000,
        });
        reported = key;
      } catch {
        // An unavailable terminal or reporter leaves Herdr's own workspace in use.
      }
    });
    return pending;
  };
}
