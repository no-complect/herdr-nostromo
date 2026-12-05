import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import "./support/register.mjs";
import { host } from "./support/herdr.mjs";
import { taskContext } from "./support/context.mjs";

const { default: Files } = await import("../mods/muthur-console/files.js");
const { default: Changes } = await import("../mods/muthur-console/changes.js");

const execute = promisify(execFile);

async function workspace(t) {
  const temp = await realpath(await mkdtemp(path.join(tmpdir(), "nostromo tests ")));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = path.join(temp, "fixture repo");
  await mkdir(root);
  // Never inherit a caller's GIT_DIR, worktree, signing configuration or hooks.
  const env = {
    PATH: process.env.PATH,
    HOME: temp,
    GIT_CONFIG_NOSYSTEM: "1",
    LC_ALL: "C",
    GIT_AUTHOR_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@localhost",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_COMMITTER_EMAIL: "fixture@localhost",
  };
  const git = async (...args) => (await execute("git", args, { cwd: root, env })).stdout;
  await git("init", "-b", "main");
  await writeFile(path.join(root, "guide.txt"), "before\n");
  await git("add", "guide.txt");
  await git("commit", "-m", "initial");
  const cx = taskContext();
  // Treat the fixture as one connected machine so filesystem watches stay inactive.
  const machine = "fixture";
  const space = {
    active: true,
    id: "s1",
    tabs: [{ id: "t1" }],
    folder: root,
    machine,
  };
  Object.assign(host, {
    spaces: [space],
    panes: [],
    focused: { cwd: root },
    active: true,
    checking: true,
    readTextFile: async (file, options) => {
      assert.equal(options.on, machine);
      return readFile(file, "utf8");
    },

    exec: async (program, args, { cwd, on }) => {
      assert.equal(on, machine);
      assert.ok(["git", "sh"].includes(program));
      try {
        const result = await execute(program, args, { cwd: cwd ?? root, env });
        return { code: 0, ...result };
      } catch (error) {
        return {
          code: error.code,
          stdout: error.stdout,
          stderr: error.stderr,
        };
      }
    },
  });
  return {
    cx,
    root,
    git,
    temp,
    space,
  };
}

test("Files and Changes reflect real Git edits, preview and commit all changes", async (t) => {
  const { cx, root, git } = await workspace(t);
  await writeFile(path.join(root, "guide.txt"), "after\n");
  await writeFile(path.join(root, "new document.txt"), "new file\n");
  const files = new Files();
  const changes = new Changes();
  files.init(cx);
  changes.init(cx);
  await cx.flush();
  assert.equal(files.error, null);
  assert.equal(changes.error, null);
  assert.deepEqual(
    files.entries.get("").map((e) => e.name),
    ["guide.txt", "new document.txt"],
  );
  assert.equal(files.marks[path.join(root, "guide.txt")], "M");
  assert.deepEqual(
    changes.files.map((f) => [f.path, f.status]),
    [
      ["guide.txt", "M"],
      ["new document.txt", "A"],
    ],
  );
  assert.deepEqual(
    changes.rows.filter((r) => ["+", "-"].includes(r.kind)).map((r) => [r.kind, r.text]),
    [
      ["-", "before"],
      ["+", "after"],
    ],
  );
  files.show("new document.txt", cx);
  changes.pick("new document.txt", cx);
  await cx.flush();
  assert.equal(files.code.value, "new file\n");
  assert.equal(files.code.readonly, true);
  assert.ok(changes.rows.some((r) => r.kind === "+" && r.text === "new file"));

  const release = t.mock.method(files.code, "release");
  files.show("guide.txt", cx);
  await cx.flush();
  assert.equal(release.mock.callCount(), 1);
  assert.equal(files.code.value, "after\n");

  changes.message = "apply fixture edits";
  changes.commit(cx);
  await cx.flush();
  assert.equal(changes.note, null);
  assert.equal((await git("log", "-1", "--format=%s")).trim(), "apply fixture edits");
  assert.equal(await git("status", "--porcelain"), "");
  assert.deepEqual(changes.files, []);
});

