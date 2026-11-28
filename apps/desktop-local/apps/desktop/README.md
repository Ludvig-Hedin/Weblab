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
that folder for editing. Each app takes an Electron single-instance lock in
its own profile. Studio reserves ports 4500–4899 for the site and editor.
Public Weblab uses 4100–4499. Studio update checks are disabled.

Studio saves a single supported base-style change directly by default. Site
settings → **Save through agent** restores the agent path across Studio windows.
The first targets are a static Tailwind JSX display utility with one observed
winning rule and an existing class declaration in a single same-origin CSS
file served from the Next project's `public` directory. The browser rules must
match that file. Studio checks the cascade using the replacement classes.
When the declaration loses or the effect is unknown, Save writes the change
and shows **May be overridden here**, naming the competing rule when available.
Unsupported targets use the agent and show the reason. The build reads the class engine directly from
`packages/parser/src/classes` at Git commit
`77e4a9571900cb97217b2241f042d5297014f182` (the merge of PR #29 on main). A shallow checkout
needs that commit, obtainable with `git fetch origin 77e4a9571900cb97217b2241f042d5297014f182`. The build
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
node --test studio/planner.fixture.mjs studio/context.fixture.mjs studio/review.fixture.mjs studio/checkpoints.fixture.mjs studio/save.fixture.mjs
bun x vitest run --config studio/vitest.config.mjs
```

Studio serializes its own agent turns, direct saves, token writes and Undo
across daemons for the same project and Studio profile. Each direct write
observes a two-second quiet window, compares the preview with current source
and replans when it can verify the same component and JSX element. If the
component's source changed, the agent receives the original target description
and must verify its identity before editing.

Each direct Save batch or Undo creates one checkpoint under
`refs/weblab-studio/checkpoints/` in a Studio-owned bare Git repository at
`checkpoints/<device>-<inode>.git` in the profile. The checkpoint contains
the project's HEAD tree with the touched file's exact pre-image. The project's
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

Studio rechecks the current hash on an open descriptor, writes in place, fsyncs
and verifies the live file. Direct Undo checks the saved after-state and
follows the same backup and write path. If verification fails after writing
starts, the job reports a conflict and identifies the recovery copies.

**Known terminal-writer window.** An independent writer can finish between
the final hash check and Studio's truncate. Its intervening bytes can be lost
silently even when read-back succeeds. The pre-image and checkpoint capture
only what Studio saw. The macOS fixture in
`apps/desktop/scripts/studio/swap-counterexample.py` demonstrates that case
for Save and Undo and the separate failure of unconditional swap rollback.
