// Building blocks through the packaged Studio engine: Add panel blocks,
// alt text, code embeds, videos, images, components, variables and the 404
// page. Every write is direct, checkpointed, and undoes to the exact bytes.
// Model: Claude Opus 5.5.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  capture,
  listComponents,
  notFoundPage,
  save,
  touchSources,
  undo,
  videoSource,
} from "../../../apps/desktop/.runtime/studio/planner.mjs";

const noRootChange = () => undefined;
const inlineScript =
  /<Script id="embed-[0-9a-f]{10}" strategy="afterInteractive">\{"window.hello = 1;"\}<\/Script>/;
const selectAgain = /Select it again/;
const inCode = /builds its Card list in code/;
const addedElement = /Added an element/;
const insideInstead = /Add the block inside it instead/;
const videoLink = /Paste a YouTube or Vimeo link/;
const fromCode = /comes from code/;
const onclickRefused = /cannot write the onclick attribute/i;
const alreadyExists = /already exists/;
const capitalLetter = /capital letter/;
const pageValues = /uses values from its page/;
const hasNotFound = /already has a 404 page/;
const mixedContent = /mixed with other content/;
const textChanged = /text changed/;
const css = "app/globals.css";
const page = "app/page.tsx";
const baseCss =
  '@import "tailwindcss";\n@theme { --color-brand: #ff5a1f; --spacing-section: 96px; --radius-card: 14px; }\n@layer components {\n  .card { display: flex; }\n  .title { font-size: 20px; }\n}\n';
const basePage = `export default function Page() {
  return (
    <main className="page">
      <section className="hero">
        <h1 className="title">Hello</h1>
        <img src="/images/hero.jpg" alt="" className="hero-image" />
      </section>
      <div className="card" />
    </main>
  );
}
`;

function fixture(run) {
  return async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "studio-blocks-")));
    const root = join(dir, "next");
    const profile = join(dir, "profile");
    mkdirSync(join(root, "app"), { recursive: true });
    const write = (file, value) => {
      mkdirSync(join(root, file, ".."), { recursive: true });
      writeFileSync(join(root, file), value);
    };
    const read = (file) => readFileSync(join(root, file), "utf8");
    const exists = (file) => existsSync(join(root, file));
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
        'import "./globals.css";\nexport default function Layout({children}) {return <html><body>{children}</body></html>;}\n'
      );
      write(page, basePage);
      git("init");
      git("add", "package.json", "app");
      git("commit", "-m", "Fixture");
      const line = (file, needle) =>
        read(file)
          .split("\n")
          .findIndex((l) => l.includes(needle)) + 1;
      // One selection: the receipt Studio takes when an element is picked.
      const select = (file, tagName, classes, needle) => {
        const id = randomUUID();
        const at = line(file, needle);
        const element = { classes, tagName };
        return {
          preview: capture(root, file, at, { element }),
          target: { element, source: { file, line: at, studioPreview: id } },
        };
      };
      const saveOps = (ops, selections, visualChanges) =>
        save(
          root,
          profile,
          new Map(
            (selections ?? []).map((s) => [
              s.target.source.studioPreview,
              s.preview,
            ])
          ),
          { prompt: "", studioSource: ops, visualChanges },
          noRootChange,
          new AbortController().signal,
          randomUUID(),
          undefined,
          "max"
        );
      const undoResult = (result) =>
        undo(
          root,
          profile,
          result.diffs,
          noRootChange,
          new AbortController().signal
        );
      await run({
        exists,
        line,
        read,
        root,
        saveOps,
        select,
        undoResult,
        write,
      });
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  };
}

test(
  "a save leaves the file's time alone; a nudge touches it without changing a byte",
  fixture(async ({ read, root, saveOps, select }) => {
    const hero = select(page, "section", ["hero"], '<section className="hero"');
    await saveOps(
      [
        {
          block: { html: "<hr />", kind: "html" },
          op: "insert",
          position: "after",
          target: hero.target,
        },
      ],
      [hero]
    );
    const saved = read(page);
    const old = new Date("2020-01-01T00:00:00Z");
    utimesSync(join(root, page), old, old);
    // No second rebuild after a save: that would re-run an embed's script.
    await new Promise((resolve) => setTimeout(resolve, 1600));
    assert.equal(statSync(join(root, page)).mtime.getTime(), old.getTime());
    assert.equal(touchSources(root, [page, "../outside.tsx"]), 1);
    assert.ok(statSync(join(root, page)).mtime > old);
    assert.equal(read(page), saved);
  })
);

