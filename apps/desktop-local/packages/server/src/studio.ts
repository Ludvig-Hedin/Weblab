import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, open, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { RunEditResult } from "@airship/core";
import type {
  ClientMessage,
  CreateJobRequest,
  FileDiff,
} from "@airship/protocol";
import { resolveServerSource } from "@airship/source/server";

type Preview = Extract<ClientMessage, { type: "studio:preview" }>;
interface Engine {
  capture: (
    root: string,
    file: string,
    line: number,
    message: Preview
  ) => unknown;
  save: (
    root: string,
    profile: string,
    receipt: unknown,
    request: CreateJobRequest,
    verify: () => void,
    signal: AbortSignal
  ) => Promise<RunEditResult>;
  undo: (
    root: string,
    profile: string,
    diff: FileDiff,
    verify: () => void,
    signal: AbortSignal
  ) => Promise<void>;
}

export async function loadStudio(root: string, verify: () => void) {
  const history = process.env.WEBLAB_STUDIO_HISTORY;
  if (!history) {
    return;
  }
  const profile = dirname(history);
  const path = process.env.WEBLAB_STUDIO_ENGINE;
  let engine: Engine | undefined;
  if (path) {
    try {
      engine = (await import(pathToFileURL(path).href)) as Engine;
    } catch {
      /* Normal agent save remains available without the packaged engine. */
    }
  }
  const cache = new WeakMap<object, Map<string, unknown>>();
  return {
    capture(client: object, msg: Preview) {
      const id = msg.source.studioPreview;
      if (!(engine && id && msg.source.line)) {
        return;
      }
      const source = resolveServerSource(root, { source: msg.source });
      if (!source?.line) {
        return;
      }
      const receipts = cache.get(client) ?? new Map<string, unknown>();
      if (receipts.size >= 16) {
        const oldest = receipts.keys().next().value;
        if (oldest) {
          receipts.delete(oldest);
        }
      }
      try {
        receipts.set(id, engine.capture(root, source.file, source.line, msg));
      } catch {
        receipts.delete(id);
      }
      cache.set(client, receipts);
    },
    async exclusive(action: () => void | Promise<void>, signal: AbortSignal) {
      signal.throwIfAborted();
      verify();
      const project = await stat(root, { bigint: true });
      const locks = join(profile, "locks");
      await mkdir(locks, { mode: 0o700, recursive: true });
      const handle = await open(
        join(locks, `${project.dev}-${project.ino}`),
        "a+",
        0o600
      );
      try {
        // Darwin flock belongs to the shared open-file description. The child
        // acquires it on inherited fd 3; our handle holds it through the turn.
        const child = spawn("/usr/bin/lockf", ["3"], {
          signal,
          stdio: ["ignore", "ignore", "ignore", handle.fd],
        });
        const [code] = await once(child, "exit");
        if (code !== 0) {
          throw new Error("Could not reserve this Studio project for editing.");
        }
        signal.throwIfAborted();
        verify();
        await action();
      } finally {
        await handle.close();
      }
    },
    save(client: object, request: CreateJobRequest, signal: AbortSignal) {
      if (!engine) {
        throw new Error("Studio's local style engine is unavailable.");
      }
      const key = request.visualChanges?.[0]?.source?.studioPreview;
      const receipt = key && cache.get(client)?.get(key);
      return engine.save(root, profile, receipt, request, verify, signal);
    },
    async undo(diff: FileDiff, signal: AbortSignal) {
      if (!engine) {
        throw new Error("Studio's local style engine is unavailable.");
      }
      await engine.undo(root, profile, diff, verify, signal);
    },
  };
}
