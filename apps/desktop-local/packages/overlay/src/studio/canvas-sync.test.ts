import { describe, expect, it, vi } from "vitest";
import {
  alignServerClasses,
  applySavedClasses,
  captureTextOrigins,
  changedClasses,
  matchesSavedShape,
  noteStartingStyles,
  PREVIEW_MARK,
  pageShape,
  refreshSavedStyles,
  sameShape,
  serverMissed,
  sharedShapes,
  syncFrame,
  syncTextFrame,
} from "./canvas-sync";

const body = (html: string): HTMLElement => {
  const doc = document.implementation.createHTMLDocument("t");
  doc.body.innerHTML = html;
  return doc.body;
};

describe("reconciling saved class receipts against the served page", () => {
  const update = [{ after: ["hero", "wide"], before: ["hero"] }];
  it("applies only the confirmed delta at the same unique position", () => {
    const old = body('<main><h1 class="hero animated">Title</h1></main>');
    const served = body('<main><h1 class="hero wide">Title</h1></main>');
    alignServerClasses(old, served, update);
    expect(old.querySelector("h1")?.className).toBe("hero animated wide");
  });
  it("distinguishes images with identical classes by their saved src and position", () => {
    const old = body(
      '<footer><img class="hero" src="a.svg"><img class="hero" src="b.svg"></footer>'
    );
    const served = body(
      '<footer><img class="hero" src="a.svg"><img class="hero wide" src="b.svg"></footer>'
    );
    alignServerClasses(old, served, update);
    expect(old.querySelector(".wide")?.getAttribute("src")).toBe("b.svg");
    expect(old.querySelector('[src="a.svg"]')?.className).toBe("hero");
  });
  it("leaves ambiguous matches and relocated content alone", () => {
    const served = body('<main><h1 class="hero wide"></h1></main>');
    for (const html of [
      '<main><h1 class="hero"></h1><h1 class="hero"></h1></main>',
      '<aside><h1 class="hero"></h1></aside>',
    ]) {
      const old = body(html);
      alignServerClasses(old, served, update);
      expect(old.querySelector(".wide")).toBeNull();
    }
  });
});

