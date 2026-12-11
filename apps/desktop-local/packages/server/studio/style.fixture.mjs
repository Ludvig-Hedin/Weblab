// Style panel round trips through the packaged Studio engine: every control
// writes one CSS property, a save may carry several of them, and Undo puts
// the original bytes back. Model: Claude Opus 5.5.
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
  locateStudioElement,
  planUtility,
  save,
  undo,
} from "../../../apps/desktop/.runtime/studio/planner.mjs";

const noRootChange = () => undefined;
const tokenReason = /Studio binds CSS variables/;
const alteredClass = /className="card [^"]+"/;
const dynamicReason = /dynamic classes/;
const staticReason = /static Tailwind utility/;
const css = "app/globals.css";
const page = "app/page.tsx";
const baseCss =
  '@import "tailwindcss";\n@layer components { .card { display: flex; } }\n';
const markup = (classes) =>
  `export default function Page() { return <main className="${classes}" />; }\n`;

function fixture(run) {
  return async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "studio-style-")));
    const root = join(dir, "next");
    const profile = join(dir, "profile");
    mkdirSync(join(root, "app"), { recursive: true });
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
      write(css, baseCss);
      write(
        "app/layout.tsx",
        'import "./globals.css";\nexport default function Layout({children}) {return <html><body>{children}</body></html>;}'
      );
      write(page, markup("card flex"));
      git("init");
      git("add", "package.json", "app");
      git("commit", "-m", "Fixture");
      const saveEdits = (
        classes,
        targets,
        direction = "min",
        tagName = "main"
      ) => {
        const element = { classes, tagName };
        return save(
          root,
          profile,
          capture(root, page, 1, { element }),
          {
            prompt: "",
            visualChanges: targets.map((target) => ({ element, ...target })),
          },
          noRootChange,
          new AbortController().signal,
          randomUUID(),
          undefined,
          direction
        );
      };
      const undoResult = (result) =>
        undo(
          root,
          profile,
          result.diffs,
          noRootChange,
          new AbortController().signal
        );
      await run({ profile, read, root, saveEdits, undoResult, write });
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  };
}

const change = (property, to, from = "") => ({ from, property, to });

test(
  "a base edit on a classed element goes to its class rule, not the agent",
  fixture(async ({ read, saveEdits, undoResult }) => {
    const result = await saveEdits(
      ["card", "flex"],
      [{ changes: [change("box-shadow", "0 4px 12px rgb(0 0 0 / 0.12)")] }]
    );
    assert.deepEqual(
      result.diffs.map((d) => d.file),
      [css]
    );
    assert.ok(read(css).includes("box-shadow: 0 4px 12px rgb(0 0 0 / 0.12)"));
    assert.equal(read(page), markup("card flex"));
    await undoResult(result);
    assert.equal(read(css), baseCss);
  })
);

test(
  "a Studio template tsconfig without paths still finds the class rule",
  fixture(async ({ read, saveEdits, write }) => {
    write(
      "tsconfig.json",
      JSON.stringify({
        compilerOptions: { jsx: "preserve", module: "esnext", strict: false },
        include: ["next-env.d.ts", "**/*.ts", "**/*.tsx"],
      })
    );
    const result = await saveEdits(
      ["card", "flex"],
      [{ changes: [change("cursor", "pointer")] }]
    );
    assert.deepEqual(
      result.diffs.map((d) => d.file),
      [css]
    );
    assert.ok(read(css).includes("cursor: pointer"));
  })
);

