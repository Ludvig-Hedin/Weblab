import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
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
  capture,
  listClasses,
  planClass,
  planUtility,
  save,
  saveClass,
  undo,
} from "../../../apps/desktop/.runtime/studio/planner.mjs";

const gridDeclaration = /display:\s*grid/;
const unchangedSelector = /querySelector\("\.card"\)/;
const changed = /changed/;
const noRootChange = () => undefined;
const states = {
  active: ["active:", ":active"],
  current: ["aria-[current=page]:", "[aria-current]"],
  default: ["", ""],
  "focus-visible": ["focus-visible:", ":focus-visible"],
  hover: ["hover:", ":hover"],
};
const markup =
  'export default function Page() { return <main className="card flex" />; }\n';

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Exercise the full state and width matrix with readable source assertions.
test("Studio emits independent utility and declaration targets for each state and breakpoint", () => {
  const css = "@layer components { .card { display: flex; } }";
  const target = {
    classes: ["card", "flex"],
    from: "flex",
    line: 1,
    property: "display",
    tagName: "main",
    to: "grid",
  };
  for (const [direction, widths] of Object.entries({
    max: {
      0: "",
      479: "max-[479px]:",
      767: "max-[767px]:",
      991: "max-[991px]:",
    },
    min: {
      0: "",
      640: "sm:",
      768: "md:",
      801: "[@media(min-width:801px)]:",
      1024: "lg:",
    },
  })) {
    for (const [px, prefix] of Object.entries(widths)) {
      const width = Number(px);
      const breakpoint = { direction, id: width ? px : "base", width };
      for (const [state, [variant, suffix]] of Object.entries(states)) {
        const name = `${prefix + variant}grid`;
        const oneOff = planUtility(markup, {
          ...target,
          breakpoint,
          state,
        });
        assert.ok(
          oneOff.after.includes(
            width || variant ? `card flex ${name}` : "card grid"
          )
        );
        const classPlan = planClass(
          css,
          {
            direction,
            selector: ".card",
            state: state === "default" ? undefined : state,
            stylesheets: [{ edited: true, path: "app/globals.css" }],
            width: width || undefined,
          },
          "display",
          "grid",
          true
        );
        assert.ok(classPlan.after.includes(`.card${suffix}`));
        if (width) {
          assert.ok(
            classPlan.after.includes(`(${direction}-width: ${width}px)`)
          );
        }
        assert.match(classPlan.after, gridDeclaration);
      }
    }
  }
});

function fixture(run) {
  return async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "studio-writes-")));
    const root = join(dir, "next");
    const profile = join(dir, "profile");
    mkdirSync(join(root, "app/about"), { recursive: true });
    const write = (file, value) => writeFileSync(join(root, file), value);
    const read = (file) => readFileSync(join(root, file), "utf8");
    const git = (...args) =>
      execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
        cwd: root,
        env: {
          GIT_AUTHOR_EMAIL: "fixture@localhost",
          GIT_AUTHOR_NAME: "Fixture",
          GIT_COMMITTER_EMAIL: "fixture@localhost",
          GIT_COMMITTER_NAME: "Fixture",
          HOME: dir,
          PATH: process.env.PATH,
        },
        stdio: "ignore",
      });
    try {
      write(
        "package.json",
        JSON.stringify({ dependencies: { next: "16", tailwindcss: "4" } })
      );
      write(
        "app/globals.css",
        '@import "tailwindcss";\n@layer components { .card { display: flex; } }\n'
      );
      write(
        "app/layout.tsx",
        'import "./globals.css";\nexport default function Layout({children}) {return <html><body>{children}</body></html>;}'
      );
      write("app/page.tsx", markup);
      write(
        "app/about/page.tsx",
        `${markup}document.querySelector(".card");\n`
      );
      git("init");
      git("add", "package.json", "app");
      git("commit", "-m", "Fixture");
      await run({ profile, read, root, write });
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  };
}

