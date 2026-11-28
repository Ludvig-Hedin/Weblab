/**
 * Airship's own per-project history store (distinct from the Agent SDK transcript
 * store): persists each edit's prompt, diffs, summary, and the Claude session id
 * so the overlay can render history and resume/fork sessions across restarts.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathKey } from "@airship/core";
import type { JobDiffBundle, JobHistorySummary } from "@airship/protocol";

const jobKey = /^[a-zA-Z0-9_-]{1,128}$/;

function hashDir(key: string): string {
  const hash = createHash("sha1").update(key).digest("hex").slice(0, 12);
  const root =
    process.env.WEBLAB_STUDIO_HISTORY || join(homedir(), ".airship", "history");
  return join(root, hash);
}

/**
 * One directory per project, keyed by a hash of its canonical path.
 *
 * `pathKey` rather than the raw `cwd`: the string the user typed is not a
 * stable identity for a directory. A symlinked project (macOS `/tmp`, `/var`)
 * or two spellings that differ only in case (Windows, drive letter included)
 * hash to different directories, and the whole store — history, undo,
 * PR-from-session — silently comes back empty for the same project.
 *
 * The legacy fallback exists because that hash used to be taken over the raw
 * `cwd`, so canonicalizing it moves the directory for any project reached
 * through a symlink. Without this their existing history would simply vanish on
 * upgrade. Only read from: once anything is written under the canonical key,
 * that is the one directory in play.
 */
export function repoDir(cwd: string): string {
  const canonical = hashDir(pathKey(cwd));
  if (existsSync(canonical)) {
    return canonical;
  }
  const legacy = hashDir(cwd);
  return existsSync(legacy) ? legacy : canonical;
}

export function writeBundle(cwd: string, bundle: JobDiffBundle): void {
  const dir = repoDir(cwd);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${bundle.jobId}.json`),
    JSON.stringify(bundle),
    "utf8"
  );
}

function parseBundle(file: string): JobDiffBundle | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as JobDiffBundle;
  } catch {
    return null;
  }
}

export function readBundle(
  cwd: string,
  jobId: string,
  recoveryRoot?: string
): JobDiffBundle | null {
  if (!jobKey.test(jobId)) {
    return null;
  }
  const file = join(repoDir(cwd), `${jobId}.json`);
  return (
    parseBundle(file) ??
    recoveredBundles(recoveryRoot).find((bundle) => bundle.jobId === jobId) ??
    null
  );
}

// A failed history write places the finished receipt beside the pre-image.
// The project recovery root is supplied only by the Studio flavor.
function recoveredBundles(root?: string): JobDiffBundle[] {
  if (!(root && existsSync(root))) {
    return [];
  }
  const bundles: JobDiffBundle[] = [];
  for (const dir of readdirSync(root, { withFileTypes: true })) {
    if (dir.isDirectory()) {
      const receipt = join(root, dir.name, "undo-receipt.json");
      if (existsSync(receipt)) {
        const bundle = parseBundle(receipt);
        if (bundle) {
          bundles.push(bundle);
        }
      }
    }
  }
  return bundles;
}

function readAll(cwd: string, recoveryRoot?: string): JobDiffBundle[] {
  const dir = repoDir(cwd);
  const bundles = new Map(
    recoveredBundles(recoveryRoot).map((bundle) => [bundle.jobId, bundle])
  );
  let names: string[] = [];
  try {
    if (existsSync(dir)) {
      names = readdirSync(dir);
    }
  } catch (error) {
    if (!recoveryRoot) {
      throw error;
    }
  }
  for (const name of names) {
    if (name.endsWith(".json")) {
      const bundle = parseBundle(join(dir, name));
      if (bundle) {
        bundles.set(bundle.jobId, bundle);
      }
    }
  }
  return [...bundles.values()];
}

/**
 * Strip every heavy field so a history *listing* stays small. `readAll()` parses
 * every bundle in the repo directory on each request, so anything left in here
 * is paid for once per job, per listing — `timeline` especially, which is the
 * largest field on a bundle.
 */
function toSummary(b: JobDiffBundle): JobHistorySummary {
  const { prompt, summary, followUps, diffs, timeline, usage, ...rest } = b;
  return rest;
}

export function listHistory(
  cwd: string,
  recoveryRoot?: string
): JobHistorySummary[] {
  return readAll(cwd, recoveryRoot)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(toSummary);
}

/** A job and the chain of refinements that descend from it, oldest first. */
export function thread(
  cwd: string,
  rootJobId: string,
  recoveryRoot?: string
): JobDiffBundle[] {
  const all = readAll(cwd, recoveryRoot);
  const byParent = new Map<string, JobDiffBundle[]>();
  for (const b of all) {
    if (b.parentJobId) {
      const list = byParent.get(b.parentJobId) ?? [];
      list.push(b);
      byParent.set(b.parentJobId, list);
    }
  }
  const root = all.find((b) => b.jobId === rootJobId);
  if (!root) {
    return [];
  }
  const chain: JobDiffBundle[] = [root];
  let frontier = [root.jobId];
  while (frontier.length) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const child of byParent.get(id) ?? []) {
        chain.push(child);
        next.push(child.jobId);
      }
    }
    frontier = next;
  }
  return chain.sort((a, b) => a.createdAt - b.createdAt);
}