test(
  "a layout block from the Add panel lands after the selection as editable one-offs",
  fixture(async ({ read, saveOps, select, undoResult }) => {
    const hero = select(page, "section", ["hero"], '<section className="hero"');
    const result = await saveOps(
      [
        {
          block: {
            html: '<section style="padding: 64px 24px;"></section>',
            kind: "html",
          },
          op: "insert",
          position: "after",
          target: hero.target,
        },
      ],
      [hero]
    );
    assert.equal(result.diffs.length, 1);
    assert.ok(result.checkpointId);
    const after = read(page);
    assert.ok(
      after.includes(
        `      </section>\n      <section className="[padding-top:64px] [padding-right:24px] [padding-bottom:64px] [padding-left:24px]" />\n      <div className="card" />`
      ),
      after
    );
    assert.match(result.summary, addedElement);
    await undoResult(result);
    assert.equal(read(page), basePage);
  })
);

test(
  "inside a self-closing element opens it; before keeps the anchor's indent",
  fixture(async ({ read, saveOps, select }) => {
    const card = select(page, "div", ["card"], '<div className="card"');
    await saveOps(
      [
        {
          block: { html: "<p>Write something here.</p>", kind: "html" },
          op: "insert",
          position: "inside",
          target: card.target,
        },
      ],
      [card]
    );
    assert.ok(
      read(page).includes(
        '      <div className="card">\n        <p>Write something here.</p>\n      </div>'
      ),
      read(page)
    );
    const title = select(page, "h1", ["title"], '<h1 className="title"');
    await saveOps(
      [
        {
          block: { html: "<h2>Heading</h2>", kind: "html" },
          op: "insert",
          position: "before",
          target: title.target,
        },
      ],
      [title]
    );
    assert.ok(
      read(page).includes(
        '        <h2>Heading</h2>\n        <h1 className="title">Hello</h1>'
      )
    );
  })
);

test(
  "a sibling of a page's top element is refused with the alternative",
  fixture(async ({ read, saveOps, select }) => {
    const main = select(page, "main", ["page"], '<main className="page"');
    await assert.rejects(
      saveOps(
        [
          {
            block: { kind: "form" },
            op: "insert",
            position: "after",
            target: main.target,
          },
        ],
        [main]
      ),
      insideInstead
    );
    assert.equal(read(page), basePage);
  })
);

test(
  "the form block writes real, labelled markup with success and error messages",
  fixture(async ({ read, saveOps, select, undoResult }) => {
    const hero = select(page, "section", ["hero"], '<section className="hero"');
    const result = await saveOps(
      [
        {
          block: { kind: "form" },
          op: "insert",
          position: "inside",
          target: hero.target,
        },
      ],
      [hero]
    );
    const after = read(page);
    for (const piece of [
      '<form name="contact" aria-label="Contact form"',
      '<label htmlFor="contact-email">Email</label>',
      '<input id="contact-email" name="email" type="email" autoComplete="email" required',
      '<textarea id="contact-message" name="message" rows={4}',
      '<button type="submit"',
      'role="status" data-form-success=""',
      'role="alert" data-form-error=""',
      'className="[display:none]">Thank you!',
    ]) {
      assert.ok(after.includes(piece), piece);
    }
    await undoResult(result);
    assert.equal(read(page), basePage);
  })
);

