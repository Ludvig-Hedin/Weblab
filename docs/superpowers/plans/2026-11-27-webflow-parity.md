---
stage: accepted
priority: P1
owner:
created: 2026-11-27
artifact: docs/superpowers/plans/assets/2026-11-27-webflow-parity.html
prototype: docs/superpowers/plans/assets/2026-11-27-webflow-parity-directions.html
base: origin/main
---

# Webflow parity: edit a Next.js site the way Webflow designers already work

## 1. Summary

| | |
|---|---|
| What | Weblab gets the Webflow Designer's core (style panel, classes and combo classes, states, breakpoints, navigator, components) and imports a Webflow site as a Next.js project that looks and behaves like the original. |
| Why now | Many pieces exist but are switched off (`src/lib/editor-scope.ts`): components, interactions, CMS, advanced CSS, assets. Webflow caps CMS, breakpoints, hosting and code, and is itself moving toward code (AI code components, 2026). |
| Effort | About 17 weeks for one full-time builder with agents (slices 0 to 6 plus beta). About 22 weeks with both add-ons (Webflow cascade +2, go live +3). |
| Decided | Direction A with C's side-by-side breakpoints and B's selection toolbar; Webflow-way cascade; go live in version one. Total about 22 weeks. |

Owner answers (2026-11-27):
- Who first: designers and agencies. Then designers on the client side edit the site.
- Styles: Tailwind plus named classes.
- Look: three creative options (prototype above).
- First release: Designer core plus Webflow import.

## 2. What I assumed

1. **Named classes are real CSS rules; one-off tweaks are Tailwind.** A class lives in the site's stylesheet inside `@layer components` with plain declarations, `@media` blocks and `:hover` rules. Webflow classes import one to one, combo classes stay combo classes (`.button.is-secondary`), and Webflow designers read the code. One-off edits on a single element stay Tailwind utilities, as today. Tailwind utilities sit in a later layer, so a one-off beats the class at every width for that property; the panel shows this, the same way Webflow's combo classes behave.
2. **Edits go to the class by default.** The panel says "All 12 with this class" or "Only this one". Only this one writes a Tailwind utility on the element.
3. **Import keeps Webflow's own CSS and script first.** Pages become JSX with the original class names; `webflow.css`, the site CSS and `webflow.js` stay. Menus, tabs, sliders, lightboxes and interactions keep working on day one. Converting a class to cleaner CSS or Tailwind is a later, optional step per class.
4. **The Mac app first.** The editor already runs there on real sites. The web editor follows when its gate (`WEBLAB_CLOUD_EDITOR_ENABLED`) opens; nothing in this plan is Mac-only code.
5. **Imported CMS content becomes content files** (`content/<collection>/*.json`) with real template pages, read-only in the editor until the CMS release. Sanity stays the path for live content editing.
6. **No AI in version one.** The import is rule-based.
7. **Shortcuts:** Weblab's current set stays default; a "Webflow shortcuts" option is added.
8. **No spacing drag-to-scrub.** The owner removed it on purpose (`number-field.tsx:63-66`).
9. **Strings in all six locales** (en, es, ja, ko, sv, zh) via `apps/web/client/messages/*`; mind the `en.d.json.ts` typegen trap.
10. **Agency recruiting is the owner's job** and has to start in week 1 so five agencies are ready for the beta. Agents do not contact people.

## 3. Webflow compared with Weblab today

| Area | Webflow | Weblab today |
|---|---|---|
| Canvas | Select, hover, multi-select, element path | Select, hover, multi-select; no element path bar |
| Navigator | Drag, collapse, hide, names from class | Drag, collapse; the eye writes `visibility:hidden` into code and drifts after undo |
| Add panel | Full element set, layouts, components | Basics; form, embed, video sources marked "coming soon" |
| Style panel | Everything incl. grid areas, effects, transforms, transitions | v4 panel; grid, effects, transforms, transitions hidden; gradient is a stub (`background.tsx:233-237`) |
| Classes | Classes, combo classes, global tag styles | Raw Tailwind chips; a four-property CSS Module class control (`component-class.tsx`); `@utility text-style-*` text styles |
| States | Hover, focus, pressed, current, placeholder | None, and no way to force a state on the canvas |
| Breakpoints | Desktop base, then 991, 767, 479 down and 1280, 1440, 1920 up; fixed set | Three frames (1440/768/375), mobile-first with exact `min-width` thresholds; open P1 corruption bugs |
| Variables | Colors, sizes, fonts, modes | Model has color, space, font, radius, shadow; the panel binds colors only |
| Components | Props, slots, variants, libraries | Built, hidden; prop undo and slot UI deferred |
| CMS | Built in, capped | Built, hidden; Sanity Studio path works on real sites |
| Interactions | Timeline, scroll, hover | Built, hidden |
| Hosting | Webflow only | Code handoff; live publish disabled |
| Code | Embeds, code components | The site is real code; Code mode |
| Import | Figma, HTML | Folder (Mac), GitHub, website clone |