test("Files and Changes both show an add/add merge conflict", async (t) => {
  const { cx, root, git } = await workspace(t);
  await git("switch", "-c", "other");
  await writeFile(path.join(root, "same.txt"), "other\n");
  await git("add", "same.txt");
  await git("commit", "-m", "add from other branch");
  await git("switch", "main");
  await writeFile(path.join(root, "same.txt"), "main\n");
  await git("add", "same.txt");
  await git("commit", "-m", "add from main");
  await assert.rejects(git("merge", "other"), { code: 1 });
  assert.equal((await git("status", "--porcelain=v1")).trim(), "AA same.txt");

  const files = new Files();
  const changes = new Changes();
  files.init(cx);
  changes.init(cx);
  await cx.flush();

  assert.deepEqual(
    changes.files.map((file) => [file.path, file.status]),
    [["same.txt", "U"]],
  );
  assert.equal(files.marks[path.join(root, "same.txt")], "U");
});

test("a focus change keeps a pending commit out of the newly focused repository", async (t) => {
  const { cx, root, git, space, temp } = await workspace(t);
  await writeFile(path.join(root, "guide.txt"), "pending\n");
  const changes = new Changes();
  changes.init(cx);
  await cx.flush();
  const head = await git("rev-parse", "HEAD");
  changes.message = "entered under the original focus";
  host.focused = { cwd: temp };
  space.folder = temp;
  changes.commit(cx);
  await cx.flush();
  assert.equal(await git("rev-parse", "HEAD"), head);
  assert.equal(await git("diff", "--name-only", "--cached"), "");
  assert.match(await git("status", "--porcelain"), / M guide.txt/);
});

test("an older Files read cannot overwrite a newer visit to the same path", async (t) => {
  const { cx, root } = await workspace(t);
  await writeFile(path.join(root, "other.txt"), "other\n");
  const files = new Files();
  files.init(cx);
  await cx.flush();

  const earlier = Promise.withResolvers();
  const started = Promise.withResolvers();
  const read = host.readTextFile;
  host.readTextFile = () => {
    started.resolve();
    return earlier.promise;
  };
  files.show("guide.txt", cx);
  await started.promise;

  const latest = taskContext();
  host.readTextFile = read;
  await writeFile(path.join(root, "guide.txt"), "latest\n");
  files.show("other.txt", latest);
  files.show("guide.txt", latest);
  await latest.flush();
  assert.equal(files.code.value, "latest\n");

  earlier.resolve("stale\n");
  await cx.flush();
  assert.equal(files.code.value, "latest\n");
});

test("a failed background diff cannot replace the newer selected file", async (t) => {
  const { cx, root, git } = await workspace(t);
  await writeFile(path.join(root, "second.txt"), "before\n");
  await git("add", "second.txt");
  await git("commit", "-m", "add second file");
  await writeFile(path.join(root, "guide.txt"), "first change\n");
  await writeFile(path.join(root, "second.txt"), "second change\n");

  const earlier = Promise.withResolvers();
  const started = Promise.withResolvers();
  const exec = host.exec;
  host.exec = (program, args, options) => {
    if (program === "git" && args.includes("diff") && args.at(-1) === "guide.txt") {
      started.resolve();
      return earlier.promise;
    }
    return exec(program, args, options);
  };

  const changes = new Changes();
  changes.init(cx);
  await started.promise;

  const latest = taskContext();
  changes.pick("second.txt", latest);
  await latest.flush();
  assert.ok(changes.rows.some((row) => row.text === "second change"));

  earlier.resolve({ code: 1, stderr: "earlier diff failed" });
  await cx.flush();
  assert.equal(changes.open, "second.txt");
  assert.ok(changes.rows.some((row) => row.text === "second change"));
});
