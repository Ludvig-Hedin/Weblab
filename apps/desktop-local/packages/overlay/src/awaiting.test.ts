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
import { captureTextOrigins } from "./studio/canvas-sync";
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

function saveReceiver(frames: HTMLIFrameElement[]) {
  // A reload stub lets the test choose what the page shows on load.
  return {
    root: document.createElement("div"),
    stage: { loadedFrames: () => frames },
    studioFrame: {},
    reloadFrame: vi.fn((frame: HTMLIFrameElement) => {
      frame.dispatchEvent(new Event("load"));
      return true;
    }),
    studioSaves: [],
    studioSaveFiles: new Map(),
    changeSet: { entries: () => [] },
    hasPendingEdits: () => false,
    wakeIfUnchanged: vi.fn(),
    syncStudioCanvas: Reflect.get(AirshipApp.prototype, "syncStudioCanvas"),
  };
}

type Edit = typeof receipt & { origins: ReturnType<typeof captureTextOrigins> };

function confirm(
  receiver: ReturnType<typeof saveReceiver>,
  edits: Edit[],
  receipts = edits.map(({ origins, ...edit }) => edit)
) {
  Reflect.get(AirshipApp.prototype, "trackStudioSave").call(
    Object.assign(receiver, { studioSentText: edits }),
    {
      jobId: "save",
      status: "done",
      checkpointId: "refs/weblab-studio/checkpoints/save",
      diffs: [{ file: source.file, patch: "+saved" }],
      studioTextUpdates: receipts,
    }
  );
}

const saved = "Saved to your site's code";
const warning = "Check the page to confirm the text change.";

