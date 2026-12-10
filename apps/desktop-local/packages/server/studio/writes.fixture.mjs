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
import postcss from "postcss";
import {
  buildElementContext,
  prepareElementContext,
} from "../../../apps/desktop/.runtime/studio/context.mjs";
import {
  capture,
  listClasses,
  planClass,
  planUtility,
  save,
  saveClass,
  undo,
} from "../../../apps/desktop/.runtime/studio/planner.mjs";
import { compile } from "../../../node_modules/.bun/node_modules/tailwindcss/dist/lib.mjs";

const gridDeclaration = /display:\s*grid/;
const unchangedSelector = /querySelector\("\.card"\)/;
const changed = /changed/;
const useCode = /Change it in Code/;
const noRootChange = () => undefined;
const states = {
  active: ["active:", ":active"],
  current: ["aria-[current=page]:", '[aria-current="page"]'],
  default: ["", ""],
  "focus-visible": ["focus-visible:", ":focus-visible"],
  hover: ["hover:", ":hover"],
};
const markup =
  'export default function Page() { return <main className="card flex" />; }\n';

const range = /width\s*([<>]=?)\s*(\d+(?:\.\d+)?)(px|rem)/;
const media = /\b(min|max)-width\s*:\s*(\d+)px/;
function matchesWidth(query, width) {
  const [, operator, threshold, unit] = range.exec(query) ?? [];
  const px = Number(threshold) * (unit === "rem" ? 16 : 1);
  if (operator) {
    return {
      "<": width < px,
      "<=": width <= px,
      ">": width > px,
      ">=": width >= px,
    }[operator];
  }
  const [, direction, limit] = media.exec(query) ?? [];
  if (!direction) {
    throw new Error(`Unexpected media query: ${query}`);
  }
  return direction === "max" ? width <= Number(limit) : width >= Number(limit);
}

test("Tailwind 4 one-offs and class media match at every Studio edge", async () => {
  for (const [direction, widths] of [
    ["max", [479, 767, 991]],
    ["min", [640, 768, 801, 1024]],
  ]) {
    for (const width of widths) {
      const { after } = planUtility(markup, {
        breakpoint: { direction, id: String(width), width },
        classes: ["card", "flex"],
        line: 1,
        property: "display",
        tagName: "main",
        to: "grid",
      });
      const token = after.split('"')[1].split(" ").at(-1);
      // biome-ignore lint/performance/noAwaitInLoops: Each compile has a distinct candidate and must run independently.
      const compiler = await compile(
        "@theme { --breakpoint-sm: 40rem; --breakpoint-md: 48rem; --breakpoint-lg: 64rem; } @tailwind utilities;"
      );
      const queries = [];
      postcss.parse(compiler.build([token])).walkAtRules("media", (rule) => {
        queries.push(rule.params);
      });
      assert.ok(queries.length, token);
      for (const frame of [width - 1, width, width + 1]) {
        assert.equal(
          queries.every((query) => matchesWidth(query, frame)),
          direction === "max" ? frame <= width : frame >= width,
          `${direction} ${width} at ${frame}: ${queries}`
        );
      }
    }
  }
});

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
      479: "max-[480px]:",
      767: "max-[768px]:",
      991: "max-[992px]:",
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
            width || variant
              ? `card flex ${name}`
              : "card flex supports-[display]:grid"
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
  "an imported Current rule keeps Webflow and page-only ARIA selectors",
  fixture(async ({ root, profile, read, write }) => {
    const file = "app/page.tsx";
    const css = "app/globals.css";
    write(
      css,
      '@import "tailwindcss";\n@layer components {.card{display:flex}.card.w--current{display:block}}'
    );
    const element = { classes: ["card", "flex"], tagName: "main" };
    const saveCurrent = (studioMode) =>
      save(
        root,
        profile,
        capture(root, file, 1, { element }),
        {
          prompt: "",
          visualChanges: [
            {
              changes: [{ from: "block", property: "display", to: "grid" }],
              element,
              state: "current",
              studioMode,
            },
          ],
        },
        noRootChange,
        new AbortController().signal,
        randomUUID()
      );
    await saveCurrent("class");
    assert.ok(read(css).includes('.card[aria-current="page"]'));
    assert.ok(read(css).includes(".card.w--current"));
    await saveCurrent("only-this-one");
    assert.ok(
      read(file).includes("[&:is([aria-current=page],.w--current)]:grid")
    );
  })
);

