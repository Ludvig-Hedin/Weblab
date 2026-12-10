# Weblab desktop

From the dashboard, **Open file or folder** accepts a plain `.html` file or a website folder with a `package.json` dev script. For HTML, Weblab copies the file and its linked local web assets into a separate folder in Documents/Weblab, then edits that copy. The client's original stays untouched. Keep the assets beside the HTML file in the relative layout the page expects. Data files and files loaded dynamically by scripts may need to be added to the imported folder by hand.

For a Next.js or other app project, choose its folder. A live URL alone has no local source for Weblab to save edits to. Studio can import Webflow code ZIPs directly. For other ZIP exports, unpack them first, then choose the HTML file or project folder. Images, PDFs, and design mockups can guide a new build, but they are not editable HTML.

## Work in more than one website

Drag a website folder from Finder onto the Weblab Dock icon or onto a Weblab window. If that window is editing another website, the dropped folder opens in a new window. The packaged Mac app accepts folder drops even when it is closed. A folder needs a `package.json` with a `dev` script.

On the dashboard, Command-click a site or right-click it and choose **Open in New Window**. Each window runs its own website. **Back** returns that window to the dashboard, while closing a window stops only its website. If a website is already open, Weblab brings its window forward.


Sites can be grouped in folder cards alongside ungrouped sites. Each card shows previews and a site count. Open it to see its sites, then use Sites above the grid to return. These folders only change the list; they do not move files on disk. Show details shows the full editing location and lets you locate a moved folder. New sites use checked macOS bookmarks where available. Existing sites need one explicit folder confirmation. A copied folder is never silently treated as the old project.

Close a site before moving it in Finder. Reopening can recover a checked same-volume move; otherwise use Locate folder and confirm both locations. Relinking is blocked while any window still uses the site. The editor refuses new work when its root changes and attempts to cancel running agents, but cannot undo a command already executing or repair another tool's absolute paths. Keep Git linked-worktree pointers valid with your Git tool; Weblab does not repair them automatically.

## Weblab Studio development build

From this desktop package run `bun run build:studio` on an Apple silicon Mac.
The build uses the same Electron source and writes its unsigned output to
`dist-studio/`. The bundle ID is `com.ludvighedin.weblab.studio`.
Studio keeps its Electron profile, site list, credentials, and per-project job
history in `~/Library/Application Support/Weblab Studio`. New project copies go
to `~/Documents/Weblab Studio`. Opening an existing Next.js folder selects
that folder for editing. Each app takes an Electron single-instance lock in
its own profile. Studio reserves ports 4500–4899 for the site and editor.
Public Weblab uses 4100–4499. Studio update checks are disabled.

The editor's top bar is 48 px tall. The Mac window buttons sit centred in it
(`placeWindowButtons` in `src/main.js`) and the overlay's top bar
(`packages/overlay/src/studio/frame.ts`) leaves 80 px for them. The device
switch is centred on the window, so keep the left group's width limit in
`studio-frame.css.ts` when adding items, and check the bar at the 820 px
minimum window width. To try a build without touching your own site list, set
`WEBLAB_STUDIO_USER_DATA` to an empty folder (in the app's `LSEnvironment` for
a Finder or `open -g` launch), then re-sign the app ad hoc
(`codesign --force --deep -s -`).

### Import a Webflow code export

In Sites, choose **Import from Webflow**, select the ZIP, and choose the parent
folder. Studio creates a new Next.js folder named after the export and uses
its normal project setup to install dependencies and start the dev server.
After startup, the report lists imported pages, forms that need a destination,
CMS templates that need data, missing assets, and converter warnings. Studio
also saves it in the project as `weblab-import-report.json`.

The Canvas starts at 1440 px and adds 991, 767, 479, 1280, and 1920 px frames.
The site uses desktop-first editing with maximum-width breakpoints at 991,
767, and 479 px. These defaults apply when the Canvas has no saved layout.

