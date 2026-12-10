import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

const prefix = "refs/weblab-studio/checkpoints/";
const jobUuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
const checkpointName = /^(\d{13})-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
const week = 7 * 24 * 60 * 60 * 1000;

function projectKey(root) {
  const { dev, ino } = statSync(root, { bigint: true });
  return `${dev}-${ino}`;
}

export function projectRecoveryDirectory(root, profile) {
  return join(profile, "recovery", projectKey(root));
}

export function findRecoveryDirectory(root, profile, jobId) {
  if (!jobUuid.test(jobId)) {
    return;
  }
  const dir = projectRecoveryDirectory(root, profile);
  if (!existsSync(dir)) {
    return;
  }
  const id = readdirSync(dir).find(
    (name) => checkpointName.test(name) && name.endsWith(jobId)
  );
  return id && join(dir, id);
}

export function recoveryDirectory(root, profile, ref) {
  const id = ref.slice(prefix.length);
  if (!(ref.startsWith(prefix) && checkpointName.test(id))) {
    throw new Error("Unknown Studio checkpoint.");
  }
  return join(projectRecoveryDirectory(root, profile), id);
}

function git(cwd, args, input, extraEnv) {
  // Ignore inherited project/index/object-store overrides. A Studio checkpoint
  // (including its private blobs) must never enter the user's repository.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))
  );
  return execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
    cwd,
    encoding: "utf8",
    env: {
      ...env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      ...extraEnv,
    },
    input,
    maxBuffer: 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
    // The first local fetch copies the committed tree, including large media.
    // Subsequent saves reuse it and the small Git operations keep their usual limit.
    timeout: args[0] === "fetch" ? 300_000 : 30_000,
  }).trimEnd();
}

