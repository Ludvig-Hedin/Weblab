// Drive the packaged desktop app's local editor and check its upstream page independently.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { gitReader, startStudio } from "./matrix-studio.mjs";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const sites = {
  prosper: [
    "h1",
    "src/components/sections/landing-hero-section.tsx",
    "color",
    "#c2410c",
    "rgb(194, 65, 12)",
  ],
  agera: [
    "header .btn--solid",
    "src/components/site/site-header.tsx",
    "opacity",
    "0.61",
    "0.61",
  ],
  cardinal: [
    "h1",
    "src/components/sections/scroll-hero.tsx",
    "opacity",
    "0.61",
    "0.61",
  ],
};
const root = realpathSync(process.argv[2]);
const site = basename(root).replace(/-weblab-test$/, "");
assert(Object.hasOwn(sites, site) && basename(root) === site + "-weblab-test");
const profile = mkdtempSync(join(tmpdir(), "studio-canvas-"));
const git = gitReader(root, profile);
assert.equal(realpathSync(git("rev-parse", "--show-toplevel")), root);
assert.equal(git("symbolic-ref", "--short", "HEAD"), "weblab-test");
assert.equal(git("remote"), "");
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "src"),
  ""
);
const classConflict = process.argv.includes("--class-conflict");
assert(
  !classConflict || site === "prosper",
  "The competing-rule case uses the Prosper homepage"
);
const [selector, componentFile, property, value, expected] = sites[site];
const file = classConflict ? "src/app/globals.css" : componentFile;
const original = readFileSync(join(root, file), "utf8");
const port = Number(process.argv[3] ?? 4778);
assert(Number.isInteger(port) && port >= 4500 && port < 4899);
const siteUrl = "http://localhost:" + port,
  editorUrl = "http://localhost:" + (port + 1);

const readStyle = (el, prop) => getComputedStyle(el).getPropertyValue(prop);
const timeout = 120000;
async function until(get, description, ms = timeout) {
  console.error(site, description);
  const limit = Date.now() + ms;
  while (Date.now() < limit) {
    const value = await get();
    if (value) return value;
    await delay(120);
  }
  throw Error("Timed out waiting for " + description);
}
const backend = await startStudio(root, profile, port);
let browser,
  ctx,
  page,
  saved,
  undone = false;