test(
  "several Style panel changes save as one write and undo as one step",
  fixture(async ({ read, saveEdits, undoResult }) => {
    const edits = [
      change("transform", "translate(4px, 8px) rotate(12deg) scale(1.1)"),
      change("transform-origin", "top left"),
      change("transition", "transform 200ms ease-out, opacity 150ms linear"),
      change("filter", "blur(2px) saturate(1.4)"),
      change("backdrop-filter", "blur(8px)"),
      change("mix-blend-mode", "multiply"),
      change("cursor", "pointer"),
      change("overflow", "hidden"),
      change(
        "background-image",
        "linear-gradient(90deg, rgb(255 0 0) 0%, rgb(0 0 255) 100%)"
      ),
      change("grid-template-columns", "repeat(3, minmax(0, 1fr))"),
      change("opacity", "0.8"),
    ];
    const result = await saveEdits(["card", "flex"], [{ changes: edits }]);
    assert.equal(result.diffs.length, 1);
    assert.ok(result.checkpointId);
    const written = read(css);
    for (const { property, to } of edits) {
      assert.ok(written.includes(`${property}: ${to}`), property);
    }
    await undoResult(result);
    assert.equal(read(css), baseCss);
  })
);

test(
  "Default and Hover edits in one save land in their own rules",
  fixture(async ({ read, saveEdits, undoResult }) => {
    const result = await saveEdits(
      ["card", "flex"],
      [
        { changes: [change("transition", "transform 150ms ease")] },
        {
          changes: [change("transform", "translateY(-2px)")],
          state: "hover",
        },
      ]
    );
    const written = read(css);
    assert.ok(written.includes("transition: transform 150ms ease"));
    assert.ok(written.includes(".card:hover"));
    assert.ok(written.includes("transform: translateY(-2px)"));
    await undoResult(result);
    assert.equal(read(css), baseCss);
  })
);

test(
  "Only this one chains several one-off utilities on the element",
  fixture(async ({ read, saveEdits, undoResult }) => {
    const result = await saveEdits(
      ["card", "flex"],
      [
        {
          changes: [
            change("rotate", "12deg"),
            change("box-shadow", "0 1px 2px rgb(0 0 0 / 0.1)"),
            change("grid-column", "span 2 / span 2"),
          ],
          studioMode: "only-this-one",
        },
      ]
    );
    assert.deepEqual(
      result.diffs.map((d) => d.file),
      [page]
    );
    assert.equal(
      read(page),
      markup(
        "card flex [rotate:12deg] [box-shadow:0_1px_2px_rgb(0_0_0_/_0.1)] [grid-column:span_2_/_span_2]"
      )
    );
    assert.equal(read(css), baseCss);
    await undoResult(result);
    assert.equal(read(page), markup("card flex"));
  })
);

test(
  "a second edit of the same one-off property replaces the first",
  fixture(async ({ read, saveEdits }) => {
    await saveEdits(
      ["card", "flex"],
      [
        {
          changes: [change("opacity", "0.5"), change("opacity", "0.7")],
          studioMode: "only-this-one",
        },
      ]
    );
    assert.equal(read(page), markup("card flex [opacity:0.7]"));
  })
);

test(
  "an element without a class gets Tailwind one-offs at a breakpoint",
  fixture(async ({ read, saveEdits, write }) => {
    write(page, markup("flex"));
    await saveEdits(
      ["flex"],
      [
        {
          breakpoint: { direction: "max", id: "tablet", width: 991 },
          changes: [
            change("transform", "scale(0.95)"),
            change("transition-duration", "300ms"),
          ],
        },
      ],
      "max"
    );
    assert.equal(
      read(page),
      markup(
        "flex max-[992px]:[transform:scale(0.95)] max-[992px]:[transition-duration:300ms]"
      )
    );
  })
);

test(
  "a simple image address saves as a one-off without quotes",
  fixture(async ({ read, saveEdits }) => {
    await saveEdits(
      ["card", "flex"],
      [
        {
          changes: [
            change("background-image", 'url("/images/hero-1.jpg")'),
            change("background-size", "cover"),
            change("background-position", "50% 30%"),
          ],
          studioMode: "only-this-one",
        },
      ]
    );
    assert.equal(
      read(page),
      markup(
        "card flex [background-image:url(/images/hero-1.jpg)] [background-size:cover] [background-position:50%_30%]"
      )
    );
  })
);