describe("pageShape", () => {
  it("revalidates only Next's own CSS without changing link order or losing query parameters", () => {
    const local = document.createElement("link");
    const external = document.createElement("link");
    local.rel = "stylesheet";
    external.rel = "stylesheet";
    local.href = "/_next/static/chunks/site.css?v=1";
    external.href = "https://example.test/fonts.css";
    const detached = document.createElement("div");
    detached.append(local, external);
    const query = vi
      .spyOn(document, "querySelectorAll")
      .mockImplementationOnce(detached.querySelectorAll.bind(detached));
    try {
      refreshSavedStyles(document, "save-1");
      expect(local.href).toContain("site.css?v=1");
      expect(local.href).not.toContain("__weblab_css");
      expect(local.nextElementSibling?.getAttribute("href")).toContain(
        "v=1&__weblab_css=save-1"
      );
      expect(local.nextElementSibling?.nextElementSibling).toBe(external);
      expect(external.href).toBe("https://example.test/fonts.css");
    } finally {
      query.mockRestore();
    }
  });
  it("keeps the previous sheet active until its replacement loads, including Undo", () => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "/_next/static/site.css";
    const host = document.createElement("div");
    host.append(link);
    const query = vi
      .spyOn(document, "querySelectorAll")
      .mockImplementation(host.querySelectorAll.bind(host));
    try {
      const originalSheet = new CSSStyleSheet();
      originalSheet.insertRule(".hero { color: red }");
      Object.defineProperty(link, "sheet", { value: originalSheet });
      refreshSavedStyles(document, "save");
      const saved = link.nextElementSibling as HTMLLinkElement;
      expect(link.disabled).toBeFalsy();
      saved.dispatchEvent(new Event("load"));
      expect(link.disabled).toBe(true);
      refreshSavedStyles(document, "undo-save");
      const undo = host.querySelector<HTMLLinkElement>(
        '[data-weblab-refreshed-css="undo-save"]'
      );
      if (!undo) {
        throw new Error("Missing Undo stylesheet");
      }
      expect(saved.parentNode).toBe(host);
      Object.defineProperty(undo, "sheet", { value: originalSheet });
      undo.dispatchEvent(new Event("load"));
      expect(saved.parentNode).toBeNull();
      expect(link.disabled).toBe(true);
      expect(undo.media).not.toBe("not all");
    } finally {
      query.mockRestore();
      host.replaceChildren();
    }
  });

  it("rejects stale Undo CSS and restores the pre-save sheet on a load error", async () => {
    vi.useFakeTimers();
    const host = document.createElement("div");
    const query = vi
      .spyOn(document, "querySelectorAll")
      .mockImplementation(host.querySelectorAll.bind(host));
    const original = document.createElement("link");
    original.rel = "stylesheet";
    original.href = "/_next/static/site.css";
    host.append(original);
    const sheet = (link: HTMLLinkElement, text: string) => {
      const css = new CSSStyleSheet();
      css.insertRule(text);
      Object.defineProperty(link, "sheet", { configurable: true, value: css });
    };
    try {
      sheet(original, ".hero { color: red }");
      refreshSavedStyles(document, "job");
      const saved = original.nextElementSibling as HTMLLinkElement;
      sheet(saved, ".hero { color: red; opacity: .5 }");
      saved.dispatchEvent(new Event("load"));
      refreshSavedStyles(document, "undo-job");
      const undo = original.nextElementSibling as HTMLLinkElement;
      Object.defineProperty(undo, "isConnected", { value: true });
      sheet(undo, ".hero { color: red; opacity: .5 }");
      undo.dispatchEvent(new Event("load"));
      expect(undo.media).toBe("not all");
      await vi.advanceTimersByTimeAsync(500);
      undo.dispatchEvent(new Event("error"));
      expect(original.disabled).toBeFalsy();
      expect(saved.media === "not all" || !saved.parentNode).toBe(true);
      await vi.advanceTimersByTimeAsync(1000);
      expect(undo.href).toContain("undo-job-2");
      sheet(undo, ".hero { color: red }");
      undo.dispatchEvent(new Event("load"));
      expect(undo.media).not.toBe("not all");
    } finally {
      query.mockRestore();
      vi.useRealTimers();
    }
  });

  it("checks the pre-write declarations when HMR beats the save receipt", () => {
    const host = document.createElement("div");
    const query = vi
      .spyOn(document, "querySelectorAll")
      .mockImplementation(host.querySelectorAll.bind(host));
    const original = document.createElement("link");
    original.rel = "stylesheet";
    original.href = "/_next/static/site.css";
    host.append(original);
    const css = new CSSStyleSheet();
    css.insertRule(".hero { color: red }");
    Object.defineProperty(original, "sheet", { value: css });
    try {
      noteStartingStyles(document, "early");
      (css.cssRules[0] as CSSStyleRule).style.setProperty("opacity", ".5");
      refreshSavedStyles(document, "early");
      const saved = original.nextElementSibling as HTMLLinkElement;
      Object.defineProperty(saved, "sheet", { value: css });
      saved.dispatchEvent(new Event("load"));
      refreshSavedStyles(document, "undo-early");
      const undo = original.nextElementSibling as HTMLLinkElement;
      Object.defineProperty(undo, "sheet", { value: css });
      undo.dispatchEvent(new Event("load"));
      expect(undo.media).toBe("not all");
    } finally {
      query.mockRestore();
    }
  });

  it("cleanly reloads after Undo exhausts retries against an HMR-mutated original", () => {
    vi.useFakeTimers();
    const host = document.createElement("div");
    const query = vi
      .spyOn(document, "querySelectorAll")
      .mockImplementation(host.querySelectorAll.bind(host));
    const original = document.createElement("link");
    original.rel = "stylesheet";
    original.href = "/_next/static/site.css?v=17";
    const originalHref = original.href;
    host.append(original);
    const sheet = new CSSStyleSheet();
    sheet.insertRule(".hero { color: red }");
    Object.defineProperty(original, "sheet", { value: sheet });
    try {
      noteStartingStyles(document, "hmr");
      sheet.insertRule(".hero { opacity: .5 }");
      refreshSavedStyles(document, "hmr");
      const saved = original.nextElementSibling as HTMLLinkElement;
      Object.defineProperty(saved, "sheet", { value: sheet });
      saved.dispatchEvent(new Event("load"));
      refreshSavedStyles(document, "undo-hmr");
      const undo = original.nextElementSibling as HTMLLinkElement;
      Object.defineProperty(undo, "isConnected", { value: true });
      Object.defineProperty(undo, "sheet", { value: sheet });
      for (let attempt = 0; attempt < 6; attempt += 1) {
        undo.dispatchEvent(new Event("load"));
        vi.runAllTimers();
      }
      expect(undo.parentNode).toBeNull();
      expect(original.href).not.toBe(originalHref);
      expect(new URL(original.href).searchParams.get("v")).toBe("17");
      expect(original.disabled).toBeFalsy();
      expect(saved.media === "not all" || !saved.parentNode).toBe(true);
    } finally {
      query.mockRestore();
      vi.useRealTimers();
    }
  });

  it.each([
    ["[width:43px]", ""],
    ["lg:hover:[opacity:0.62]", ":hover"],
  ])(
    "rechecks stale CSS and activates the compiled selector for %s",
    async (name, suffix) => {
      vi.useFakeTimers();
      const host = document.createElement("div");
      const query = vi
        .spyOn(document, "querySelectorAll")
        .mockImplementationOnce(host.querySelectorAll.bind(host));
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "/_next/static/site.css";
      host.append(link);
      const rules = (selectorText: string) => ({
        cssRules: [{ selectorText }],
      });
      Object.defineProperty(link, "sheet", { value: rules(".small") });
      try {
        refreshSavedStyles(document, "job", [
          { after: [name], before: ["small"], imageSrc: "/mark.svg" },
        ]);
        const copy = link.nextElementSibling as HTMLLinkElement;
        Object.defineProperty(copy, "isConnected", { value: true });
        Object.defineProperty(copy, "sheet", {
          configurable: true,
          value: rules(".small"),
        });
        copy.dispatchEvent(new Event("load"));
        await vi.advanceTimersByTimeAsync(500);
        expect(copy.href).toContain("__weblab_css=job-1");
        Object.defineProperty(copy, "sheet", {
          value: rules(`.${CSS.escape(name)}${suffix}`),
        });
        copy.dispatchEvent(new Event("load"));
        expect(copy.media).not.toBe("not all");
        await vi.advanceTimersByTimeAsync(1000);
        expect(copy.href).toContain("__weblab_css=job-1");
      } finally {
        query.mockRestore();
        vi.useRealTimers();
      }
    }
  );

  it("keeps a correctly updated frame with extra client-only siblings", () => {
    const tokens = new Set(["lg:new"]);
    const expected = ["0:h1 lg:new", "0:footer"];
    expect(matchesSavedShape([...expected, "0:aside"], expected, tokens)).toBe(
      true
    );
    expect(
      matchesSavedShape(["0:h1", "0:footer", "0:aside"], expected, tokens)
    ).toBe(false);
  });
  it("uses the saved class delta immediately and undoes it without removing runtime classes", () => {
    const node = document.createElement("h1");
    document.body.append(node);
    node.className = "title revealed";
    applySavedClasses(node, ["title"], ["title", "lg:new"]);
    expect(node.className).toBe("title revealed lg:new");
    applySavedClasses(node, ["title", "lg:new"], ["title"]);
    expect(node.className).toBe("title revealed");
    node.remove();
  });
  it("detects a stale saved class while ignoring unrelated client-side classes", () => {
    const tracked = changedClasses([
      {
        file: "hero.tsx",
        patch:
          '-<h1 className="title">\n+<h1 className="title lg:[color:red]">',
      },
    ]);
    expect([...tracked]).toEqual(["lg:[color:red]"]);
    const render = (classes: string) =>
      pageShape(body(`<h1 class="${classes}"></h1>`), tracked);
    expect(render("title revealed")).not.toEqual(
      render("title lg:[color:red]")
    );
    expect(render("title lg:[color:red] revealed")).toEqual(
      render("title lg:[color:red]")
    );
  });

  it("lists the page's elements by depth and tag", () => {
    expect(pageShape(body("<main><p>a</p><hr></main>"))).toEqual([
      "0:main",
      "1:p",
      "1:hr",
    ]);
  });

  it("leaves out scripts, framework chrome, streamed fragments and the editor", () => {
    const page = body(
      '<main><p>a</p></main><script>1</script><nextjs-portal></nextjs-portal><div hidden id="S:0"><p></p></div><div class="__airship-x"></div><div id="__airship-root"></div>'
    );
    expect(pageShape(page)).toEqual(["0:main", "1:p"]);
  });

  it("does not look inside a code embed, whose script may change it", () => {
    const page = body(
      '<div data-weblab-embed=""><p id="booking">Ready</p><span></span></div>'
    );
    expect(pageShape(page)).toEqual(["0:div"]);
  });

  it("notices a component instance that was detached in the file", () => {
    const canvas = pageShape(
      body('<main><div data-weblab-component="WorkCard"></div></main>')
    );
    expect(canvas).toEqual(["0:main", "1:div#WorkCard"]);
    expect(sameShape(canvas, pageShape(body("<main><div></div></main>")))).toBe(
      false
    );
  });

  it("tells a page with an extra block from the file's", () => {
    const canvas = pageShape(body("<main><p></p><form></form></main>"));
    const server = pageShape(body("<main><p></p></main>"));
    expect(sameShape(canvas, server)).toBe(false);
    expect(sameShape(server, pageShape(body("<main><p></p></main>")))).toBe(
      true
    );
  });
});