test(
  "a code embed is written as given, and its code can be changed later",
  fixture(async ({ read, saveOps, select }) => {
    const card = select(page, "div", ["card"], '<div className="card"');
    const code = '<div id="w">"hi"</div>';
    await saveOps(
      [
        {
          block: { code, kind: "embed" },
          op: "insert",
          position: "after",
          target: card.target,
        },
      ],
      [card]
    );
    assert.ok(
      read(page).includes(
        `<div data-weblab-embed="" dangerouslySetInnerHTML={{ __html: ${JSON.stringify(code)} }} />`
      )
    );
    const embed = select(page, "div", [], "data-weblab-embed");
    await saveOps(
      [{ code: "<p>Changed</p>", op: "embed", target: embed.target }],
      [embed]
    );
    assert.ok(read(page).includes('__html: "<p>Changed</p>"'));
  })
);

test(
  "an embed's scripts run: each becomes a Next.js Script",
  fixture(async ({ read, saveOps, select, undoResult }) => {
    const card = select(page, "div", ["card"], '<div className="card"');
    const code =
      '<div class="calendly-inline-widget" data-url="https://calendly.com/x"></div>\n<script src="https://assets.calendly.com/assets/external/widget.js" async></script>\n<script>window.hello = 1;</script>';
    const result = await saveOps(
      [
        {
          block: { code, kind: "embed" },
          op: "insert",
          position: "after",
          target: card.target,
        },
      ],
      [card]
    );
    const after = read(page);
    assert.ok(after.startsWith('import Script from "next/script";\n\n'), after);
    assert.ok(after.includes('<div data-weblab-embed="">'));
    assert.ok(
      after.includes(
        'dangerouslySetInnerHTML={{ __html: "<div class=\\"calendly-inline-widget\\"'
      )
    );
    assert.ok(
      after.includes(
        '<Script src="https://assets.calendly.com/assets/external/widget.js" strategy="afterInteractive" />'
      )
    );
    assert.match(after, inlineScript);
    await undoResult(result);
    assert.equal(read(page), basePage);
  })
);

test(
  "YouTube and Vimeo links become privacy-friendly responsive players",
  fixture(async ({ read, saveOps, select }) => {
    assert.equal(
      videoSource("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10").src,
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"
    );
    assert.equal(
      videoSource("https://youtu.be/dQw4w9WgXcQ").src,
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"
    );
    assert.equal(
      videoSource("https://vimeo.com/76979871").src,
      "https://player.vimeo.com/video/76979871"
    );
    assert.equal(videoSource("https://example.com/watch?v=dQw4w9WgXcQ"), null);
    assert.equal(videoSource("javascript:alert(1)"), null);
    const card = select(page, "div", ["card"], '<div className="card"');
    await saveOps(
      [
        {
          block: { kind: "video", url: "https://vimeo.com/76979871" },
          op: "insert",
          position: "after",
          target: card.target,
        },
      ],
      [card]
    );
    const after = read(page);
    assert.ok(after.includes('data-weblab-video="vimeo"'));
    assert.ok(after.includes('src="https://player.vimeo.com/video/76979871"'));
    assert.ok(after.includes("[aspect-ratio:16_/_9]"));
    assert.ok(after.includes("allowFullScreen"));
    const fresh = select(page, "div", ["card"], '<div className="card"');
    await assert.rejects(
      saveOps(
        [
          {
            block: { kind: "video", url: "https://example.com/clip" },
            op: "insert",
            position: "after",
            target: fresh.target,
          },
        ],
        [fresh]
      ),
      videoLink
    );
  })
);

