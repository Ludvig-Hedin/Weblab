# Studio editing verification, 10 December 2026

The acceptance runs used disposable, remote-free local clones of Prosper (`076fa4f0`), Agera (`101139a`) and Cardinal (`f014193`). Website content came from the local checkout. The tests blocked external requests, video and audio. No environment file or production database was used.

## Follow-up verification

- Seventh fix round. Cardinal passed 10/10 and Prosper passed 3/3 (heading, footer image and literal text on `/carousel`) for source Save, exact Undo, four-width site and Studio canvas. Both literal-text cases passed again on the final packaged build. All 56 focused overlay tests and 19 server write fixtures passed, including a compiled important width measured in Chrome. Both builds passed.

- Sixth fix round. Cardinal 10/10 and Agera 10/10 passed source save, exact Undo, four-width site and Studio canvas. Prosper’s heading passed. The first literal-text check targeted the homepage and timed out before editing. The isolated check on its actual route, `/carousel`, passed all three measures.

- Fifth fix round. Cardinal passed 10/10 source, four-width site and canvas checks. Prosper passed 11/11 source and four-width checks and 9/11 canvas checks. Container and footer display missed the canvas deadline and passed alone in 2,972 ms and 6,076 ms. CMS text was refused as expected. All 36 canvas tests and 16 write fixtures passed. The unmapped-save fixture passed twice. A separate queued-save fixture timed out once and passed on rerun. Both builds passed.

- Fourth fix round, packaged Studio. Source and exact Undo, four-width site, and canvas passed 10/10 on Agera and 10/10 on Cardinal. One Cardinal startup ran out of disk before the first edit and was restarted with a clean compiler cache. Prosper passed 11/11 source and four-width checks and 9/11 canvas checks in the full matrix. Project colour and container exceeded nine seconds, then passed alone in 7,067 ms and 3,396 ms respectively. CMS text was refused as expected. The separate Prosper class-conflict inspector check, 44 overlay tests, 34 server fixtures, touched-file lint, package typechecks and both builds passed.

- Third fix round. Each disposable site ran once. All 31 supported edits saved and Undo restored their exact source. Prosper passed 11/11 four-width checks and 10/11 canvas checks (paragraph exceeded nine seconds), with the expected CMS refusal. Agera passed 6/10 and 6/10 (heading, paragraph, container and image missed both). Cardinal passed 5/10 and 6/10 (the same four missed both and section missed the four-width check). These runs preceded a repair to the test harness: the standalone browser callback dropped its selector helper and failed to request CSS priority. A focused browser regression passed after the repair. The site results above remain the single full runs.

- Footer hover follow-up (Prosper). The saved tagline gained `lg:hover:[opacity:0.62]`. The served stylesheet contained its `:hover` rule under `min-width: 64rem` and `hover: hover`. The independent check now reapplies hover to the saved element while hot reload settles. Three consecutive runs measured opacity 0.62 at 1440 px and 1 at 991, 767 and 390 px. The canvas reached 0.62 in 168, 440 and 235 ms. The other ten supported edits passed on the canvas and at all four widths, CMS text was refused as expected, and Undo restored the source byte for byte. A headless Chrome regression covers node replacement, delayed CSS and persistent mismatches.

- Second re-review on the disposable Prosper clone. All five regressions failed on the prior implementation. The focused overlay and server checks passed (45 Vitest tests and 33 Bun fixtures), as did the overlay typecheck, touched-file lint and CLI build. The full matrix restored all 11 supported edits and refused CMS text as expected. All independent four-width measurements passed, but the footer hover canvas missed nine seconds. After fixing flattened hover selectors, that canvas passed in 188 ms and the independent tab measured opacity 1 instead of 0.62 at 1440 px. The separate inspector conflict, pending Undo/Redo and byte-exact saved Undo passed. The full matrix and inspector ran during implementation. Final cleanup and the already-applied image case received focused verification.

All 11 supported Prosper edits saved correctly, passed at four widths and restored the original source on Undo. Ten passed in the full canvas run. The container missed its canvas deadline and passed alone in 3,206 ms. CMS text was refused as expected. The separate inspector conflict check warned and restored the original CSS, and all five focused regressions passed.

