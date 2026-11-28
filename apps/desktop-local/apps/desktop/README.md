# Weblab desktop

From the dashboard, **Open file or folder** accepts a plain `.html` file or a website folder with a `package.json` dev script. For HTML, Weblab copies the file and its linked local web assets into a separate folder in Documents/Weblab, then edits that copy. The client's original stays untouched. Keep the assets beside the HTML file in the relative layout the page expects. Data files and files loaded dynamically by scripts may need to be added to the imported folder by hand.

For a Next.js or other app project, choose its folder. A live URL alone has no local source for Weblab to save edits to. For a ZIP export, unpack it first, then choose its HTML file or project folder. Images, PDFs, and design mockups can guide a new build, but they are not editable HTML.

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
that folder for editing. Studio update checks are disabled.

Studio includes a read-only patch planner for one static JSX display utility
or one existing base-class CSS declaration. The CSS planner needs the full
ordered stylesheet context. The build reads the class engine directly from
`packages/parser/src/classes` at Git commit
`003da0f3cfda90305c6baa3c5b5980051b782522` (PR #29). A shallow checkout
needs that object, obtainable with `git fetch origin pull/29/head`. The build
bundles parser dependencies for Node and ships the result in
`Contents/Resources/studio/planner.mjs`. To update the pin, change the SHA in
`packages/server/studio/build.mjs` and run the bundled planner fixture.

From `apps/desktop-local`, run `bun packages/server/studio/build.mjs` and
`node --test packages/server/studio/planner.fixture.mjs`. On macOS, run
`python3 apps/desktop/scripts/studio/swap-counterexample.py` to exercise
two rejected approaches to concurrent writes on disposable files.

Visual Save uses the existing agent. A separate process can finish writing
after a final hash check and before a truncate. A backup of the earlier bytes
and a successful read-back both miss that save. An atomic swap can move a
still-open file into recovery and leave its newer contents off the live path.