Studio accepts ZIPs up to 64 MiB compressed, 128 MiB expanded, 32 MiB per
entry, and 5,000 entries. Extraction and conversion run in a separate worker
with a 60-second timeout and a 256 MiB V8 old-generation heap limit. Generated
files are limited to 256 MiB, including up to 1 MiB for the report. Closing the
import window or quitting stops the worker and clears its staging folder.
Exports need a Webflow `index.html` at the root or
in a single wrapper folder. E-commerce, memberships, and localization are
refused before any project folder is created. An existing destination is
left intact. Failed setup removes the folder created by that import. The
generated site runs the exported browser scripts and can load external URLs.

Studio bundles the converter source tree `28e37eef5737d406d1fcc1f010f49acf8ccfbb88`
from commit `ac2d4910c11f49ca366ee76bdae0676b20a3af89` into
`studio/webflow-import.mjs`. The tree pin works after a squash merge. The
build resolves converter dependencies from the root workspace and yauzl 3.4.0
from Studio's own `studio-runtime` manifest. Install the root and desktop
workspaces' dependencies and run `bun install --no-save` inside
`studio-runtime` before building Studio. Run `bun run test:webflow` from the
desktop package to check the bundle, generated Next.js types, and ZIP fixtures
without opening Studio.

### Repeat the real-site editing matrix

Run from `apps/desktop-local/apps/desktop` after `bun run build:studio`. Each argument is a disposable local clone named `prosper-weblab-test`, `agera-weblab-test` or `cardinal-weblab-test`, on branch `weblab-test`, with no remote, a clean `src/` and dependencies installed. The matrix uses local typed content. Leave environment files out of the clones.

```sh
bun scripts/studio/edit-matrix.mjs --studio /absolute/path/to/prosper-weblab-test
bun scripts/studio/edit-canvas.mjs /absolute/path/to/prosper-weblab-test 4778
```

The first command exercises Studio’s local edit and Undo protocol against the packaged app, checks the exact source diff and restoration, observes the desktop canvas without manually reloading after Save, and compares an independent site tab at 1440, 991, 767 and 390 px. Use `--case=heading` to repeat one case, or pass several `--case` arguments. Run sites one at a time when measuring refresh latency. `--render` runs the source writer and independent site without the editor. Without either flag it only checks source edits and Undo. A CSS Module case needs rendered classes from a browser.

The second command drives selection, the inspector, pending Undo and Redo, Save and saved Undo through the editor controls. It uses the installed Google Chrome in headless mode and the packaged Electron runtime with an isolated home folder. The sites and editor use loopback ports. Both scripts block external browser requests, video and audio. They print their results to standard output and exit nonzero on failures. A data-driven text binding keeps its source expression and produces an explicit refusal.

On Prosper, append `--class-conflict` to the second command to check a genuine override. The hero’s own colour utility takes priority over its shared text class. The test checks the unchanged rendered colour, the saved class rule, the warning and exact Undo.

The [real-site results](scripts/studio/edit-matrix-results.md) include the per-edit checks, timing failures and supported content limits.

### Style and class writes

Studio can save several style changes together across elements, breakpoints and states. The default target is the attached CSS class or combo. **Only this
one** writes a Tailwind utility to the selected static JSX element. Sites
created by Studio use desktop as base and 991, 767 and 479 px maximum-width
breakpoints. Opened and cloned projects use mobile-first as the compatibility
default. Site settings shows the direction. Tailwind's max variant uses
the next integer threshold because its comparison is strict. Current
targets `aria-current="page"` and retains Webflow Current rules when present.
For elements with a statically identifiable CSS Module class, Studio preserves the imported member and appends the utility. When the selected element already matches an unlayered declaration for that property, a one-off utility carries Tailwind’s important modifier.

For mobile-first sites, an exact named Tailwind breakpoint in the project theme is used when available. Choose **Site colours** in the colour picker to bind a CSS variable. An exact project colour also binds when entered by value. **Detach** keeps a literal value.

Click a section that comes from a page-wide component to select it. Double-click its text to select the element inside. The inspector still identifies shared components and the pages they affect. After a save or Undo the canvas compares the changed class tokens with the locally served page.

Site settings → **Save through agent** continues to control
legacy saves. Direct class operations require direct saving to be enabled.