test(
  "a class rename checkpoints all files together and restores their original bytes",
  fixture(async ({ root, profile, write, read }) => {
    const files = ["app/globals.css", "app/page.tsx", "app/about/page.tsx"];
    const originals = files.map(read);
    assert.equal(listClasses(root).counts.card, 2);
    const result = await saveClass(
      root,
      profile,
      undefined,
      { action: "rename", name: "card", to: "feature" },
      noRootChange,
      new AbortController().signal,
      randomUUID()
    );
    assert.deepEqual(result.diffs.map((d) => d.file).sort(), files.toSorted());
    assert.ok(
      result.studioUnsafe.some(({ path }) => path === "app/about/page.tsx")
    );
    assert.match(read("app/about/page.tsx"), unchangedSelector);
    const renamed = files.map(read);
    write(files[2], `${renamed[2]}// agent edit`);
    await assert.rejects(
      undo(
        root,
        profile,
        result.diffs,
        noRootChange,
        new AbortController().signal
      ),
      changed
    );
    assert.deepEqual(files.slice(0, 2).map(read), renamed.slice(0, 2));
    write(files[2], renamed[2]);
    await undo(
      root,
      profile,
      result.diffs,
      noRootChange,
      new AbortController().signal
    );
    assert.deepEqual(files.map(read), originals);
  })
);

for (const [direction, breakpoint, prefix] of [
  [
    "max",
    { direction: "max", id: "phone-landscape", width: 767 },
    "max-[767px]:",
  ],
  ["min", { direction: "min", id: "tablet", width: 768 }, "md:"],
]) {
  test(
    `Scoped ${direction}-width saves preserve agent changes and support both targets`,
    fixture(async ({ root, profile, read, write }) => {
      const file = "app/page.tsx";
      const sheet = "app/globals.css";
      const element = { classes: ["card", "flex"], tagName: "main" };
      const preview = capture(root, file, 1, { element });
      const checkpointed = (receipt, payload) =>
        save(
          root,
          profile,
          receipt,
          payload,
          noRootChange,
          new AbortController().signal,
          randomUUID(),
          undefined,
          direction
        );
      const edit = {
        breakpoint,
        changes: [{ from: "flex", property: "display", to: "grid" }],
        element,
        state: "hover",
      };
      const request = { prompt: "", visualChanges: [edit] };
      const afterAgent = `${markup}// unrelated agent change\n`;
      write(file, afterAgent);
      const result = await checkpointed(preview, request);
      assert.equal(result.diffs[0].file, sheet);
      assert.equal(result.studioEffect, "unknown");
      assert.ok(read(sheet).includes(".card:hover"));
      assert.equal(read(file), afterAgent);
      const fresh = capture(root, file, 1, { element });
      const agentCss = `${read(sheet)}\n.card { color: red; }`;
      write(sheet, agentCss);
      await assert.rejects(checkpointed(fresh, request), changed);
      const oneOff = await checkpointed(fresh, {
        prompt: "",
        visualChanges: [{ ...edit, studioMode: "only-this-one" }],
      });
      assert.equal(oneOff.diffs[0].file, file);
      assert.ok(read(file).includes(`card flex ${prefix}hover:grid`));
      assert.ok(read(file).includes("// unrelated agent change"));
      assert.equal(read(sheet), agentCss);
    })
  );
}

test(
  "create, add, remove and detach classes on a selected element",
  fixture(async ({ root, profile, read }) => {
    const file = "app/page.tsx";
    const mutate = (action, name, classes) =>
      saveClass(
        root,
        profile,
        capture(root, file, 1, { element: { classes, tagName: "main" } }),
        { action, name },
        noRootChange,
        new AbortController().signal,
        randomUUID()
      );
    const created = await mutate("create", "featured", ["card", "flex"]);
    assert.equal(created.diffs.length, 2);
    assert.ok(read("app/globals.css").includes(".featured"));
    assert.ok(read(file).includes('className="card featured"'));
    await mutate("remove", "card", ["card", "featured"]);
    await mutate("add", "card", ["featured"]);
    assert.ok(read(file).includes('className="featured card"'));
    await mutate("detach", "featured", ["featured", "card"]);
    assert.ok(read(file).includes('className="card flex"'));
  })
);
