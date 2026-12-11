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

import { createElement, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { AirshipApp, reconcileJob } from "./app";
import { armTextOrigins, captureTextOrigins } from "./studio/canvas-sync";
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

const source = { file: "labels.tsx", line: 12, column: 8 };
const receipt = {
  before: "Same",
  after: "Saved",
  classes: [],
  source,
  tagName: "span",
};

function preview() {
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  const doc = iframe.contentDocument!;
  const root = createRoot(doc.body);
  Object.assign(iframe.contentWindow!, {
    __airshipFrame: {
      elementSource: async (node: Element) =>
        node.localName === "span"
          ? {
              ...source,
              line: Number(node.getAttribute("data-line") ?? source.line),
            }
          : null,
    },
  });
  return {
    iframe,
    doc,
    render: (tree: ReactNode) => flushSync(() => root.render(tree)),
    close: () => {
      root.unmount();
      iframe.remove();
    },
  };
}

function statusReceiver(frames: HTMLIFrameElement[]) {
  return {
    root: document.createElement("div"),
    stage: { loadedFrames: () => frames },
    studioFrame: {},
    reloadFrame: vi.fn(() => true),
    syncStudioCanvas: Reflect.get(AirshipApp.prototype, "syncStudioCanvas"),
  };
}

describe("Studio text feedback", () => {
  it.each([
    "unique",
    "undo",
    "repeated",
    "replaced",
    "overwritten",
    "new sibling",
    "optimistic only",
  ])("reports only what React confirmed for a %s label", async (scenario) => {
    vi.useFakeTimers();
    vi.mocked(toast).mockClear();
    const page = preview();
    try {
      const label = (value: string, key = "a") =>
        createElement("span", { key }, value);
      page.render([
        label("Same"),
        scenario === "repeated" && label("Same", "b"),
      ]);
      const node = page.doc.querySelector("span")!;
      const text = { ...receipt, origins: captureTextOrigins(node, source) };
      const receiver = statusReceiver([page.iframe]);
      node.textContent = "Saved";
      receiver.syncStudioCanvas(undefined, true, undefined, [text]);
      if (scenario !== "optimistic only") {
        page.render([
          label("Saved"),
          scenario === "repeated" && label("Saved", "b"),
        ]);
      }
      await vi.advanceTimersByTimeAsync(1000);
      if (scenario === "replaced") page.render([label("Saved", "replacement")]);
      if (scenario === "new sibling")
        page.render([label("Saved"), label("Saved", "b")]);
      if (scenario === "overwritten") page.render([label("Same")]);
      await vi.runAllTimersAsync();
      if (scenario === "undo") {
        expect(toast).toHaveBeenLastCalledWith("Saved to your site's code", {
          icon: "check",
        });
        vi.mocked(toast).mockClear();
        receiver.syncStudioCanvas(undefined, true, undefined, [
          { ...text, before: "Saved", after: "Same", undo: true },
        ]);
        page.render([label("Same")]);
        await vi.runAllTimersAsync();
        expect(toast).toHaveBeenCalledWith(
          "Undone. The page is back to how it was",
          { icon: "rotate-ccw" }
        );
      } else if (scenario === "unique") {
        expect(toast).toHaveBeenCalledWith("Saved to your site's code", {
          icon: "check",
        });
      } else {
        expect(toast).toHaveBeenCalledWith(
          "Check the page to confirm the text change."
        );
        expect(receiver.reloadFrame).toHaveBeenCalledOnce();
      }
      expect(toast).toHaveBeenCalledTimes(1);
    } finally {
      page.close();
      vi.useRealTimers();
    }
  });

  it("rejects a keyed React 19 slot reused for row B with the original JSX mapping", async () => {
    vi.useFakeTimers();
    vi.mocked(toast).mockClear();
    const page = preview();
    try {
      let value = "Same";
      function Slot({ row }: { row: string }) {
        return createElement("span", { "data-row": row }, value);
      }
      const slot = (row: string) => createElement(Slot, { key: "slot", row });
      page.render(slot("A"));
      const node = page.doc.querySelector("span")!;
      const origins = captureTextOrigins(node, source);
      node.textContent = "Saved";
      const receiver = statusReceiver([page.iframe]);
      receiver.syncStudioCanvas(undefined, true, undefined, [
        { ...receipt, origins },
      ]);
      value = "Saved";
      page.render(slot("B"));
      expect(page.doc.querySelector("span")).toBe(node);
      await vi.runAllTimersAsync();
      expect(toast).toHaveBeenCalledExactlyOnceWith(
        "Check the page to confirm the text change."
      );
      expect(receiver.reloadFrame).toHaveBeenCalledExactlyOnceWith(
        page.iframe,
        true
      );
    } finally {
      page.close();
      vi.useRealTimers();
    }
  });

  it("rejects a framework change that already landed before Save was sent", async () => {
    vi.useFakeTimers();
    vi.mocked(toast).mockClear();
    const page = preview();
    try {
      page.render(createElement("span", null, "Same"));
      const node = page.doc.querySelector("span")!;
      const atEdit = captureTextOrigins(node, source);
      page.render(createElement("span", null, "Saved"));
      const frames = [page.iframe];
      const origins = armTextOrigins(atEdit, frames, "Same");
      const receiver = statusReceiver(frames);
      receiver.syncStudioCanvas(undefined, true, undefined, [
        { ...receipt, origins },
      ]);
      await vi.runAllTimersAsync();
      expect(toast).toHaveBeenCalledExactlyOnceWith(
        "Check the page to confirm the text change."
      );
    } finally {
      page.close();
      vi.useRealTimers();
    }
  });

  it.each([0, 1, 2])(
    "verifies a two-label save when %i labels have rendered",
    async (count) => {
      vi.useFakeTimers();
      vi.mocked(toast).mockClear();
      const page = preview();
      try {
        const pair = (updated: number) =>
          [0, 1].map((i) =>
            createElement(
              "span",
              { key: i, "data-line": 12 + i },
              i < updated ? "Saved" : "Same"
            )
          );
        page.render(pair(0));
        const edits = Array.from(
          page.doc.querySelectorAll("span"),
          (node, i) => {
            const location = { ...source, line: 12 + i };
            const origins = captureTextOrigins(node, location);
            node.textContent = "Saved";
            return { ...receipt, source: location, origins };
          }
        );
        const receiver = Object.assign(statusReceiver([page.iframe]), {
          studioSentText: edits,
          studioSaves: [],
          studioSaveFiles: new Map(),
          changeSet: { entries: () => [] },
          hasPendingEdits: () => false,
          wakeIfUnchanged: vi.fn(),
        });
        Reflect.get(AirshipApp.prototype, "trackStudioSave").call(receiver, {
          jobId: "batch",
          status: "done",
          checkpointId: "refs/weblab-studio/checkpoints/batch",
          diffs: [{ file: source.file, patch: "+saved" }],
          studioTextUpdates: edits.map(({ origins, ...edit }) => edit),
        });
        page.render(pair(count));
        await vi.runAllTimersAsync();
        if (count === 2) {
          expect(toast).toHaveBeenCalledExactlyOnceWith(
            "Saved to your site's code",
            { icon: "check" }
          );
        } else {
          expect(toast).toHaveBeenCalledExactlyOnceWith(
            "Check the page to confirm the text change."
          );
          expect(receiver.reloadFrame).toHaveBeenCalledOnce();
        }
      } finally {
        page.close();
        vi.useRealTimers();
      }
    }
  );

  it.each([true, false])(
    "verifies Desktop and Phone independently (Phone rendered: %s)",
    async (phoneUpdated) => {
      vi.useFakeTimers();
      vi.mocked(toast).mockClear();
      const desktop = preview(),
        phone = preview();
      try {
        for (const page of [desktop, phone])
          page.render(createElement("span", null, "Same"));
        const frames = [desktop.iframe, phone.iframe];
        const node = desktop.doc.querySelector("span")!;
        const origins = armTextOrigins(
          captureTextOrigins(node, source, frames),
          frames,
          "Same"
        );
        await Promise.all([origins.get(desktop.doc), origins.get(phone.doc)]);
        node.textContent = "Saved";
        if (phoneUpdated) phone.render(createElement("span", null, "Saved"));
        const receiver = statusReceiver(frames);
        receiver.syncStudioCanvas(undefined, true, undefined, [
          { ...receipt, origins },
        ]);
        desktop.render(createElement("span", null, "Saved"));
        await vi.runAllTimersAsync();
        if (phoneUpdated) {
          expect(receiver.reloadFrame).not.toHaveBeenCalled();
          expect(toast).toHaveBeenCalledExactlyOnceWith(
            "Saved to your site's code",
            { icon: "check" }
          );
        } else {
          expect(receiver.reloadFrame).toHaveBeenCalledExactlyOnceWith(
            phone.iframe,
            true
          );
          expect(toast).toHaveBeenCalledExactlyOnceWith(
            "Check the page to confirm the text change."
          );
        }
      } finally {
        desktop.close();
        phone.close();
        vi.useRealTimers();
      }
    }
  );
});
