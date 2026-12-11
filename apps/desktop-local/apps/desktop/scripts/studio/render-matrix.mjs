// Independent computed-style evidence. All browser traffic stays on this site's loopback port.
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { basename } from "node:path";
import { startStudio, connectEditor } from "./matrix-studio.mjs";
import { setTimeout as delay } from "node:timers/promises";
import { unlayeredProperties } from "../../../../packages/overlay/src/studio/utility-priority.ts";
import { chromium } from "playwright";

const widths = [1440, 991, 767, 390];
const media = /\.(mp4|webm|mov|m4a|mp3|wav)(\?|$)/i;
async function forceHover(cdp, selector) {
  const { root } = await cdp.send("DOM.getDocument");
  const { nodeId } = await cdp.send("DOM.querySelector", {
    nodeId: root.nodeId,
    selector,
  });
  if (!nodeId) return;
  try {
    await cdp.send("CSS.forcePseudoState", {
      nodeId,
      forcedPseudoClasses: ["hover"],
    });
  } catch (error) {
    // Hydration may replace the node between the two CDP calls.
    if (!/Could not find node|No node with given id/.test(error.message))
      throw error;
  }
}

// A fresh site tab can receive saved markup and compiled CSS in separate updates.
// Reapply hover on the current node without editing the site's DOM or styles.
export async function readSavedHover(page, cdp, selector, classes, wanted, timeout = 20000) {
  const deadline = Date.now() + timeout;
  let sample;
  do {
    await forceHover(cdp, selector);
    sample = await page.evaluate(
      ({ selector, classes, properties }) => {
        const el = document.querySelector(selector);
        if (!el) return { state: "target missing" };
        if (!classes.every((name) => el.classList.contains(name)))
          return { state: "saved classes missing" };
        if (!el.matches(":hover")) return { state: "target no longer hovered" };
        const css = getComputedStyle(el);
        return {
          state: "hovered",
          values: Object.fromEntries(
            properties.map((prop) => [prop, css.getPropertyValue(prop)])
          ),
        };
      },
      { selector, classes, properties: Object.keys(wanted) }
    );
    if (sample.values && Object.entries(wanted).every(([key, value]) => sample.values[key] === value))
      return sample.values;
    await delay(120);
  } while (Date.now() < deadline);
  throw Error(
    `Saved hover at ${page.viewportSize().width} px: ${JSON.stringify(sample)} (wanted ${JSON.stringify(wanted)})`
  );
}