The original failing footer run measured 62.9 × 16 px while the saved site rendered 43 × 29 px. The editor used the served page to identify an image after recompilation. The writer now includes the literal JSX asset URL in the class receipt. The canvas uses it only for a unique image with all the expected original classes, then reconciles against the served page. The nine-second canvas deadline is unchanged.

A full Prosper run exposed a second timing issue after image identification was fixed. The image had all seven saved class tokens while its computed styles still came from the previous compilation. Studio now checks the local utility stylesheet for the new selectors after it loads and revalidates that bundle with bounded backoff if needed. The final three footer runs passed at 35 ms, 1,862 ms and 4,558 ms. Each checked the real site at four widths and exact source restoration. An earlier separate site tab briefly served the previous compilation even after the canvas passed. The independent measurement now waits for the saved image classes to arrive via the site’s own hot reload. The canvas measurement still starts immediately after Save. A focused test also verifies that another route showing the original image retains its own classes. When the first server HTML still contains the original class list and lacks the saved list, the reconciliation also requests a fresh render before reporting agreement.

For the shared colour, a browser trace showed that the immediate stylesheet refresh returned the old CSS. The compiled stylesheet containing the new colour arrived about 11 seconds later, after the old nine-second check had stopped. The inspector now listens for stylesheet delivery and frame replacement, and checks for a new active declaration and a stable computed colour. A later save or Undo cancels the check. The real inspector regression passed on three consecutive runs. The heading stayed rgb(38, 38, 38), the warning appeared, and saved Undo restored the exact CSS. The normal inspector saves on Prosper, Agera and Cardinal also passed without override warnings.

The focused overlay suites passed (36 tests), the server style fixtures passed (20 tests), and the overlay typecheck passed. One earlier fixture run failed to read its temporary Git root. The full focused fixture file passed on rerun.

### Site matrix reruns

The sites ran one at a time. Cardinal passed its full run. During the Prosper and Agera full runs, several canvas updates exceeded the deadline or a frame was unavailable for the next row. Each affected row was rerun independently. The final result per row is below. The Prosper container sample completed at 9,680 ms because the last browser evaluation started inside the nine-second window. These runs do not establish that every row always updates within nine seconds.

| Site | Target | Change | Full run | Latest source / served site / canvas |
|---|---|---|---|---|
| prosper | heading | color, font-size, font-weight, line-height, letter-spacing, text-align at desktop | Pass | Pass / four widths / 5213 ms |
| prosper | project colour | color at desktop | Needed rerun | Pass / four widths / 2136 ms |
| prosper | paragraph | padding-top, margin-bottom at tablet | Pass | Pass / four widths / 4769 ms |
| prosper | container | display, gap, flex-direction, align-items, justify-content at base | Needed rerun | Pass / four widths / 9680 ms |
| prosper | section | background-color at desktop | Pass | Pass / four widths / 6599 ms |
| prosper | image | width, height, border-radius, border-top-width, border-top-style, border-top-color, box-shadow at base | Needed rerun | Pass / four widths / 4558 ms |
| prosper | shared footer | opacity on hover at desktop | Pass | Pass / four widths / 214 ms |
| prosper | shared footer | display at tablet | Needed rerun | Pass / four widths / 3205 ms |
| prosper | social link | opacity at desktop | Needed rerun | Pass / four widths / 3291 ms |
| prosper | CMS text | text | Needed rerun | Expected CMS refusal |
| prosper | image swap | src | Needed rerun | Pass / four widths / 4075 ms |
| prosper | same class | color at desktop | Needed rerun | Pass / four widths / 1935 ms |
| agera | heading | color, font-size, font-weight, line-height, letter-spacing, text-align at desktop | Pass | Pass / four widths / 2979 ms |
| agera | paragraph | padding-top, margin-bottom at tablet | Pass | Pass / four widths / 4803 ms |
| agera | container | display, gap, flex-direction, align-items, justify-content at base | Pass | Pass / four widths / 5523 ms |
| agera | section | background-color at desktop | Pass | Pass / four widths / 2306 ms |
| agera | image | width, height, border-radius, border-top-width, border-top-style, border-top-color, box-shadow at base | Pass | Pass / four widths / 1960 ms |
| agera | button | opacity on hover at desktop | Needed rerun | Pass / four widths / 111 ms |
| agera | navigation | display at tablet | Needed rerun | Pass / four widths / 913 ms |
| agera | literal text | text | Needed rerun | Pass / four widths / 29 ms |
| agera | image swap | src | Needed rerun | Pass / four widths / 718 ms |
| agera | same class | opacity at desktop | Needed rerun | Pass / four widths / 1513 ms |
| cardinal | heading | color, font-size, font-weight, line-height, letter-spacing, text-align at desktop | Pass | Pass / four widths / 1695 ms |
| cardinal | paragraph | padding-top, margin-bottom at tablet | Pass | Pass / four widths / 2752 ms |
| cardinal | container | display, gap, flex-direction, align-items, justify-content at base | Pass | Pass / four widths / 1494 ms |
| cardinal | section | background-color at desktop | Pass | Pass / four widths / 1214 ms |
| cardinal | image | width, height, border-radius, border-top-width, border-top-style, border-top-color, box-shadow at base | Pass | Pass / four widths / 1802 ms |
| cardinal | navigation | opacity on hover at desktop | Pass | Pass / four widths / 200 ms |
| cardinal | shared footer | display at tablet | Pass | Pass / four widths / 3302 ms |
| cardinal | literal text | text | Pass | Pass / four widths / 4190 ms |
| cardinal | image swap | src | Pass | Pass / four widths / 1206 ms |
| cardinal | same class | color at desktop | Pass | Pass / four widths / 1909 ms |

