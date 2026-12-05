"""Compare a real agent's session workspace with Herdr Core metadata on macOS."""

import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
from uuid import uuid4


ADAPTERS = Path(__file__).resolve().parents[1] / "mods/muthur-console/workspace"


def wait_for(read, seconds=8):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        value = read()
        if value:
            return value
        time.sleep(0.1)
    raise RuntimeError("Timed out waiting for the probe observation")


class Core:
    def __init__(self, root, hc, reports):
        self.root = root
        self.hc = hc
        self.reports = reports
        self.env = {key: os.environ[key] for key in ("PATH", "LANG") if key in os.environ}
        self.env.update(
            HC_SESSION=root.name,
            HC_LAUNCHD_DIRECT="1",
            GIT_CONFIG_GLOBAL="/dev/null",
            GIT_CONFIG_NOSYSTEM="1",
        )
        for key, name in (
            ("XDG_CONFIG_HOME", "c"),
            ("XDG_STATE_HOME", "s"),
            ("XDG_RUNTIME_DIR", "r"),
            ("XDG_DATA_HOME", "d"),
            ("XDG_CACHE_HOME", "cache"),
            ("TMPDIR", "tmp"),
        ):
            folder = root / name
            folder.mkdir()
            self.env[key] = str(folder)

        config = root / "c/herdr-core/config.toml"
        config.parent.mkdir()
        config.write_text("notes = false\n")

    def call(self, *args, json_output=True):
        result = subprocess.run(
            [self.hc, *args],
            cwd=self.root,
            env=self.env,
            capture_output=True,
            text=True,
            timeout=12,
        )
        if result.returncode:
            raise RuntimeError(f"hc {args[0]} failed: {(result.stderr or result.stdout).strip()}")
        return json.loads(result.stdout) if json_output else result.stdout

    def listing(self):
        result = self.call("ls", "--json")
        return result["terminals"] if isinstance(result, dict) else result

    def agent_command(self, argv, settings, *, loopback=False):
        # The CLI may start helper processes. Keep their writes in the fixture
        # and block external requests even when Core needs an unrestricted socket.
        policy = f'''
(version 1)
(allow default)
(deny network-outbound)
(allow network-outbound (remote unix-socket (subpath "{self.root / "r"}")))
(deny file-write*)
(allow file-write* (subpath "{self.root}") (literal "/dev/null") (regex #"^/dev/tty"))
'''
        if loopback:
            policy += """
(allow network-outbound (remote ip "localhost:*"))
(deny network-inbound)
(allow network-inbound (local ip "localhost:*"))
"""
        environment = [f"{key}={value}" for key, value in (self.env | settings).items()]
        return [
            "/usr/bin/env",
            *environment,
            "/usr/bin/sandbox-exec",
            "-p",
            policy,
            *map(str, argv),
        ]

    @contextmanager
    def terminal(self, cwd, argv, settings, *, loopback=False):
        command = self.agent_command(argv, settings, loopback=loopback)
        record = self.call(
            "run",
            "--bg",
            "--json",
            "--no-parent",
            "--no-notify",
            "--cwd",
            str(cwd),
            "--",
            *command,
        )
        address = record["address"]
        try:
            yield address
        finally:
            if any(terminal["address"] == address for terminal in self.listing()):
                self.call("kill", address, "--json")

    def compare(self, name, address, workspace, *, session=None, allow_native=False):
        def foreground_record():
            terminal = self.call("get", address, "--json")
            if terminal["state"] != "live":
                raise RuntimeError(f"{name}: terminal exited before the snapshot")
            if (terminal.get("foreground") or {}).get("cwd"):
                return terminal

        expected = Path(workspace).resolve(strict=True)
        terminal = wait_for(foreground_record)
        # Let Core sample the foreground again after the session reports ready.
        # A startup snapshot can still describe the launching shell.
        for _ in range(2):
            time.sleep(1)
            terminal = wait_for(foreground_record)
        foreground = Path(terminal["foreground"]["cwd"]).resolve()
        shown = (
            foreground.relative_to(self.root)
            if foreground.is_relative_to(self.root)
            else "<outside fixture>"
        )
        if self.reports and (foreground != expected or not allow_native):

            def verified_report():
                current = foreground_record()
                serialized = current and current.get("labels", {}).get("nostromo.workspace")
                if not serialized:
                    return None
                report = json.loads(serialized)
                if (
                    report.get("version") == 1
                    and report.get("session") == session
                    and report.get("pid") == current["foreground"]["pid"]
                    and report.get("created") == current["created_ms"]
                    and report.get("cwd") == str(expected)
                ):
                    return report

            try:
                wait_for(verified_report)
            except RuntimeError:
                print(
                    f"MISMATCH {name}: no verified report for {expected.relative_to(self.root)} "
                    f"while Herdr reports {shown}",
                    flush=True,
                )
                return False
            print(
                f"MATCH {name}: verified report for {expected.relative_to(self.root)}, Herdr foreground {shown}",
                flush=True,
            )
            return True

        label = "MATCH" if expected == foreground else "MISMATCH"
        session_label = "present" if terminal.get("labels", {}).get("agent.session") else "missing"
        print(
            f"{label} {name}: agent {expected.relative_to(self.root)}, "
            f"Herdr {shown}, session label {session_label}",
            flush=True,
        )
        return expected == foreground


