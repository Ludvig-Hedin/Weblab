import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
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
  capture,
  planClass,
  save,
} from "../../../apps/desktop/.runtime/studio/planner.mjs";

const overridden = /May be overridden here.*\.grid.*display.*block/i;
const flex = '  return <main className="flex"/>;';
const block = '  return <main className="block"/>;';
const component = (name, content) =>
  [`function ${name}() {`, content, "}"].join("\n");

async function project(source, run) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "studio-element-")));
  const file = "page.tsx";
  const element = { classes: ["flex"], tagName: "main" };
  const path = join(root, file);
  const edit = {
    prompt: "",
    visualChanges: [
      { changes: [{ from: "flex", property: "display", to: "grid" }], element },
    ],
  };
  try {
    writeFileSync(path, source);
    writeFileSync(
      join(root, "package.json"),
      '{"devDependencies":{"tailwindcss":"4"}}'
    );
    const git = (...args) =>
      execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
        cwd: root,
      });
    git("init", "-q");
    git("add", "--", file);
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@localhost",
      "commit",
      "-qm",
      "fixture"
    );
    const preview = capture(root, file, 2, {
      element,
      sheets: [
        {
          css: "@layer utilities { .flex { display: flex; } .grid { display: grid; } }\n.grid { display: block }",
          path: "/site.css",
        },
      ],
      utility: "flex",
    });
    await run(path, () =>
      save(root, join(root, "profile"), preview, edit, () => undefined)
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

test("moving the selected markup to a different named component refuses the direct edit", async () => {
  const original = [component("A", flex), component("B", block)].join("\n");
  const moved = [component("A", block), component("B", flex)].join("\n");
  await project(original, async (path, dispatch) => {
    writeFileSync(path, moved);
    await assert.rejects(
      dispatch,
      (error) =>
        error.targetMoved === true && error.message.includes("component A")
    );
    assert.equal(readFileSync(path, "utf8"), moved);
  });
});

test("a replacement utility overridden outside the utilities layer writes and names the winning rule", async () => {
  const original = component("A", flex);
  await project(original, async (path, dispatch) => {
    const result = await dispatch();
    assert.equal(
      readFileSync(path, "utf8"),
      original.replace('"flex"', '"grid"')
    );
    assert.match(result.summary, overridden);
    assert.match(result.styleWarning, overridden);
  });
});

test("existing CSS declarations keep the class engine effect and its competing rule", () => {
  const target = {
    selector: ".card",
    stylesheets: [{ edited: true, path: "site.css" }],
  };
  for (const [selector, effect, matchesSelector] of [
    [".card.primary", "loses", () => true],
    [".section .card", "unknown", () => undefined],
  ]) {
    const before = `.card { color: red }\n${selector} { color: blue }`;
    const edit = planClass(
      before,
      { ...target, matchesSelector },
      "color",
      "green"
    );
    assert.equal(edit.after, before.replace("red", "green"));
    assert.equal(edit.effect, effect);
    assert.equal(edit.competingRule.selector, selector);
  }
});