test(
  "utility-class bindings, dynamic markup and quoted values are refused with a reason",
  fixture(async ({ read, saveEdits, write }) => {
    await assert.rejects(
      saveEdits(
        ["card", "flex"],
        [
          {
            changes: [
              change("opacity", "0.5"),
              {
                ...change("box-shadow", "0 4px 6px rgb(0 0 0 / 0.1)"),
                token: {
                  exact: true,
                  kind: "utility-class",
                  name: "shadow-md",
                  via: "reference",
                },
              },
            ],
          },
        ]
      ),
      tokenReason
    );
    assert.equal(read(css), baseCss);
    await assert.rejects(
      saveEdits(
        ["card", "flex"],
        [
          {
            changes: [change("background-image", 'url("/my hero.jpg")')],
            studioMode: "only-this-one",
          },
        ]
      ),
      staticReason
    );
    assert.equal(read(page), markup("card flex"));
    write(
      page,
      "export default function Page({ c }) { return <main className={c} />; }\n"
    );
    await assert.rejects(
      saveEdits(
        ["card", "flex"],
        [{ changes: [change("opacity", "0.5")], studioMode: "only-this-one" }]
      ),
      dynamicReason
    );
  })
);

test(
  "Only this one finds the right element among same-tag siblings on a line",
  fixture(async ({ read, saveEdits, write }) => {
    const nested = (outer) =>
      `export default function Page() { return <div className="${outer}"><div className="card-title">Lumen</div></div>; }\n`;
    write(page, nested("card"));
    await saveEdits(
      ["card"],
      [
        {
          changes: [change("grid-column", "span 2 / span 2")],
          studioMode: "only-this-one",
        },
        {
          changes: [change("rotate", "2deg")],
          state: "hover",
          studioMode: "only-this-one",
        },
      ],
      "min",
      "div"
    );
    assert.equal(
      read(page),
      nested("card [grid-column:span_2_/_span_2] hover:[rotate:2deg]")
    );
  })
);

test(
  "one save covers edits on two selected elements",
  fixture(async ({ read, root, profile, write }) => {
    write(
      page,
      'export default function Page() { return <main className="card flex"><h1 className="title">Hi</h1></main>; }\n'
    );
    const card = { classes: ["card", "flex"], tagName: "main" };
    const title = { classes: ["title"], tagName: "h1" };
    const previews = new Map([
      ["a", capture(root, page, 1, { element: card })],
      ["b", capture(root, page, 1, { element: title })],
    ]);
    const result = await save(
      root,
      profile,
      previews,
      {
        prompt: "",
        visualChanges: [
          {
            changes: [change("cursor", "pointer")],
            element: card,
            source: { studioPreview: "a" },
          },
          {
            changes: [change("rotate", "-2deg")],
            element: title,
            source: { studioPreview: "b" },
            studioMode: "only-this-one",
          },
        ],
      },
      noRootChange,
      new AbortController().signal,
      randomUUID()
    );
    assert.deepEqual(result.diffs.map((d) => d.file).sort(), [css, page]);
    assert.ok(read(css).includes("cursor: pointer"));
    assert.ok(read(page).includes('className="title [rotate:-2deg]"'));
  })
);

test(
  "a one-off and then a class edit on one element save together",
  fixture(async ({ read, saveEdits, write }) => {
    const nested = (outer) =>
      `export default function Page() { return <div className="${outer}"><div className="card-title">Arka</div></div>; }\n`;
    write(page, nested("card"));
    await saveEdits(
      ["card"],
      [
        {
          changes: [change("cursor", "help")],
          studioMode: "only-this-one",
        },
        { changes: [change("overflow", "hidden")] },
      ],
      "min",
      "div"
    );
    assert.equal(read(page), nested("card [cursor:help]"));
    assert.ok(read(css).includes("overflow: hidden"));
  })
);