for (const [effect, token] of [
  ["applies", ""],
  ["loses", "[padding:20px]"],
]) {
  test(
    `compiled Next stylesheet class edit reports ${effect}`,
    fixture(async ({ root, profile, write }) => {
      const file = "app/page.tsx";
      const css = "@layer components { .card { padding: 4px; } }";
      write("app/globals.css", `@import "tailwindcss";\n${css}`);
      const classes = ["card", ...(token ? [token] : [])];
      write(file, markup.replace("card flex", classes.join(" ")));
      const utility = token
        ? "@layer utilities { .\\[padding\\:20px\\] { padding: 20px; } }"
        : "";
      const sheets = [
        {
          css: `@layer theme, base, components, utilities;\n${css}${utility}`,
          path: "/_next/static/css/app.css",
        },
      ];
      const plan = prepareElementContext(
        sheets.map((sheet) => ({ path: sheet.path, source: sheet.css })),
        ["base"]
      );
      const key = {
        classes,
        documentId: "frame",
        domRevision: "1",
        runtimeId: "node",
        sourceId: file,
        state: "base",
        stylesheetRevision: plan.stylesheetRevision,
        treeScope: "document",
        viewportWidth: 1024,
      };
      const element = { classes, tagName: "main" };
      const preview = capture(root, file, 1, {
        element,
        elementContext: buildElementContext(plan, () => true, key),
        sheets,
      });
      const result = await save(
        root,
        profile,
        preview,
        {
          prompt: "",
          visualChanges: [
            {
              changes: [{ from: "4px", property: "padding", to: "12px" }],
              element,
              scope: ".card",
              studioSnapshot: key,
            },
          ],
        },
        noRootChange,
        new AbortController().signal,
        randomUUID()
      );
      assert.equal(result.studioEffect, effect);
      assert.equal(Boolean(result.styleWarning), effect === "loses");
      if (token) {
        assert.ok(result.styleWarning.includes("20px"));
      }
    })
  );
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
    "max-[768px]:",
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

for (const token of ["w-17", "w-17!"]) {
  test(
    `a saved width with ${token} preserves ratio and yields to md:w-full`,
    fixture(async ({ root, profile, read, write }) => {
      const classes = [token, "md:w-full"];
      const element = { classes, tagName: "main" };
      const file = "app/page.tsx";
      const source = markup.replace("card flex", classes.join(" "));
      write(file, source);
      const theme =
        "@theme { --spacing: 4px; --breakpoint-md: 48rem; } @utility w-17 { width:68px; aspect-ratio:2; } @layer utilities { @tailwind utilities; }";
      const original = await compile(theme);
      const sheets = [
        { path: "/_next/static/css/app.css", css: original.build(classes) },
      ];
      const result = await save(
        root,
        profile,
        capture(root, file, 1, { element, sheets }),
        {
          prompt: "",
          visualChanges: [
            {
              element,
              studioMode: "only-this-one",
              changes: [{ property: "width", from: "", to: "42px" }],
            },
          ],
        },
        noRootChange,
        new AbortController().signal,
        randomUUID()
      );
      const after = read(file);
      const compiler = await compile(theme);
      const css = postcss.parse(compiler.build(after.split('"')[1].split(" ")));
      for (const [width, expected] of [
        [390, "42px"],
        [1024, "100%"],
      ]) {
        const declarations = new Map();
        css.walkDecls((decl) => {
          for (let rule = decl.parent; rule; rule = rule.parent) {
            if (
              rule.type === "atrule" &&
              rule.name === "media" &&
              !matchesWidth(rule.params, width)
            ) {
              return;
            }
          }
          if (!declarations.get(decl.prop)?.important || decl.important) {
            declarations.set(decl.prop, decl);
          }
        });
        assert.equal(declarations.get("width")?.value, expected, String(width));
        assert.equal(declarations.get("aspect-ratio")?.value, "2");
        assert.equal(
          Boolean(declarations.get("aspect-ratio")?.important),
          token.endsWith("!")
        );
      }
      await undo(
        root,
        profile,
        result.diffs,
        noRootChange,
        new AbortController().signal
      );
      assert.equal(read(file), source);
    })
  );
}

const mediaFiles = /\.(mp4|webm|mov|m4a|mp3|wav)(\?|$)/i;
async function measureImportantWidth(classes, css) {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const context = await browser.newContext({
      viewport: { height: 600, width: 767 },
    });
    await context.route(mediaFiles, (route) => route.abort());
    const page = await context.newPage();
    await page.setContent(
      `<style>${css}</style><main class="${classes}"></main>`
    );
    const width = () =>
      page.locator("main").evaluate((el) => getComputedStyle(el).width);
    const narrow = await width();
    await page.setViewportSize({ height: 600, width: 768 });
    return [narrow, await width()];
  } finally {
    await browser.close();
  }
}

