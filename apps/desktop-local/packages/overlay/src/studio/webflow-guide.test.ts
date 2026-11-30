import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cls } from "../dom";
import { ALL_COMMANDS, type CommandId } from "../keys/catalog";
import { keys } from "../keys/registry";
import { mountPopoverHost } from "../popover-host";
import {
  closeWebflowGuide,
  DIFFERENCES,
  KEYS,
  NOT_YET,
  openWebflowGuide,
  PLACES,
  placeName,
  type ShowTarget,
  webflowGuideOpen,
} from "./webflow-guide";

/*
 * "Coming from Webflow". The rows are copy, but copy that makes claims about
 * the editor, so the claims that name a key or a command are checked against
 * the catalog here: if ⇧A stops wrapping in flex, the sheet must change too.
 */

function keysOf(id: CommandId): readonly string[] {
  const spec = ALL_COMMANDS.find((c) => c.id === id);
  if (!spec) {
    throw new Error(`No command ${id}`);
  }
  return spec.keys;
}

function sheet(): HTMLElement {
  const found = document.querySelector<HTMLElement>(
    '[aria-label="Coming from Webflow"]'
  );
  if (!found) {
    throw new Error("The guide is not open.");
  }
  return found;
}

/** A note on a Webflow key Studio binds to something else says what. */
const SAYS_WHAT_IT_DOES = /wraps|Arrows/;

const shown: ShowTarget[] = [];
const everywhere = {
  can: () => true,
  show: (t: ShowTarget) => {
    shown.push(t);
  },
};

beforeEach(() => {
  document.body.replaceChildren();
  mountPopoverHost(document.body);
  shown.length = 0;
});

afterEach(() => {
  closeWebflowGuide();
  keys.destroy();
  document.body.replaceChildren();
});

describe("the rows", () => {
  it("names only commands the catalog has", () => {
    const ids = new Set(ALL_COMMANDS.map((c) => c.id));
    for (const row of KEYS) {
      if (row.studio) {
        expect(ids.has(row.studio)).toBe(true);
      }
      // Every row says something on both sides.
      expect(row.studio || row.studioNote).toBeTruthy();
      expect(row.webflow?.length || row.webflowNote).toBeTruthy();
    }
  });

  it("tells the truth about the keys it says Studio uses differently", () => {
    expect(keysOf("element.wrapFlex")).toContain("shift+a");
    expect(keysOf("tool.hand")).toContain("h");
    expect(keysOf("element.nudge")).toContain("arrowup");
    expect(keysOf("element.add")).toContain("a");
    expect(keysOf("help.palette")).toContain("mod+k");
    // And Studio binds none of the Webflow panel keys it says have no key.
    for (const row of KEYS.filter((r) => r.studioNote?.startsWith("No key"))) {
      for (const chord of row.webflow ?? []) {
        const bound = ALL_COMMANDS.filter(
          (c) => c.keys.includes(chord) && !c.where && !c.allowWhileTyping
        );
        // ⇧A and ↑ are bound, to something else; the note says what.
        if (bound.length) {
          expect(row.studioNote).toMatch(SAYS_WHAT_IT_DOES);
        }
      }
    }
  });

  it("marks what Studio only has as a later release, and points at it", () => {
    const row = (w: string) => PLACES.find((r) => r.webflow === w);
    expect(row("CMS")?.studio).toBe(NOT_YET);
    expect(row("CMS")?.show).toEqual({ rail: "cms" });
    expect(row("Interactions")?.later).toBe(true);
    expect(row("Interactions")?.show).toEqual({ right: "interactions" });
    expect(row("Element settings")?.show).toEqual({ right: "settings" });
  });

  it("names the place each Show me opens", () => {
    expect(placeName({ left: "layers" })).toBe("Navigator");
    expect(placeName({ heading: "Utility pages", left: "pages" })).toBe(
      "Utility pages"
    );
    expect(placeName({ part: "state", right: "edit" })).toBe("State in Style");
    expect(placeName({ run: "publish" })).toBe("Publish panel");
  });

  it("gives every row that names a Studio place a Show me", () => {
    for (const row of PLACES) {
      if (row.studio !== NOT_YET && row.webflow !== "Code export") {
        expect(row.show, row.webflow).toBeDefined();
      }
    }
  });
});

describe("the sheet", () => {
  it("opens with its three sections", () => {
    openWebflowGuide(everywhere);
    const heads = [...sheet().querySelectorAll(`.${cls("sc-head")}`)].map(
      (h) => h.textContent
    );
    expect(heads).toEqual([
      "Where things are",
      "Shortcuts",
      "What works differently",
    ]);
    expect(sheet().querySelectorAll(`.${cls("wf-place")}`)).toHaveLength(
      PLACES.length
    );
    expect(sheet().querySelectorAll(`.${cls("wf-key")}`)).toHaveLength(
      KEYS.length
    );
    expect(sheet().querySelectorAll(`.${cls("wf-diff")}`)).toHaveLength(
      DIFFERENCES.length
    );
  });

  it("renders Studio's chords from the registry, and Webflow's beside them", () => {
    openWebflowGuide(everywhere);
    const add = sheet().querySelector('[data-action="Add"]');
    const chips = (part: string) =>
      [...(add?.querySelectorAll(`.${part} .${cls("key")}`) ?? [])].map(
        (k) => k.textContent
      );
    expect(chips(cls("wf-wkeys"))).toEqual(["A"]);
    expect(chips(cls("wf-studio-keys"))).toContain("A");
    expect(chips(cls("wf-studio-keys"))).toContain("E");
  });

  it("closes and runs the row's target on Show me", () => {
    openWebflowGuide(everywhere);
    const row = sheet().querySelector('[data-webflow="Navigator"]');
    row?.querySelector<HTMLButtonElement>(`.${cls("wf-show")}`)?.click();
    expect(webflowGuideOpen()).toBe(false);
    expect(shown).toEqual([{ left: "layers" }]);
  });

  it("leaves Show me off a row whose place is not here", () => {
    openWebflowGuide({
      can: (t) => !("run" in t && t.run === "publish"),
      show: () => undefined,
    });
    const publish = sheet().querySelector('[data-webflow="Publish"]');
    expect(publish?.querySelector(`.${cls("wf-show")}`)).toBeNull();
    const pages = sheet().querySelector('[data-webflow="Pages"]');
    expect(pages?.querySelector(`.${cls("wf-show")}`)).not.toBeNull();
  });

  it("reopens where the reader left it after Show me", () => {
    openWebflowGuide(everywhere);
    const body = () =>
      sheet().querySelector<HTMLElement>(`.${cls("sc-body")}`) as HTMLElement;
    body().scrollTop = 300;
    body().dispatchEvent(new Event("scroll"));
    sheet()
      .querySelector<HTMLButtonElement>(
        `[data-webflow="Pages"] .${cls("wf-show")}`
      )
      ?.click();
    expect(webflowGuideOpen()).toBe(false);
    openWebflowGuide(everywhere);
    expect(body().scrollTop).toBe(300);
  });

  it("toggles closed when opened again", () => {
    openWebflowGuide(everywhere);
    openWebflowGuide(everywhere);
    expect(webflowGuideOpen()).toBe(false);
  });
});
