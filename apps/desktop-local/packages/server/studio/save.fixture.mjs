// Test the packaged daemon and real WebSocket/history path without an AI
// account. The dispatched turn is held in the queue by the isolated integration
// test in src/undo.integration.test.ts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs, {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { mock } from "node:test";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import {
  buildElementContext,
  prepareElementContext,
  verifyRuntimeId,
} from "../../../apps/desktop/.runtime/studio/context.mjs";
import { startServer } from "../dist/index.js";

const recoveredHistory = /history.*recovery/i;
const checkpointRef = /^refs\/weblab-studio\/checkpoints\//;
test("Studio Save, checkpoint and exact Undo across daemon restart", {
  timeout: 45_000,
}, async () => {
  const fixture = realpathSync(mkdtempSync(join(tmpdir(), "studio-save-")));
  const cwd = join(fixture, "next");
  const profile = join(fixture, "studio");
  const file = "app/page.tsx";
  const cssFile = "public/site.css";
  // Node runs this fixture in its own process. Keep provider detection and Git
  // config reads inside the same disposable boundary as the project.
  process.env.HOME = fixture;
  process.env.XDG_CONFIG_HOME = fixture;
  process.env.GIT_CONFIG_GLOBAL = "/dev/null";
  process.env.WEBLAB_STUDIO_HISTORY = join(profile, "history");
  process.env.WEBLAB_STUDIO_ENGINE = fileURLToPath(
    new URL(
      "../../../apps/desktop/.runtime/studio/planner.mjs",
      import.meta.url
    )
  );
  mkdirSync(join(cwd, "app"), { recursive: true });
  mkdirSync(join(cwd, "public"));
  const git = (args) =>
    execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
      cwd,
      encoding: "utf8",
    });
  let server, ws;
  let events = [];
  const send = (message) => ws.send(JSON.stringify(message));
  async function next(type) {
    const until = Date.now() + 10_000;
    while (Date.now() < until) {
      const at = events.findIndex((e) => e.type === type);
      if (at >= 0) {
        return events.splice(at, 1)[0];
      }
      // biome-ignore lint/performance/noAwaitInLoops: Read ordered events until this response arrives.
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(
      `Missing event ${type}: ${JSON.stringify(events).slice(-1000)}`
    );
  }
  async function open() {
    events = [];
    server = await startServer({ cwd, port: 0, targetPort: 1 });
    ws = new WebSocket(`${server.url.replace("http:", "ws:")}/__airship/ws`, {
      origin: server.url,
    });
    ws.on("message", (raw) => events.push(JSON.parse(String(raw))));
    assert.equal((await next("hello")).studio, true);
  }
  const src =
    'export default function Page(){ return <main className="flex"/> }\r\n';
  const css = ".flex { color: red; }\r\n.shell .flex { color: purple; }\r\n";
  function select(sheets, elementContext) {
    const source = { file, line: 1, studioPreview: randomUUID() };
    const element = { classes: ["flex"], tagName: "main" };
    send({
      element,
      elementContext,
      sheets,
      source,
      type: "studio:preview",
      utility: "flex",
    });
    return { element, source };
  }
  try {
    writeFileSync(join(cwd, file), src);
    writeFileSync(join(cwd, cssFile), css);
    writeFileSync(
      join(cwd, "package.json"),
      '{"scripts":{"dev":"next dev"},"devDependencies":{"tailwindcss":"4"}}'
    );
    git(["init", "-q"]);
    git(["add", "--", file, cssFile, "package.json"]);
    git([
      "-c",
      "user.email=fixture@localhost",
      "-c",
      "user.name=Fixture",
      "commit",
      "-qm",
      "Fixture",
    ]);
    const head = git(["rev-parse", "HEAD"]);
    await open();
    const contextModule = await fetch(
      new URL("/__airship/studio-context.mjs", server.url)
    );
    assert.equal(contextModule.status, 200);
    assert.equal(
      await contextModule.text(),
      readFileSync(
        new URL(
          "../../../apps/desktop/.runtime/studio/context.mjs",
          import.meta.url
        ),
        "utf8"
      )
    );
    // A file in place of the history directory models ENOTDIR even as root.
    // Recovery and the source remain writable.
    mkdirSync(profile, { recursive: true });
    writeFileSync(process.env.WEBLAB_STUDIO_HISTORY, "blocked");
    const target = select([]);
    send({ type: "history" });
    await next("history");
    const external = `// terminal edit\r\n${src}`;
    send({
      request: {
        visualChanges: [
          {
            ...target,
            changes: [{ from: "flex", property: "display", to: "grid" }],
          },
        ],
      },
      type: "edit",
    });
    await next("job:created");
    // The terminal saves during the observation window. Studio must restart
    // the timer, re-read the bytes and include them in the checkpoint.
    await new Promise((resolve) => setTimeout(resolve, 250));
    writeFileSync(join(cwd, file), external);
    const terminalSave = performance.now();
    const { bundle } = await next("job:done");
    assert.ok(performance.now() - terminalSave >= 1950);
    assert.match(bundle.summary, recoveredHistory);
    assert.match(bundle.checkpointId, checkpointRef);
    const { dev, ino } = statSync(cwd, { bigint: true });
    const projectKey = `${dev}-${ino}`;
    const privateGit = join(profile, "checkpoints", `${projectKey}.git`);
    assert.equal(
      git(["--git-dir", privateGit, "show", `${bundle.checkpointId}:${file}`]),
      external
    );
    assert.equal(git(["for-each-ref", "refs/weblab-studio/"]), "");
    assert.equal(
      readFileSync(join(cwd, file), "utf8"),
      external.replace('"flex"', '"grid"')
    );
    assert.equal(git(["rev-parse", "HEAD"]), head);
    assert.equal(git(["diff", "--cached"]), "");
    ws.terminate();
    await server.close();
    await open();
    send({ type: "history" });
    assert.ok(
      (await next("history")).entries.some((job) => job.jobId === bundle.jobId)
    );
    send({ rootJobId: bundle.jobId, type: "thread" });
    assert.equal((await next("thread")).entries[0].diffs[0].before, external);
    send({ jobId: bundle.jobId, type: "undo" });
    assert.equal((await next("undo:result")).ok, true);
    assert.equal(readFileSync(join(cwd, file), "utf8"), external);
    rmSync(process.env.WEBLAB_STUDIO_HISTORY);
    // The next selection resolves at its current line.
    writeFileSync(join(cwd, file), src);
    const sheet = {
      css: css.trimEnd().replaceAll("\r\n", "\n"),
      path: "/site.css",
    };
    const selectedNode = {};
    const plan = prepareElementContext(
      [{ path: sheet.path, source: sheet.css }],
      ["base"]
    );
    const selectionKey = () => ({
      classes: ["flex"],
      documentId: "frame-1",
      domRevision: "7",
      runtimeId: verifyRuntimeId("element-1", selectedNode, [selectedNode]),
      sourceId: file,
      state: "base",
      stylesheetRevision: plan.stylesheetRevision,
      treeScope: "document",
      viewportWidth: 1024,
    });
    // The selected instance is outside .shell. Source and CSSOM have different line endings.
    const context = buildElementContext(
      plan,
      (selector) => !selector.includes(".shell"),
      selectionKey()
    );
    const cssTarget = select([sheet], context);
    send({
      request: {
        visualChanges: [
          {
            ...cssTarget,
            changes: [
              { from: "rgb(255, 0, 0)", property: "color", to: "blue" },
            ],
            scope: ".flex",
            studioSnapshot: selectionKey(),
          },
        ],
      },
      type: "edit",
    });
    const cssDone = await next("job:done");
    assert.equal(cssDone.bundle.styleWarning, undefined);
    assert.equal(
      readFileSync(join(cwd, cssFile), "utf8"),
      css.replace("red", "blue")
    );
    const newer = css.replace("red", "green");
    writeFileSync(join(cwd, cssFile), newer);
    send({ jobId: cssDone.bundle.jobId, type: "undo" });
    assert.equal((await next("undo:result")).ok, false);
    assert.equal(readFileSync(join(cwd, cssFile), "utf8"), newer);
    assert.equal(readdirSync(join(profile, "recovery", projectKey)).length, 3);
    // Both receipt writes fail after the source is committed. Restart with
    // only the raw pre-image and then force a real retention pass.
    const originalWrite = fs.writeFileSync;
    const fault = mock.method(fs, "writeFileSync", (path, ...args) => {
      if (
        String(path).endsWith("undo-receipt.json") ||
        String(path).startsWith(`${process.env.WEBLAB_STUDIO_HISTORY}/`)
      ) {
        throw new Error("Fixture storage full");
      }
      return originalWrite(path, ...args);
    });
    syncBuiltinESMExports();
    let failedReceipt;
    try {
      send({
        request: {
          visualChanges: [
            {
              ...select([]),
              changes: [{ from: "flex", property: "display", to: "grid" }],
            },
          ],
        },
        type: "edit",
      });
      failedReceipt = (await next("job:done")).bundle;
      assert.ok(failedReceipt.summary.includes("could not be listed"));
    } finally {
      fault.mock.restore();
      syncBuiltinESMExports();
    }
    ws.terminate();
    await server.close();
    const recovery = join(profile, "recovery", projectKey);
    // Advance the retention horizon and create fifty newer recovery entries.
    const now = Date.now();
    const future = now + 8 * 24 * 60 * 60 * 1000;
    for (let n = 0; n < 50; n += 1) {
      mkdirSync(join(recovery, `${future - n}-${randomUUID()}`));
    }
    await open();
    const realNow = Date.now;
    const clock = mock.method(Date, "now", () => realNow() + future - now);
    try {
      send({ jobId: failedReceipt.jobId, type: "undo" });
      assert.equal((await next("undo:result")).ok, true);
      assert.equal(readFileSync(join(cwd, file), "utf8"), src);
    } finally {
      clock.mock.restore();
    }
    const healthyRef = cssDone.bundle.checkpointId;
    assert.equal(
      git(["--git-dir", privateGit, "for-each-ref", healthyRef]),
      ""
    );
    assert.ok(!fs.existsSync(join(recovery, healthyRef.split("/").at(-1))));
    for (const ref of [bundle.checkpointId, failedReceipt.checkpointId]) {
      git(["--git-dir", privateGit, "show-ref", "--verify", ref]);
    }
    assert.equal(
      git([
        "--git-dir",
        privateGit,
        "show",
        `${failedReceipt.checkpointId}:${file}`,
      ]),
      src
    );
    ws.terminate();
    await server.close();
    await open();
    writeFileSync(join(cwd, file), failedReceipt.diffs[0].after);
    send({ jobId: failedReceipt.jobId, type: "undo" });
    assert.equal((await next("undo:result")).ok, true);
    assert.equal(readFileSync(join(cwd, file), "utf8"), src);
    writeFileSync(join(cwd, cssFile), css.replace("red", "blue"));
    send({ jobId: cssDone.bundle.jobId, type: "undo" });
    assert.equal((await next("undo:result")).ok, true);
    assert.equal(readFileSync(join(cwd, cssFile), "utf8"), css);

    writeFileSync(
      join(cwd, "app/layout.tsx"),
      'export default function Layout(){return <link rel="stylesheet" href="/site.css" />;}'
    );
    send({ frameWidth: 810, type: "studio:settings" });
    assert.deepEqual((await next("studio:settings:result")).breakpoint, {
      direction: "min",
      id: "tablet",
      width: 768,
    });
    send({ type: "studio:classes" });
    assert.deepEqual((await next("studio:classes:result")).classes, [
      { name: "flex", usageCount: 1 },
      { name: "shell", usageCount: 0 },
    ]);
    send({
      request: {
        studioClass: { action: "rename", name: "flex", to: "renamed" },
      },
      type: "edit",
    });
    const rename = (await next("job:done")).bundle;
    assert.equal(rename.status, "done");
    assert.equal(rename.diffs.length, 2);
    assert.ok(
      readFileSync(join(cwd, file), "utf8").includes('className="renamed"')
    );
    send({ jobId: rename.jobId, type: "undo" });
    assert.equal((await next("undo:result")).ok, true);
    assert.equal(readFileSync(join(cwd, file), "utf8"), src);
    assert.equal(readFileSync(join(cwd, cssFile), "utf8"), css);
  } finally {
    ws?.terminate();
    await server?.close();
    rmSync(fixture, { force: true, recursive: true });
  }
});