async function startSite(root, profile) {
  const port = await new Promise((ok, fail) => {
    const probe = createServer();
    probe.once("error", fail);
    probe.listen(0, "127.0.0.1", () => {
      const p = probe.address().port;
      probe.close(() => ok(p));
    });
  });
  const url = "http://127.0.0.1:" + port;
  const child = spawn(
    process.execPath,
    ["run", "dev", "--hostname", "127.0.0.1", "--port", String(port)],
    {
      cwd: root,
      env: {
        HOME: profile,
        PATH: process.env.PATH,
        NEXT_TELEMETRY_DISABLED: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    }
  );
  let log = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (s) => {
      log = (log + s.toString()).slice(-8192);
    });
  const stop = () => {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      /* Already exited. */
    }
  };
  try {
    const limit = Date.now() + 150000;
    while (!/Ready in|✓ Ready|Local:/.test(log)) {
      assert.equal(child.exitCode, null, log);
      assert(Date.now() < limit, "Next did not start");
      await delay(200);
    }
    return { stop, siteUrl: url };
  } catch (error) {
    stop();
    throw error;
  }
}
export async function renderMatrix(root, profile, studio) {
  const ports = {
    "prosper-weblab-test": 4760,
    "agera-weblab-test": 4762,
    "cardinal-weblab-test": 4764,
  };
  const host = studio
    ? await startStudio(root, profile, ports[basename(root)])
    : await startSite(root, profile);
  const url = host.siteUrl;
  let browser, control;
  async function close() {
    try {
      control?.close();
      await browser?.close();
    } finally {
      host.stop();
    }
  }
  try {
    if (studio) control = await connectEditor(host.editorUrl);
    browser = await chromium.launch({
      executablePath:
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      channel: "chrome",
      headless: true,
    });
    const context = await browser.newContext({
      reducedMotion: "reduce",
      viewport: { width: 1440, height: 950 },
    });
    await context.route("**/*", (route) => {
      const u = new URL(route.request().url());
      return media.test(u.href) ||
        (u.protocol.startsWith("http") &&
          u.origin !== url &&
          u.origin !== host.editorUrl)
        ? route.abort()
        : route.continue();
    });
    let page, cdp;
    const shell = studio ? await context.newPage() : null;
    shell?.on("requestfailed", (request) => {
      if (
        request.isNavigationRequest() &&
        request.resourceType() === "document"
      ) {
        console.error(
          "Canvas navigation failed",
          request.url(),
          request.failure()?.errorText
        );
      }
    });
    shell?.setDefaultNavigationTimeout(360000);
    async function freshSite(route) {
      await page?.close();
      page = await context.newPage();
      page.setDefaultTimeout(90000);
      page.setDefaultNavigationTimeout(360000);
      cdp = await context.newCDPSession(page);
      await cdp.send("DOM.enable");
      await cdp.send("CSS.enable");
      await page.goto(url + route, { waitUntil: "domcontentloaded" });
    }
    function snapshot(el, args) {
      const { fields, apply, overriddenClass } = args;
      if (overriddenClass) {
        const original = getComputedStyle(el).color;
        // Measure the shared role both by itself and on the real heading.
        const probe = el.ownerDocument.createElement(el.localName);
        probe.className = overriddenClass;
        if (apply) probe.style.color = fields.color;
        el.after(probe);
        try {
          return { color: original, classColor: getComputedStyle(probe).color };
        } finally {
          probe.remove();
        }
      }
      if (fields.text)
        return { text: apply ? fields.text[1] : el.textContent.trim() };
      if (fields.src)
        return { src: apply ? fields.src[1] : el.getAttribute("src") };
      const original = el.getAttribute("style");
      try {
        if (apply) {
          el.style.setProperty("transition", "none", "important");
          el.style.setProperty("animation", "none", "important");
          for (const [prop, value] of Object.entries(fields))
            el.style.setProperty(prop, value, "important");
        }
        const css = getComputedStyle(el);
        return Object.fromEntries(
          Object.keys(fields).map((prop) => [prop, css.getPropertyValue(prop)])
        );
      } finally {
        if (apply) {
          if (original === null) el.removeAttribute("style");
          else el.setAttribute("style", original);
        }
      }
    }
    return {
      close,
      control,
      async before({
        component,
        element,
        opening,
        fields,
        breakpoint,
        state: interaction,
        overriddenClass,
      }) {
        const route = {
          "sections/testimonial-carousel": "/carousel",
          "sections/where-we-are": "/about",
        }[component] ?? "/";
        await freshSite(route);
        await page.setViewportSize({ width: 1440, height: 950 });
        const located = await page.waitForFunction(
          ({ tagName, classes, opening, fields, component }) => {
            const cssModule = /className=\{styles\.(\w+)\}/.exec(opening)?.[1];
            const attr = /\b(?:src|aria-label|id)="([^"]+)"/.exec(opening);
            const location =
              {
                "site/site-footer": "footer nav ",
                "layout/site-footer": "footer ",
                "site/site-header": "header ",
                "layout/navbar": "nav ",
                "sections/scroll-hero": ".section_scroll-hero ",
              }[component] ?? "";
            const candidates =
              component === "sections/scroll-hero" && tagName === "header"
                ? document.querySelectorAll("header.section_scroll-hero")
                : document.querySelectorAll(location + tagName);
            const match = [...candidates].find(
              (el) =>
                (!cssModule ||
                  [...el.classList].some((c) =>
                    c.endsWith("__" + cssModule)
                  )) &&
                classes.every((c) => el.classList.contains(c)) &&
                (!attr ||
                  [
                    el.getAttribute("src"),
                    el.getAttribute("aria-label"),
                    el.id,
                  ].includes(attr[1])) &&
                (!fields.text ||
                  !fields.text[0] ||
                  el.textContent.trim() === fields.text[0])
            );
            if (!match) return null;
            const tag = match.localName;
            const chosen = [tag];
            // Authored classes and link destinations survive responsive and hydrated DOM changes.
            for (const name of match.classList) {
              if (
                name.includes("__") ||
                /^([a-z][a-z-]+_|text-style-|heading-style-)/.test(name)
              )
                chosen.unshift(tag + "." + CSS.escape(name));
            }
            const href = match.getAttribute("href");
            if (href && tag === "a")
              chosen.unshift("a[href=" + CSS.escape(href) + "]");
            if (match.id) chosen.unshift("#" + CSS.escape(match.id));
            if (match.localName === "img") {
              const sources = fields.src ?? [match.getAttribute("src")];
              if (sources.every(Boolean))
                chosen.unshift(
                  sources
                    .map((src) => "img[src=" + CSS.escape(src) + "]")
                    .join(",")
                );
            }
            for (const prefix of [
              "",
              location,
              "main ",
              "footer ",
              "header ",
            ]) {
              for (const candidate of chosen) {
                const selector = prefix + candidate;
                const hits = document.querySelectorAll(selector);
                if (hits.length === 1 && hits[0] === match) return selector;
              }
            }
            const parts = [];
            for (let n = match; n && n !== document.body; n = n.parentElement) {
              if (n !== match) {
                const anchor = n.id ? "#" + CSS.escape(n.id) : n.localName;
                if (document.querySelectorAll(anchor).length === 1)
                  return anchor + ">" + parts.join(">");
              }
              const siblings = [...n.parentElement.children].filter(
                (v) => v.tagName === n.tagName
              );
              parts.unshift(
                n.localName + ":nth-of-type(" + (siblings.indexOf(n) + 1) + ")"
              );
            }
            return "body>" + parts.join(">");
          },
          { ...element, opening, fields, component }
        );
        const path = await located.jsonValue();
        await located.dispose();
        assert(path, "Target is absent from " + route);
        const target = page.locator(path);
        let canvas;
        if (shell) {
          // A previous failed navigation is already recorded on its own row.
          // Re-open the editor for the next independent pre-save baseline.
          const editorUrl = host.editorUrl + route;
          const usableFrame =
            shell.url() === editorUrl &&
            await shell.evaluate(() =>
              Boolean(document.querySelector("iframe")?.contentDocument?.body)
            ).catch(() => false);
          if (!usableFrame)
            await shell.goto(editorUrl, { waitUntil: "domcontentloaded" });
          const iframe = shell.locator("iframe").first();
          await iframe.waitFor({ state: "attached" });
          const frame = await (await iframe.elementHandle()).contentFrame();
          assert(frame, "Studio has no loaded canvas");
          await frame.waitForURL(
            (u) => u.searchParams.get("__airship") === "frame",
            { timeout: 30000 }
          );
          if (new URL(frame.url()).pathname !== route) {
            const routeUrl = new URL(frame.url());
            routeUrl.pathname = route;
            await frame.goto(routeUrl.href, { waitUntil: "domcontentloaded" });
          }
          canvas = shell.frameLocator("iframe").first().locator(path);
          try {
            await canvas.waitFor({ state: "attached", timeout: 30000 });
          } catch {
            throw Error(
              "Canvas target missing before save: " +
                path +
                " on " +
                new URL(frame.url()).pathname
            );
          }
        }
        async function readyForMeasurement() {
          await page.bringToFront();
          if (component === "sections/hero-prompt") {
            // The real component fits its heading using a measured font after hydration.
            await page
              .locator("#hero-prompt[data-ready]")
              .waitFor({ state: "attached" });
          }
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
        }
        async function measureAt(width) {
          await page.setViewportSize({ width, height: 950 });
          await page.waitForFunction((wanted) => innerWidth === wanted, width);
          // Let the site's resize handlers and ResizeObservers run before reading.
          await page.evaluate(
            () =>
              new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(resolve))
              )
          );
        }
        await readyForMeasurement();
        const expected = [];
        const priority = await target.evaluate(
          unlayeredProperties,
          Object.keys(fields)
        );
        // Read unchanged small widths before temporarily applying the proposed
        // declarations. A site's exit transitions must not leak into its baseline.
        for (const [index, width] of [...widths.entries()].reverse()) {
          await measureAt(width);
          if (interaction === "hover") await forceHover(cdp, path);
          expected[index] = await target.evaluate(snapshot, {
            fields,
            overriddenClass,
            apply: width >= (breakpoint?.width ?? 0),
          });
        }
        await shell?.bringToFront();
        async function verifyCanvas(classUpdates) {
          if (!canvas) return "Not run";
          if (interaction === "hover") {
            const session = await context.newCDPSession(shell);
            try {
              await session.send("DOM.enable");
              await session.send("CSS.enable");
              await session.send("DOM.getDocument", { depth: 0 });
              async function forceHover() {
                const { result } = await session.send("Runtime.evaluate", {
                  expression:
                    'document.querySelector("iframe")?.contentDocument?.querySelector(' +
                    JSON.stringify(path) +
                    ")",
                });
                if (!result.objectId) return;
                try {
                  const { nodeId } = await session.send("DOM.requestNode", {
                    objectId: result.objectId,
                  });
                  if (nodeId)
                    await session.send("CSS.forcePseudoState", {
                      nodeId,
                      forcedPseudoClasses: ["hover"],
                    });
                } finally {
                  await session.send("Runtime.releaseObject", {
                    objectId: result.objectId,
                  });
                }
              }
              return await observe(forceHover);
            } finally {
              await session.detach();
            }
          }
          return observe();
          async function observe(forceHover) {
            const started = Date.now();
            const wanted = expected[0];
            const limit = started + 9000;
            let actual;
            do {
              if (forceHover) await forceHover().catch(() => undefined);
              actual = await canvas
                .evaluate(
                  snapshot,
                  { fields, overriddenClass, apply: false },
                  { timeout: 2000 }
                )
                .catch((error) => ({
                  observationError: error.message.split("\n")[0],
                }));
              if (
                actual &&
                Object.keys(wanted).every((key) => actual[key] === wanted[key])
              )
                return "PASS (" + (Date.now() - started) + " ms)";
              await delay(120);
            } while (Date.now() < limit);
            const location = await canvas
              .evaluate(
                (el) => ({
                  tag: el.localName,
                  classes: el.getAttribute("class"),
                  path: el.ownerDocument.location.pathname,
                  width: el.ownerDocument.defaultView.innerWidth,
                }),
                undefined,
                { timeout: 2000 }
              )
              .catch(() => null);
            // Sample the frame and newly served HTML at the same selector to distinguish stale
            // markup from a stale stylesheet or an element that moved during hydration.
            const diagnostic = await shell
              .evaluate(
                async ({ path, classUpdates }) => {
                  const frame = document.querySelector("iframe");
                  const doc = frame?.contentDocument;
                  if (!doc?.body) return { state: "no canvas document" };
                  const response = await frame.contentWindow.fetch(
                    doc.location.href,
                    { cache: "no-store", signal: AbortSignal.timeout(8000) }
                  );
                  if (!response.ok) return { status: response.status };
                  const served = new DOMParser().parseFromString(
                    await response.text(),
                    "text/html"
                  );
                  const [update] = classUpdates;
                  return {
                    state:
                      document.querySelector("[data-canvas-sync]")?.dataset
                        .canvasSync,
                    serverClass: served
                      .querySelector(path)
                      ?.getAttribute("class"),
                    updates: classUpdates.length,
                    originals:
                      update &&
                      doc.getElementsByClassName(update.before.join(" "))
                        .length,
                    saved:
                      update &&
                      served.getElementsByClassName(update.after.join(" "))
                        .length,
                  };
                },
                { path, classUpdates }
              )
              .catch((error) => ({ error: error.message.split("\n")[0] }));
            return (
              "FAIL: stale after nine seconds (" +
              JSON.stringify({
                actual, location, diagnostic,
                frameUrls: shell.frames().map((frame) => frame.url()),
              }) +
              ")"
            );
          }
        }
        async function verify(classUpdates = []) {
          // A Next hot reload in the old tab can abort a simultaneous manual reload.
          await freshSite(route);
          const savedTarget = page.locator(path);
          const image = classUpdates.find((update) => update.imageSrc);
          if (image) {
            // The independent Next page can open on its previous compilation.
            // Observe its real HMR, without modifying or replacing its DOM.
            await page.waitForFunction(
              ({ path, image }) => {
                const target = document.querySelector(path);
                return target?.getAttribute("src") === image.imageSrc &&
                  image.after.every((name) => target.classList.contains(name));
              },
              { path, image },
              { timeout: 20000 }
            );
          }
          await readyForMeasurement();
          const failures = [];
          for (const [i, width] of widths.entries()) {
            await measureAt(width);
            await savedTarget.waitFor({ state: "attached", timeout: 20000 });
            if (interaction === "hover") {
              assert.equal(classUpdates.length, 1, "Expected the saved hover target's classes");
              await readSavedHover(page, cdp, path, classUpdates[0].after, expected[i]);
              continue;
            }
            const actual = await savedTarget.evaluate(snapshot, {
              fields,
              overriddenClass,
              apply: false,
            });
            for (const [prop, want] of Object.entries(expected[i]))
              if (actual[prop] !== want)
                failures.push(
                  width +
                    " " +
                    prop +
                    " = " +
                    actual[prop] +
                    " (wanted " +
                    want +
                    ")"
                );
          }
          return failures.length
            ? "FAIL: " + failures.join(", ")
            : "PASS (1440/991/767/390)";
        }
        return {
          verify,
          verifyCanvas,
          priority,
          classes: await target.evaluate((n) => Array.from(n.classList)),
        };
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