test(
  "alt text and an image from Assets save directly; dynamic addresses are refused",
  fixture(async ({ read, saveOps, select, undoResult, write }) => {
    const image = select(page, "img", ["hero-image"], "<img");
    const result = await saveOps(
      [
        {
          name: "alt",
          op: "attr",
          target: image.target,
          value: 'Team at the "studio"',
        },
        {
          name: "src",
          op: "attr",
          target: image.target,
          value: "/images/team.webp",
        },
        { name: "srcset", op: "attr", target: image.target, value: null },
      ],
      [image]
    );
    assert.ok(
      read(page).includes(
        `<img src="/images/team.webp" alt={"Team at the \\"studio\\""} className="hero-image" />`
      ),
      read(page)
    );
    await undoResult(result);
    assert.equal(read(page), basePage);
    const card = select(page, "div", ["card"], '<div className="card"');
    await saveOps(
      [
        {
          block: { alt: "Office", kind: "image", src: "/images/office.webp" },
          op: "insert",
          position: "inside",
          target: card.target,
        },
      ],
      [card]
    );
    assert.ok(
      read(page).includes(
        '<img src="/images/office.webp" alt="Office" className="[max-width:100%] [height:auto]" />'
      )
    );
    write(
      page,
      'import hero from "./hero.jpg";\nexport default function Page() {\n  return <img src={hero.src} alt="" />;\n}\n'
    );
    const dynamic = select(page, "img", [], "<img");
    await assert.rejects(
      saveOps(
        [{ name: "src", op: "attr", target: dynamic.target, value: "/x.png" }],
        [dynamic]
      ),
      fromCode
    );
    await assert.rejects(
      saveOps(
        [{ name: "onClick", op: "attr", target: dynamic.target, value: "x" }],
        [dynamic]
      ),
      onclickRefused
    );
  })
);

test(
  "create a component from a selection, place an instance, and undo both",
  fixture(async ({ exists, read, root, saveOps, select, undoResult }) => {
    const hero = select(page, "section", ["hero"], '<section className="hero"');
    const created = await saveOps(
      [{ name: "Hero", op: "create-component", target: hero.target }],
      [hero]
    );
    assert.deepEqual(created.diffs.map((d) => [d.file, d.isNew]).sort(), [
      ["app/page.tsx", false],
      ["components/Hero.tsx", true],
    ]);
    assert.equal(
      read("components/Hero.tsx"),
      `export function Hero() {
  return (
    <section className="hero" data-weblab-component="Hero">
      <h1 className="title">Hello</h1>
      <img src="/images/hero.jpg" alt="" className="hero-image" />
    </section>
  );
}
`
    );
    assert.ok(
      read(page).startsWith('import { Hero } from "../components/Hero";\n\n')
    );
    assert.ok(read(page).includes("      <Hero />\n      <div"));
    assert.deepEqual(listComponents(root), [
      {
        file: "components/Hero.tsx",
        instances: 1,
        name: "Hero",
        props: [],
        required: false,
      },
    ]);
    // Place a second instance from the Components panel.
    const card = select(page, "div", ["card"], '<div className="card"');
    const placed = await saveOps(
      [
        {
          block: {
            file: "components/Hero.tsx",
            kind: "component",
            name: "Hero",
          },
          op: "insert",
          position: "after",
          target: card.target,
        },
      ],
      [card]
    );
    assert.equal(read(page).match(/<Hero \/>/g).length, 2);
    assert.equal(read(page).match(/import \{ Hero \}/g).length, 1);
    await undoResult(placed);
    await undoResult(created);
    assert.equal(read(page), basePage);
    assert.equal(exists("components/Hero.tsx"), false);
  })
);

test(
  "a component name that is taken or a part with page values is refused",
  fixture(async ({ read, saveOps, select, write }) => {
    write(
      "components/Hero.tsx",
      "export function Hero() { return <div />; }\n"
    );
    const hero = select(page, "section", ["hero"], '<section className="hero"');
    await assert.rejects(
      saveOps(
        [{ name: "Hero", op: "create-component", target: hero.target }],
        [hero]
      ),
      alreadyExists
    );
    await assert.rejects(
      saveOps(
        [{ name: "hero", op: "create-component", target: hero.target }],
        [hero]
      ),
      capitalLetter
    );
    write(
      page,
      'export default function Page({ t }) {\n  return (\n    <main>\n      <section className="hero"><h1>{t}</h1></section>\n    </main>\n  );\n}\n'
    );
    const dynamic = select(page, "section", ["hero"], "<section");
    await assert.rejects(
      saveOps(
        [{ name: "Banner", op: "create-component", target: dynamic.target }],
        [dynamic]
      ),
      pageValues
    );
    assert.ok(read(page).includes("{t}"));
  })
);