def worktrees(core):
    checkout, first, second = (core.root / name for name in ("checkout", "first", "second"))
    for argv in (
        ["init", "-q", str(checkout)],
        [
            "-C",
            str(checkout),
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.test",
            "commit",
            "-qm",
            "fixture",
            "--allow-empty",
        ],
        *[
            ["-C", str(checkout), "worktree", "add", "-q", "--detach", str(worktree)]
            for worktree in (first, second)
        ],
    ):
        subprocess.run(["git", *argv], cwd=core.root, env=core.env, check=True, timeout=12)
    return checkout, first, second


def observe(log, position, expected=None):
    def read():
        if not log.exists():
            return None
        lines = log.read_text().splitlines()
        if len(lines) <= position:
            return None
        try:
            return json.loads(lines[position])
        except json.JSONDecodeError:
            return None

    try:
        observation = wait_for(read)
    except RuntimeError as error:
        raise RuntimeError(
            f"{log.name} never received session observation {position + 1}"
        ) from error
    if not observation.get("session") or not observation.get("workspace"):
        raise RuntimeError("The provider did not report a session and a workspace")
    if expected is not None and Path(observation["workspace"]).resolve() != expected:
        raise RuntimeError(
            f"Provider opened a different workspace from the fixture: {observation['workspace']}"
        )
    return observation


def probe_pi(core, binary, checkout, first, second):
    log = core.root / "pi.jsonl"
    sessions = []
    for worktree in (first, second):
        transcript = worktree / "fixture.jsonl"
        session = str(uuid4())
        transcript.write_text(
            json.dumps(
                {
                    "type": "session",
                    "version": 3,
                    "id": session,
                    "timestamp": "2026-01-01T00:00:00.000Z",
                    "cwd": str(worktree),
                }
            )
            + "\n"
        )
        sessions.append((transcript, session))
    (first_transcript, first_id), (second_transcript, second_id) = sessions

    extension = core.root / "probe.mjs"
    extension.write_text(f"""
import {{ appendFileSync }} from 'node:fs';
export default function(pi) {{
  pi.on('session_start', (_, ctx) => appendFileSync({json.dumps(str(log))},
    JSON.stringify({{ workspace: ctx.cwd, session: ctx.sessionManager.getSessionId() }}) + '\\n'));
  pi.registerCommand('workspace-probe-switch', {{
    description: 'Switch to the second fixture session',
    handler: async (_, ctx) => {{ await ctx.switchSession({json.dumps(str(second_transcript))}); }},
  }});
}}
""")
    settings = {"PI_CODING_AGENT_DIR": str(core.root / "pi"), "PI_OFFLINE": "1"}
    argv = [
        binary,
        "--no-extensions",
        "--extension",
        extension,
        "--no-skills",
        "--no-themes",
        "--no-prompt-templates",
    ]
    if core.reports:
        argv.extend(["--extension", ADAPTERS / "pi-workspace.js"])
    with core.terminal(checkout, argv, settings) as address:
        fresh = observe(log, 0, checkout)
        yield core.compare("Pi fresh launch", address, fresh["workspace"], session=fresh["session"])

    with core.terminal(checkout, [*argv, "--session", first_transcript], settings) as address:
        resumed = observe(log, 1, first)
        if resumed["session"] != first_id:
            raise RuntimeError("Pi did not open the first fixture session")
        yield core.compare(
            "Pi cross-worktree resume", address, resumed["workspace"], session=first_id
        )
        core.call("send", "--json", address, "/workspace-probe-switch")
        switched = observe(log, 2, second)
        if switched["session"] != second_id:
            raise RuntimeError("Pi did not switch to the second fixture session")
        yield core.compare(
            "Pi in-place session switch", address, switched["workspace"], session=second_id
        )