## Coverage

The matrix drives the packaged Studio edit and Undo protocol. For each supported edit it checks the saved file, the size and scope of the diff, the absence of a false override warning and the original source bytes after Undo. It measures the desktop Studio frame without a manual reload, then checks the independently served site at 1440, 991, 767 and 390 px. Multiple properties in one row are checked individually. The separate controls test clicks a section and double-clicks its content, then operates the actual inspector, Undo, Redo, Save and saved Undo.

The packaged Electron binary ran its local backend in an isolated profile. The editor and independent site were opened in the installed headless Chrome. The packaged app is a local development build. The native macOS window, installation and publishing are outside this matrix.

The matrix distributes property groups across representative elements. It does not exercise every property on every element, every project page, or every control in the colour picker.

## Original results

Each row below records the acceptance results before the follow-up fixes. The desktop canvas deadline was nine seconds after the save receipt. The final confirmation used targeted reruns after the three full-site runs. Agera’s font-dependent heading and Cardinal’s footer needed those reruns. The inspector tests below operate the user controls directly. Some local runs overlapped and some cold homepage requests on Prosper took over 25 seconds.

| Site | Element | Changes | Source and Undo | Site at four widths | Studio canvas |
|---|---|---|---|---|---|
| agera | heading | color, font-size, font-weight, line-height, letter-spacing, text-align at desktop | PASS | Pass | PASS (2075 ms) |
| agera | paragraph | padding-top, margin-bottom at tablet | PASS | Pass | PASS (4937 ms) |
| agera | container | display, gap, flex-direction, align-items, justify-content at base | PASS | Pass | PASS (3579 ms) |
| agera | section | background-color at desktop | PASS | Pass | PASS (2178 ms) |
| agera | image | width, height, border-radius, border-top-width, border-top-style, border-top-color, box-shadow at base | PASS | Pass | PASS (1904 ms) |
| agera | button | opacity on hover at desktop | PASS | Pass | PASS (68 ms) |
| agera | navigation | display at tablet | PASS | Pass | PASS (1415 ms) |
| agera | literal text | text | PASS | Pass | PASS (16 ms) |
| agera | image swap | src | PASS | Pass | PASS (1483 ms) |
| agera | same class | opacity at desktop | PASS | Pass | PASS (1519 ms) |
| cardinal | heading | color, font-size, font-weight, line-height, letter-spacing, text-align at desktop | PASS | Pass | PASS (4765 ms) |
| cardinal | paragraph | padding-top, margin-bottom at tablet | PASS | Pass | PASS (2029 ms) |
| cardinal | container | display, gap, flex-direction, align-items, justify-content at base | PASS | Pass | PASS (3221 ms) |
| cardinal | section | background-color at desktop | PASS | Pass | PASS (3164 ms) |
| cardinal | image | width, height, border-radius, border-top-width, border-top-style, border-top-color, box-shadow at base | PASS | Pass | PASS (3518 ms) |
| cardinal | navigation | opacity on hover at desktop | PASS | Pass | PASS (240 ms) |
| cardinal | shared footer | display at tablet | PASS | Pass | PASS (5514 ms) |
| cardinal | literal text | text | PASS | Pass | PASS (2617 ms) |
| cardinal | image swap | src | PASS | Pass | PASS (3796 ms) |
| cardinal | same class | color at desktop | PASS | Pass | PASS (2925 ms) |
| prosper | heading | color, font-size, font-weight, line-height, letter-spacing, text-align at desktop | PASS | Pass | PASS (5199 ms) |
| prosper | paragraph | padding-top, margin-bottom at tablet | PASS | Pass | PASS (5995 ms) |
| prosper | container | display, gap, flex-direction, align-items, justify-content at base | PASS | Pass | PASS (7753 ms) |
| prosper | section | background-color at desktop | PASS | Pass | PASS (5294 ms) |
| prosper | image | width, height, border-radius, border-top-width, border-top-style, border-top-color, box-shadow at base | PASS | Pass | Failed to update within 9 s |
| prosper | shared footer | opacity on hover at desktop | PASS | Pass | PASS (219 ms) |
| prosper | shared footer | display at tablet | PASS | Pass | PASS (3666 ms) |
| prosper | social link | opacity at desktop | PASS | Pass | PASS (6440 ms) |
| prosper | CMS text | text | Unsupported CMS binding (explicit refusal) | Not run | Not run |
| prosper | image swap | src | PASS | Pass | PASS (6643 ms) |
| prosper | same class | color at desktop | PASS | The heading retained its existing colour at 1440 px | The heading’s own colour utility wins |
| prosper | project colour | color at desktop | PASS | Pass | PASS (6245 ms) |