const widths = [1440, 991, 767, 390];
async function restore() {
  if (!saved || undone) return;
  await page.getByRole("button", { name: "Undo", exact: true }).last().click();
  await until(
    () =>
      saved.diffs.every(
        (d) => readFileSync(join(root, d.file), "utf8") === d.before
      ),
    "byte-for-byte saved Undo"
  );
  undone = true;
}
try {
  browser = await chromium.launch({
    executablePath:
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    channel: "chrome",
    headless: true,
  });
  ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  await ctx.route("**/*", (route) => {
    const u = new URL(route.request().url());
    return /\.(mp4|webm|mov|m4a|mp3|wav)(\?|$)/i.test(u.href) ||
      (u.protocol.startsWith("http") &&
        ![siteUrl, editorUrl].includes(u.origin))
      ? route.abort()
      : route.continue();
  });
  page = await ctx.newPage();
  page.setDefaultTimeout(timeout);
  const selections = [],
    jobs = [],
    edits = [];
  page.on("websocket", (ws) => {
    if (!ws.url().endsWith("/__airship/ws")) return;
    ws.on("framesent", (e) => {
      const msg = JSON.parse(e.payload);
      if (msg.type === "studio:preview") {
        selections.push(msg.element);
        console.error(
          "Selected",
          msg.element.tagName,
          msg.element.classes?.slice(0, 2),
          msg.source?.file,
          msg.source?.line
        );
      }
      if (msg.type === "edit") edits.push(msg.request);
    });
    ws.on("framereceived", (e) => {
      const msg = JSON.parse(e.payload);
      if (msg.type === "job:done") jobs.push(msg.bundle);
    });
  });
  const real = await ctx.newPage();
  real.setDefaultTimeout(timeout);
  await real.goto(siteUrl, { waitUntil: "domcontentloaded", timeout: 360000 });
  const targetName = await real
    .locator(selector)
    .first()
    .evaluate((n) => n.localName);
  const baseline = [];
  for (const width of widths) {
    await real.setViewportSize({ width, height: 950 });
    baseline.push(
      await real.locator(selector).first().evaluate(readStyle, property)
    );
  }
  console.error(site, "Opening editor");
  await page.goto(editorUrl, {
    waitUntil: "domcontentloaded",
    timeout: 360000,
  });
  // The working tab in the isolated headless browser must be the editor;
  // Next can defer browser updates in a background tab.
  await page.bringToFront();
  console.error(site, "Waiting for hydrated frame");
  await page.waitForFunction((sel) => {
    const h = document
      .querySelector("iframe")
      ?.contentDocument?.querySelector(sel);
    return (
      h &&
      Object.getOwnPropertyNames(h).some((n) => n.startsWith("__reactFiber"))
    );
  }, selector);
  async function point() {
    return until(
      () =>
        page.evaluate((sel) => {
          const i = document.querySelector("iframe"),
            el = i.contentDocument.querySelector(sel);
          const v = i.contentWindow,
            initial = el.getBoundingClientRect();
          if (initial.top < 0 || initial.bottom > v.innerHeight)
            el.scrollIntoView({ block: "center", behavior: "instant" });
          const b = i.getBoundingClientRect(),
            r = el.getBoundingClientRect(),
            scale = b.width / i.offsetWidth;
          // Find painted pixels where the site's actual hit is this element or its child.
          for (const fy of [0.48, 0.3, 0.7, 0.15, 0.85])
            for (const fx of [0.45, 0.25, 0.65, 0.1, 0.9]) {
              const x = r.x + r.width * fx,
                y = r.y + r.height * fy;
              const hit = i.contentDocument.elementFromPoint(x, y);
              const outer = { x: b.x + x * scale, y: b.y + y * scale };
              if (
                (el === hit || el.contains(hit)) &&
                outer.x > 225 &&
                outer.x < window.innerWidth - 275 &&
                outer.y > 55 &&
                outer.y < window.innerHeight - 60
              )
                return outer;
            }
          return null;
        }, selector),
      "unobscured target pixels on " + selector,
      20000
    );
  }
  let pos = await point();
  await page.mouse.click(pos.x, pos.y);
  if (site === "prosper") {
    // A component selection can show its props without requesting a style preview.
    await page
      .getByText("LandingHeroSection", { exact: true })
      .last()
      .waitFor();
    await page
      .getByText(/(?:used on|changes) 33 pages/i)
      .first()
      .waitFor();
  } else {
    await page.getByRole("radio", { name: "Only this one" }).waitFor();
  }
  pos = await point();
  await page.mouse.dblclick(pos.x, pos.y, { delay: 50 });
  await until(
    () => selections.at(-1)?.tagName === targetName,
    "one double-click to select " + targetName
  );
  console.error(site, "Editing selected layer");
  const scope = page.getByRole("radio", {
    name: classConflict ? /All.*with this class/ : "Only this one",
  });
  await scope.click();
  await until(
    async () => (await scope.getAttribute("aria-checked")) === "true",
    classConflict ? "shared-class scope" : "one-element scope"
  );

  await page.locator('[data-tip="Show the code (CSS)"]').click();
  const row = page.locator('[data-field="css:__add"]');
  console.error(site, "Entering CSS");
  await row.getByPlaceholder("property").fill(property);
  await row.getByPlaceholder("value").fill(value);
  await row.getByPlaceholder("value").press("Enter");
  const frameStyle = () =>
    page.evaluate(
      ([s, prop]) => {
        const i = document.querySelector("iframe");
        return i.contentWindow
          .getComputedStyle(i.contentDocument.querySelector(s))
          .getPropertyValue(prop);
      },
      [selector, property]
    );
  await until(async () => (await frameStyle()) === expected, "unsaved preview");
  await page.getByRole("button", { name: "Undo", exact: true }).last().click();
  await until(async () => (await frameStyle()) === baseline[0], "pending Undo");
  await page.getByRole("button", { name: "Redo", exact: true }).last().click();
  await until(async () => (await frameStyle()) === expected, "pending Redo");
  await page.evaluate(() => {
    window.__matrixWarning = false;
    new MutationObserver(() => {
      if (
        document
          .querySelector(".__airship-toast-host")
          ?.textContent?.includes("May be overridden here")
      )
        window.__matrixWarning = true;
    }).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  await page.locator("button.__airship-bar-save").click();
  await page.locator("button.__airship-save-go").click();
  const bundle = await until(() => jobs[0], "save receipt", 360000);
  assert.equal(bundle.status, "done", bundle.summary);
  saved = bundle;
  console.error("Saved class receipts", bundle.studioClassUpdates?.length ?? 0);
  assert.equal(edits.length, 1);
  assert.equal(edits[0].visualChanges?.length, 1);
  assert.deepEqual(
    edits[0].visualChanges[0].changes.map((c) => c.property),
    [property]
  );
  assert.equal(bundle.diffs.length, 1);
  assert.equal(bundle.diffs[0].file, file);
  const after = readFileSync(join(root, file), "utf8");
  assert(
    after !== original &&
      (classConflict
        ? after.includes("color: " + value)
        : after.includes("lg:")),
    "Missing saved source change"
  );
  assert.equal(
    after.split("\n").filter((line, i) => line !== original.split("\n")[i])
      .length,
    1
  );
  if (!classConflict) assert(!bundle.styleWarning, bundle.styleWarning);
  // An unsaved inline preview alone must never pass the canvas check.
  const inSync = await until(
    () =>
      page.evaluate(
        ([sel, p, w]) => {
          const i = document.querySelector("iframe"),
            h = i?.contentDocument?.querySelector(sel);
          return (
            h &&
            !h.style.getPropertyValue(p) &&
            i.contentWindow.getComputedStyle(h).getPropertyValue(p) === w
          );
        },
        [selector, property, classConflict ? baseline[0] : expected]
      ),
    "canvas reconciliation",
    9000
  ).then(
    () => true,
    () => false
  );
  // The independent site tab loads the saved source once, then resizes.
  await real.reload({ waitUntil: "domcontentloaded", timeout: 360000 });
  const observed = [];
  for (const [i, width] of widths.entries()) {
    await real.setViewportSize({ width, height: 950 });
    const want = !classConflict && width >= 1024 ? expected : baseline[i];
    await until(
      async () =>
        (await real.locator(selector).first().evaluate(readStyle, property)) ===
        want,
      "real site at " + width,
      12000
    );
    observed.push(want);
  }
  console.error(
    "After save",
    await page.evaluate(
      ([sel, p]) => ({
        state: document.querySelector("[data-canvas-sync]")?.dataset.canvasSync,
        frames: [...document.querySelectorAll("iframe")].map((i) => {
          const h = i.contentDocument?.querySelector(sel);
          return (
            h && {
              width: i.contentWindow.innerWidth,
              classes: h.className,
              inline: h.getAttribute("style"),
              actual: i.contentWindow.getComputedStyle(h).getPropertyValue(p),
            }
          );
        }),
      }),
      [selector, property]
    ),
    { observed }
  );
  if (classConflict) {
    const warned = await until(
      () => page.evaluate(() => window.__matrixWarning),
      "confirmed competing-rule warning",
      12000
    ).catch(() => false);
    if (!warned) {
      console.error(
        "Class conflict evidence",
        edits[0].visualChanges[0].changes,
        await page.evaluate(() => {
          const d = document.querySelector("iframe").contentDocument,
            matches = [];
          function read(rules, parent) {
            for (const rule of rules) {
              const path =
                parent +
                " / " +
                (rule.selectorText ||
                  rule.conditionText ||
                  rule.name ||
                  rule.constructor.name);
              if (path.includes(".text-style-hero") && rule.style?.color)
                matches.push([path, rule.style.color]);
              if (rule.cssRules) read(rule.cssRules, path);
            }
          }
          for (const sheet of d.styleSheets) {
            try {
              read(sheet.cssRules, "");
            } catch {}
          }
          return {
            classes: document.querySelector(".__airship-sh-pill-on")
              ?.textContent,
            matches,
          };
        })
      );
    }
  }
  await restore();
  assert.equal(
    git("status", "--porcelain", "--untracked-files=all", "--", "src"),
    ""
  );
  assert.equal(
    await page.evaluate(() => window.__matrixWarning),
    classConflict,
    classConflict
      ? "Missing warning for a confirmed competing utility"
      : "False override toast"
  );
  assert(inSync, "Canvas timed out after Save");
  console.log(
    JSON.stringify({
      site,
      selector,
      property,
      source: file,
      canvas: "PASS",
      ...(classConflict ? { competingRuleWarning: "PASS" } : {}),
      widths,
      observed,
      pendingUndoRedo: "PASS",
      savedUndo: "PASS",
    })
  );
} catch (error) {
  if (page) {
    console.error(
      "Canvas evidence:",
      profile,
      (
        await page
          .locator("body")
          .innerText({ timeout: 4000 })
          .catch(() => "")
      ).slice(-1000)
    );
    await page
      .screenshot({ path: join(profile, "failure.png"), timeout: 5000 })
      .catch(() => {});
  }
  throw error;
} finally {
  try {
    await restore();
  } finally {
    await browser?.close();
    backend.stop();
  }
}