/** A same-origin frame whose "server" answers with `serverHtml`. */
function frameWith(canvasHtml: string, serverHtml: string) {
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  const view = iframe.contentWindow as Window;
  const doc = iframe.contentDocument as Document;
  doc.body.innerHTML = canvasHtml;
  view.fetch = vi.fn(async () => new Response(serverHtml)) as typeof fetch;
  return { doc, iframe, view };
}

// A committed host for source-mapping fixtures. Real React commits, keys
// and multiple roots are exercised through the save-status tests.
function hostLabel(node: Element, value: string) {
  const props = { children: value };
  const root = { tag: 3, return: null, key: null, stateNode: {} };
  Object.assign(root.stateNode, { current: root });
  const fiber = Reflect.get(node, "__reactFiber$fixture") ?? {
    tag: 5,
    stateNode: node,
    key: null,
    return: root,
  };
  fiber.memoizedProps = props;
  Object.assign(node, {
    __reactFiber$fixture: fiber,
    __reactProps$fixture: props,
  });
  node.textContent = value;
}
function captureOrigin(node: Element, source: { file: string; line: number }) {
  const preview = node.textContent;
  hostLabel(node, "Same");
  node.textContent = preview;
  return captureTextOrigins(node, source);
}
describe("syncFrame", () => {
  it("reloads instead of applying a sole footer image receipt to a sole header image", async () => {
    const { doc, iframe } = frameWith(
      '<header><img src="/mark.svg" class="small"></header>',
      '<footer><img src="/mark.svg" class="large"></footer>'
    );
    try {
      const reload = vi.fn();
      const tracked = new Set(["large"]);
      const read = sharedShapes(tracked, [
        { before: ["small"], after: ["large"], imageSrc: "/mark.svg" },
      ]);
      const result = await syncFrame(
        iframe,
        new AbortController().signal,
        reload,
        read,
        tracked
      );
      expect(doc.querySelector("header img")?.className).toBe("small");
      expect(result).toBe("reloaded");
      expect(reload).toHaveBeenCalledWith(iframe);
    } finally {
      iframe.remove();
    }
  });

  it("reloads when the saved footer class cannot be aligned to its original position", async () => {
    const { doc, iframe } = frameWith(
      '<footer><div class="footer_inner"></div><div class="wide"></div></footer>',
      '<footer><div></div><div class="footer_inner wide"></div></footer>'
    );
    try {
      const reload = vi.fn();
      const tracked = new Set(["wide"]);
      const read = sharedShapes(tracked, [
        { before: ["footer_inner"], after: ["footer_inner", "wide"] },
      ]);
      expect(
        await syncFrame(
          iframe,
          new AbortController().signal,
          reload,
          read,
          tracked
        )
      ).toBe("reloaded");
      expect(reload).toHaveBeenCalledOnce();
      expect(doc.querySelector("footer div")?.className).toBe("footer_inner");
    } finally {
      iframe.remove();
    }
  });

  it("keeps the saved footer class until the server confirms Undo removed it", async () => {
    const html = '<footer><div class="footer_inner wide"></div></footer>';
    const { doc, iframe, view } = frameWith(html, html);
    try {
      const read = sharedShapes(new Set(["wide"]), [
        {
          after: ["footer_inner"],
          before: ["footer_inner", "wide"],
        },
      ]);
      expect(await read(view)).toBeNull();
      expect(
        doc.querySelector(".footer_inner")?.classList.contains("wide")
      ).toBe(true);
    } finally {
      iframe.remove();
    }
  });

  const label = (id: string, value: string) =>
    `<span data-item="${id}" class="label">${value}</span>`;
  const source = { column: 8, file: "labels.tsx", line: 12 };
  const receipt = {
    after: "Saved",
    before: "Same",
    classes: ["label"],
    source,
    tagName: "span",
  };

  it.each([
    ["unique text", label("A", "Same"), label("A", "Saved")],
    [
      "a reordered stale sibling",
      label("B", "Same") + label("A", "Hydrated"),
      label("A", "Saved") + label("B", "Other"),
    ],
    [
      "an already updated selection",
      label("B", "Same") + label("A", "Saved"),
      label("A", "Saved") + label("B", "Other"),
    ],
    [
      "duplicate labels",
      label("B", "Same") + label("A", "Same"),
      label("A", "Saved") + label("B", "Same"),
    ],
  ])(
    "reconciles %s in place using the edited node",
    async (_name, live, server) => {
      const { doc, iframe, view } = frameWith(live, server);
      Object.assign(view, {
        __airshipFrame: {
          elementSource: async (el: Element) =>
            el.getAttribute("data-item") === "A"
              ? source
              : { ...source, line: 22 },
        },
      });
      try {
        const target = doc.querySelector('[data-item="A"]');
        if (!target) {
          throw new Error("Missing selected test label");
        }
        const other = doc.querySelector('[data-item="B"]');
        const original = other?.outerHTML;
        const reload = vi.fn();
        const text = {
          ...receipt,
          origins: captureOrigin(target, source),
        };
        hostLabel(target, receipt.after);
        expect(
          await syncTextFrame(iframe, new AbortController().signal, reload, [
            text,
          ])
        ).toBe("in-sync");
        expect(target.textContent).toBe("Saved");
        expect(other?.outerHTML).toBe(original);
        expect(reload).not.toHaveBeenCalled();
      } finally {
        iframe.remove();
      }
    }
  );

  it.each([
    ["Save", "Same", "Saved"],
    ["Undo", "Saved", "Same"],
  ])(
    "reloads once on %s after React reuses the selected span for B",
    async (_, before, after) => {
      const saved = label("A", after) + label("B", "Other");
      const { doc, iframe, view } = frameWith(
        label("A", before) + label("B", "Other"),
        saved
      );
      try {
        Object.assign(view, {
          __airshipFrame: { elementSource: async () => source },
        });
        const selected = doc.querySelector("span");
        if (!selected) {
          throw new Error("Missing first label");
        }
        const origins = captureOrigin(selected, source);
        await origins.get(doc);
        // No DOM node moves: React repurposes both existing list positions.
        selected.setAttribute("data-item", "B");
        selected.textContent = "Other";
        const sibling = selected.nextElementSibling;
        if (!sibling) {
          throw new Error("Missing second label");
        }
        sibling.setAttribute("data-item", "A");
        sibling.textContent = before;
        const reload = vi.fn(() => {
          expect(selected.textContent).toBe("Other");
          expect(sibling.textContent).toBe(before);
          doc.body.innerHTML = saved;
          iframe.dispatchEvent(new Event("load"));
          return true;
        });
        const text = { ...receipt, after, before, origins };
        expect(
          await syncTextFrame(iframe, new AbortController().signal, reload, [
            text,
          ])
        ).toBe("not verified");
        expect(reload).toHaveBeenCalledOnce();
        expect(view.fetch).not.toHaveBeenCalled();
        expect(doc.querySelector('[data-item="A"]')?.textContent).toBe(after);
        expect(doc.querySelector('[data-item="B"]')?.textContent).toBe("Other");
      } finally {
        iframe.remove();
      }
    }
  );

  const listItem = (id: string, value: string) =>
    `<li data-item="${id}"><span class="label">${value}</span></li>`;
  const originalList = listItem("A", "Same") + listItem("B", "Same");
  const savedA = listItem("A", "Saved") + listItem("B", "Same");
  const reorderedA = listItem("B", "Same") + listItem("A", "Saved");
  const savedB = listItem("B", "Saved") + listItem("A", "Same");

  it.each([
    ["right parent after reorder", reorderedA, reorderedA, "not verified"],
    ["wrong parent in both responses", savedB, savedB, "not verified"],
    [
      "both identified items changed",
      listItem("A", "Saved") + listItem("B", "Saved"),
      listItem("A", "Saved") + listItem("B", "Saved"),
      "not verified",
    ],
    [
      "wrong parent only in the served response",
      savedA,
      savedB,
      "not verified",
    ],
  ])(
    "leaves repeated spans unverified after reload: %s",
    async (_name, live, served, expected) => {
      const { doc, iframe, view } = frameWith(
        `<ul>${originalList}</ul>`,
        `<ul>${served}</ul>`
      );
      try {
        Object.assign(view, {
          __airshipFrame: {
            elementSource: async (el: Element) =>
              el.localName === "span" ? source : null,
          },
        });
        const selected = doc.querySelector("span");
        if (!selected) {
          throw new Error("Missing selected span");
        }
        const origins = captureOrigin(selected, source);
        const reload = vi.fn(() => {
          doc.body.innerHTML = `<ul>${live}</ul>`;
          iframe.dispatchEvent(new Event("load"));
          return true;
        });
        expect(
          await syncTextFrame(iframe, new AbortController().signal, reload, [
            {
              ...receipt,
              origins,
            },
          ])
        ).toBe(expected);
        expect(reload).toHaveBeenCalledOnce();
      } finally {
        iframe.remove();
      }
    }
  );

  it.each([
    { name: "unkeyed repeated labels", partial: false, wrap: false },
    {
      name: "unkeyed labels with a wrapper in slot two",
      partial: false,
      wrap: true,
    },
    { name: "only slot one mapped", partial: true, wrap: false },
  ])(
    "leaves a reordered list unverified with $name",
    async ({ partial, wrap }) => {
      const row = (name: string, value: string, second: boolean) => {
        const label = `<span>${value}</span>`;
        return `<li><b>${name}</b>${second && wrap ? `<div>${label}</div>` : label}</li>`;
      };
      const before = row("A", "Same", false) + row("B", "Same", true);
      const wrong = row("B", "Saved", false) + row("A", "Same", true);
      const { doc, iframe, view } = frameWith(
        `<ul id="list">${before}</ul>`,
        `<ul id="list">${wrong}</ul>`
      );
      try {
        Object.assign(view, {
          __airshipFrame: {
            elementSource: async (el: Element) =>
              el.localName === "span" &&
              (!partial || el === doc.querySelector("span"))
                ? source
                : null,
          },
        });
        const origins = captureOrigin(doc.querySelector("span")!, source);
        await origins.get(doc);
        doc.querySelector("ul")!.innerHTML = wrong;
        const reload = vi.fn(() => {
          doc.querySelector("ul")!.innerHTML = wrong;
          iframe.dispatchEvent(new Event("load"));
          return true;
        });
        expect(
          await syncTextFrame(iframe, new AbortController().signal, reload, [
            {
              ...receipt,
              origins,
            },
          ])
        ).toBe("not verified");
        expect(reload).toHaveBeenCalledOnce();
        expect(doc.querySelectorAll("span")[1]?.textContent).toBe("Same");
      } finally {
        iframe.remove();
      }
    }
  );

  it.each([
    { name: "row-index IDs", otherTag: "span" },
    { name: "an unmapped div in the other row", otherTag: "div" },
  ])("does not confirm a swapped record with $name", async ({ otherTag }) => {
    const row = (index: number, item: string, tag: string, value: string) =>
      `<li id="row-${index}"><b>${item}</b><${tag}>${value}</${tag}></li>`;
    const before = row(0, "A", "span", "Same") + row(1, "B", otherTag, "Same");
    const wrong = row(0, "B", "span", "Saved") + row(1, "A", otherTag, "Same");
    const { doc, iframe, view } = frameWith(before, wrong);
    try {
      Object.assign(view, {
        __airshipFrame: {
          elementSource: async (el: Element) =>
            el.localName === "span" ? source : null,
        },
      });
      const origins = captureOrigin(doc.querySelector("span")!, source);
      await origins.get(doc);
      doc.body.innerHTML = wrong;
      const reload = vi.fn(() => {
        doc.body.innerHTML = wrong;
        iframe.dispatchEvent(new Event("load"));
        return true;
      });
      expect(
        await syncTextFrame(iframe, new AbortController().signal, reload, [
          {
            ...receipt,
            origins,
          },
        ])
      ).toBe("not verified");
      expect(reload).toHaveBeenCalledOnce();
      expect(doc.querySelector("#row-1")?.lastElementChild?.textContent).toBe(
        "Same"
      );
    } finally {
      iframe.remove();
    }
  });

  it("rejects a slot identifier that contradicts the selected record identifier", async () => {
    const before =
      '<li data-key="A"><span id="slot">Same</span></li><li><span>Same</span></li>';
    const after =
      '<li><span id="slot">Saved</span></li><li data-key="A"><span>Same</span></li>';
    const { doc, iframe, view } = frameWith(before, after);
    try {
      Object.assign(view, {
        __airshipFrame: {
          elementSource: async (el: Element) =>
            el.localName === "span" ? source : null,
        },
      });
      const origins = captureOrigin(doc.querySelector("span")!, source);
      const reload = () => {
        doc.body.innerHTML = after;
        iframe.dispatchEvent(new Event("load"));
        return true;
      };
      expect(
        await syncTextFrame(iframe, new AbortController().signal, reload, [
          {
            ...receipt,
            origins,
          },
        ])
      ).toBe("not verified");
    } finally {
      iframe.remove();
    }
  });

  it("updates a unique source in place without an identifier", async () => {
    const { doc, iframe, view } = frameWith(
      "<p><span>Same</span></p>",
      "<p><span>Saved</span></p>"
    );
    try {
      Object.assign(view, {
        __airshipFrame: {
          elementSource: async (el: Element) =>
            el.localName === "span" ? source : null,
        },
      });
      const node = doc.querySelector("span")!;
      const reload = vi.fn();
      const origins = captureOrigin(node, source);
      hostLabel(node, receipt.after);
      expect(
        await syncTextFrame(iframe, new AbortController().signal, reload, [
          {
            ...receipt,
            origins,
          },
        ])
      ).toBe("in-sync");
      expect(node.textContent).toBe("Saved");
      expect(reload).not.toHaveBeenCalled();
    } finally {
      iframe.remove();
    }
  });

  it("updates a uniquely mapped label beside an unmapped span in place", async () => {
    const sibling = '<span class="label">Same</span>';
    const { doc, iframe, view } = frameWith(
      sibling + sibling,
      '<span class="label">Saved</span>' + sibling
    );
    try {
      const target = doc.querySelector("span");
      if (!target) {
        throw new Error("Missing mapped span");
      }
      Object.assign(view, {
        __airshipFrame: {
          elementSource: async (el: Element) => (el === target ? source : null),
        },
      });
      const reload = vi.fn(() => false);
      const origins = captureOrigin(target, source);
      hostLabel(target, receipt.after);
      expect(
        await syncTextFrame(iframe, new AbortController().signal, reload, [
          {
            ...receipt,
            origins,
          },
        ])
      ).toBe("in-sync");
      expect(target.textContent).toBe("Saved");
      expect(target.nextElementSibling?.textContent).toBe("Same");
      expect(reload).not.toHaveBeenCalled();
    } finally {
      iframe.remove();
    }
  });

  it.each([
    "stale response",
    "wrong index",
    "missing source",
    "unresolved sibling",
  ])(
    "cannot verify a repeated location after one reload with %s",
    async (failure) => {
      const old = label("A", "Same") + label("B", "Other");
      const saved = label("A", "Saved") + label("B", "Other");
      const { doc, iframe, view } = frameWith(
        old,
        failure === "stale response" ? old : saved
      );
      try {
        const resolve = vi.fn(
          async (_el: Element): Promise<typeof source | null> => source
        );
        Object.assign(view, { __airshipFrame: { elementSource: resolve } });
        const selected = doc.querySelector("span");
        if (!selected) {
          throw new Error("Missing first label");
        }
        const origins = captureOrigin(selected, source);
        await origins.get(doc);
        const reload = vi.fn(() => {
          doc.body.innerHTML =
            failure === "wrong index"
              ? label("B", "Saved") + label("A", "Same")
              : saved;
          if (failure === "missing source") {
            resolve.mockResolvedValue(null);
          }
          if (failure === "unresolved sibling") {
            resolve.mockImplementation(async (el) =>
              el.getAttribute("data-item") === "A" ? source : null
            );
          }
          iframe.dispatchEvent(new Event("load"));
          return true;
        });
        expect(
          await syncTextFrame(iframe, new AbortController().signal, reload, [
            {
              ...receipt,
              origins,
            },
          ])
        ).toBe("not verified");
        expect(reload).toHaveBeenCalledOnce();
      } finally {
        iframe.remove();
      }
    }
  );

  it.each(["Saved", "Still stale", undefined])(
    "leaves a replaced node unverified even when it returns as %s",
    async (reloadedText) => {
      const { doc, iframe, view } = frameWith(
        label("A", "Same"),
        label("A", "Saved") + label("B", "Saved")
      );
      try {
        Object.assign(view, {
          __airshipFrame: {
            elementSource: async (el: Element) =>
              el.getAttribute("data-item") === "A"
                ? source
                : { ...source, line: 22 },
          },
        });
        const selected = doc.querySelector("span");
        if (!selected) {
          throw new Error("Missing selected span");
        }
        const origins = captureOrigin(selected, source);
        await origins.get(doc);
        doc.body.innerHTML = label("B", "Saved");
        const reload = vi.fn(() => {
          if (reloadedText !== undefined) {
            doc.body.insertAdjacentHTML("afterbegin", label("A", reloadedText));
          }
          iframe.dispatchEvent(new Event("load"));
          return true;
        });
        expect(
          await syncTextFrame(iframe, new AbortController().signal, reload, [
            {
              ...receipt,
              origins,
            },
          ])
        ).toBe("not verified");
        expect(reload).toHaveBeenCalledOnce();
      } finally {
        iframe.remove();
      }
    }
  );

  it("leaves a missing mapping unverified even when a reload provides it", async () => {
    const saved = label("A", "Saved");
    const { doc, iframe, view } = frameWith(label("A", "Same"), saved);
    try {
      const selected = doc.querySelector("span");
      if (!selected) {
        throw new Error("Missing selected span");
      }
      const origins = captureOrigin(selected, source);
      const reload = vi.fn(() => {
        expect(selected.textContent).toBe("Same");
        Object.assign(view, {
          __airshipFrame: { elementSource: async () => source },
        });
        doc.body.innerHTML = saved;
        iframe.dispatchEvent(new Event("load"));
        return true;
      });
      expect(
        await syncTextFrame(iframe, new AbortController().signal, reload, [
          {
            ...receipt,
            origins,
          },
        ])
      ).toBe("not verified");
      expect(reload).toHaveBeenCalledOnce();
      expect(view.fetch).not.toHaveBeenCalled();
    } finally {
      iframe.remove();
    }
  });

  it("reloads when a different tag shares the source of the only span", async () => {
    const old = `${label("A", "Same")}<button>Other</button>`;
    const saved = `${label("A", "Saved")}<button>Other</button>`;
    const { doc, iframe, view } = frameWith(old, saved);
    try {
      Object.assign(view, {
        __airshipFrame: { elementSource: async () => source },
      });
      const selected = doc.querySelector("span");
      if (!selected) {
        throw new Error("Missing selected span");
      }
      const origins = captureOrigin(selected, source);
      const reload = vi.fn(() => {
        expect(selected.textContent).toBe("Same");
        doc.body.innerHTML = saved;
        iframe.dispatchEvent(new Event("load"));
        return true;
      });
      expect(
        await syncTextFrame(iframe, new AbortController().signal, reload, [
          {
            ...receipt,
            origins,
          },
        ])
      ).toBe("not verified");
      expect(reload).toHaveBeenCalledOnce();
    } finally {
      iframe.remove();
    }
  });

  it("does not accept a pre-save server response as proof that the canvas is current", async () => {
    const old = '<main><h1 class="hero">Title</h1></main>';
    const saved = '<main><h1 class="hero saved">Title</h1></main>';
    const { doc, iframe, view } = frameWith(old, old);
    view.fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(old))
      .mockResolvedValueOnce(new Response(saved));
    const read = sharedShapes(new Set(["saved"]), [
      { after: ["hero", "saved"], before: ["hero"] },
    ]);
    expect(await read(view)).toContain("1:h1 saved");
    expect(doc.querySelector("h1")?.classList.contains("saved")).toBe(true);
    expect(view.fetch).toHaveBeenCalledTimes(2);
    iframe.remove();
  });

  it("restores an unchanged image on another route which uses the same asset", async () => {
    const html = '<img src="/mark.svg" class="small">';
    const { doc, iframe, view } = frameWith(html, html);
    const read = sharedShapes(new Set(["large"]), [
      { after: ["large"], before: ["small"], imageSrc: "/mark.svg" },
    ]);
    expect(await read(view)).toBeNull();
    expect(doc.querySelector("img")?.className).toBe("small");
    iframe.remove();
  });

  it("keeps a different route's image intact across a failed refresh", async () => {
    const html =
      '<header><img src="/mark.svg" class="small"></header><footer><img src="/mark.svg" class="large"></footer>';
    const { doc, iframe, view } = frameWith(html, html);
    try {
      view.fetch = vi
        .fn()
        .mockResolvedValueOnce(new Response("", { status: 503 }))
        .mockImplementation(async () => new Response(html));
      const updates = [
        { before: ["small"], after: ["large"], imageSrc: "/mark.svg" },
      ];
      expect(await sharedShapes(undefined, updates)(view)).toBeNull();
      expect(await sharedShapes(undefined, updates)(view)).toBeNull();
      expect(view.fetch).toHaveBeenCalledTimes(3);
      expect(doc.querySelector("img")?.className).toBe("small");
    } finally {
      iframe.remove();
    }
  });

  it("requires the served header to confirm an already applied local edit", async () => {
    const old =
      '<header><img src="/mark.svg" class="small"></header><footer><img src="/mark.svg" class="large"></footer>';
    const { iframe, view } = frameWith(old.replace("small", "large"), old);
    try {
      expect(
        await sharedShapes(undefined, [
          { before: ["small"], after: ["large"], imageSrc: "/mark.svg" },
        ])(view)
      ).toBeNull();
      expect(view.fetch).toHaveBeenCalledTimes(2);
    } finally {
      iframe.remove();
    }
  });

  it("applies the receipt only when the header itself changes in the fresh response", async () => {
    const old =
      '<header><img src="/mark.svg" class="small"></header><footer><img src="/mark.svg" class="large"></footer>';
    const { doc, iframe, view } = frameWith(old, old);
    try {
      view.fetch = vi
        .fn()
        .mockResolvedValueOnce(new Response(old))
        .mockResolvedValueOnce(new Response(old.replace("small", "large")));
      await sharedShapes(undefined, [
        { before: ["small"], after: ["large"], imageSrc: "/mark.svg" },
      ])(view);
      expect(view.fetch).toHaveBeenCalledTimes(2);
      expect(doc.querySelector("header img")?.className).toBe("large");
    } finally {
      iframe.remove();
    }
  });

  it("waits for the route to confirm the saved static image", async () => {
    const { doc, iframe, view } = frameWith(
      '<header><span class="logo"></span></header><footer><img class="logo" src="/wordmark.svg"></footer>',
      ""
    );
    let respond!: (res: Response) => void;
    view.fetch = () =>
      new Promise((resolve) => {
        respond = resolve;
      });
    const read = sharedShapes(new Set(["wide"]), [
      { after: ["wide"], before: ["logo"], imageSrc: "/wordmark.svg" },
    ]);
    const result = read(view);
    expect(doc.querySelector("img")?.className).toBe("logo");
    expect(doc.querySelector("span")?.className).toBe("logo");
    respond(
      new Response(
        doc.body.innerHTML.replace('class="logo" src=', 'class="wide" src=')
      )
    );
    await result;
    expect(doc.querySelector("img")?.className).toBe("wide");
    iframe.remove();
  });

  it("does nothing when the canvas already matches", async () => {
    const { iframe } = frameWith(
      "<main><p></p></main>",
      "<main><p></p></main>"
    );
    const reload = vi.fn();
    const result = await syncFrame(
      iframe,
      new AbortController().signal,
      reload
    );
    expect(result).toBe("in-sync");
    expect(reload).not.toHaveBeenCalled();
    iframe.remove();
  });

  it("asks the page's router for a fresh render first", async () => {
    const { doc, iframe, view } = frameWith(
      "<main><p></p><form></form></main>",
      "<main><p></p></main>"
    );
    const refresh = vi.fn(() => doc.querySelector("form")?.remove());
    (view as unknown as { nd: unknown }).nd = { router: { refresh } };
    const reload = vi.fn();
    const result = await syncFrame(
      iframe,
      new AbortController().signal,
      reload
    );
    expect(refresh).toHaveBeenCalledOnce();
    expect(result).toBe("refreshed");
    expect(reload).not.toHaveBeenCalled();
    iframe.remove();
  });

  it("refreshes a missing saved class through the public Next router", async () => {
    const { doc, iframe, view } = frameWith(
      "<main><h1></h1></main>",
      '<main><h1 class="saved"></h1></main>'
    );
    const refresh = vi.fn(() =>
      doc.querySelector("h1")?.classList.add("saved")
    );
    (view as unknown as { next: unknown }).next = { router: { refresh } };
    const tokens = new Set(["saved"]);
    const done = syncFrame(
      iframe,
      new AbortController().signal,
      vi.fn(),
      sharedShapes(tokens),
      tokens
    );
    expect(await done).toBe("refreshed");
    expect(refresh).toHaveBeenCalledOnce();
    iframe.remove();
  });

  it("does not render a frame again when it already has the saved classes", async () => {
    const html = '<main><h1 class="saved"></h1></main>';
    const { iframe, view } = frameWith(html, html);
    const refresh = vi.fn();
    (view as unknown as { next: unknown }).next = { router: { refresh } };
    const tokens = new Set(["saved"]);
    expect(
      await syncFrame(
        iframe,
        new AbortController().signal,
        vi.fn(),
        sharedShapes(tokens),
        tokens
      )
    ).toBe("in-sync");
    expect(refresh).not.toHaveBeenCalled();
    iframe.remove();
  });

  it("clears an editor preview left behind", async () => {
    const { iframe } = frameWith(
      `<main><p></p><hr ${PREVIEW_MARK}="0"></main>`,
      "<main><p></p></main>"
    );
    const reload = vi.fn();
    const result = await syncFrame(
      iframe,
      new AbortController().signal,
      reload
    );
    expect(result).toBe("previews-cleared");
    expect(reload).not.toHaveBeenCalled();
    iframe.remove();
  });

  it("reloads the frame only as a last resort", async () => {
    const { iframe } = frameWith(
      "<main><p></p></main>",
      "<main><p></p><hr></main>"
    );
    const reload = vi.fn();
    const result = await syncFrame(
      iframe,
      new AbortController().signal,
      reload
    );
    expect(result).toBe("reloaded");
    expect(reload).toHaveBeenCalledWith(iframe);
    iframe.remove();
  });
});

describe("serverMissed", () => {
  it("is true only while the server still serves the page from before the save", async () => {
    const { iframe, view } = frameWith(
      "<main><p></p></main>",
      "<main><p></p></main><script>self.__x = 1</script>"
    );
    const before = Promise.resolve({
      href: view.location.href,
      print: "<main><p></p></main>",
    });
    expect(await serverMissed(view, before)).toBe(true);
    view.fetch = vi.fn(
      async () => new Response("<main><p></p><hr></main>")
    ) as typeof fetch;
    expect(await serverMissed(view, before)).toBe(false);
    // Nothing known from before the save: never guess.
    expect(await serverMissed(view, null)).toBe(false);
    iframe.remove();
  });
});
