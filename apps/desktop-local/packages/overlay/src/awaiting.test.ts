/**
 * What a reconnect makes of a turn we think is still running.
 *
 * `awaiting` is cleared in exactly one place — a `job:done` whose id matches the
 * one we latched — so anything that eats that single broadcast strands the
 * editor with Send and Apply disabled and no way back. Two ordinary things do:
 *
 * - **The socket was down when Send was pressed.** `AirshipSocket.send` drops
 *   silently on a closed socket, so `beginJob` latched `awaiting` for a job the
 *   daemon was never asked to create. `submit` now refuses up front, but a
 *   session that latched before the refusal existed still has to be able to get
 *   out.
 * - **The socket was down when the job landed.** The daemon broadcasts
 *   `job:done` once; the 1.5s reconnect comes back with no memory of it.
 *
 * `hello` carries `jobs.snapshots()` on every connection and `JobStore` never
 * evicts, so the reconnect is holding the answer. The risk runs both ways,
 * which is why this is tested rather than eyeballed: answering "running" for a
 * job that ended re-latches the editor, and answering "release" for one that is
 * genuinely still going tears down a live turn's transcript while the agent is
 * still writing into it.
 */

import { describe, expect, it, vi } from "vitest";
import { AirshipApp, reconcileJob } from "./app";
import { captureTextOrigin } from "./studio/canvas-sync";
import { toast } from "./toast";

vi.mock("./toast", { spy: true });

const job = (
  jobId: string,
  status: "running" | "done" | "failed" | "cancelled"
) => ({ createdAt: 0, jobId, status });

describe("reconcileJob", () => {
  it("keeps waiting when our job is still running", () => {
    const verdict = reconcileJob("a", [job("a", "running")]);
    expect(verdict).toEqual({ jobId: "a", kind: "running" });
  });

  it("releases when our job finished while we were away", () => {
    for (const status of ["done", "failed", "cancelled"] as const) {
      const verdict = reconcileJob("a", [job("a", status)]);
      expect(verdict.kind).toBe("release");
      expect(verdict.kind === "release" && verdict.job?.status).toBe(status);
    }
  });

  it("releases when the daemon has never heard of our job", () => {
    // The Send-into-a-closed-socket case: `beginJob` latched, the edit was
    // dropped, and nothing was ever created.
    const verdict = reconcileJob("a", []);
    expect(verdict).toEqual({ job: undefined, kind: "release" });
  });

  it("adopts the running job when we never learned an id", () => {
    // `job:created` was the message we missed. Edits run on one chain, so the
    // single running job is necessarily ours.
    const verdict = reconcileJob(null, [
      job("old", "done"),
      job("live", "running"),
    ]);
    expect(verdict).toEqual({ jobId: "live", kind: "running" });
  });

  it("releases when there is no id and nothing is running", () => {
    const verdict = reconcileJob(null, [job("old", "done")]);
    expect(verdict.kind).toBe("release");
  });

  it("does not adopt someone else's finished job as ours", () => {
    // Matching by id first is what keeps a stale snapshot from being read as
    // our turn's outcome.
    const verdict = reconcileJob("mine", [job("theirs", "done")]);
    expect(verdict).toEqual({ job: undefined, kind: "release" });
  });

  it("ignores a finished job that shares the store with ours", () => {
    const verdict = reconcileJob("mine", [
      job("older", "done"),
      job("mine", "running"),
      job("oldest", "failed"),
    ]);
    expect(verdict).toEqual({ jobId: "mine", kind: "running" });
  });
});