test(
  "make a text a property, set it on one instance, reset it, then detach",
  fixture(async ({ read, saveOps, select, write }) => {
    write(
      "components/Card.tsx",
      'export function Card() {\n  return (\n    <div className="card" data-weblab-component="Card">\n      <h3 className="title">Lumen</h3>\n      <img src="/images/lumen.jpg" alt="" />\n    </div>\n  );\n}\n'
    );
    write(
      page,
      'import { Card } from "../components/Card";\n\nexport default function Page() {\n  return (\n    <main>\n      <Card />\n      <Card />\n    </main>\n  );\n}\n'
    );
    const title = select("components/Card.tsx", "h3", ["title"], "<h3");
    await saveOps(
      [{ name: "title", op: "make-property", target: title.target }],
      [title]
    );
    assert.ok(
      read("components/Card.tsx").startsWith(
        'export function Card({ title = "Lumen" }: { title?: string }) {'
      ),
      read("components/Card.tsx")
    );
    assert.ok(
      read("components/Card.tsx").includes('<h3 className="title">{title}</h3>')
    );
    const image = select("components/Card.tsx", "img", [], "<img");
    await saveOps(
      [{ name: "image", op: "make-property", target: image.target }],
      [image]
    );
    assert.ok(
      read("components/Card.tsx").startsWith(
        'export function Card({ title = "Lumen", image = "/images/lumen.jpg" }: { title?: string; image?: string }) {'
      ),
      read("components/Card.tsx")
    );
    const instance = {
      callSite: { file: page, line: 7 },
      definition: "components/Card.tsx",
      name: "Card",
    };
    await saveOps([{ instance, op: "prop", prop: "title", value: "Arka" }]);
    assert.ok(
      read(page).includes('      <Card />\n      <Card title="Arka" />')
    );
    await saveOps([{ instance, op: "prop", prop: "title", value: null }]);
    assert.ok(read(page).includes("      <Card />\n      <Card />"));
    await saveOps([{ instance, op: "prop", prop: "title", value: "Saltö" }]);
    await saveOps([{ instance, op: "detach" }]);
    const detached = read(page);
    assert.ok(detached.includes('<h3 className="title">Saltö</h3>'), detached);
    assert.ok(detached.includes('<div className="card">'), detached);
    assert.ok(detached.includes('<img src="/images/lumen.jpg" alt="" />'));
    // The first instance still uses the component, so its import stays.
    assert.ok(detached.includes('import { Card } from "../components/Card";'));
    assert.equal(detached.match(/<Card \/>/g).length, 1);
  })
);

test(
  "the 404 page is created once, opens editable, and undo removes it",
  fixture(async ({ exists, read, root, saveOps, undoResult }) => {
    assert.equal(notFoundPage(root), null);
    const result = await saveOps([{ op: "page", page: "not-found" }]);
    assert.equal(notFoundPage(root), "app/not-found.tsx");
    const source = read("app/not-found.tsx");
    assert.ok(source.startsWith("export default function NotFound() {"));
    assert.ok(source.includes("<h1 className="));
    assert.ok(source.includes('<a href="/"'));
    await assert.rejects(
      saveOps([{ op: "page", page: "not-found" }]),
      hasNotFound
    );
    await undoResult(result);
    assert.equal(exists("app/not-found.tsx"), false);
  })
);

