import { existsSync } from "node:fs";
import { expect, it } from "vitest";
import { chromium } from "playwright";
import { unlayeredProperties } from "../../../../packages/overlay/src/studio/utility-priority.ts";
import { readSavedHover } from "./render-matrix.mjs";

const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const inactiveHover = /991 px.*"opacity":"1"/;
const missingClasses = /saved classes missing/;

it(
  "measures a replacement hover target after its compiled rule arrives",
  { skip: !existsSync(chrome), timeout: 20_000 },
  async () => {
    const browser = await chromium.launch({
      executablePath: chrome,
      channel: "chrome",
      headless: true,
    });
    try {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 900 },
      });
      // All fixture markup and styles are in memory.
      await page.context().route("**/*", (route) => route.abort());
      await page.setContent(
        "<!doctype html><style>p:hover { opacity: 1 }</style><footer><p>Tagline</p></footer>"
      );
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("DOM.enable");
      await cdp.send("CSS.enable");
      const selector = "footer p";
      const classes = ["saved"];
      const wanted = { opacity: "0.62" };
      // First force the previous element's hover, as the one-shot check did.
      const { root } = await cdp.send("DOM.getDocument");
      const { nodeId } = await cdp.send("DOM.querySelector", {
        nodeId: root.nodeId,
        selector,
      });
      await cdp.send("CSS.forcePseudoState", {
        nodeId,
        forcedPseudoClasses: ["hover"],
      });
      expect(
        await page
          .locator(selector)
          .evaluate((el) => getComputedStyle(el).opacity)
      ).toBe("1");
      await page.evaluate(() => {
        const original = document.querySelector("p");
        setTimeout(() => {
          const replacement = original.cloneNode(true);
          replacement.className = "saved";
          original.replaceWith(replacement);
          setTimeout(() => {
            const css = document.createElement("style");
            css.textContent =
              "@media (min-width: 1024px) { .saved:hover { opacity: 0.62 } }";
            document.head.append(css);
          }, 150);
        }, 100);
      });
      expect(
        await readSavedHover(page, cdp, selector, classes, wanted, 3500)
      ).toEqual(wanted);
      await page.setViewportSize({ width: 991, height: 900 });
      expect(
        await readSavedHover(page, cdp, selector, classes, { opacity: "1" })
      ).toEqual({ opacity: "1" });
      await expect(
        readSavedHover(page, cdp, selector, classes, wanted, 300)
      ).rejects.toThrow(inactiveHover);
      await expect(
        readSavedHover(
          page,
          cdp,
          selector,
          ["wrong-target"],
          { opacity: "1" },
          300
        )
      ).rejects.toThrow(missingClasses);
    } finally {
      await browser.close();
    }
  }
);

it("collects site rule priorities inside the isolated matrix page", {
  skip: !existsSync(chrome),
}, async () => {
  const browser = await chromium.launch({
    executablePath: chrome,
    headless: true,
  });
  try {
    const page = await browser.newPage();
    await page.context().route("**/*", (route) => route.abort());
    await page.setContent(
      '<style>.icon-btn { display:grid; &.active { align-items:center; } }</style><button class="icon-btn active">Attach</button>'
    );
    expect(
      await page
        .locator("button")
        .evaluate(unlayeredProperties, ["display", "align-items", "gap"])
    ).toEqual(["display", "align-items"]);
  } finally {
    await browser.close();
  }
});