“Base” is the Phone setting on these mobile-first projects. A successful property test verifies the specified value and unchanged values below its breakpoint. A shared-class case verifies the chosen class rule and preserves unrelated authored declarations.

### Editor controls and open cases

The controls test exercises an actual section click, one double-click, the scope control, a CSS property edit, pending Undo and Redo, Save and saved Undo. The matrix above uses the Studio protocol for its edits. These tests cover different paths.

| Site | Interaction in the packaged editor | Result |
|---|---|---|
| Prosper | Homepage → LandingHeroSection (used on 33 pages) → h1 → Desktop colour | Pass. Correct element, one-file save, canvas, four widths, pending Undo and Redo, exact saved Undo, no false override. |
| Prosper | Homepage → hero heading → All with this class → Desktop colour | Failed on `1602c09b5`. The real CSS rule changed, the heading’s utility won and saved Undo restored the source. The expected override warning did not appear. |
| Agera | Homepage → header → Get started button → Desktop opacity | Pass. Correct element, one-file save, canvas, four widths, pending Undo and Redo, exact saved Undo, no false override. |
| Cardinal | Homepage → ScrollHero → animated h1 → Desktop opacity | Pass. Correct element, one-file save, canvas, four widths, pending Undo and Redo, exact saved Undo, no false override. |

The three inspector runs above were recorded on revision `e9386218c`. Subsequent changes were tested with the focused cases below.

The original Prosper report now passes through the inspector. On Desktop, click the hero section, double-click the heading, choose **Only this one**, set its colour and save. The canvas showed the new colour without a reload, the three narrower widths preserved the old value, and Undo restored the exact source. A separate test selects the existing colour variable `--ochre` and checks the written desktop utility at four widths.

Prosper’s hero text comes from a content expression. Studio reports “This text is mixed with other content or comes from code. Change it in Code.” The literal text and image swap cases on Agera and Cardinal succeeded in the protocol runs.

On Prosper the shared hero text rule can lose to a one-off text utility on the heading. The protocol case requested #345678. The source change was confined to its desktop media rule, and the directly served heading stayed rgb(38, 38, 38). In a separate inspector run, choose **All with this class**, apply `#c2410c` at Desktop and save. The follow-up verification above records the current result.

On Prosper, the hero container passed the final targeted check in 7.8 seconds after missing the nine-second deadline in an earlier run. The footer wordmark and the header mask share layout classes. Before the final image fix, the independently served image had the new 43 × 29 px size while the canvas still showed 62.9 × 16 px.

