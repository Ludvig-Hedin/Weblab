import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
  unlinkSync,
  utimesSync,
  watch,
  writeFileSync,
  writeSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { checkpointBatch, discard, markComplete } from "./checkpoints.mjs";

const blocked = new Set(["node_modules", "dist", "build", "coverage"]);
const extensions = /\.(?:[cm]?[jt]sx?|css)$/i;
export const sourceByteLimit = 256 * 1024;
export const revision = (text) =>
  createHash("sha256").update(text).digest("hex");

function checkedPath(root, file, inventory = false) {
  if (
    isAbsolute(file) ||
    !(extensions.test(file) || (inventory && file.endsWith(".json"))) ||
    file.includes("\\") ||
    file.split("/").some((p) => !p || p.startsWith(".") || blocked.has(p))
  ) {
    throw new Error("Unsupported source location.");
  }
  return resolve(root, file);
}

/**
 * Where a file Studio creates goes. Every folder that already exists on the
 * way must be a real folder inside the project, never a link out of it.
 */
function newLocation(root, file) {
  const abs = checkedPath(root, file);
  let dir = dirname(abs);
  while (!existsSync(dir)) {
    dir = dirname(dir);
  }
  if (
    realpathSync(dir) !== dir ||
    !(dir === root || dir.startsWith(`${root}/`))
  ) {
    throw new Error("Linked source folders require an agent.");
  }
  return abs;
}

/** Whether the file exists, without following a link. */
export function sourceExists(root, file) {
  try {
    lstatSync(checkedPath(root, file));
    return true;
  } catch (err) {
    if (err.code === "ENOENT") {
      return false;
    }
    throw err;
  }
}

/** The current text, or null when the file does not exist. */
export function readMaybe(root, file) {
  return sourceExists(root, file) ? readSource(root, file) : null;
}

function location(root, file, inventory = false) {
  const abs = checkedPath(root, file, inventory);
  if (realpathSync(abs) !== abs) {
    throw new Error("Linked source folders require an agent.");
  }
  const stat = lstatSync(abs);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > sourceByteLimit) {
    throw new Error("Unsupported source file.");
  }
  return abs;
}

export function readSource(root, file, inventory = false) {
  const bytes = readFileSync(location(root, file, inventory));
  if (
    bytes.includes(0) ||
    bytes.length > sourceByteLimit ||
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
  return replaceBatch(
    root,
    profile,
    [{ after, before: expected, file }],
    verifyRoot,
    jobId,
    historyDir
  );
}

function createSource(root, { file, after }, verifyRoot, onWrite) {
  verifyRoot();
  const abs = newLocation(root, file);
  mkdirSync(dirname(abs), { mode: 0o755, recursive: true });
  // The new folder chain must still resolve to itself inside the project.
  if (realpathSync(dirname(abs)) !== dirname(abs)) {
    throw new Error("Linked source folders require an agent.");
  }
  let fd;
  try {
    fd = openSync(
      abs,
      // biome-ignore lint/suspicious/noBitwiseOperators: Combine POSIX open flags.
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        constants.O_NOFOLLOW,
      0o644
    );
  } catch (err) {
    if (err.code === "EEXIST") {
      throw new RevisionChanged("Another editor created the file first.", {
        cause: err,
      });
    }
    throw err;
  }
  try {
    onWrite?.();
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
  } finally {
    closeSync(fd);
  }
  verifyRoot();
  if (readSource(root, file) !== after) {
    const error = new Error(
      "Another editor changed the file during verification."
    );
    error.observed = readSource(root, file);
    throw error;
  }
}

// Only a file whose bytes are exactly the ones Studio wrote is removed: the
// Undo of a file Studio created.
function removeSource(root, { file, before }, verifyRoot, onWrite) {
  verifyRoot();
  const abs = location(root, file);
  if (revision(readFileSync(abs)) !== revision(before)) {
    throw new RevisionChanged("Source changed before writing.");
  }
  onWrite?.();
  unlinkSync(abs);
  verifyRoot();
  if (sourceExists(root, file)) {
    throw new Error("Another editor changed the file during verification.");
  }
}

function writeSource(root, change, verifyRoot, onWrite) {
  if (change.before === null) {
    return createSource(root, change, verifyRoot, onWrite);
  }
  if (change.after === null) {
    return removeSource(root, change, verifyRoot, onWrite);
  }
  const { file, before, after } = change;
  verifyRoot();
  const abs = location(root, file);
  const fd = openSync(
    abs,
    // biome-ignore lint/suspicious/noBitwiseOperators: Combine POSIX open flags.
    constants.O_RDWR | constants.O_NOFOLLOW
  );
  try {
    const st = fstatSync(fd);
    const current = statSync(abs);
    if (
      st.ino !== current.ino ||
      st.dev !== current.dev ||
      st.nlink !== 1 ||
      revision(readFileSync(fd)) !== revision(before)
    ) {
      throw new RevisionChanged("Source changed before writing.");
    }
    // readFileSync(fd) moved the descriptor offset. Positional writes retain the inode.
    ftruncateSync(fd, 0);
    onWrite?.();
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
      const error = new Error(
        "Another editor changed the file during verification."
      );
      error.observed = actual;
      throw error;
    }
  } finally {
    closeSync(fd);
  }
}

