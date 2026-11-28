import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
  watch,
  writeFileSync,
  writeSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { checkpoint, discard, markComplete } from "./checkpoints.mjs";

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

export function replace(
  root,
  profile,
  file,
  expected,
  after,
  verifyRoot,
  jobId,
  historyDir
) {
  verifyRoot();
  const abs = location(root, file);
  if (revision(readSource(root, file)) !== revision(expected)) {
    throw new RevisionChanged("Source changed before checkpoint.");
  }
  const mode =
    // biome-ignore lint/suspicious/noBitwiseOperators: Preserve executable POSIX mode bits.
    statSync(abs).mode & 0o111 ? "100755" : "100644";
  const snapshot = checkpoint(
    root,
    profile,
    file,
    expected,
    after,
    mode,
    jobId,
    historyDir
  );
  const { ref, dir } = snapshot;
  let fd;
  let started = false;
  let failure;
  try {
    verifyRoot();
    fd = openSync(
      location(root, file),
      // biome-ignore lint/suspicious/noBitwiseOperators: Combine POSIX open flags.
      constants.O_RDWR | constants.O_NOFOLLOW
    );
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
    if (fd !== undefined) {
      closeSync(fd);
    }
  } catch (err) {
    failure ??= err;
  }
  if (!failure) {
    try {
      markComplete(dir);
    } catch {
      // A missing marker pins the recovery, including after a crash.
    }
    return ref;
  }
  if (!started) {
    discard(snapshot);
    throw failure;
  }
  // Never run an automatic fallback after any bytes may have changed.
  const conflict = new Error(
    `Check ${file} before saving again. Recovery copies: ${dir}. ${failure.message}`
  );
  conflict.conflict = true;
  throw conflict;
}