The regression command for the missing warning is `bun scripts/studio/edit-canvas.mjs /absolute/path/to/prosper-weblab-test 4782 --class-conflict`. Before the fix it reported “Missing warning for a confirmed competing utility”. The loaded stylesheet contained the saved RGB value of 194, 65, 12 while the live heading retained RGB 38, 38, 38.

An instrumented run of the same packaged editor located the heading and started the live check. During its nine-second window the checker never recognized the new declaration. A later CSSOM read in the same frame found the rule inside the components layer and the desktop media query. The follow-up response trace confirmed that delivery occurred after the check ended.

The final footer-image run on `47a0e3bcc` still missed the nine-second deadline. Its source, independently rendered size and border values at all four widths, and exact Undo passed. At the deadline the Studio frame still measured 62.9 × 16 px. The subsequent diagnostic saw the new class in server HTML and the editor reported “in-sync”. That status alone cannot confirm timely visual feedback.

Two interrupted trials left an isolated fixture edit. The known test-only diff was compared with the original bytes and recovered. The harness now verifies the selected radio scope, validates all returned files during Undo, and attempts recovery from a disconnected Studio process.

## Reproduce

From `apps/desktop-local/apps/desktop`, run the following against a disposable local clone with the matching name, branch `weblab-test`, no remote and clean source. Each site must have its own clone and dependencies. Run one site at a time for latency checks.

```sh
bun scripts/studio/edit-matrix.mjs --studio /absolute/path/to/prosper-weblab-test
bun scripts/studio/edit-canvas.mjs /absolute/path/to/prosper-weblab-test 4782
bun scripts/studio/edit-canvas.mjs /absolute/path/to/prosper-weblab-test 4782 --class-conflict
bun scripts/studio/edit-matrix.mjs --studio --case=image --case=container /absolute/path/to/prosper-weblab-test
```

Substitute Agera or Cardinal to run the same checks on that site. Use `--case="shared footer:display"` to select the display row by property. Add `--case=heading`, or repeat that flag with another row name, to narrow the matrix. `--render` runs the writer and real site. Run without a flag for source and Undo only. A reduced source-only run cannot resolve CSS Module runtime classes.

## Focused verification

| Working directory under `apps/desktop-local` | Command | Result |
|---|---|---|
| `packages/overlay` | `bun x vitest run src/studio/{scope-stamps,canvas-sync}.test.ts src/components/components.test.ts src/inspector/text-edit.test.ts src/studio-context.test.ts --testTimeout=60000 --maxWorkers=1` | 79 passed before the final canvas optimization |
| `packages/overlay` | `bun x vitest run src/studio/canvas-sync.test.ts --testTimeout=60000 --maxWorkers=1` and `bun run typecheck` | 16 canvas tests passed at that revision. The later combined run of the canvas and save-event suites passed all 27 tests. |
| `packages/server` | `bun test ./studio/style.fixture.mjs --timeout=120000` | 19 passed, including image sizing, verified CSS Module parents, and duplicate-target refusal. |
| `packages/server` | `bun test ./studio/{context,review,writes}.fixture.mjs` (individual runs) | 3, 3 and 9 passed respectively |
| `packages/server` | Style and checkpoint fixtures | 19 passed together before the sizing change |
| `packages/source` | Resolution tests for client sources and Next sourcemaps | 21 passed. The module-loader exclusion passed 13 focused tests. |
| `packages/server` | `bun x vitest run src/proxy.test.ts` | 33 passed, including idempotent local frame retry and POST handling. |
| `packages/overlay` | `bun x vitest run src/studio/{canvas-sync,saved-class-color}.test.ts --testTimeout=60000 --maxWorkers=1` and `bun run typecheck` | 22 passed, including identification of images that share classes. Typecheck passed. |
| Workspace | `bun run turbo run build --filter=@airshiplabs/cli --concurrency=1` | Passed |
| `packages/server`, then `apps/desktop` | `bun studio/build.mjs`, `WEBLAB_SKIP_CLI_BUILD=1 bun scripts/stage.mjs`, `bun scripts/build-mac.cjs --studio --dir` | Packaged macOS arm64 app. The staged editor overlay and save engine matched the packaged copies byte for byte. |