def probe_grok(core, binary, checkout, first, _second):
    profile = core.root / "grok"
    hooks = profile / "hooks"
    hooks.mkdir(parents=True)
    compatibility = ("skills", "rules", "agents", "mcps", "hooks", "sessions")
    config = "[cli]\nauto_update = false\n"
    for tool in ("claude", "cursor"):
        config += f"[compat.{tool}]\n" + "".join(f"{key} = false\n" for key in compatibility)
    if core.reports:
        command = "exec " + shlex.join(("python3", "-B", str(ADAPTERS / "grok-workspace.py")))
        config += f'[ui.status_line]\ntype = "command"\ncommand = {json.dumps(command)}\n'
    (profile / "config.toml").write_text(config)

    settings = {
        "GROK_HOME": str(profile),
        "GROK_MEMORY": "0",
        "GROK_TELEMETRY_ENABLED": "0",
        "GROK_CLI_CHAT_PROXY_BASE_URL": "http://127.0.0.1:9",
        "XAI_API_KEY": "workspace-fixture-key",
    }

    def capture_to(log):
        source = f"""
import json
import os
from pathlib import Path
import sys

event = json.load(sys.stdin)
workspace = event.get("cwd") or os.environ["GROK_WORKSPACE_ROOT"]
session = os.environ["GROK_SESSION_ID"]
Path({str(log)!r}).write_text(json.dumps({{"workspace": workspace, "session": session}}))
"""
        command = shlex.join((sys.executable, "-B", "-c", source))
        (hooks / "probe.json").write_text(
            json.dumps(
                {
                    "hooks": {
                        "SessionStart": [{"hooks": [{"type": "command", "command": command}]}]
                    },
                }
            )
        )

    def finish_trust(address, read):
        trusted = set()

        def sample():
            observation = read()
            if observation:
                return observation
            screen = core.call("read", address, json_output=False)
            if "Do you trust the contents of this directory?" in screen:
                fixture_dirs = (
                    checkout,
                    first,
                    profile / "worktrees" / f"{core.root.name}-checkout" / "fixture",
                )
                for path in fixture_dirs:
                    if path not in trusted and str(path) in screen:
                        core.call("keys", "--json", address, "y")
                        trusted.add(path)
                        break

        return wait_for(sample, seconds=15)

    for case, arguments, expected in (
        ("Grok fresh launch", [], checkout),
        ("Grok explicit worktree directory", ["--cwd", first], first),
    ):
        log = core.root / ("grok-checkout.jsonl" if expected == checkout else "grok-first.jsonl")
        capture_to(log)
        with core.terminal(checkout, [binary, *arguments], settings) as address:
            finish_trust(address, log.exists)
            session = observe(log, 0, expected)
            yield core.compare(
                case, address, session["workspace"], session=session["session"], allow_native=True
            )

    log = core.root / "grok-resume.jsonl"
    capture_to(log)
    with core.terminal(
        checkout, [binary, "--cwd", first, "--resume", session["session"]], settings
    ) as address:
        finish_trust(address, log.exists)
        resumed = observe(log, 0, first)
        if resumed["session"] != session["session"]:
            raise RuntimeError("Grok did not resume the fixture session")
        yield core.compare(
            "Grok resume with explicit directory",
            address,
            resumed["workspace"],
            session=resumed["session"],
        )

    log = core.root / "grok-native.jsonl"
    capture_to(log)
    with core.terminal(checkout, [binary, "--worktree", "fixture"], settings) as address:

        def generated_worktree():
            screen = core.call("read", address, json_output=False)
            for line in screen.splitlines():
                _, separator, path = line.partition("Worktree ready: ")
                if separator:
                    worktree = Path(path.strip())
                    if worktree.is_relative_to(profile) and (worktree / ".git").is_file():
                        return worktree

        selected = finish_trust(address, generated_worktree)
        created = observe(log, 0, selected)
        yield core.compare(
            "Grok provider-created worktree",
            address,
            created["workspace"],
            session=created["session"],
        )