describe("Studio text feedback", () => {
  it.each([
    "plain DOM",
    "React",
    "stays stale",
    "recovers",
    "load stalls",
    "mapping stalls",
    "unmapped",
    "repeated",
    "no preview",
  ])(
    "confirms the write immediately and bounds the preview check: %s",
    async (scenario) => {
      vi.useFakeTimers();
      vi.mocked(toast).mockClear();
      const page = preview();
      try {
        if (scenario === "React")
          page.render(createElement("span", null, "Same"));
        else page.doc.body.innerHTML = "<span>Same</span>";
        const node = page.doc.querySelector("span")!;
        if (scenario === "repeated") node.after(node.cloneNode(true));
        const agent = Reflect.get(page.iframe.contentWindow!, "__airshipFrame");
        if (scenario === "mapping stalls")
          agent.elementSource = () => new Promise(() => {});
        if (scenario === "unmapped") agent.elementSource = () => null;
        const origins = captureTextOrigins(node, source);
        if (scenario === "React")
          page.render(createElement("span", null, "Saved"));
        if (scenario === "plain DOM") node.textContent = "Saved";
        const receiver = saveReceiver(
          scenario === "no preview" ? [] : [page.iframe]
        );
        if (scenario === "recovers")
          receiver.reloadFrame.mockImplementation((frame) => {
            node.textContent = "Saved";
            frame.dispatchEvent(new Event("load"));
            return true;
          });
        if (scenario === "load stalls")
          receiver.reloadFrame.mockReturnValue(true);
        confirm(receiver, [{ ...receipt, origins }]);
        expect(toast).toHaveBeenCalledExactlyOnceWith(saved, { icon: "check" });
        await vi.advanceTimersByTimeAsync(4500);
        expect(receiver.root.dataset.canvasSync).not.toBe("checking");
        expect(receiver.reloadFrame).toHaveBeenCalledTimes(
          ["stays stale", "recovers", "load stalls"].includes(scenario) ? 1 : 0
        );
        if (scenario === "stays stale")
          expect(toast).toHaveBeenLastCalledWith(warning);
        else expect(toast).toHaveBeenCalledTimes(1);
      } finally {
        page.close();
        vi.useRealTimers();
      }
    }
  );

  it("reloads only the preview with a stale label in a batch", async () => {
    vi.useFakeTimers();
    vi.mocked(toast).mockClear();
    const desktop = preview();
    const phone = preview();
    try {
      const frames = [desktop.iframe, phone.iframe];
      for (const page of [desktop, phone]) {
        page.doc.body.innerHTML =
          '<span data-line="12">Same</span><span data-line="13">Same</span>';
      }
      const edits = Array.from(
        desktop.doc.querySelectorAll("span"),
        (node, i) => {
          const location = { ...source, line: 12 + i };
          return {
            ...receipt,
            source: location,
            origins: captureTextOrigins(node, location, frames),
          };
        }
      );
      for (const node of desktop.doc.querySelectorAll("span"))
        node.textContent = "Saved";
      phone.doc.querySelector("span")!.textContent = "Saved";
      phone.doc.querySelectorAll("span")[1]!.textContent = "Other";
      const receiver = saveReceiver(frames);
      confirm(receiver, edits);
      await vi.advanceTimersByTimeAsync(4500);
      expect(receiver.reloadFrame).toHaveBeenCalledExactlyOnceWith(
        phone.iframe,
        true
      );
      expect(toast).toHaveBeenCalledTimes(2);
      expect(toast).toHaveBeenLastCalledWith(warning);
    } finally {
      desktop.close();
      phone.close();
      vi.useRealTimers();
    }
  });

  it("warns when the reload brings back old text for a label that was right", async () => {
    vi.useFakeTimers();
    vi.mocked(toast).mockClear();
    const page = preview();
    try {
      page.doc.body.innerHTML =
        '<span data-line="12">Same</span><span data-line="13">Same</span>';
      const [first, second] = Array.from(page.doc.querySelectorAll("span"));
      const edits = [first!, second!].map((node, i) => {
        const location = { ...source, line: 12 + i };
        return {
          ...receipt,
          source: location,
          origins: captureTextOrigins(node, location),
        };
      });
      // Only the second label is right before the reload.
      second!.textContent = "Saved";
      const receiver = saveReceiver([page.iframe]);
      receiver.reloadFrame.mockImplementation((frame) => {
        first!.textContent = "Saved";
        second!.textContent = "Same";
        frame.dispatchEvent(new Event("load"));
        return true;
      });
      confirm(receiver, edits);
      await vi.advanceTimersByTimeAsync(4500);
      expect(receiver.reloadFrame).toHaveBeenCalledOnce();
      expect(vi.mocked(toast).mock.calls.map(([message]) => message)).toEqual([
        saved,
        warning,
      ]);
    } finally {
      page.close();
      vi.useRealTimers();
    }
  });

  it.each(["Same", "Saved", "unmapped"])(
    "checks the new document after reload when it shows %s",
    async (value) => {
      vi.useFakeTimers();
      vi.mocked(toast).mockClear();
      const page = preview();
      const reloaded = preview();
      try {
        page.doc.body.innerHTML = "<span>Same</span>";
        const origins = captureTextOrigins(
          page.doc.querySelector("span")!,
          source
        );
        const receiver = saveReceiver([page.iframe]);

        receiver.reloadFrame.mockImplementation((frame) => {
          // Model the browser replacing the document inside the same iframe.
          const newDocument = reloaded.doc;
          vi.spyOn(frame, "contentDocument", "get").mockReturnValue(
            newDocument
          );
          newDocument.body.innerHTML = "<span></span>";
          newDocument.querySelector("span")!.textContent = value;
          Object.assign(reloaded.iframe.contentWindow!, {
            __airshipFrame: {
              elementSource: async () => (value === "unmapped" ? null : source),
            },
          });
          frame.dispatchEvent(new Event("load"));
          return true;
        });
        confirm(receiver, [{ ...receipt, origins }]);
        await vi.advanceTimersByTimeAsync(4500);
        expect(page.iframe.contentDocument).toBe(reloaded.doc);
        expect(receiver.reloadFrame).toHaveBeenCalledOnce();
        expect(vi.mocked(toast).mock.calls.map(([message]) => message)).toEqual(
          value === "Same" ? [saved, warning] : [saved]
        );
      } finally {
        vi.restoreAllMocks();
        reloaded.close();
        page.close();
        vi.useRealTimers();
      }
    }
  );

  it("a confirmed Undo supersedes a pending save check", async () => {
    vi.useFakeTimers();
    vi.mocked(toast).mockClear();
    const page = preview();
    try {
      page.doc.body.innerHTML = "<span>Same</span>";
      const origins = captureTextOrigins(
        page.doc.querySelector("span")!,
        source
      );
      const receiver = Object.assign(saveReceiver([page.iframe]), {
        refreshFrameStyles: vi.fn(),
        refreshStudioInventory: vi.fn(),
      });
      confirm(receiver, [{ ...receipt, origins }]);
      Reflect.get(AirshipApp.prototype, "reconcileSavedUndo").call(
        receiver,
        "save"
      );
      await vi.advanceTimersByTimeAsync(4500);
      expect(receiver.reloadFrame).not.toHaveBeenCalled();
      expect(vi.mocked(toast).mock.calls.map(([message]) => message)).toEqual([
        saved,
        "Undone",
      ]);
    } finally {
      page.close();
      vi.useRealTimers();
    }
  });

  it("requires a matching receipt for each sent edit", () => {
    vi.mocked(toast).mockClear();
    const receiver = saveReceiver([]);
    confirm(
      receiver,
      [{ ...receipt, origins: new WeakMap() }],
      [{ ...receipt, after: "Different" }]
    );
    expect(toast).toHaveBeenCalledExactlyOnceWith(
      "Couldn’t confirm every text edit was saved."
    );
  });
});
