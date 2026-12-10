import { gitReader } from "./matrix-studio.mjs";
// Run with Bun on disposable, remote-free clones. See the desktop README.
import assert from "node:assert/strict";
import postcss from "postcss";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { capture, save, undo } from "../../.runtime/studio/planner.mjs";

// A class write may add a media block. Every other authored declaration
// must remain identical, including its selector, conditions and priority.
function untouchedDeclarations(css, scope, properties) {
  const values = [];
  postcss.parse(css).walkDecls((declaration) => {
    let parent = declaration.parent;
    // Nested @media rules inherit their enclosing selector.
    let rule = parent;
    while (rule?.type === "atrule") rule = rule.parent;
    if (rule?.selector === "." + scope && properties.includes(declaration.prop))
      return;
    const context = [];
    while (parent && parent.type !== "root") {
      context.unshift(
        parent.selector ?? [parent.name, parent.params].join(" ")
      );
      parent = parent.parent;
    }
    values.push([
      context,
      declaration.prop,
      declaration.value,
      Boolean(declaration.important),
    ]);
  });
  return values;
}

const desktop = { direction: "min", id: "desktop", width: 1024 };
const tablet = { direction: "min", id: "tablet", width: 768 };
const phone = { direction: "min", id: "base", width: 0 };
const font = {
  color: "#c2410c",
  "font-size": "37px",
  "font-weight": "600",
  "line-height": "43px",
  "letter-spacing": "2px",
  "text-align": "right",
};
const spacing = { "padding-top": "17px", "margin-bottom": "19px" };
const layout = {
  display: "flex",
  gap: "13px",
  "flex-direction": "row-reverse",
  "align-items": "flex-end",
  "justify-content": "space-around",
};
const box = {
  width: "43px",
  height: "29px",
  "border-radius": "7px",
  "border-top-width": "3px",
  "border-top-style": "solid",
  "border-top-color": "#123456",
  "box-shadow": "0px 2px 6px #123456",
};
const hero = "sections/landing-hero-section";
const cardinalHero = "sections/scroll-hero";
const ageraPrompt = "sections/hero-prompt";
// Anchors identify an actual JSX opening line, and must be unique.
const cases = {
  prosper: [
    ["heading", hero, "<h1 data-reveal", font, desktop],
    [
      "project colour",
      hero,
      "<h1 data-reveal",
      { color: "var(--ochre)" },
      desktop,
    ],
    ["paragraph", hero, '<p data-reveal="rise"', spacing, tablet],
    [
      "container",
      hero,
      '<div className="flex flex-col items-center gap-10',
      layout,
      phone,
    ],
    [
      "section",
      hero,
      "<section className=",
      { "background-color": "#234567" },
      desktop,
    ],
    [
      "image",
      "layout/site-footer",
      '<img src="/images/home/v4/footer-wordmark.svg"',
      box,
      phone,
    ],
    [
      "shared footer",
      "layout/site-footer",
      '<p className="text-[var(--footer-tagline)]"',
      { opacity: "0.62" },
      desktop,
      "hover",
    ],
    [
      "shared footer",
      "layout/site-footer",
      '<p className="text-[var(--footer-tagline)]"',
      { display: "none" },
      tablet,
    ],
    [
      "social link",
      "layout/site-footer",
      "<a key=",
      { opacity: "0.63" },
      desktop,
    ],
    [
      "literal text",
      "sections/testimonial-carousel",
      '<span className="hidden px-2 sm:inline">',
      { text: ["Back to start", "Studio matrix"] },
    ],
    ["CMS text", hero, "<h1 data-reveal", { text: ["", "Studio matrix"] }],
    [
      "image swap",
      "layout/site-footer",
      '<img src="/images/home/v4/footer-wordmark.svg"',
      {
        src: [
          "/images/home/v4/footer-wordmark.svg",
          "/images/home/v4/press-forbes.svg",
        ],
      },
    ],
    [
      "same class",
      hero,
      "<h1 data-reveal",
      { color: "#345678" },
      desktop,
      "default",
      "text-style-hero",
    ],
  ],
  agera: [
    ["heading", ageraPrompt, "<h1 className=", font, desktop],
    [
      "paragraph",
      "site/site-footer",
      '<p className="mono">{column.title}',
      spacing,
      tablet,
    ],
    [
      "container",
      ageraPrompt,
      '<button type="button" className="icon-btn"',
      layout,
      phone,
    ],
    [
      "section",
      "sections/hero",
      '<section id="top"',
      { "background-color": "#234567" },
      desktop,
    ],
    [
      "image",
      "sections/walk-scenes",
      '<img src="/agera/chat/avatar.png"',
      box,
      phone,
    ],
    [
      "button",
      ageraPrompt,
      '<button type="button" className="icon-btn"',
      { opacity: "0.62" },
      desktop,
      "hover",
    ],
    [
      "navigation",
      "site/site-header",
      "<a key={link.label}",
      { display: "none" },
      tablet,
    ],
    [
      "literal text",
      "site/site-header",
      '<button type="button" className="btn btn--solid"',
      { text: ["Get started", "Studio matrix"] },
    ],
    [
      "image swap",
      "sections/walk-scenes",
      '<img src="/agera/chat/avatar.png"',
      { src: ["/agera/chat/avatar.png", "/agera/walk/check.svg"] },
    ],
    [
      "same class",
      ageraPrompt,
      '<button type="button" className="icon-btn"',
      { opacity: "0.61" },
      desktop,
      "default",
      "icon-btn",
    ],
  ],
  cardinal: [
    [
      "heading",
      cardinalHero,
      '<h1 className="heading-style-h1"',
      font,
      desktop,
    ],
    [
      "paragraph",
      cardinalHero,
      '<p className="text-size-medium"',
      spacing,
      tablet,
    ],
    [
      "container",
      cardinalHero,
      '<div className="scroll-hero_copy">',
      layout,
      phone,
    ],
    [
      "section",
      cardinalHero,
      "<header ref={sectionRef}",
      { "background-color": "#234567" },
      desktop,
    ],
    ["image", "sections/where-we-are", "<img", box, phone],
    [
      "navigation",
      "layout/navbar",
      '<a href={link.href} className="navbar_link w-nav-link">',
      { opacity: "0.62" },
      desktop,
      "hover",
    ],
    [
      "shared footer",
      "layout/footer",
      '<div className="footer_inner">',
      { display: "none" },
      tablet,
    ],
    [
      "literal text",
      "layout/footer",
      '<div className="footer_col-label">Cardinal<',
      { text: ["Cardinal", "Studio matrix"] },
    ],
    [
      "image swap",
      "sections/where-we-are",
      "<img",
      {
        src: [
          "/images/where-we-are-section.webp",
          "/images/cardinal-hero-poster.webp",
        ],
      },
    ],
    [
      "same class",
      cardinalHero,
      '<h1 className="heading-style-h1"',
      { color: "#345678" },
      desktop,
      "default",
      "heading-style-h1",
    ],
  ],
};
const studio = process.argv.includes("--studio");
const render = studio || process.argv.includes("--render");
const selected = new Set(
  process.argv
    .filter((arg) => arg.startsWith("--case="))
    .map((arg) => arg.slice(7))
);
function diagnostic(error) {
  const message = error.message.split("\n")[0];
  const locus = error.stack?.match(/edit-matrix\.mjs:(\d+):\d+/)?.[1];
  return message + (locus ? " (matrix line " + locus + ")" : "");
}
const roots = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
assert(roots.length, "Pass at least one disposable *-weblab-test folder.");
console.log(
  "| Site | Element | Changes | Source save and exact Undo | Computed site | Studio canvas |"
);
console.log("|---|---|---|---|---|---|");
for (const path of roots) {
  const root = realpathSync(path);
  const site = basename(root).replace(/-weblab-test$/, "");
  const profile = mkdtempSync(join(tmpdir(), "studio-edit-matrix-"));
  const git = gitReader(root, profile);
  const verify = () => {
    assert.equal(basename(root), site + "-weblab-test");
    assert(Object.hasOwn(cases, site));
    assert.equal(realpathSync(git("rev-parse", "--show-toplevel")), root);
    assert.equal(git("symbolic-ref", "--short", "HEAD"), "weblab-test");
    assert.equal(git("remote"), "");
  };
  verify();
  const signal = AbortSignal.timeout(1200000);
  const diff = () => git("diff", "--binary", "HEAD", "--", "src");
  assert.equal(
    git("status", "--porcelain", "--untracked-files=all", "--", "src"),
    "",
    "Use a test clone with clean source."
  );
  const observer = render
    ? await (await import("./render-matrix.mjs")).renderMatrix(
        root,
        profile,
        studio
      )
    : null;
  try {
    for (const [
      label,
      component,
      anchor,
      fields,
      breakpoint,
      state = "default",
      scope,
    ] of cases[site]) {
      if (
        selected.size &&
        !selected.has(label) &&
        !selected.has(label + ":" + Object.keys(fields).join(","))
      ) continue;
      const file = "src/components/" + component + ".tsx";
      const source = readFileSync(join(root, file), "utf8");
      const lines = source.split("\n");
      const matches = lines.flatMap((s, i) => (s.includes(anchor) ? [i] : []));
      let result;
      let verdict = "PASS";
      let computed = "Not run";
      let canvas = "Not run";
      try {
        assert.equal(
          matches.length,
          1,
          "Could not uniquely locate the test target by its source anchor."
        );
        const index = matches[0];
        const opening = lines
          .slice(index)
          .join("\n")
          .slice(lines[index].indexOf(anchor))
          .split(">")[0];
        const tagName = /^<([\w-]+)/.exec(opening)?.[1];
        assert(tagName, "Missing source tag");
        const classes =
          /className="([^"]+)"/.exec(opening)?.[1].split(/\s+/) ?? [];
        const element = { tagName, classes };
        const location = { file, line: index + 1 };

        const request = { prompt: "" };
        const target = { source: location, element };
        if (fields.text) {
          request.studioSource = [
            { op: "text", target, from: fields.text[0], to: fields.text[1] },
          ];
        } else if (fields.src) {
          assert(
            Bun.file(join(root, "public", fields.src[1])).size,
            "Replacement image must exist"
          );
          request.studioSource = [
            { op: "attr", name: "src", target, value: fields.src[1] },
          ];
        } else {
          request.visualChanges = [
            {
              element,
              breakpoint,
              state,
              studioMode: scope ? "class" : "only-this-one",
              ...(scope ? { scope: "." + scope } : {}),
              changes: Object.entries(fields).map(([property, to]) => ({
                property,
                to,
                from: "",
              })),
            },
          ];
        }
        let readRendered;
        if (observer)
          try {
            const sample = {
              // This heading intentionally overrides its shared class with a colour utility.
              overriddenClass:
                site === "prosper" && label === "same class" ? scope : undefined,
              component,
              element,
              opening,
              fields,
              breakpoint,
              state,
            };
            try {
              readRendered = await observer.before(sample);
            } catch (error) {
              if (
                !/Execution context was destroyed|Frame was detached/.test(
                  error.message
                )
              )
                throw error;
              // A development server can complete its automatic reload after Undo.
              // Repeat only the read-only baseline, before any source operation.
              readRendered = await observer.before(sample);
            }
          } catch (error) {
            computed = "FAIL: " + error.message.split("\n")[0];
            throw Error("Could not verify the rendered target before editing");
          }
        if (readRendered && !scope)
          for (const edit of request.visualChanges?.[0].changes ?? []) {
            if (readRendered.priority.includes(edit.property))
              edit.studioUtilityPriority = true;
          }
        if (readRendered && opening.includes("className={"))
          element.classes = readRendered.classes;
        if (observer?.control) {
          verify();
          result = await observer.control.save(location, element, request);
        } else {
          const receipt = capture(root, file, index + 1, { element });
          result = await save(
            root,
            profile,
            receipt,
            request,
            verify,
            signal,
            crypto.randomUUID()
          );
        }
        assert.equal(
          result.diffs.length,
          1,
          "The save must change exactly one file"
        );
        const [d] = result.diffs;
        assert.equal(readFileSync(join(root, d.file), "utf8"), d.after);
        assert.notEqual(d.after, d.before);
        if (scope) {
          assert(d.file.endsWith(".css"));
          assert(d.after.includes("." + scope));
          assert.deepEqual(
            untouchedDeclarations(d.after, scope, Object.keys(fields)),
            untouchedDeclarations(d.before, scope, Object.keys(fields))
          );
        } else {
          assert.equal(d.file, file);
          if (fields.text || fields.src) {
            const [from, to] = fields.text ?? fields.src;
            const sourceIndex = lines.slice(0, index).join("\n").length;
            const needle = source.indexOf(from, sourceIndex);
            assert(needle >= 0);
            assert.equal(
              d.after,
              source.slice(0, needle) + to + source.slice(needle + from.length)
            );
          } else {
            const afterLines = d.after.split("\n");
            assert.equal(afterLines.length, lines.length);
            const end = index + opening.split("\n").length;
            const differences = lines.flatMap((line, i) =>
              line === afterLines[i] ? [] : [i]
            );
            assert.equal(differences.length, 1);
            const [changed] = differences;
            assert(changed >= index && changed < end);
            if (label === "project colour")
              assert(afterLines[changed].includes("lg:[color:var(--ochre)]"));
            if (breakpoint.width)
              assert(
                afterLines[changed].includes(
                  breakpoint.width === 1024 ? "lg:" : "md:"
                ),
                "Missing named project breakpoint"
              );
          }
        }
        assert(!result.styleWarning, result.styleWarning);
        if (readRendered) {
          try {
            // Observe the editor before the independent browser begins four renders.
            canvas = await readRendered
              .verifyCanvas(result.studioClassUpdates ?? [])
              .catch((err) => "FAIL: " + diagnostic(err));
            computed = await readRendered.verify(result.studioClassUpdates ?? []);
            if (studio && !canvas.startsWith("PASS")) process.exitCode = 1;
          } catch (error) {
            computed = "FAIL: " + error.message.split("\n")[0];
          }
          if (!computed.startsWith("PASS")) process.exitCode = 1;
        }
      } catch (error) {
        if (label === "CMS text" && error.message.includes("comes from code"))
          verdict = "Unsupported: " + error.message;
        else {
          verdict = "FAIL: " + diagnostic(error);
          process.exitCode = 1;
        }
      } finally {
        if (result?.diffs.length) {
          if (observer?.control) {
            try {
              await observer.control.undo(result);
            } catch (error) {
              // Restore only the recorded disposable edit; an offline editor still fails the test.
              verify();
              await undo(
                root,
                profile,
                result.diffs,
                verify,
                AbortSignal.timeout(60000)
              );
              verdict =
                "FAIL: Studio Undo failed (" +
                diagnostic(error) +
                "). The test copy was restored offline.";
              process.exitCode = 1;
            }
          } else await undo(root, profile, result.diffs, verify, signal);
        }
        for (const change of result?.diffs ?? []) {
          assert.equal(
            readFileSync(join(root, change.file), "utf8"),
            change.before,
            "Undo must restore the file byte for byte."
          );
        }
        assert.equal(
          diff(),
          "",
          "Undo must restore the exact original bytes before the next case."
        );
        console.log(
          "| " +
            [
              site,
              label,
              Object.keys(fields).join(", ") +
                (state === "hover" ? " on hover" : "") +
                (breakpoint ? " at " + breakpoint.id : ""),
              verdict,
              computed,
              canvas,
            ].join(" | ") +
            " |"
        );
      }
    }
  } finally {
    await observer?.close();
  }
}