When Studio finds a competing declaration that wins, Save writes the change and shows **May be overridden here**. An unavailable stylesheet match is inconclusive.
For compiled Next stylesheets, Studio checks whether the authored selector
matches a unique set of rules in the frame's CSSOM. When it cannot prove the
match, the effect is unknown. After a predicted win, the overlay also checks
the displayed property once the frame receives the new stylesheet. Studio refuses unsupported scoped edits
and shows the reason. Class operations list usage, move supported one-offs
into a class, add or remove class tokens, detach supported base rules, and
rename across the resolved project. Dynamic expressions or other unsafe rename
references are reported with file offsets. Extraction and detach refuse
conditional, unsupported or ambiguous styles that risk changing the cascade.

The build reads the class engine directly from
`packages/parser/src/classes` at Git commit
`9f1417575688fa2c18b66297458a90a077282c8a`. A shallow checkout
needs that commit, obtainable with `git fetch origin 9f1417575688fa2c18b66297458a90a077282c8a`. The build
bundles parser dependencies for Node and ships the result in
`Contents/Resources/studio/planner.mjs`. Its browser helper, `context.mjs`,
captures selector matches for the individual rendered element. Save reads a
fresh selection key. A change of instance, DOM revision or stylesheet makes
the cascade result uncertain. After a utility replacement, matches based on the
previous class list cannot establish the winning rule. To update the pin, change the SHA in
`packages/server/studio/build.mjs` and run the bundled planner fixture.

From a clean checkout on macOS, run these commands from `apps/desktop-local`.
Bun imports the committed workspace lockfile.

```sh
bun install --frozen-lockfile
bun run turbo run build --filter=@airship/server --concurrency=1
cd packages/server
bun test ./studio/lock.fixture.mjs
bun studio/build.mjs
node --test studio/planner.fixture.mjs studio/context.fixture.mjs studio/review.fixture.mjs studio/checkpoints.fixture.mjs studio/save.fixture.mjs studio/writes.fixture.mjs
bun x vitest run --config studio/vitest.config.mjs
```

Studio serializes its own agent turns, direct saves, token writes and Undo
across daemons for the same project and Studio profile. Each direct write
observes a two-second quiet window, compares the preview with current source
and replans when it can verify the same component and JSX element. If the
component's source changed, scoped Save asks for a fresh selection. Legacy
agent fallback receives the original target description and verifies it.

Each direct Save batch or Undo creates one checkpoint under
`refs/weblab-studio/checkpoints/` in a Studio-owned bare Git repository at
`checkpoints/<device>-<inode>.git` in the profile. The checkpoint contains
the project's HEAD tree with each touched file's exact pre-image. The project's
own history, refs and mirror pushes exclude these snapshots. Studio keeps the
latest 50 plus all checkpoints from the past seven days. It keeps unresolved
conflicts. Before changing a file, Studio pins the checkpoint to the Save job.
When a checkpoint ages out, Studio checks that the normal history record
contains the job's exact before and after bytes and flushes it to disk.
It then releases the pin. A missing, incomplete or unreadable history record
keeps the recovery copy and Git ref, including for earlier saves. Completed
Undo operations age out normally. Studio stores both byte images in
`recovery/<device>-<inode>/` in its profile. If normal history is unwritable,
the completed job reports its recovery location and Undo works after reopening.
The project needs an existing Git commit. A recovery copy on the Mac's
internal drive can be on a different volume from the project.

Studio rechecks each current hash on an open descriptor, writes in place,
fsyncs and verifies the live bytes. Undo checks every file's saved after-state
before it writes. If verification fails after writing starts, Studio attempts
to restore previous writes that still match its output, reports a conflict
and identifies the recovery copies.

**Known terminal-writer window.** An independent writer can finish between
the final hash check and Studio's truncate. Its intervening bytes can be lost
silently even when read-back succeeds. The pre-image and checkpoint capture
only what Studio saw. The macOS fixture in
`apps/desktop/scripts/studio/swap-counterexample.py` demonstrates that case
for Save and Undo and the separate failure of unconditional swap rollback.