// Verify the independent normal receipt at the point of eviction. A fallback
// receipt lives inside the directory being pruned and cannot release this pin.
function durableReceipt(historyDir, jobId, ref, dir, record) {
  if (!(historyDir && jobUuid.test(jobId))) {
    return false;
  }
  const fd = openSync(join(historyDir, `${jobId}.json`), "r");
  try {
    const receipt = JSON.parse(readFileSync(fd, "utf8"));
    const saved = recoveryDiffs(dir, record);
    if (
      receipt.jobId !== jobId ||
      receipt.checkpointId !== ref ||
      receipt.status !== "done" ||
      receipt.diffs?.length !== saved.length ||
      saved.some(({ file, before, after }, index) => {
        const diff = receipt.diffs[index];
        return (
          diff?.file !== file || diff.before !== before || diff.after !== after
        );
      })
    ) {
      return false;
    }
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  // Persist the directory entries as well, including a newly created history
  // directory in the Studio profile. A sync error leaves raw recovery pinned.
  for (const parent of [
    historyDir,
    dirname(historyDir),
    dirname(dirname(historyDir)),
  ]) {
    const parentFd = openSync(parent, "r");
    try {
      fsyncSync(parentFd);
    } finally {
      closeSync(parentFd);
    }
  }
  return true;
}

export function recoveryDiffs(
  dir,
  record = JSON.parse(readFileSync(join(dir, "source.json"), "utf8"))
) {
  return (record.files ?? [record.file]).map((file, index) => {
    const location = record.files ? join(dir, String(index)) : dir;
    // A created file has no before image; a deleted one has no intended one.
    const image = (name, marker) =>
      existsSync(join(location, marker)) && !existsSync(join(location, name))
        ? null
        : readFileSync(join(location, name), "utf8");
    return {
      after: image("intended", "deleted"),
      before: image("before", "absent"),
      file,
    };
  });
}

function unreferenced(dir, id, historyDir) {
  if (!existsSync(join(dir, "complete"))) {
    return false;
  }
  try {
    const record = JSON.parse(readFileSync(join(dir, "source.json"), "utf8"));
    if (record.undoJobId === null) {
      return !existsSync(join(dir, "undo-receipt.json"));
    }
    const jobId = id.slice(14);
    if (record.undoJobId !== undefined && record.undoJobId !== jobId) {
      return false;
    }
    return durableReceipt(historyDir, jobId, prefix + id, dir, record);
  } catch {
    return false;
  }
}

// The project turn lock covers this per-project bare repository as well.
// An incomplete record can be crash or conflict evidence. Keep it indefinitely.
function prune(store, recovery, historyDir) {
  const cutoff = Date.now() - week;
  const ids = readdirSync(recovery)
    .filter((id) => checkpointName.test(id))
    .sort()
    .reverse();
  const expired = ids
    .slice(50)
    .filter(
      (id) =>
        Number(id.slice(0, 13)) < cutoff &&
        unreferenced(join(recovery, id), id, historyDir)
    );
  if (!expired.length) {
    return;
  }
  git(
    store,
    ["update-ref", "--stdin"],
    expired.map((id) => `delete ${prefix}${id}\n`).join("")
  );
  for (const id of expired) {
    rmSync(join(recovery, id), { force: true, recursive: true });
  }
  git(store, ["-c", "gc.autoDetach=false", "gc", "--prune=now", "--quiet"]);
}

export function checkpoint(
  root,
  profile,
  file,
  before,
  after,
  mode,
  undoJobId = null,
  historyDir = null
) {
  return checkpointBatch(
    root,
    profile,
    [{ after, before, file, mode }],
    undoJobId,
    historyDir
  );
}

/**
 * Keep both byte images of one file and stage its before image in the
 * private index. A file Studio creates has no before image: its absence is
 * recorded and the checkpoint tree leaves it out, so Undo removes it again.
 * A file Studio deletes has no intended image.
 */
function recordImages(store, env, location, change) {
  const { after, before, file, mode, zero } = change;
  if (before === null) {
    writeFileSync(join(location, "absent"), "", { flush: true, mode: 0o600 });
    // Mode 0 removes the path from the private index (a bare store has no
    // work tree for --force-remove).
    git(store, ["update-index", "--index-info"], `0 ${zero}\t${file}\n`, env);
  } else {
    writeFileSync(join(location, "before"), before, {
      flush: true,
      mode: 0o600,
    });
    if (readFileSync(join(location, "before"), "utf8") !== before) {
      throw new Error("Recovery copy verification failed.");
    }
    const blob = git(store, ["hash-object", "-w", "--stdin"], before);
    git(
      store,
      ["update-index", "--add", "--cacheinfo", mode, blob, file],
      undefined,
      env
    );
  }
  const intended = after === null ? "deleted" : "intended";
  writeFileSync(join(location, intended), after ?? "", {
    flush: true,
    mode: 0o600,
  });
}

export function checkpointBatch(
  root,
  profile,
  changes,
  undoJobId = null,
  historyDir = null
) {
  const jobId = undoJobId ?? randomUUID();
  if (!jobUuid.test(jobId)) {
    throw new Error("Invalid Studio job ID.");
  }
  if (realpathSync(git(root, ["rev-parse", "--show-toplevel"])) !== root) {
    throw new Error("Open the Git project root for direct saves.");
  }
  const key = projectKey(root);
  const recovery = join(profile, "recovery", key);
  const stores = join(profile, "checkpoints");
  const store = join(stores, `${key}.git`);
  const head = git(root, ["rev-parse", "--verify", "HEAD"]);
  mkdirSync(stores, { mode: 0o700, recursive: true });
  mkdirSync(recovery, { mode: 0o700, recursive: true });
  if (!existsSync(join(store, "HEAD"))) {
    const format = git(root, ["rev-parse", "--show-object-format"]);
    git(stores, [
      "init",
      "--bare",
      "--template=",
      `--object-format=${format}`,
      store,
    ]);
  }
  if (
    git(store, ["cat-file", "--batch-check=%(objecttype)"], `${head}\n`) !==
    "commit"
  ) {
    // Import just this committed tree when the user's HEAD changes. No private
    // ref or object is stored in the project, even under push --mirror.
    git(store, [
      "fetch",
      "--no-auto-maintenance",
      "--no-tags",
      "--no-recurse-submodules",
      "--no-write-fetch-head",
      "--depth=1",
      "--",
      root,
      head,
    ]);
  }
  const id = `${Date.now()}-${jobId}`;
  const ref = `${prefix}${id}`;
  const dir = join(recovery, id);
  const indexFile = join(dir, "index");
  const env = {
    GIT_AUTHOR_EMAIL: "studio@localhost",
    GIT_AUTHOR_NAME: "Weblab Studio",
    GIT_COMMITTER_EMAIL: "studio@localhost",
    GIT_COMMITTER_NAME: "Weblab Studio",
    GIT_INDEX_FILE: indexFile,
  };
  mkdirSync(dir, { mode: 0o700 });
  let recorded = false;
  try {
    git(store, ["read-tree", head], undefined, env);
    for (const [index, { file, before, after, mode }] of changes.entries()) {
      const location = changes.length === 1 ? dir : join(dir, String(index));
      mkdirSync(location, { mode: 0o700, recursive: true });
      const zero = "0".repeat(head.length);
      recordImages(store, env, location, { after, before, file, mode, zero });
      const fd = openSync(location, "r");
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    }
    writeFileSync(
      join(dir, "source.json"),
      JSON.stringify({
        ...(changes.length === 1
          ? { file: changes[0].file }
          : { files: changes.map((c) => c.file) }),
        root,
        undoJobId,
      }),
      {
        flush: true,
        mode: 0o600,
      }
    );
    for (const path of [dir, recovery]) {
      const fd = openSync(path, "r");
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    }
    const tree = git(store, ["write-tree"], undefined, env);
    const commit = git(
      store,
      [
        "commit-tree",
        tree,
        "-p",
        head,
        "-m",
        `Studio checkpoint before editing ${changes.map((c) => c.file).join(", ")}`,
      ],
      undefined,
      env
    );
    git(store, ["update-ref", ref, commit, ""]);
    recorded = true;
    prune(store, recovery, historyDir);
    return { dir, ref, store };
  } catch (err) {
    if (recorded) {
      git(store, ["update-ref", "-d", ref]);
    }
    rmSync(dir, { force: true, recursive: true });
    throw err;
  } finally {
    rmSync(indexFile, { force: true });
  }
}

export function discard({ dir, ref, store }) {
  git(store, ["update-ref", "-d", ref]);
  rmSync(dir, { force: true, recursive: true });
}

export function markComplete(dir) {
  writeFileSync(join(dir, "complete"), "", { flush: true, mode: 0o600 });
}