function prepareChange(root, change) {
  const { file, before, after } = change;
  if (before === null && after === null) {
    throw new Error("Invalid Studio write batch.");
  }
  if (before === null) {
    newLocation(root, file);
    if (sourceExists(root, file)) {
      throw new RevisionChanged("Source changed before checkpoint.");
    }
  } else if (readSource(root, file) !== before) {
    throw new RevisionChanged("Source changed before checkpoint.");
  }
  if (
    after !== null &&
    (Buffer.byteLength(after) > sourceByteLimit || after.includes("\0"))
  ) {
    throw new Error("Unsupported intended source.");
  }
  if (before === null) {
    return { ...change, mode: "100644" };
  }
  const executable =
    // biome-ignore lint/suspicious/noBitwiseOperators: Preserve executable POSIX mode bits.
    statSync(location(root, file)).mode & 0o111;
  return { ...change, mode: executable ? "100755" : "100644" };
}

function verifyBatch(root, changes, field, message, ErrorType = Error) {
  for (const change of changes) {
    if (readMaybe(root, change.file) !== change[field]) {
      throw new ErrorType(`${message} ${change.file}`);
    }
  }
}

export function replaceBatch(
  root,
  profile,
  changes,
  verifyRoot,
  jobId,
  historyDir,
  verifyPlan
) {
  if (
    !changes.length ||
    new Set(changes.map((c) => c.file)).size !== changes.length
  ) {
    throw new Error("Invalid Studio write batch.");
  }
  verifyRoot();
  const prepared = changes.map((change) => prepareChange(root, change));
  const snapshot = checkpointBatch(root, profile, prepared, jobId, historyDir);
  const { ref, dir } = snapshot;
  const completed = [];
  let started = false;
  let writing;
  try {
    verifyRoot();
    verifyPlan?.();
    verifyBatch(
      root,
      changes,
      "before",
      "Source changed before writing",
      RevisionChanged
    );
    for (const change of changes) {
      writing = change.file;
      writeSource(root, change, verifyRoot, () => {
        started = true;
      });
      completed.push(change);
    }
    verifyBatch(
      root,
      changes,
      "after",
      "Another editor changed a file during the batch"
    );
  } catch (failure) {
    if (!started) {
      discard(snapshot);
      throw failure;
    }
    // Roll back only members that were written and still match our output.
    // Never overwrite a competing writer or hide an incomplete batch.
    for (const { file, after, before } of completed.reverse()) {
      try {
        writeSource(root, { after: before, before: after, file }, verifyRoot);
      } catch {
        // The durable batch receipt keeps both byte images for recovery.
      }
    }
    if (failure.observed !== undefined) {
      try {
        writeFileSync(join(dir, "observed"), failure.observed, { mode: 0o600 });
      } catch {
        // Evidence is best effort after a competing write.
      }
    }
    const conflict = new Error(
      `Check ${writing} before saving again. Recovery copies: ${dir}. ${failure.message}`
    );
    conflict.conflict = true;
    throw conflict;
  }
  try {
    markComplete(dir);
  } catch {
    // A missing marker pins the recovery, including after a crash.
  }
  return ref;
}

/**
 * A dev server's file watcher can miss a write (macOS coalesces file events,
 * and an in-place write arrives as a truncate plus a write). Then the page
 * keeps serving the old code until the next change. When the editor sees
 * that a save changed nothing on the page, it asks for this: touch each
 * file, bytes unchanged, so the watcher sees one more change. Only then: a
 * second rebuild of a page that did update would re-run its code (and wipe
 * what an embed's script just filled in).
 */
export function touchSources(root, files) {
  const now = new Date();
  let touched = 0;
  for (const file of files) {
    try {
      utimesSync(location(root, file), now, now);
      touched += 1;
    } catch {
      // Gone or outside the site: nothing to wake.
    }
  }
  return touched;
}