test(
  "a large generated script does not hide a project's named rem breakpoint or matched colour",
  fixture(async ({ read, saveEdits, undoResult, write }) => {
    write("generated.js", " ".repeat(300_000));
    write(
      css,
      '@import "tailwindcss";\n@theme { --breakpoint-wide: 64rem; --breakpoint-lg: initial; }'
    );
    const result = await saveEdits(
      ["card", "flex"],
      [
        {
          breakpoint: { direction: "min", id: "desktop", width: 1024 },
          changes: [
            {
              ...change("color", "#db3514"),
              token: {
                exact: true,
                kind: "css-var",
                name: "--brand",
                via: "value",
              },
            },
          ],
          studioMode: "only-this-one",
        },
      ]
    );
    assert.equal(read(page), markup("card flex wide:[color:var(--brand)]"));
    assert.equal(result.styleWarning, undefined);
    await undoResult(result);
    assert.equal(read(page), markup("card flex"));
  })
);

test(
  "one-off edits preserve typed inline variables and unrelated conditional attributes",
  fixture(async ({ read, saveEdits, write }) => {
    const opening =
      '<main style={{"--delay": "20ms"} as CSSProperties} {...(external ? {rel: "noreferrer"} : {})} className="card" />';
    const before = `export default function Page(){return ${opening};}\n`;
    write(page, before);
    await saveEdits(
      ["card"],
      [{ changes: [change("opacity", "0.5")], studioMode: "only-this-one" }]
    );
    assert.equal(read(page).replace(alteredClass, 'className="card"'), before);
    for (const dynamic of [
      "style={{opacity: .3}}",
      "{...props}",
      '{...(flag ? {className:"other"} : {})}',
    ]) {
      write(
        page,
        "export default function Page(){return <main " +
          dynamic +
          ' className="card"/>;}'
      );
      // biome-ignore lint/performance/noAwaitInLoops: Each assertion follows a different write to the same file.
      await assert.rejects(
        saveEdits(
          ["card"],
          [{ changes: [change("opacity", "0.5")], studioMode: "only-this-one" }]
        ),
        dynamicReason
      );
    }
  })
);

test(
  "repeat selections reuse the parsed import graph until any source changes",
  fixture(({ root, write }) => {
    const snapshot = () =>
      capture(root, page, 1, {
        element: { classes: ["card", "flex"], tagName: "main" },
      }).inventory;
    const first = snapshot();
    assert(first);
    assert.equal(snapshot(), first);
    write(css, baseCss.replace("display: flex", "display: grid"));
    const changed = snapshot();
    assert.notEqual(changed, first);
    assert(changed.files[css].includes("display: grid"));
  })
);

test(
  "image class receipts include the literal saved asset",
  fixture(async ({ write, saveEdits }) => {
    write(
      page,
      'export default () => <img src="/wordmark.svg" className="h-4" />;'
    );
    const id = randomUUID();
    const result = await saveEdits(
      ["h-4"],
      [
        {
          changes: [change("height", "29px")],
          source: { file: page, line: 1, studioPreview: id },
          studioMode: "only-this-one",
        },
      ],
      "min",
      "img"
    );
    assert.deepEqual(result.studioClassUpdates, [
      {
        after: ["h-4", "supports-[height]:[height:29px]"],
        before: ["h-4"],
        id,
        imageSrc: "/wordmark.svg",
      },
    ]);
  })
);

