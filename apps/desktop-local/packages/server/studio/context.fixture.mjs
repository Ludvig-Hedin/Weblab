import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  buildElementContext,
  prepareElementContext,
  verifyRuntimeId,
} from "../../../apps/desktop/.runtime/studio/context.mjs";
import {
  capture,
  save,
} from "../../../apps/desktop/.runtime/studio/planner.mjs";

const stale = /stale|changed/i;
const replacement = /May be overridden here.*\.section \.grid/;
const missing = /May be overridden here/;
const sourceFile = "page.tsx";
const markup = 'export default () => <main className="flex"/>\n';
const element = { classes: ["flex"], tagName: "main" };

async function write(css, selectorMatches, revise, scope) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), "studio-snapshot-")));
  const root = join(temp, "project");
  mkdirSync(join(root, "public"), { recursive: true });
  try {
    writeFileSync(join(root, sourceFile), markup);
    writeFileSync(
      join(root, "package.json"),
      '{"devDependencies":{"tailwindcss":"4"}}'
    );
    const authored = css.replaceAll("; }", ";\r\n}\r\n");
    writeFileSync(join(root, "public/styles.css"), authored);
    const git = (...args) =>
      execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
        cwd: root,
      });
    git("init", "-q");
    git("add", "--", sourceFile);
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@localhost",
      "commit",
      "-qm",
      "fixture"
    );
    const node = {};
    function readSelection() {
      const plan = prepareElementContext(
        [{ path: "/styles.css", source: css }],
        ["base"]
      );
      return {
        key: {
          classes: [...element.classes],
          documentId: "document",
          domRevision: "17",
          runtimeId: verifyRuntimeId("runtime", node, [node]),
          sourceId: sourceFile,
          state: "base",
          stylesheetRevision: plan.stylesheetRevision,
          treeScope: "document",
          viewportWidth: 800,
        },
        plan,
      };
    }
    const { plan, key } = readSelection();
    const preview = capture(root, sourceFile, 1, {
      element,
      elementContext: buildElementContext(plan, selectorMatches, key),
      sheets: [{ css, path: "/styles.css" }],
      utility: "flex",
    });
    const target = {
      changes: [
        scope
          ? { from: "red", property: "color", to: "blue" }
          : { from: "flex", property: "display", to: "grid" },
      ],
      element,
      scope,
      studioSnapshot: revise(readSelection().key),
    };
    const result = await save(
      root,
      join(temp, "profile"),
      preview,
      { prompt: "", visualChanges: [target] },
      () => undefined
    );
    const output = readFileSync(
      join(root, scope ? "public/styles.css" : sourceFile),
      "utf8"
    );
    return {
      ...result,
      expected: scope
        ? authored.replace("red", "blue")
        : markup.replace("flex", "grid"),
      output,
    };
  } finally {
    rmSync(temp, { force: true, recursive: true });
  }
}
const scopedCss = ".flex { color: red; } .section .flex { color: green; }";
test("verified CSSOM context excludes a non-matching ancestor while preserving the authored bytes", async () => {
  const result = await write(
    scopedCss,
    (s) => s === ".flex",
    (k) => k,
    ".flex"
  );
  assert.equal(result.output, result.expected);
  assert.equal(result.styleWarning, undefined);
});
test("changing runtime instances between selection and save still patches but cannot reuse the match", async () => {
  const result = await write(
    scopedCss,
    (s) => s === ".flex",
    (k) => ({ ...k, runtimeId: "another-node" }),
    ".flex"
  );
  assert.equal(result.output, result.expected);
  assert.match(result.styleWarning, missing);
  assert.match(result.summary, stale);
});
test("switching utility classes never reuses an earlier negative ancestor match", async () => {
  const result = await write(
    ".flex { display: flex; } .grid { display: grid; } .section .grid { display: block; }",
    (s) => s === ".flex",
    (k) => k
  );
  assert.equal(result.output, result.expected);
  assert.match(result.styleWarning, replacement);
});