test(
  "variables: a picked variable writes var(), a detached one its value",
  fixture(async ({ line, read, saveOps, select, undoResult }) => {
    const card = select(page, "div", ["card"], '<div className="card"');
    const bound = (property, to, name) => ({
      from: "",
      property,
      to,
      token: { exact: true, kind: "css-var", name, via: "reference" },
    });
    const result = await saveOps(
      [],
      [card],
      [
        {
          changes: [
            bound(
              "background-color",
              "var(--color-brand, #ff5a1f)",
              "--color-brand"
            ),
            bound(
              "padding-top",
              "var(--spacing-section, 96px)",
              "--spacing-section"
            ),
            bound("border-radius", "var(--radius-card, 14px)", "--radius-card"),
            // Equal to a variable by value only: written as the value.
            {
              from: "",
              property: "gap",
              to: "14px",
              token: {
                exact: true,
                kind: "css-var",
                name: "--radius-card",
                via: "value",
              },
            },
          ],
          element: card.target.element,
          source: card.target.source,
        },
      ]
    );
    const after = read(css);
    for (const decl of [
      "background-color: var(--color-brand)",
      "padding-top: var(--spacing-section)",
      "border-radius: var(--radius-card)",
      "gap: 14px",
    ]) {
      assert.ok(after.includes(decl), decl);
    }
    await undoResult(result);
    assert.equal(read(css), baseCss);
    // Detach: the same field written back as a plain value.
    const again = select(page, "div", ["card"], '<div className="card"');
    await saveOps(
      [],
      [again],
      [
        {
          changes: [
            {
              from: "var(--radius-card)",
              hardcode: true,
              property: "border-radius",
              to: "14px",
            },
          ],
          element: again.target.element,
          source: again.target.source,
        },
      ]
    );
    assert.ok(read(css).includes("border-radius: 14px"));
    assert.ok(line(page, "card") > 0);
  })
);

test(
  "a style edit and an added block on the same file save as one Undo",
  fixture(async ({ read, saveOps, select, undoResult }) => {
    const title = select(page, "h1", ["title"], '<h1 className="title"');
    const result = await saveOps(
      [
        {
          block: { html: "<p>Below the title</p>", kind: "html" },
          op: "insert",
          position: "after",
          target: title.target,
        },
      ],
      [title],
      [
        {
          changes: [{ from: "", property: "letter-spacing", to: "-0.02em" }],
          element: title.target.element,
          source: title.target.source,
          studioMode: "only-this-one",
        },
      ]
    );
    assert.ok(
      read(page).includes(
        '<h1 className="title [letter-spacing:-0.02em]">Hello</h1>\n        <p>Below the title</p>'
      ),
      read(page)
    );
    assert.equal(result.diffs.length, 1);
    await undoResult(result);
    assert.equal(read(page), basePage);
  })
);

test(
  "a text edit on a plain element saves directly; mixed content is refused",
  fixture(async ({ read, saveOps, select, undoResult }) => {
    const title = select(page, "h1", ["title"], '<h1 className="title"');
    const result = await saveOps(
      [
        {
          from: "Hello",
          op: "text",
          target: title.target,
          to: "Hello {world}",
        },
      ],
      [title]
    );
    assert.deepEqual(result.studioTextUpdates, [
      {
        after: "Hello {world}",
        before: "Hello",
        classes: ["title"],
        source: { file: page, line: title.target.source.line },
        tagName: "h1",
      },
    ]);
    assert.equal(
      read(page),
      basePage.replace(">Hello<", '>{"Hello {world}"}<')
    );
    await undoResult(result);
    assert.equal(read(page), basePage);
    const hero = select(page, "section", ["hero"], '<section className="hero"');
    await assert.rejects(
      saveOps(
        [{ from: "Hello", op: "text", target: hero.target, to: "x" }],
        [hero]
      ),
      mixedContent
    );
    const stale = select(page, "h1", ["title"], '<h1 className="title"');
    await assert.rejects(
      saveOps(
        [{ from: "Goodbye", op: "text", target: stale.target, to: "x" }],
        [stale]
      ),
      textChanged
    );
  })
);

test(
  "two literal edits return both receipts and Undo restores the original bytes",
  fixture(async ({ read, write, saveOps, select, undoResult }) => {
    const original = basePage.replace(
      '<div className="card" />',
      '<p className="card">Body</p>'
    );
    write(page, original);
    const title = select(page, "h1", ["title"], '<h1 className="title"');
    const body = select(page, "p", ["card"], '<p className="card"');
    const edits = [
      { op: "text", from: "Hello", to: "Heading", target: title.target },
      { op: "text", from: "Body", to: "Paragraph", target: body.target },
    ];
    const result = await saveOps(edits, [title, body]);
    assert.deepEqual(
      result.studioTextUpdates,
      edits.map(({ from, to, target }) => ({
        before: from,
        after: to,
        ...target.element,
        source: { file: page, line: target.source.line },
      }))
    );
    assert.equal(
      read(page),
      original.replace(">Hello<", ">Heading<").replace(">Body<", ">Paragraph<")
    );
    await undoResult(result);
    assert.equal(read(page), original);
  })
);