test(
  "CSS Module one-offs preserve the imported class and replace earlier literal utilities",
  fixture(async ({ read, write, saveEdits, undoResult }) => {
    const before =
      'import styles from "./hero.module.css"; export default () => <main className={styles.ask} />;\n';
    write(page, before);
    write("app/hero.module.css", ".ask { color: red }");
    const runtime = "hero-module__test__ask";
    const id = randomUUID();
    const first = await saveEdits(
      [runtime],
      [
        {
          changes: [
            { ...change("color", "blue"), studioUtilityPriority: true },
            change("opacity", "0.5"),
          ],
          source: { file: page, line: 1, studioPreview: id },
          studioMode: "only-this-one",
        },
      ]
    );
    assert.deepEqual(first.studioClassUpdates, [
      {
        after: [runtime, "[color:blue]!", "[opacity:0.5]"],
        before: [runtime],
        id,
      },
    ]);
    assert(
      read(page).includes(
        '[styles.ask, "[color:blue]! [opacity:0.5]"].join(" ")'
      )
    );
    const second = await saveEdits(
      [runtime, "[color:blue]!", "[opacity:0.5]"],
      [{ changes: [change("opacity", "0.8")], studioMode: "only-this-one" }]
    );
    assert(
      read(page).includes(
        '[styles.ask, "[color:blue]! [opacity:0.8]"].join(" ")'
      )
    );
    await undoResult(second);
    await undoResult(first);
    assert.equal(read(page), before);
  })
);

test(
  "a one-off preserves standard-looking layout utilities with no compiled sheet",
  fixture(async ({ saveEdits, read, write }) => {
    const classes = [
      "flex",
      "flex-col",
      "items-center",
      "gap-10",
      "md:gap-8",
      "w-[62.92px]",
      "h-4",
      "md:h-6",
      "min-w-2",
    ];
    write(page, markup(classes.join(" ")));
    await saveEdits(classes, [
      {
        changes: [
          change("flex-direction", "row-reverse"),
          change("align-items", "flex-end"),
          change("gap", "13px"),
          change("width", "43px"),
          change("height", "29px"),
        ],
        studioMode: "only-this-one",
      },
    ]);
    assert.equal(
      read(page).replaceAll(/ +/g, " "),
      markup(
        "flex flex-col items-center gap-10 md:gap-8 w-[62.92px] h-4 md:h-6 min-w-2 supports-[flex-direction]:[flex-direction:row-reverse] supports-[align-items]:[align-items:flex-end] supports-[gap]:[gap:13px] supports-[width]:[width:43px] supports-[height]:[height:29px]"
      )
    );
  })
);

test(
  "an unmapped heading is recovered only with a unique authored parent and child",
  fixture(({ root, write }) => {
    const view = {
      classes: ["heading-style-h1"],
      selector: "main > div.scroll-hero_copy > h1.heading-style-h1",
      tagName: "h1",
    };
    const heroSource =
      'export const Hero=()=> <div className="scroll-hero_copy"><h1 className="heading-style-h1">Title</h1></div>';
    write(page, heroSource);
    assert.deepEqual(locateStudioElement(root, [page], view), {
      file: page,
      line: 1,
    });
    write(
      page,
      heroSource.replace(
        "Title</h1>",
        'Title</h1><h1 className="heading-style-h1">Other'
      )
    );
    assert.equal(locateStudioElement(root, [page], view), null);
  })
);

test(
  "a static CSS Module pair is recoverable but a conditional child needs a source frame",
  fixture(({ root, write }) => {
    const view = {
      classes: ["btn", "btn--solid"],
      selector: "header > div.site-header-module__hM9mMW__right > button.btn",
      tagName: "button",
    };
    const source =
      'import styles from "./site-header.module.css";\nexport function Header({href}) { return <div className={styles.right}><button className="btn btn--solid" /></div>; }';
    write(page, source);
    assert.deepEqual(locateStudioElement(root, [page], view), {
      file: page,
      line: 2,
    });
    write(
      page,
      source.replace(
        '<button className="btn btn--solid" />',
        '{href ? <a className="btn btn--solid" /> : <button className="btn btn--solid" />}'
      )
    );
    assert.equal(locateStudioElement(root, [page], view), null);
  })
);

