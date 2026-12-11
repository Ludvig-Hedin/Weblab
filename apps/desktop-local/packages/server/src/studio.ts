import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, writeFileSync } from "node:fs";
import { mkdir, open, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { RunEditResult } from "@airship/core";
import type {
  ClientMessage,
  CreateJobRequest,
  FileDiff,
  JobDiffBundle,
  StudioBreakpoint,
  StudioComponentInfo,
  StudioDirection,
  StudioInstance,
} from "@airship/protocol";
import { studioRouteEntries } from "@airship/source/components";
import { resolveServerSource, studioJsxFiles } from "@airship/source/server";

import { repoDir } from "./history";

type Preview = Extract<ClientMessage, { type: "studio:preview" }>;
interface Engine {
  capture: (
    root: string,
    file: string,
    line: number,
    message: Preview
  ) => unknown;
  findRecoveryDirectory: (
    root: string,
    profile: string,
    id: string
  ) => string | undefined;
  listClasses: (root: string) => { counts: Record<string, number> };
  listComponents: (root: string) => StudioComponentInfo[];
  locateStudioElement: (
    root: string,
    files: string[],
    element: Preview["element"]
  ) => { file: string; line: number } | null;
  notFoundPage: (root: string) => string | null;
  projectRecoveryDirectory: (root: string, profile: string) => string;
  recoveryDiffs: (dir: string) => Pick<FileDiff, "after" | "before" | "file">[];
  recoveryDirectory: (root: string, profile: string, ref: string) => string;
  save: (
    root: string,
    profile: string,
    receipt: unknown,
    request: CreateJobRequest,
    verify: () => void,
    signal: AbortSignal,
    jobId: string,
    historyDir: string,
    direction: StudioDirection
  ) => Promise<RunEditResult>;
  studioInstance: (
    root: string,
    instance: StudioInstance
  ) => {
    file: string | null;
    props: { default: string | null; name: string; value: string | null }[];
  };
  touchSources: (root: string, files: string[]) => number;
  undo: (
    root: string,
    profile: string,
    diffs: Pick<FileDiff, "after" | "before" | "file">[],
    verify: () => void,
    signal: AbortSignal,
    historyDir: string
  ) => Promise<void>;
}

const presets = {
  max: [
    ["phone", 479],
    ["phone-landscape", 767],
    ["tablet", 991],
  ],
  min: [
    ["desktop", 1024],
    ["tablet", 768],
    ["phone-landscape", 640],
  ],
} as const;

const projectUuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

function studioFrames(projectId = "", widths = "") {
  const dimensions = widths.split(",").map(Number);
  if (
    projectUuid.test(projectId) &&
    dimensions.length <= 8 &&
    dimensions.every(
      (width) => Number.isInteger(width) && width >= 100 && width <= 4096
    )
  ) {
    return { projectId, widths: [...new Set(dimensions)] };
  }
}

const authoredJsx = /\.(?:js|jsx|tsx)$/;
const generatedSource =
  /(?:^|[/\\])(?:node_modules|\.next|dist|build)(?:[/\\]|$)/;

// Direct writes need an authored location. A class or a phrase alone can also
// occur on other pages or in a CMS configuration file.
function studioSource(root: string, msg: Preview, engine: Engine) {
  const reported = resolveServerSource(root, { source: msg.source });
  if (
    reported?.file &&
    authoredJsx.test(reported.file) &&
    !generatedSource.test(reported.file) &&
    existsSync(join(root, reported.file))
  ) {
    return reported;
  }
  const { pathname } = msg;
  return msg.element && pathname
    ? engine.locateStudioElement(
        root,
        studioRouteEntries(studioJsxFiles(root), pathname),
        msg.element
      )
    : null;
}

export function studioBreakpoint(
  direction: StudioDirection,
  frameWidth: number
): StudioBreakpoint {
  const threshold = presets[direction].find(([, width]) =>
    direction === "max" ? frameWidth <= width : frameWidth >= width
  );
  return {
    direction,
    id: threshold?.[0] ?? "base",
    width: threshold?.[1] ?? 0,
  };
}

export async function loadStudio(root: string, verify: () => void) {
  const history = process.env.WEBLAB_STUDIO_HISTORY;
  if (!history) {
    return;
  }
  const profile = dirname(history);
  const direction: StudioDirection =
    process.env.WEBLAB_STUDIO_BREAKPOINT_DIRECTION === "max" ? "max" : "min";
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
      if (!(engine && id)) {
        return;
      }
      const receipts = cache.get(client) ?? new Map<string, unknown>();
      // Invalidating a preview with the same id must also invalidate its old receipt.
      receipts.delete(id);
      const source = studioSource(root, msg, engine);
      if (!source?.line) {
        return;
      }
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
    contextModule:
      engine && path ? join(dirname(path), "context.mjs") : undefined,
    direction,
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
    frames: studioFrames(
      process.env.WEBLAB_STUDIO_FRAME_PROJECT,
      process.env.WEBLAB_STUDIO_FRAME_WIDTHS
    ),
    instance(instance: StudioInstance) {
      if (!engine) {
        throw new Error("Studio's local engine is unavailable.");
      }
      const { file, props } = engine.studioInstance(root, instance);
      return { file, props };
    },
    inventory() {
      if (!engine) {
        throw new Error("Studio's local engine is unavailable.");
      }
      return {
        components: engine.listComponents(root),
        notFound: engine.notFoundPage(root),
      };
    },
    listClasses() {
      if (!engine) {
        throw new Error("Studio's local class engine is unavailable.");
      }
      return Object.entries(engine.listClasses(root).counts)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, usageCount]) => ({ name, usageCount }));
    },
    /** Wake the site's file watcher for files a save wrote (see `touchSources`). */
    nudge(files: string[]) {
      return engine ? engine.touchSources(root, files) : 0;
    },
    recoverHistory(bundle: JobDiffBundle, ref: string) {
      if (!engine) {
        throw new Error("Studio recovery is unavailable.");
      }
      const dir = engine.recoveryDirectory(root, profile, ref);
      bundle.summary += ` History could not be saved. Recovery copies are in ${dir}.`;
      try {
        writeFileSync(join(dir, "undo-receipt.json"), JSON.stringify(bundle), {
          flush: true,
          mode: 0o600,
        });
      } catch {
        // The pre-write recovery record still carries the job ID and both byte images.
        bundle.summary += " The Undo receipt could not be listed in history.";
      }
    },
    recoveryRoot: engine?.projectRecoveryDirectory(root, profile),
    save(
      client: object,
      request: CreateJobRequest,
      signal: AbortSignal,
      jobId: string
    ) {
      if (!engine) {
        throw new Error("Studio's local style engine is unavailable.");
      }
      const key =
        request.studioClass && "source" in request.studioClass
          ? request.studioClass.source.studioPreview
          : request.visualChanges?.[0]?.source?.studioPreview;
      const receipts = cache.get(client);
      // Edits on several elements: each target names its own selection.
      const keys = [
        ...new Set([
          ...(request.visualChanges ?? []).map((t) => t.source?.studioPreview),
          ...(request.studioSource ?? []).map((op) =>
            "target" in op ? op.target.source.studioPreview : undefined
          ),
        ]),
      ].filter(Boolean);
      const receipt =
        keys.length > 1 || request.studioSource?.length
          ? new Map(keys.map((id) => [id, id && receipts?.get(id)]))
          : key && receipts?.get(key);
      return engine.save(
        root,
        profile,
        receipt,
        request,
        verify,
        signal,
        jobId,
        repoDir(root),
        direction
      );
    },
    async undo(diffs: FileDiff[], signal: AbortSignal) {
      if (!engine) {
        throw new Error("Studio's local style engine is unavailable.");
      }
      await engine.undo(root, profile, diffs, verify, signal, repoDir(root));
    },
    async undoRecovered(jobId: string, signal: AbortSignal) {
      const dir = engine?.findRecoveryDirectory(root, profile, jobId);
      if (!(dir && engine)) {
        return false;
      }
      if (!existsSync(join(dir, "complete"))) {
        throw new Error(
          `The Studio save did not finish. Recovery copies are in ${dir}`
        );
      }
      await engine.undo(
        root,
        profile,
        engine.recoveryDiffs(dir),
        verify,
        signal,
        repoDir(root)
      );
      return true;
    },
  };
}