Webflow limits we drop: the site is your own Next.js code in your own Git, host anywhere; no CMS item, field or collection caps (Webflow's plans cap all three; May 2026 pricing puts the top site plan at 20,000 items and 40 collections, source: webflow.com/blog/simplified-plans-and-updated-pricing-2026); any breakpoint width; any React component or npm package; no custom-code length limit; every AI change is a readable diff.

## 4. What changes

| What | Where in the product | Why |
|---|---|---|
| Trust fixes | Every edit, every breakpoint | Breakpoint edits can still corrupt code and undo is not atomic. A Webflow switcher leaves after one broken site. |
| Editor shell | Whole editor frame | Panels where a Webflow designer's hand goes. |
| Style panel parity | Right panel, Style | Grid, gradients, effects, transforms, transitions, set and inherited markers. |
| States | Right panel, Style; canvas | Hover and focus are everyday Webflow work. The canvas must show the state. |
| Classes and combo classes | Right panel, class field; new style manager | Webflow designers style by class. |
| Breakpoints | Top bar, canvas | Any width; side-by-side view; cascade per decision 2. |
| Components on | Left rail, Settings | Webflow's Components (Symbols). |
| Variables | Left rail, style fields | Sizes, fonts and radii bindable, not only colors. |
| Add, assets, pages | Left rail | Form markup, code embed, video; image upload with alt text; 404 page. |
| Webflow import | New project flow, Mac app | The strongest reason to switch. |
| Go live (decision 3) | Top bar, Publish | Without it an agency cannot move a live client site. |

Code places (for builders): `src/lib/editor-scope.ts`; `src/components/store/editor/{code,history,style,tokens,components}/`; `src/components/store/editor/code/project-breakpoints.ts`; `packages/parser/src/code-edit/responsive-rebase.ts`; `apps/web/preload/script/api/style/css-manager.ts` (rebuild and re-pin the preload artifact, see memory "Preload artifact must be committed"); `right-panel/style-tab-v4/`; `convex/schema.ts` (frames carry breakpoints today, lines 396-400); new `packages/webflow-import/`; `apps/web/client/messages/*`; docs: `docs/feature-catalog.md`, `docs/test-plan.md`, `docs/agent-context/breakpoints-architecture.md` (stale: still says Drizzle/tRPC), `BACKLOG.md`.

## 5. What it looks like

Prototype: `docs/superpowers/plans/assets/2026-11-27-webflow-parity-directions.html`. Light and dark, a "Play the flow" button per direction, breakpoints, Default / Hover / Focus / Pressed, "All 12 with this class / Only this one", the class menu and a code peek of exactly what Weblab writes. Recordings: `output/webflow-parity/flow-{A,B,C}.mp4` (not committed).

- **A. Familiar.** Webflow's map, calmer. Icon rail left (Add, Navigator, Components, Pages, CMS, Assets, Variables), Style / Settings / Interactions right, breakpoints in the top bar, selection path at the bottom.
- **B. Floating.** Full canvas, floating panels, a toolbar under the selection (class, text, link, fill, Hover, Ask AI), one "Add anything, or ask AI" bar (Cmd+K).
- **C. Spatial.** Every breakpoint on the canvas; the one you work in is large, the others are live thumbnails; spacing shows on the element; the inspector starts with content (label, link, alt text), then class, then style; rare CSS behind one row.

Recommendation: A as the base, with C's side-by-side breakpoints as a canvas mode and B's selection toolbar. The blend is not drawn yet; it gets its own prototype round after the decision.

Not drawn yet (drawn in slice 1 and slice 6 before build): import flow (choose export, Connect Webflow, progress, report), style manager, add a breakpoint, rename with collision, first open of a large site, save failed, code changed outside Weblab.

## 6. Cost and risk

**Cost.** No new running cost in version one: the Mac app runs imports and the editor locally. When the web editor opens, each open editor is a sandbox; that cost belongs to the cloud release, not this plan. A Webflow code export needs a paid Webflow workspace plan on the agency's side (they have one if they are clients we want).

**Risks.**

| Risk | Mitigation |
|---|---|
| Imported site looks different. | Keep Webflow CSS and script as is; the report shows the live page and the import side by side at three widths. |
| Export has no CMS content. | Connect Webflow with a site API token pulls collections, items and images; without it CMS pages arrive empty and flagged. |
| Webflow forms stop sending after leaving Webflow. | Report flags every form. Decision 3 adds sending to email. |
| Big real sites open slowly (first Magma start about 3 minutes). | Slice 0 target: first open under 60 seconds on three test sites. |
| Class plus one-off on the same property surprises a designer. | The field shows "Overridden on this element" with a one-click "Move to class". |
| Breakpoint cascade change breaks existing projects. | Existing projects keep their direction; the new direction is per project, set at create or import. |

## 7. How it is built

### Slice 0: Trust (weeks 1 to 3)
- Re-scope from current state on origin/main: part of the corruption-cluster fix already exists (authored vs computed provenance, `style/index.ts:43,292,410`).
- Fix remaining responsive-rebase P1s (theme colors reverting, breakpoint scope loss, quick undo).
- Auto-height loop on `vh` pages (`canvas/frame/view.tsx:691`, `frames/manager.ts:226`).
- One source write per style edit; throttle drag writes.
- Atomic undo per gesture on the lease/checkpoint history (`history/index.ts:133-315`).
- Layers delete without `data-oid`; navigator eye becomes canvas-only.
- Proof: scripted edit, reload, undo at three widths on a blank Next starter, a Stilta copy and a Magma copy; zero source drift outside edited lines; first open under 60 s.

### Slice 1: Shell (weeks 4 to 5)
- Prototype round for the chosen blend, owner confirms in the real app ("please confirm" rule for frame changes).
- Build the frame: rail, panels, top bar breakpoint switcher, selection path, project search (Cmd+Shift+F) un-stubbed, optional Webflow shortcut set.
- Proof: keyboard pass of every panel; recording at 1440 and 1280, light and dark; second Opus UI reviewer.

### Slice 2: Style panel and states (weeks 6 to 8)
- Turn on `advancedCss` section by section after round-trip tests: effects, filters, transforms, transitions, cursor, overflow.
- Grid editor: columns, rows, gaps; named areas later.
- Gradient editor (replace stub).
- Set / inherited markers per breakpoint and state.
- States: add a `state` field to the style action context (`style/index.ts:269`, `code/index.ts:866`) and the override map (`style/index.ts:285-290`); preload gains "force state" so the canvas shows hover/focus/pressed; writer emits `hover:` / `focus-visible:` / `active:` utilities for one-offs and `:hover` rules for classes. Add "current" for nav links.
- Proof: Bun tests on writer and parser; live edit, reload, undo per control.

### Slice 3: Classes (weeks 9 to 10)
- Class rules in `@layer components` of the site's main stylesheet. Reader and writer for plain declarations, `@media (max-width|min-width)` blocks, pseudo-class rules and compound selectors. Extend the existing stylesheet tooling in `tokens/util.ts` rather than a parallel parser.
- Live preview: per-class CSS injection in preload (same mechanism as today's per-element injection, keyed by selector).
- Class field: type to add or create, stack combo classes, chevron menu (new from styles, rename everywhere, detach, all classes).
- Rename: rewrite `className` string literals, `cn()`/`clsx()` string arguments and the CSS rule; flag template strings and conditions it cannot rewrite, and never rewrite JS selectors silently.
- Global tag styles (Body, All H1...) as element rules in the same layer.
- Style manager: list, usage count, unused flag, bulk remove.
- Proof: rename on a 9-page site leaves zero references outside the flagged list.

### Slice 4: Breakpoints (week 11, plus 2 weeks if decision 2 is Webflow way)
- Breakpoints stay on frames in Convex (`convex/schema.ts:396-400`); add, remove, rename, any width. No new `projects.breakpoints` field.
- Webflow way: per-project direction flag; class rules write `max-width` media queries natively; one-offs need `max-*` support in `responsive-rebase.ts`, `project-breakpoints.ts`, the action types (`{id,name,minWidth}` today) and preload `css-manager.ts:113-119`. Existing mobile-first projects unchanged; tests duplicated for both directions.
- Side-by-side canvas mode if decision 1 includes it.

### Slice 5: Building blocks (weeks 12 to 13)
- Components on, building on the approved component-system plan and its deferred list (origin/main `BACKLOG.md:1281-1291`): prop undo, slot UI, HTML instance routing.
- Variables: bind space, font, radius in the panel (model already supports them).
- Add panel: form block markup, code embed, YouTube/Vimeo.
- Assets: `imageUpload` on with alt text and bounded WebP conversion. 404 page.

### Slice 6: Webflow import, fidelity first (weeks 14 to 16, overlaps beta prep)
- Input: Webflow export zip, optional Connect Webflow (site API token, rate-limited per Webflow plan) for CMS and assets.
- `packages/webflow-import` (Bun tests, no network in tests):
  - Pages to App Router routes; page SEO to `metadata`; folders kept.
  - Body HTML to JSX with original classes and `data-w-id` attributes intact; IX2 inline start styles kept so `webflow.js` animates them.
  - `webflow.css`, normalize and site CSS imported as plain stylesheets; `webflow.js` and jQuery loaded once in the root layout.
  - Navbar and footer repeated on every page become the root layout.
  - Fonts to `next/font` where Google, local files otherwise.
  - CMS collections to content files plus template routes; collection list filters, sort and limit translated where simple, flagged otherwise; rich text kept as HTML.
  - Webflow breakpoints (991, 767, 479 down; 1280, 1440, 1920 up) become frames.
  - Refused with a clear message: e-commerce, memberships, localized sites.
- Relax the Tailwind-only guard for imported projects (`branch/manager.ts:217-244`, `code/index.ts:777-779`, `project-breakpoints.ts:44`) so class editing works on plain CSS.
- Report: per page, live vs imported screenshots at three widths, forms, refused features, missing assets.
- Proof: three public Webflow templates plus one agency site; owner compares side by side.

### Slice 7: Go live (decision 3, plus 3 weeks)
- Finish live publish to Vercel (F-805 has "new live publish/rollback disabled") with review and rollback.
- Form submissions to email through a small Weblab endpoint.
- Custom domain connect (existing settings UI).

### Slice 8: Agency beta (last week)
- Five agencies, one real site each, "Coming from Webflow" panel (name map, shortcuts).

### Internals decided here
- No new breakpoint store; frames remain the source.
- Class index derived from the stylesheet on load, never stored.
- Import report stored as `weblab-import-report.json` in the project and shown in a dialog.

## 8. Not in this

- Client content editing mode (owner's step two; roles exist, F-780, F-813).
- Visual CMS editor, interactions timeline editor, comments and multiplayer.
- E-commerce, memberships, localization.
- Converting imported Webflow classes to Tailwind (optional later per-class action).

## 9. Decisions (owner, 2026-11-27)

1. Direction: **A as base with C's side-by-side breakpoints and B's selection toolbar.** The blend is drawn as a prototype in slice 1 and confirmed in the real app before the frame is built.
2. Breakpoint cascade: **Webflow way.** Desktop changes flow down to tablet and phone for new and imported projects (+2 weeks, slice 4).
3. Go live in version one: **yes.** Publish with review and rollback, forms to email, custom domain (+3 weeks, slice 7).

Version one is therefore about 22 weeks.

4. Target app (2026-11-28): **both** the web editor and **a separate copy of the Mac app** that works on local files, so Claude Code and other agents can edit the same site ("båda. men en kopia av mac appen ... först bara själv med agenter"). Assumption 4 above was wrong: the current Mac app (`apps/desktop-local`, the airship codebase) is a different editor from `apps/web/client`. The Mac copy is **Weblab Studio**, a build flavor of desktop-local (PR #31).
5. Frame (2026-11-28): the blend prototype `assets/2026-11-27-webflow-parity-blend.html` is approved ("Ja, bygg så här"), with panels at 280/320 px and orange marks only on changed fields in states. The frame must still be confirmed in the real app before it replaces today's frame.
6. Studio save (2026-11-28): direct save is on by default ("Spara direkt"), with a "Save through agent" setting. The residual risk of an exactly simultaneous terminal-agent save is accepted. Pure packages (`@weblab/webflow-import`, the class engine) are shared between the two.