test(
  "a server component's compiled location saves to the file its receipt verified",
  fixture(async ({ read, saveOps, select, undoResult }) => {
    const title = select(page, "h1", ["title"], '<h1 className="title"');
    const compiled = {
      ...title.target,
      source: {
        ...title.target.source,
        file: "/(rsc)/./app/page.tsx",
        line: 86,
      },
    };
    const result = await saveOps(
      [
        {
          block: { kind: "form" },
          op: "insert",
          position: "after",
          target: compiled,
        },
      ],
      [title]
    );
    assert.deepEqual(
      result.diffs.map((d) => d.file),
      [page]
    );
    assert.ok(read(page).includes('<form name="contact"'));
    await undoResult(result);
    assert.equal(read(page), basePage);
  })
);

test(
  "an instance picked on the canvas is found by its order on the page",
  fixture(async ({ read, saveOps, write }) => {
    write(
      "components/Card.tsx",
      'export function Card({ title = "Lumen" }: { title?: string }) {\n  return <div className="card" data-weblab-component="Card">{title}</div>;\n}\n'
    );
    write(
      page,
      'import { Card } from "../components/Card";\n\nexport default function Page() {\n  return (\n    <main>\n      <Card />\n      <section>\n        <Card />\n      </section>\n    </main>\n  );\n}\n'
    );
    const second = { name: "Card", ordinal: 1, route: "/" };
    await saveOps([
      { instance: second, op: "prop", prop: "cardTitle", value: "Arka" },
    ]);
    assert.ok(
      read(page).includes('        <Card cardTitle="Arka" />'),
      read(page)
    );
    await saveOps([
      {
        block: { file: "components/Card.tsx", kind: "component", name: "Card" },
        instance: { name: "Card", ordinal: 0, route: "/" },
        op: "insert",
        position: "after",
        target: {
          element: { classes: ["card"], tagName: "div" },
          source: { file: "components/Card.tsx", line: 2 },
        },
      },
    ]);
    assert.equal(read(page).match(/<Card/g).length, 3);
    assert.ok(
      read(page).includes("      <Card />\n      <Card />\n      <section>")
    );
    await assert.rejects(
      saveOps([
        { instance: { name: "Card", ordinal: 7, route: "/" }, op: "detach" },
      ]),
      selectAgain
    );
    write(
      page,
      'import { Card } from "../components/Card";\n\nexport default function Page() {\n  return <main>{["a"].map((k) => <Card key={k} />)}</main>;\n}\n'
    );
    await assert.rejects(
      saveOps([{ instance: second, op: "prop", prop: "title", value: "x" }]),
      inCode
    );
  })
);

test(
  "siblings on one line are told apart by their text, and a stale line is found again",
  fixture(async ({ read, saveOps, write }) => {
    write(
      page,
      'export default function Page() {\n  return (\n    <main>\n      <div className="logo-row"><span>LUMEN</span><span>ARKA</span><span>Nordhavn</span></div>\n      <p className="lead">Intro</p>\n    </main>\n  );\n}\n'
    );
    const arka = {
      element: { classes: [], tagName: "span", textPreview: "ARKA" },
      source: { file: page, line: 4 },
    };
    await saveOps([
      {
        block: { html: "<span>NEW</span>", kind: "html" },
        op: "insert",
        position: "after",
        target: arka,
      },
    ]);
    assert.ok(
      read(page).includes("<span>ARKA</span>\n      <span>NEW</span>"),
      read(page)
    );
    // The paragraph moved down a line; its old line still finds it by class.
    const lead = {
      element: { classes: ["lead"], tagName: "p", textPreview: "Intro" },
      source: { file: page, line: 5 },
    };
    await saveOps([
      { name: "title", op: "attr", target: lead, value: "Intro" },
    ]);
    assert.ok(
      read(page).includes('<p className="lead" title="Intro">Intro</p>')
    );
  })
);