## Local changes

Paths below are relative to `apps/desktop-local/`. Each commit is in the editing worktree on branch `fix/2026-12-10-studio-editing-polish`.

- `e3d272646` studio: preserve project colour and breakpoint names in style saves
  `packages/overlay/src/inspector/controls/color-picker.ts`, `packages/overlay/src/inspector/controls/token-field.ts`, `packages/overlay/src/tokens/match.test.ts`, `packages/overlay/src/tokens/match.ts`, `packages/server/studio/classes.mjs`, `packages/server/studio/context.fixture.mjs`, `packages/server/studio/editor.mjs`, `packages/server/studio/files.mjs`, `packages/server/studio/review.fixture.mjs`, `packages/server/studio/scoped.mjs`, `packages/server/studio/style.fixture.mjs`

- `f1e9d15b0` studio: select the section and reconcile saved classes in the canvas
  `packages/overlay/src/app.ts`, `packages/overlay/src/components/components.test.ts`, `packages/overlay/src/components/layer.ts`, `packages/overlay/src/components/targeting.ts`, `packages/overlay/src/studio/canvas-sync.test.ts`, `packages/overlay/src/studio/canvas-sync.ts`

- `c41c9cf39` studio: preserve inline variables and verified non-style spreads
  `packages/server/studio/planner.mjs`, `packages/server/studio/style.fixture.mjs`

- `060c3f8a5` studio: reuse verified style metadata across selections and edits
  `packages/server/studio/classes.mjs`, `packages/server/studio/scoped.mjs`, `packages/server/studio/style.fixture.mjs`

- `9a7a6f063` studio: reconcile saved classes and preserve styles on CSS Module sites
  `packages/core/src/runner.ts`, `packages/overlay/src/app.ts`, `packages/overlay/src/studio/canvas-sync.test.ts`, `packages/overlay/src/studio/canvas-sync.ts`, `packages/overlay/src/studio/scope-stamps.test.ts`, `packages/overlay/src/studio/scope-stamps.ts`, `packages/overlay/src/studio/utility-priority.ts`, `packages/protocol/src/index.ts`, `packages/server/src/index.ts`, `packages/server/studio/editor.mjs`, `packages/server/studio/planner.mjs`, `packages/server/studio/scoped.mjs`, `packages/server/studio/style.fixture.mjs`

- `e7b6d08ff` studio: allow large media projects to finish their initial checkpoint
  `packages/server/studio/checkpoints.mjs`

- `1cd5bb195` studio: resolve client selections through the Next development source map
  `packages/source/src/components.test.ts`, `packages/source/src/components.ts`, `packages/source/src/server.ts`

- `985c7e853` studio: simplify verified style writes and check their save receipts
  `packages/overlay/src/studio/scope-stamps.test.ts`, `packages/server/studio/editor.mjs`, `packages/server/studio/planner.mjs`, `packages/server/studio/style.fixture.mjs`

- `2db4799e8` studio: refresh the frame stylesheet and target authored animated headings
  `packages/overlay/src/app.ts`, `packages/overlay/src/hook.ts`, `packages/overlay/src/inspector/text-edit.test.ts`, `packages/overlay/src/inspector/text-edit.ts`, `packages/overlay/src/studio/canvas-sync.test.ts`, `packages/overlay/src/studio/canvas-sync.ts`

- `5d15ab654` studio: preserve framework stylesheet links and replace conflicting layout utilities
  `packages/overlay/src/studio/canvas-sync.test.ts`, `packages/overlay/src/studio/canvas-sync.ts`, `packages/server/studio/style.fixture.mjs`, `packages/server/studio/utility.mjs`

- `42ac5b40a` studio: add a repeatable local editing matrix for three real sites
  `apps/desktop/CHANGELOG.md`, `apps/desktop/README.md`, `apps/desktop/scripts/studio/edit-canvas.mjs`, `apps/desktop/scripts/studio/edit-matrix.mjs`, `apps/desktop/scripts/studio/matrix-studio.mjs`, `apps/desktop/scripts/studio/render-matrix.mjs`

- `ed7a5a57d` studio: replace conflicting image size utilities at the edited breakpoint
  `packages/server/studio/style.fixture.mjs`, `packages/server/studio/utility.mjs`