for (const [token, context] of [
  ["md:w-17", { breakpoint: { direction: "min", id: "md", width: 768 } }],
  ["md:w-17!", { breakpoint: { direction: "min", id: "md", width: 768 } }],
  ["hover:w-17", { state: "hover" }],
]) {
  test(
    `replaces ${token} inside its compiled variant and undoes exactly`,
    fixture(async ({ root, profile, read, write }) => {
      const file = "app/page.tsx";
      const classes = token.endsWith("!") ? ["card", token] : [token];
      const source = markup.replace("card flex", classes.join(" "));
      write(file, source);
      const element = { classes, tagName: "main" };
      const theme =
        "@theme { --spacing: 4px; --breakpoint-md: 48rem; } @layer utilities { @tailwind utilities; } .card { width: 90px; }";
      const compiler = await compile(theme);
      const sheets = [
        { css: compiler.build([token]), path: "/_next/static/css/app.css" },
      ];
      const result = await save(
        root,
        profile,
        capture(root, file, 1, { element, sheets }),
        {
          prompt: "",
          visualChanges: [
            {
              ...context,
              changes: [{ from: "68px", property: "width", to: "42px" }],
              element,
              studioMode: "only-this-one",
            },
          ],
        },
        noRootChange,
        new AbortController().signal,
        randomUUID()
      );
      const saved = read(file);
      assert.equal(saved, source.replace("w-17", "[width:42px]"));
      if (token.endsWith("!")) {
        const compiled = await compile(theme);
        const [, savedClasses] = saved.split('"');
        assert.deepEqual(
          await measureImportantWidth(
            savedClasses,
            compiled.build(savedClasses.split(" "))
          ),
          ["90px", "42px"]
        );
      }
      await undo(
        root,
        profile,
        result.diffs,
        noRootChange,
        new AbortController().signal
      );
      assert.equal(read(file), source);
    })
  );
}

test(
  "a base width save refuses tile! with a nested hover width",
  fixture(async ({ root, profile, read, write }) => {
    const file = "app/page.tsx";
    const source = markup.replace("card flex", "tile!");
    const element = { classes: ["tile!"], tagName: "main" };
    write(file, source);
    const compiler = await compile(
      "@utility tile { width: 68px; &:hover { width: 96px; } } @layer utilities { @tailwind utilities; }"
    );
    const css = compiler.build(element.classes);
    assert.ok(css.includes("&:hover"));
    const sheets = [{ css, path: "/_next/static/css/app.css" }];
    await assert.rejects(
      save(
        root,
        profile,
        capture(root, file, 1, { element, sheets }),
        {
          prompt: "",
          visualChanges: [
            {
              changes: [{ from: "68px", property: "width", to: "42px" }],
              element,
              studioMode: "only-this-one",
            },
          ],
        },
        noRootChange,
        new AbortController().signal,
        randomUUID()
      ),
      {
        message:
          "Studio cannot safely replace tile! at this breakpoint. Change it in Code.",
      }
    );
    assert.equal(read(file), source);
  })
);

test("an important width needs evidence before splitting and must yield to other breakpoints", () => {
  for (const [classes, priority] of [
    [["w-17!", "md:w-full"], false],
    [["[width:68px]!", "md:w-full"], true],
  ]) {
    assert.throws(
      () =>
        planUtility(markup.replace("card flex", classes.join(" ")), {
          classes,
          line: 1,
          property: "width",
          tagName: "main",
          to: "42px",
          studioUtilityPriority: priority,
        }),
      useCode
    );
  }
});

test(
  "an important display edit can be followed by another property in the same save",
  fixture(async ({ root, profile, read, write }) => {
    const file = "app/page.tsx";
    write(file, markup.replace("card flex", "card"));
    const element = { classes: ["card"], tagName: "main" };
    await save(
      root,
      profile,
      capture(root, file, 1, { element }),
      {
        prompt: "",
        visualChanges: [
          {
            element,
            studioMode: "only-this-one",
            changes: [
              {
                property: "display",
                from: "",
                to: "flex",
                studioUtilityPriority: true,
              },
              { property: "gap", from: "", to: "16px" },
            ],
          },
        ],
      },
      noRootChange,
      new AbortController().signal,
      randomUUID()
    );
    const words = read(file).split('"')[1].split(" ");
    const compiler = await compile("@tailwind utilities;");
    const css = postcss.parse(compiler.build(words));
    const declarations = [];
    css.walkDecls((decl) =>
      declarations.push([decl.prop, decl.value, !!decl.important])
    );
    assert.ok(
      declarations.some(
        ([prop, value, important]) =>
          prop === "display" && value === "flex" && important
      )
    );
    assert.ok(
      declarations.some(([prop, value]) => prop === "gap" && value === "16px")
    );
  })
);

for (const token of ["flex!", "!flex"]) {
  test(
    `compiled ${token} is replaced at the same priority`,
    fixture(async ({ root, profile, read, write }) => {
      const file = "app/page.tsx";
      const element = { classes: ["card", token], tagName: "main" };
      const source = markup.replace("card flex", element.classes.join(" "));
      write(file, source);
      const compiler = await compile(
        "@layer utilities { @tailwind utilities; }"
      );
      const sheets = [
        { path: "/_next/static/css/app.css", css: compiler.build([token]) },
      ];
      const result = await save(
        root,
        profile,
        capture(root, file, 1, { element, sheets }),
        {
          prompt: "",
          visualChanges: [
            {
              element,
              studioMode: "only-this-one",
              changes: [{ property: "display", from: "flex", to: "grid" }],
            },
          ],
        },
        noRootChange,
        new AbortController().signal,
        randomUUID()
      );
      assert.equal(
        read(file),
        markup.replace("card flex", "card [display:grid]!")
      );
      await undo(
        root,
        profile,
        result.diffs,
        noRootChange,
        new AbortController().signal
      );
      assert.equal(read(file), source);
    })
  );
}
