// Run the bundled artifact under Node, the same runtime as the desktop daemon.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  planClass,
  planDisplay,
} from "../../../apps/desktop/.runtime/studio/planner.mjs";

const dynamicReason = /dynamic/;
const baseReason = /base/;
const unknownReason = /unknown/;
const existingReason = /existing/;

test("plan a static TSX display change against current source", async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-next-"));
  try {
    await mkdir(join(root, "app"));
    const file = join(root, "app/page.tsx");
    const original =
      'export default function Page() {return <main className="flex" />}\r\n';
    const selection = {
      classes: ["flex"],
      from: "flex",
      line: 1,
      property: "display",
      tagName: "main",
      to: "grid",
    };
    await writeFile(file, original);
    const preview = planDisplay(await readFile(file, "utf8"), selection);
    const external = `${original}// agent edit\r\n`;
    await writeFile(file, external);
    const revised = planDisplay(await readFile(file, "utf8"), selection);
    assert.notEqual(preview.revision, revised.revision);
    assert.equal(revised.after, external.replace('"flex"', '"grid"'));
    assert.equal(await readFile(file, "utf8"), external);
    assert.throws(
      () => planDisplay(original.replace('"flex"', "{layout}"), selection),
      dynamicReason
    );
    assert.throws(
      () => planDisplay(original, { ...selection, state: ":hover" }),
      baseReason
    );
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("plan an existing base CSS declaration with the pinned class engine", () => {
  const source = ".card {\r\n  display: flex; /* keep */\r\n}\r\n";
  const target = {
    selector: ".card",
    stylesheets: [{ edited: true, path: "app/globals.css" }],
  };
  assert.equal(
    planClass(source, target, "display", "grid").after,
    source.replace("flex", "grid")
  );
  assert.throws(
    () => planClass(source, { selector: ".card" }, "display", "grid"),
    unknownReason
  );
  assert.throws(
    () => planClass(source, target, "color", "red"),
    existingReason
  );
  assert.throws(
    () => planClass(source, { ...target, width: 991 }, "display", "grid"),
    baseReason
  );
});