def opencode_session(core, binary, workspace, settings):
    title = "Workspace fixture " + uuid4().hex[:8]
    request = {"title": title, "location": {"directory": str(workspace)}}
    create = core.agent_command(
        [binary, "api", "session.create", "--standalone", "--data", json.dumps(request)],
        settings,
        loopback=True,
    )
    result = subprocess.run(
        create,
        cwd=workspace,
        env=core.env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=12,
    )
    if result.returncode or not result.stdout.strip():
        raise RuntimeError(f"OpenCode session creation failed: {result.stderr.strip()}")
    session = json.loads(result.stdout.strip().splitlines()[-1]).get("data", {})
    if (
        session.get("title") != title
        or session.get("location", {}).get("directory") != str(workspace)
        or not session.get("id")
    ):
        raise RuntimeError(
            "OpenCode did not save the uniquely titled session in the fixture worktree"
        )
    return session


def probe_opencode(core, binary, checkout, first, second):
    profile = core.root / "opencode"
    profile.mkdir()
    settings = {
        "OPENCODE_TEST_HOME": str(profile),
        "OPENCODE_DISABLE_AUTOUPDATE": "true",
        "OPENCODE_DISABLE_MODELS_FETCH": "true",
        "OPENCODE_DISABLE_CLAUDE_CODE": "true",
        "OPENCODE_DISABLE_FREE_MODELS": "true",
    }
    session = opencode_session(core, binary, first, settings)
    if core.reports:
        next_session = opencode_session(core, binary, second, settings)
        switcher = core.root / "opencode-switch"
        switcher.mkdir()
        (switcher / "tui.js").write_text(f"""
import {{ Plugin }} from "@opencode/plugin/tui";
export default Plugin.define({{
  id: "nostromo.workspace-fixture",
  setup(context) {{
    return context.keymap.layer(() => ({{
      mode: "global",
      commands: [{{
        id: "nostromo.fixture.switch",
        title: "Switch workspace fixture",
        slash: {{ name: "workspace-probe-switch" }},
        run: () => context.ui.router.navigate({{ type: "session", sessionID: {json.dumps(next_session["id"])} }})
      }}]
    }}));
  }}
}});
""")
        cli_config = Path(core.env["XDG_CONFIG_HOME"]) / "opencode/cli.json"
        cli_config.parent.mkdir(exist_ok=True)
        cli_config.write_text(json.dumps({"plugins": [str(ADAPTERS / "opencode"), str(switcher)]}))

    for case, arguments in (
        ("OpenCode resume with explicit directory", [first]),
        ("OpenCode cross-worktree resume", []),
    ):
        argv = [binary, "--standalone", *arguments, "--session", session["id"]]
        with core.terminal(checkout, argv, settings, loopback=True) as address:

            def opened_fixture():
                screen = core.call("read", address, json_output=False)
                return session["title"] in screen and str(first) in screen

            wait_for(opened_fixture)
            yield core.compare(case, address, first, session=session["id"])
            if core.reports and not arguments:
                core.call("send", "--json", address, "/workspace-probe-switch")
                wait_for(
                    lambda: next_session["title"] in core.call("read", address, json_output=False)
                )
                yield core.compare(
                    "OpenCode in-place session switch", address, second, session=next_session["id"]
                )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    probes = {"pi": probe_pi, "grok": probe_grok, "opencode": probe_opencode}
    parser.add_argument("provider", choices=probes)
    parser.add_argument("--binary", help="path to an installed provider CLI")
    parser.add_argument(
        "--reports",
        action="store_true",
        help="verify the installed workspace adapter against Herdr",
    )
    args = parser.parse_args()
    binary = shutil.which(args.binary or args.provider)
    hc = shutil.which("hc")
    if sys.platform != "darwin" or not hc or not binary:
        parser.error("macOS, hc, and the selected provider executable are required")

    with tempfile.TemporaryDirectory(prefix="nwp-", dir="/private/tmp") as folder:
        core = Core(Path(folder).resolve(), hc, args.reports)
        if core.listing():
            raise RuntimeError("Expected an empty disposable Herdr Core instance")
        try:
            results = list(probes[args.provider](core, binary, *worktrees(core)))
            return 0 if all(results) else 1
        finally:
            core.call("server", "stop", "--json")


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (
        KeyError,
        OSError,
        RuntimeError,
        TypeError,
        ValueError,
        subprocess.SubprocessError,
    ) as error:
        print(f"Probe could not complete: {error}", file=sys.stderr)
        sys.exit(2)
