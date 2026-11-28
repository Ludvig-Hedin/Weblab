// biome-ignore-all lint/style/noDoneCallback: node:test supplies TestContext for fixture cleanup.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  findRecoveryDirectory,
  projectRecoveryDirectory,
  recoveryDirectory,
} from "./checkpoints.mjs";
import { RevisionChanged, replace } from "./files.mjs";

const prefix = "refs/weblab-studio/checkpoints/";
const day = 86_400_000;
function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "studio-checkpoint-")));
  t.after(() => rmSync(base, { force: true, recursive: true }));
  const project = join(base, "project");
  const profile = join(base, "profile");
  mkdirSync(project);
  const { dev, ino } = statSync(project, { bigint: true });
  const key = `${dev}-${ino}`;
  const store = join(profile, "checkpoints", `${key}.git`);
  const recovery = join(profile, "recovery", key);
  const git = (args, input) =>
    execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
      cwd: project,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
      },
      input,
    }).trimEnd();
  git(["init", "-q"]);
  writeFileSync(join(project, "page.tsx"), "base");
  git(["add", "--", "page.tsx"]);
  git([
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@localhost",
    "commit",
    "-qm",
    "base",
  ]);
  const save = (from, to, check, jobId) =>
    replace(
      project,
      profile,
      "page.tsx",
      from,
      to,
      check ?? (() => undefined),
      jobId
    );
  return { base, git, profile, project, recovery, save, store };
}

test("project history, advertised refs and mirror exclude uncommitted checkpoint bytes", (t) => {
  const { base, project, store, git, save } = fixture(t);
  const previous = git(["log", "--all", "--format=%H"]);
  writeFileSync(join(project, "page.tsx"), "private staged bytes");
  git(["add", "--", "page.tsx"]);
  writeFileSync(join(project, "page.tsx"), "private working bytes");
  const index = readFileSync(join(project, ".git/index"));
  const ref = save("private working bytes", "my edit");
  assert.equal(git(["log", "--all", "--format=%H"]), previous);
  assert.equal(git(["ls-remote", ".", `${prefix}*`]), "");
  const mirror = join(base, "mirror.git");
  git(["init", "-q", "--bare", mirror]);
  git(["push", "-q", "--mirror", mirror]);
  assert.equal(git(["--git-dir", mirror, "for-each-ref", prefix]), "");
  const privateBlob = git(["hash-object", "--stdin"], "private working bytes");
  for (const dir of [join(project, ".git"), mirror]) {
    assert.equal(
      git(
        ["--git-dir", dir, "cat-file", "--batch-check=%(objecttype)"],
        `${privateBlob}\n`
      ),
      `${privateBlob} missing`
    );
  }
  assert.equal(
    git(["--git-dir", store, "show", `${ref}:page.tsx`]),
    "private working bytes"
  );
  assert.equal(git(["--git-dir", store, "rev-parse", `${ref}^`]), previous);
  assert.deepEqual(readFileSync(join(project, ".git/index")), index);
});

test("one successful batch ref survives a pre-write retry", (t) => {
  const { project, profile, store, recovery, git, save } = fixture(t);
  const jobId = randomUUID();
  let checks = 0;
  assert.throws(
    () =>
      save(
        "base",
        "mine",
        () => {
          checks += 1;
          if (checks === 2) {
            writeFileSync(join(project, "page.tsx"), "agent");
          }
        },
        jobId
      ),
    RevisionChanged
  );
  const ref = save("agent", "merged", undefined, jobId);
  const dir = recoveryDirectory(project, profile, ref);
  assert.equal(projectRecoveryDirectory(project, profile), recovery);
  assert.equal(findRecoveryDirectory(project, profile, jobId), dir);
  assert.equal(readFileSync(join(dir, "before"), "utf8"), "agent");
  assert.equal(
    git(["--git-dir", store, "for-each-ref", "--format=%(refname)", prefix]),
    ref
  );
  assert.equal(git(["--git-dir", store, "show", `${ref}:page.tsx`]), "agent");
});

test("retention keeps the newest fifty, all recent checkpoints and unresolved recovery", (t) => {
  const { store, recovery, git, save } = fixture(t);
  const first = save("base", "one");
  const oid = git(["--git-dir", store, "rev-parse", first]);
  const old = Date.now() - 8 * day;
  const ids = Array.from(
    { length: 52 },
    (_, i) => `${old + i}-${randomUUID()}`
  );
  // Seed cheap refs to one real snapshot. The first is an interrupted or conflicting operation.
  for (const [index, id] of ids.entries()) {
    mkdirSync(join(recovery, id));
    writeFileSync(
      join(recovery, id, "source.json"),
      JSON.stringify(index === 2 ? { file: "legacy.tsx" } : { undoJobId: null })
    );
    if (index > 0) {
      writeFileSync(join(recovery, id, "complete"), "");
    }
  }
  git(
    ["--git-dir", store, "update-ref", "--stdin"],
    ids.map((id) => `create ${prefix}${id} ${oid}\n`).join("")
  );
  writeFileSync(join(recovery, ids[1], "undo-receipt.json"), "{}");
  save("one", "two");
  const refs = git([
    "--git-dir",
    store,
    "for-each-ref",
    "--format=%(refname)",
    prefix,
  ]).split("\n");
  assert.equal(refs.length, 53);
  assert.ok(refs.includes(prefix + ids[2]));
  assert.ok(refs.includes(prefix + ids[1]));
  assert.ok(refs.includes(prefix + ids[0]));
  assert.ok(existsSync(join(recovery, ids[0])));
  assert.ok(!refs.includes(prefix + ids[3]));
  assert.ok(!existsSync(join(recovery, ids[3])));
  // Once more than fifty are newer than a week, every recent ref stays.
  const recentIds = Array.from(
    { length: 52 },
    (_, i) => `${Date.now() - day + i}-${randomUUID()}`
  );
  for (const id of recentIds) {
    mkdirSync(join(recovery, id));
    writeFileSync(
      join(recovery, id, "source.json"),
      JSON.stringify({ undoJobId: null })
    );
    writeFileSync(join(recovery, id, "complete"), "");
  }
  git(
    ["--git-dir", store, "update-ref", "--stdin"],
    recentIds.map((id) => `create ${prefix}${id} ${oid}\n`).join("")
  );
  save("two", "three");
  const remaining = git([
    "--git-dir",
    store,
    "for-each-ref",
    "--format=%(refname)",
    prefix,
  ]).split("\n");
  assert.equal(remaining.length, 58);
  assert.ok(recentIds.every((id) => remaining.includes(prefix + id)));
});
