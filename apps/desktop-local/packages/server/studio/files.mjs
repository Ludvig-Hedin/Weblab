import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
  writeSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const blocked = new Set(["node_modules", "dist", "build", "coverage"]);
const extensions = /\.(?:jsx|tsx|css)$/i;
const limit = 256 * 1024;
export const revision = (text) =>
  createHash("sha256").update(text).digest("hex");

function location(root, file) {
  if (
    isAbsolute(file) ||
    !extensions.test(file) ||
    file.includes("\\") ||
    file.split("/").some((p) => !p || p.startsWith(".") || blocked.has(p))
  ) {
    throw new Error("Unsupported source location.");
  }
  const abs = resolve(root, file);
  if (realpathSync(abs) !== abs) {
    throw new Error("Linked source folders require an agent.");
  }
  const stat = lstatSync(abs);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) {
    throw new Error("Unsupported source file.");
  }
  return abs;
}

export function readSource(root, file) {
  const bytes = readFileSync(location(root, file));
  if (
    bytes.includes(0) ||
    bytes.length > limit ||
    !bytes.equals(Buffer.from(bytes.toString("utf8")))
  ) {
    throw new Error("Unsupported source encoding.");
  }
  return bytes.toString("utf8");
}

function git(root, args, input, env = process.env) {
  return execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
    cwd: root,
    encoding: "utf8",
    env,
    input,
    maxBuffer: 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 5000,
  }).trimEnd();
}

function backup(root, profile, file, before, after) {
  if (realpathSync(git(root, ["rev-parse", "--show-toplevel"])) !== root) {
    throw new Error("Open the Git project root for direct saves.");
  }
  const recovery = join(profile, "recovery");
  mkdirSync(recovery, { mode: 0o700, recursive: true });
  const dir = mkdtempSync(join(recovery, "edit-"));
  writeFileSync(join(dir, "before"), before, { flush: true, mode: 0o600 });
  if (revision(readFileSync(join(dir, "before"))) !== revision(before)) {
    throw new Error("Recovery copy verification failed.");
  }
  writeFileSync(join(dir, "intended"), after, { mode: 0o600 });
  writeFileSync(join(dir, "source.json"), JSON.stringify({ file, root }), {
    mode: 0o600,
  });
  const env = {
    ...process.env,
    GIT_AUTHOR_EMAIL: "studio@localhost",
    GIT_AUTHOR_NAME: "Weblab Studio",
    GIT_COMMITTER_EMAIL: "studio@localhost",
    GIT_COMMITTER_NAME: "Weblab Studio",
    GIT_INDEX_FILE: join(dir, "index"),
  };
  const ref = `refs/weblab-studio/checkpoints/${randomUUID()}`;
  try {
    const head = git(root, ["rev-parse", "--verify", "HEAD"]);
    git(root, ["read-tree", head], undefined, env);
    const blob = git(root, ["hash-object", "-w", "--stdin"], before);
    const mode =
      // biome-ignore lint/suspicious/noBitwiseOperators: Preserve executable POSIX mode bits.
      statSync(location(root, file)).mode & 0o111 ? "100755" : "100644";
    git(
      root,
      ["update-index", "--add", "--cacheinfo", mode, blob, file],
      undefined,
      env
    );
    const tree = git(root, ["write-tree"], undefined, env);
    const commit = git(
      root,
      [
        "commit-tree",
        tree,
        "-p",
        head,
        "-m",
        `Studio checkpoint before editing ${file}`,
      ],
      undefined,
      env
    );
    git(root, ["update-ref", ref, commit, ""], undefined, env);
    return { dir, ref };
  } finally {
    rmSync(env.GIT_INDEX_FILE, { force: true });
  }
}

// Wait on the parent directory: editors regularly replace the target inode.
// Always observe a full quiet window, including on a newly opened file.
export async function quiet(root, file, signal) {
  const abs = location(root, file);
  let last = performance.now();
  let failure;
  const watcher = watch(dirname(abs), (_, name) => {
    if (!name || name === basename(abs)) {
      last = performance.now();
    }
  });
  watcher.on("error", (err) => {
    failure = err;
  });
  const deadline = last + 15_000;
  try {
    while (!failure && performance.now() - last < 2000) {
      if (performance.now() > deadline) {
        throw new Error("Another editor is still writing.");
      }
      // biome-ignore lint/performance/noAwaitInLoops: Each watcher event extends the deadline.
      await delay(Math.ceil(2000 - (performance.now() - last)), undefined, {
        signal,
      });
    }
    if (failure) {
      throw failure;
    }
  } finally {
    watcher.close();
  }
}

// A terminal writer may fsync between our final comparison and truncate.
// The pre-image and read-back cannot detect that accepted interval.
export class RevisionChanged extends Error {}

export function replace(root, profile, file, expected, after, verifyRoot) {
  verifyRoot();
  const abs = location(root, file);
  if (revision(readSource(root, file)) !== revision(expected)) {
    throw new RevisionChanged("Source changed before checkpoint.");
  }
  const { ref, dir } = backup(root, profile, file, expected, after);
  verifyRoot();
  const fd = openSync(
    location(root, file),
    // biome-ignore lint/suspicious/noBitwiseOperators: Combine POSIX open flags.
    constants.O_RDWR | constants.O_NOFOLLOW
  );
  let started = false;
  let failure;
  try {
    const st = fstatSync(fd);
    const current = statSync(abs);
    if (
      st.ino !== current.ino ||
      st.dev !== current.dev ||
      st.nlink !== 1 ||
      revision(readFileSync(fd)) !== revision(expected)
    ) {
      throw new RevisionChanged("Source changed before writing.");
    }
    // readFileSync(fd) moved the descriptor offset. Positional writes retain the inode.
    ftruncateSync(fd, 0);
    started = true;
    const bytes = Buffer.from(after);
    let offset = 0;
    while (offset < bytes.length) {
      const n = writeSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!n) {
        throw new Error("Incomplete source write.");
      }
      offset += n;
    }
    fsyncSync(fd);
    verifyRoot();
    const actual = readSource(root, file);
    const live = statSync(abs);
    if (live.ino !== st.ino || live.dev !== st.dev || actual !== after) {
      writeFileSync(join(dir, "observed"), actual, { mode: 0o600 });
      throw new Error("Another editor changed the file during verification.");
    }
  } catch (err) {
    failure = err;
  }
  try {
    closeSync(fd);
  } catch (err) {
    failure ??= err;
  }
  if (!failure) {
    return ref;
  }
  if (!started) {
    throw failure;
  }
  // Never run an automatic fallback after any bytes may have changed.
  const conflict = new Error(
    `Check ${file} before saving again. Recovery copies: ${dir}. ${failure.message}`
  );
  conflict.conflict = true;
  throw conflict;
}