- `1bacfccf6` studio: skip redundant router renders after a saved class reaches the frame
  `packages/overlay/src/studio/canvas-sync.test.ts`, `packages/overlay/src/studio/canvas-sync.ts`

- `a20e1751f` studio: verify responsive edits in the active frame before independent renders
  `apps/desktop/README.md`, `apps/desktop/scripts/studio/edit-canvas.mjs`, `apps/desktop/scripts/studio/edit-matrix.mjs`, `apps/desktop/scripts/studio/render-matrix.mjs`

- `9a3723a1d` studio: reconcile direct saves received from another editor connection
  `packages/overlay/src/app.ts`, `packages/overlay/src/awaiting.test.ts`

- `aa0559828` studio: skip the Next module loader when locating clicked elements
  `packages/source/src/browser.ts`, `packages/source/src/component-chain.test.ts`, `packages/source/src/component-chain.ts`

- `0e4cb79d3` studio: verify the selected component and saved bytes directly in the matrix
  `apps/desktop/scripts/studio/edit-canvas.mjs`, `apps/desktop/scripts/studio/edit-matrix.mjs`, `apps/desktop/scripts/studio/matrix-studio.mjs`, `apps/desktop/scripts/studio/render-matrix.mjs`

- `e1d6058be` studio: reconnect a canvas document read after a local server connection reset
  `packages/server/src/proxy.test.ts`, `packages/server/src/proxy.ts`

- `669e5a5a2` studio: resolve unmapped JSX through a unique authored parent and child
  `packages/server/src/studio.ts`, `packages/server/studio/editor.mjs`, `packages/server/studio/source.mjs`, `packages/server/studio/style.fixture.mjs`, `packages/source/src/server.ts`

- `08626da1e` studio: verify the chosen edit scope and recover interrupted matrix runs
  `apps/desktop/scripts/studio/edit-canvas.mjs`, `apps/desktop/scripts/studio/edit-matrix.mjs`, `apps/desktop/scripts/studio/matrix-studio.mjs`, `apps/desktop/scripts/studio/render-matrix.mjs`

- `39da5bb5b` studio: reconcile a saved class against the matching server-rendered element
  `packages/overlay/src/app.ts`, `packages/overlay/src/studio/canvas-sync.test.ts`, `packages/overlay/src/studio/canvas-sync.ts`

- `e9386218c` studio: locate conditional controls inside a verified CSS Module parent
  `packages/server/studio/source.mjs`, `packages/server/studio/style.fixture.mjs`

- `0c707789d` studio: verify shared-class edits inside nested media rules
  `apps/desktop/scripts/studio/edit-matrix.mjs`

- `aae20366d` studio: measure responsive headings after their fonts and layout settle
  `apps/desktop/scripts/studio/render-matrix.mjs`

- `e937b992a` studio: exercise a genuinely overridden class through the inspector
  `apps/desktop/scripts/studio/edit-canvas.mjs`

- `a9181096d` studio: verify the saved site in a fresh tab after each canvas check
  `apps/desktop/scripts/studio/render-matrix.mjs`

- `c50baf71a` studio: reconcile Undo using the class change observed in the other window
  `packages/overlay/src/app.ts`, `packages/overlay/src/awaiting.test.ts`

- `48450b67c` studio: confirm an overridden class colour against the active saved rule
  `packages/overlay/src/app.ts`, `packages/overlay/src/studio/saved-class-color.test.ts`, `packages/overlay/src/studio/saved-class-color.ts`

- `ff8172f70` studio: capture source and canvas evidence for mismatched saves
  `apps/desktop/scripts/studio/edit-canvas.mjs`, `apps/desktop/scripts/studio/edit-matrix.mjs`, `apps/desktop/scripts/studio/render-matrix.mjs`

- `1602c09b5` studio: verify the submitted class colour after saving
  `packages/overlay/src/app.ts`, `packages/overlay/src/studio/saved-class-color.test.ts`, `packages/overlay/src/studio/saved-class-color.ts`

- `47a0e3bcc` studio: distinguish saved images with matching layout classes
  `packages/overlay/src/studio/canvas-sync.test.ts`, `packages/overlay/src/studio/canvas-sync.ts`