test(
  "an unmapped heading cannot borrow another route's authored parent",
  fixture(({ root, write }) => {
    const view = {
      tagName: "h1",
      classes: ["title"],
      selector: "div.banner > h1.title",
      textPreview: "Here",
    };
    write(
      page,
      'export const Here=({classes}) => <div className={classes}><h1 className="title">Here</h1></div>'
    );
    write(
      "app/other.tsx",
      'export const Other=() => <div className="banner"><h1 className="title">Elsewhere</h1></div>'
    );
    for (const textPreview of ["Here", "Elsewhere"]) {
      assert.equal(
        locateStudioElement(root, [page], { ...view, textPreview }),
        null
      );
    }
  })
);

test(
  "the parent and child can meet across a static layout slot",
  fixture(({ root, write }) => {
    write(
      "app/layout.tsx",
      'export default function Layout({children}) { return <div className="banner">{children}</div>; }'
    );
    write(page, 'export default () => <h1 className="title">Here</h1>');
    const entries = ["app/layout.tsx", page];
    const view = {
      selector: "div.banner > h1.title",
      classes: ["title"],
      tagName: "h1",
    };
    assert.deepEqual(locateStudioElement(root, entries, view), {
      file: page,
      line: 1,
    });
    write("app/layout.tsx", 'export default () => <div className="banner" />');
    assert.equal(locateStudioElement(root, entries, view), null);
  })
);

test("a width edit preserves a multi-property utility, even without compiled evidence", () => {
  const target = {
    tagName: "main",
    line: 1,
    classes: ["w-17"],
    property: "width",
    to: "42px",
  };
  const declaration = (property, value) => ({
    property,
    value,
    bare: true,
    scoped: false,
    important: false,
  });
  for (const rules of [
    undefined,
    new Map([
      [
        "w-17",
        [declaration("width", "68px"), declaration("aspect-ratio", "2")],
      ],
    ]),
  ]) {
    const result = planUtility(markup("w-17"), target, rules);
    assert.ok(result.after.includes('className="w-17 '));
    assert.ok(result.after.includes("[width:42px]"));
  }
  const unknownScope = new Map([
    ["w-17", [{ property: "width" }, { property: "aspect-ratio" }]],
  ]);
  assert.throws(
    () => planUtility(markup("w-17"), target, unknownScope),
    /cannot safely replace w-17/
  );
});

test(
  "fallback refuses a route's dynamic heading beside an imported static lookalike",
  fixture(({ root, write }) => {
    const shared = "app/shared.tsx";
    write(
      page,
      'import Shared from "./shared"; export default ({classes}) => <><div className="banner"><h1 className={classes}>Here</h1></div><Shared /></>'
    );
    write(
      shared,
      'export default () => <div className="banner"><h1 className="title">Here</h1></div>'
    );
    assert.equal(
      locateStudioElement(root, [page, shared], {
        selector: "div.banner > h1.title",
        classes: ["title"],
        tagName: "h1",
        textPreview: "Here",
      }),
      null
    );
  })
);

const banner = '<div className="banner"><h1 className="title">Here</h1></div>';
const headingSelection = {
  selector: "div.banner > h1.title",
  classes: ["title"],
  tagName: "h1",
  textPreview: "Here",
};
for (const [label, source] of [
  [
    "component-wrapped dynamic heading beside an imported lookalike",
    'import Shared from "./shared"; const Heading = ({c}) => <h1 className={c}>Here</h1>; export default ({c}) => <><div className="banner"><Heading c={c}/></div><Shared /></>',
  ],
  [
    "dead logical branch",
    'export default () => <div className="banner">{false && <h1 className="title">Here</h1>}</div>',
  ],
  [
    "opaque import",
    `import Unknown from "opaque"; export default () => <><Unknown/>${banner}</>`,
  ],
  [
    "unrendered function",
    `const Unused = () => ${banner}; export default () => null`,
  ],
]) {
  test(
    `unmapped recovery refuses ${label}`,
    fixture(({ root, write }) => {
      const shared = "app/shared.tsx";
      write(shared, `export default () => ${banner}`);
      write(page, source);
      const files = source.includes("./shared") ? [page, shared] : [page];
      assert.equal(locateStudioElement(root, files, headingSelection), null);
    })
  );
}