describe("Studio save broadcasts", () => {
  it.each([false, true])(
    "follows another editor only when this canvas has no pending changes (%s)",
    (pending) => {
      const receiver = {
        activeJobId: null,
        awaiting: false,
        hasPendingEdits: () => pending,
        onStudioEvent: () => false,
        receiveCompletedJob: Reflect.get(
          AirshipApp.prototype,
          "receiveCompletedJob"
        ),
        refreshFrameStyles: vi.fn(),
        runningJobs: new Set(["theirs"]),
        socket: { send: vi.fn() },
        studioFrame: {},
        studioSaves: [],
        syncStudioCanvas: vi.fn(),
        trackStudioSave: Reflect.get(AirshipApp.prototype, "trackStudioSave"),
      };
      Reflect.get(AirshipApp.prototype, "onEvent").call(receiver, {
        bundle: {
          checkpointId: "refs/weblab-studio/checkpoints/test",
          diffs: [{ file: "hero.tsx", patch: '+<h1 className="blue" />' }],
          jobId: "theirs",
          status: "done",
          studioClassUpdates: [
            { after: ["hero", "blue"], before: ["hero"], id: "peer" },
          ],
        },
        jobId: "theirs",
        type: "job:done",
      });
      expect(receiver.syncStudioCanvas.mock.calls.length).toBe(pending ? 0 : 1);
      expect(receiver.refreshFrameStyles.mock.calls.length).toBe(
        pending ? 0 : 1
      );
      expect(receiver.studioSaves).toEqual([]);
      if (!pending) {
        const undoReceiver = Object.assign(receiver, {
          refreshStudioInventory: vi.fn(),
          studioSaveFiles: new Map(),
          wakeIfUnchanged: vi.fn(),
        });
        Reflect.get(AirshipApp.prototype, "reconcileSavedUndo").call(
          undoReceiver,
          "theirs"
        );
        expect(receiver.syncStudioCanvas).toHaveBeenLastCalledWith(
          new Set(["blue"]),
          true,
          [{ after: ["hero"], before: ["hero", "blue"], id: "peer" }],
          undefined
        );
      }
    }
  );
});

describe("Studio text feedback", () => {
  it.each([
    "unique",
    "undo",
    "repeated",
    "replaced",
    "overwritten",
    "new sibling",
  ])(
    "reports only what the canvas confirmed for a %s label",
    async (scenario) => {
      vi.useFakeTimers();
      vi.mocked(toast).mockClear();
      const iframe = document.createElement("iframe");
      document.body.append(iframe);
      try {
        const doc = iframe.contentDocument!;
        const node = doc.createElement("span");
        const undo = scenario === "undo";
        const before = undo ? "Saved" : "Same";
        const after = undo ? "Same" : "Saved";
        node.textContent = before;
        doc.body.append(node);
        if (scenario === "repeated") {
          doc.body.append(node.cloneNode(true));
        }
        const source = { file: "labels.tsx", line: 12, column: 8 };
        Object.assign(iframe.contentWindow!, {
          __airshipFrame: { elementSource: async () => source },
        });
        const syncStudioCanvas = Reflect.get(
          AirshipApp.prototype,
          "syncStudioCanvas"
        );
        const receiver = {
          root: document.createElement("div"),
          stage: { loadedFrames: () => [iframe] },
          studioFrame: {},
          reloadFrame: vi.fn(() => true),
          syncStudioCanvas,
        };
        syncStudioCanvas.call(receiver, undefined, true, undefined, {
          before,
          after,
          undo,
          classes: [],
          source,
          tagName: "span",
          origin: captureTextOrigin(node, source),
        });
        await vi.advanceTimersByTimeAsync(1000);
        if (scenario !== "repeated") {
          expect(toast).not.toHaveBeenCalled();
          expect(node.textContent).toBe(after);
        }
        if (scenario === "replaced") {
          node.replaceWith(node.cloneNode(true));
        }
        if (scenario === "new sibling") {
          doc.body.append(node.cloneNode(true));
        }
        if (scenario === "overwritten") {
          node.textContent = "Same";
        }
        await vi.runAllTimersAsync();
        expect(toast).toHaveBeenCalledTimes(1);
        if (undo) {
          expect(toast).toHaveBeenCalledWith(
            "Undone. The page is back to how it was",
            { icon: "rotate-ccw" }
          );
          expect(receiver.reloadFrame).not.toHaveBeenCalled();
        } else if (scenario === "unique") {
          expect(toast).toHaveBeenCalledWith("Saved to your site's code", {
            icon: "check",
          });
          expect(receiver.reloadFrame).not.toHaveBeenCalled();
        } else {
          expect(toast).toHaveBeenCalledWith(
            "Check the page to confirm the text change."
          );
          expect(receiver.reloadFrame).toHaveBeenCalledOnce();
        }
      } finally {
        iframe.remove();
        vi.useRealTimers();
      }
    }
  );
});
