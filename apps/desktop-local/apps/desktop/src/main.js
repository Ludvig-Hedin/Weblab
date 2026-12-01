// biome-ignore-all lint/correctness/noGlobalDirnameFilename: Electron loads this file as CommonJS, where import.meta does not exist.
const {
  app,
  BrowserWindow,
  clipboard,
  WebContentsView,
  ipcMain,
  dialog,
  shell,
  Menu,
  nativeImage,
  nativeTheme,
} = require("electron");
const { join } = require("node:path");
const sites = require("./sites");
const auth = require("./auth");
const { SiteRunner } = require("./runner");
const cloner = require("./clone");
const envSettings = require("./env-settings");
const github = require("./github");
const publish = require("./publish-ipc");
const content = require("./content-ipc");
const previews = require("./previews");
const favicon = require("./favicon");
const updates = require("./updates");

const TOP_BAR = 40;
/** What Weblab Studio's editor bar may ask the window bar to press. */
const STUDIO_HOST_ACTIONS = new Set([
  "branch",
  "connect",
  "content",
  "publish",
  "refresh",
  "settings",
  "sites",
  "update",
  "upload",
]);
const WEB_LINK = /^https?:/;
const BG = "#1E1E1E";

const { productName, weblabFlavor } = require("../package.json");
const studio = weblabFlavor === "studio";
app.setName(productName);
if (studio) {
  const profile =
    process.env.WEBLAB_STUDIO_USER_DATA ||
    join(app.getPath("appData"), productName);
  app.setPath("userData", profile);
  app.setPath("sessionData", profile);
}
// Lets a test run keep its own site list.
if (!studio && process.env.WEBLAB_USER_DATA) {
  app.setPath("userData", process.env.WEBLAB_USER_DATA);
}

// Electron scopes this lock to the selected userData directory.
if (!app.requestSingleInstanceLock()) {
  app.exit(0);
}

const windows = new Map();

/**
 * What shows behind a page before it paints. Weblab Studio follows the Mac's
 * appearance, so its window and editor view take the page colour of the
 * current theme; before, a light Studio opened on a dark grey that flashed
 * behind the editor while it loaded. The public flavor stays dark.
 */
function backdrop() {
  if (!studio) {
    return BG;
  }
  return nativeTheme.shouldUseDarkColors ? "#141414" : "#FBFBFA";
}
if (studio) {
  nativeTheme.on("updated", () => {
    for (const [win, session] of windows) {
      if (!win.isDestroyed()) {
        win.setBackgroundColor(backdrop());
      }
      const view = session.editorView;
      if (view && !view.webContents.isDestroyed()) {
        view.setBackgroundColor(backdrop());
      }
    }
  });
}
sites.setOpenChecker((id) =>
  [...windows.values()].some(
    (session) =>
      session.openSiteId === id ||
      session.pendingSiteId === id ||
      session.openingSiteId === id
  )
);
const pendingFiles = [];
const pendingStops = new Set();
let quitting = false;
let availableUpdate = null;
let updateCheck = null;

// Finder sends this before ready when a folder starts the app from the Dock.
app.on("open-file", (event, path) => {
  event.preventDefault();
  pendingFiles.push(path);
  if (app.isReady()) {
    flushFiles();
  }
});

function send(session, channel, payload) {
  if (session?.win && !session.win.isDestroyed()) {
    session.win.webContents.send(channel, payload);
  }
}

function broadcast(channel, payload) {
  for (const session of windows.values()) {
    send(session, channel, payload);
  }
}

function showUpdateDialog(options) {
  const window = focusedSession()?.win;
  return window
    ? dialog.showMessageBox(window, options)
    : dialog.showMessageBox(options);
}

async function downloadUpdate() {
  if (!availableUpdate) {
    return;
  }
  try {
    await shell.openExternal(availableUpdate.downloadUrl);
  } catch {
    await showUpdateDialog({
      buttons: ["OK"],
      message: "Couldn’t open the update download.",
      type: "error",
    });
  }
}

async function checkForUpdates(manual = false) {
  if (studio) {
    return;
  }
  updateCheck ||= updates
    .findUpdate(app.getVersion())
    .then((result) => {
      availableUpdate = result;
      broadcast("updates:available", result?.version || null);
      return result;
    })
    .finally(() => {
      updateCheck = null;
    });
  try {
    const result = await updateCheck;
    if (!manual) {
      return;
    }
    if (!result) {
      await showUpdateDialog({
        buttons: ["OK"],
        message: `Weblab ${app.getVersion()} is up to date.`,
        type: "info",
      });
      return;
    }
    const { response } = await showUpdateDialog({
      buttons: ["Later", "Download"],
      defaultId: 1,
      detail: "Download the new Mac app and move it to Applications to update.",
      message: `Weblab ${result.version} is available.`,
      type: "info",
    });
    if (response === 1) {
      await downloadUpdate();
    }
  } catch {
    if (manual) {
      await showUpdateDialog({
        buttons: ["OK"],
        message: "Couldn’t check for updates. Try again later.",
        type: "warning",
      });
    }
  }
}

function sessionFor(event) {
  for (const session of windows.values()) {
    if (
      event.sender === session.win.webContents ||
      event.sender === session.editorView?.webContents
    ) {
      return session;
    }
  }
  return null;
}

function focusedSession() {
  return (
    windows.get(BrowserWindow.getFocusedWindow()) ||
    windows.values().next().value
  );
}

function onRunnerEvent(session, event) {
  if (session.closing || session.closePromise) {
    return;
  }
  if (session.webflowImport && event.type === "error") {
    session.webflowImport.message = event.message;
    return;
  }
  if (event.type === "ready") {
    session.openSiteUrl = event.siteUrl || null;
    refreshPreview(session.openSiteId, session.openSiteUrl);
    if (session.webflowImport) {
      session.webflowEditorUrl = event.url;
      return;
    }
    showEditor(session, event.url, () => send(session, "site:event", event));
    return;
  }
  if (event.type === "error") {
    session.webflowEditorUrl = null;
    if (contentIpc?.hasPending(session)) {
      if (!session.inlineRunnerError) {
        dialog.showMessageBox(session.win, {
          buttons: ["Keep editing"],
          detail: "Save or discard your text. Then you can restart the site.",
          message: "The site stopped. Your page text is still here.",
          type: "warning",
        });
      }
      session.inlineRunnerError = event;
      return;
    }
    hideEditor(session);
  }
  send(session, "site:event", event);
}

function layoutEditor(session) {
  if (!(session.win && session.editorView)) {
    return;
  }
  const [width, height] = session.win.getContentSize();
  // Weblab Studio has one bar, the editor's own, so the editor fills the
  // window and the window's bar stays behind it (see STUDIO_HOST_ACTIONS).
  const top = studio ? 0 : TOP_BAR;
  session.editorView.setBounds({
    height: Math.max(0, height - top),
    width,
    x: 0,
    y: top,
  });
}

/** Studio's editor bar is 56 px tall; centre the window buttons in it. */
function placeWindowButtons(session, inEditor) {
  if (studio && process.platform === "darwin" && !session.win.isDestroyed()) {
    session.win.setWindowButtonPosition(
      inEditor ? { x: 16, y: 21 } : { x: 14, y: 13 }
    );
  }
}

function showEditor(session, url, onShown) {
  hideEditor(session);
  publishIpc?.reset(session);
  placeWindowButtons(session, true);
  session.editorView = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: join(__dirname, "editor-preload.js"),
      sandbox: true,
    },
  });
  session.editorView.setBackgroundColor(backdrop());
  const { origin } = new URL(url);
  session.editorView.webContents.setWindowOpenHandler(({ url: target }) => {
    if (WEB_LINK.test(target)) {
      shell.openExternal(target);
    }
    return { action: "deny" };
  });
  session.editorView.webContents.on("will-navigate", (event, target) => {
    if (new URL(target).origin !== origin) {
      event.preventDefault();
      if (WEB_LINK.test(target)) {
        shell.openExternal(target);
      }
    }
  });
  const view = session.editorView;
  // Attached (so the page gets its real size) but hidden until it has loaded.
  view.setVisible(false);
  session.win.contentView.addChildView(view);
  layoutEditor(session);
  let shown = false;
  const reveal = () => {
    if (shown || session.editorView !== view || session.win.isDestroyed()) {
      return;
    }
    shown = true;
    view.setVisible(!session.editorFrozen);
    onShown();
  };
  view.webContents.once("did-finish-load", reveal);
  view.webContents.once("did-fail-load", reveal);
  setTimeout(reveal, 15_000);
  view.webContents.loadURL(url);
}

function hideEditor(session) {
  contentIpc?.reset(session);
  placeWindowButtons(session, false);
  if (!session.editorView) {
    return;
  }
  const view = session.editorView;
  session.editorView = null;
  if (!session.win.isDestroyed()) {
    session.win.contentView.removeChildView(view);
  }
  view.webContents.close();
}

/** Saves a fresh dashboard picture, then tells the dashboard. */
function refreshPreview(id, url, timeoutMs) {
  if (!(id && url)) {
    return Promise.resolve();
  }
  return previews.capture(id, url, timeoutMs).then((saved) => {
    if (saved) {
      broadcast("sites:changed");
    }
  });
}

function cancelWebflowImport(session) {
  const attempt = session.webflowImport;
  attempt?.controller.abort();
  return attempt?.dispose?.();
}

function closeSite(session) {
  if (session.closePromise) {
    return session.closePromise;
  }
  const importCleanup = cancelWebflowImport(session);
  session.closePromise = (async () => {
    hideEditor(session);
    const id = session.openSiteId;
    const url = session.openSiteUrl;
    try {
      // One last picture so the card shows the latest edits. Kept short,
      // since the user is waiting to see the dashboard.
      if (!quitting) {
        await refreshPreview(id, url, 3000);
      }
    } finally {
      await Promise.all([session.runner.stop(), importCleanup]);
      session.openSiteId = null;
      session.openSiteUrl = null;
      session.webflowEditorUrl = null;
    }
  })().finally(() => {
    session.closePromise = null;
  });
  return session.closePromise;
}

function createWindow(siteId = null) {
  const session = {
    closePromise: null,
    closing: false,
    editorView: null,
    openingSiteId: null,
    openSiteId: null,
    openSiteUrl: null,
    pendingSiteId: siteId,
    ready: false,
    runner: null,
    win: null,
  };
  session.runner = new SiteRunner((event) => onRunnerEvent(session, event));
  const win = new BrowserWindow({
    backgroundColor: backdrop(),
    height: 820,
    minHeight: 560,
    minWidth: 820,
    show: false,
    title: productName,
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 14, y: 13 },
    webPreferences: {
      additionalArguments: studio ? ["--weblab-studio"] : [],
      contextIsolation: true,
      nodeIntegration: false,
      preload: join(__dirname, "preload.js"),
      sandbox: true,
    },
    width: 1280,
  });
  session.win = win;
  windows.set(win, session);
  win.loadFile(join(__dirname, "../renderer/index.html"));
  win.once("ready-to-show", () => win.show());
  win.on("resize", () => layoutEditor(session));
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());

  win.on("close", (event) => {
    if (!contentIpc?.hasPending(session)) {
      return;
    }
    event.preventDefault();
    if (session.inlineClosePrompt) {
      return;
    }
    session.inlineClosePrompt = true;
    dialog
      .showMessageBox(win, {
        buttons: ["Keep editing", "Discard and close"],
        cancelId: 0,
        defaultId: 0,
        detail: "Keep editing to save it, or discard the text and close.",
        message: "This page has text that has not been saved.",
        type: "question",
      })
      .then(({ response }) => {
        if (response === 1 && !win.isDestroyed()) {
          contentIpc?.reset(session);
          win.close();
        }
      })
      .finally(() => {
        session.inlineClosePrompt = false;
      });
  });

  win.on("closed", () => {
    session.closing = true;
    publishIpc?.close(session);
    const stop = closeSite(session);
    pendingStops.add(stop);
    stop.finally(() => pendingStops.delete(stop));
    windows.delete(win);
  });
  return session;
}

function queueSite(session, site) {
  session.pendingSiteId = site.id;
  session.win.show();
  session.win.focus();
  if (session.ready) {
    send(session, "nav:site", site);
    session.pendingSiteId = null;
  }
}

function openInNewWindow(site) {
  const existing = [...windows.values()].find(
    (session) =>
      (!session.closePromise && session.openSiteId === site.id) ||
      session.pendingSiteId === site.id
  );
  if (existing) {
    existing.win.show();
    existing.win.focus();
    return;
  }
  createWindow(site.id);
}

async function openFolderPath(path, source = null) {
  if (typeof path !== "string") {
    send(
      source || focusedSession(),
      "nav:siteError",
      "Choose a website folder or HTML file."
    );
    return { ok: false };
  }
  let site;
  try {
    site = await (sites.looksLikeHtml(path)
      ? sites.addHtml(path)
      : sites.add(path));
  } catch (error) {
    send(source || focusedSession(), "nav:siteError", error.message);
    return { ok: false };
  }
  const existing = [...windows.values()].find(
    (session) =>
      (!session.closePromise && session.openSiteId === site.id) ||
      session.pendingSiteId === site.id
  );
  if (existing) {
    existing.win.show();
    existing.win.focus();
  } else {
    const hasOpenSite = [...windows.values()].some(
      (session) =>
        session.openSiteId || session.pendingSiteId || session.webflowImport
    );
    const target = hasOpenSite
      ? createWindow()
      : source || focusedSession() || createWindow();
    queueSite(target, site);
  }
  broadcast("sites:changed");
  return { ok: true };
}

async function flushFiles() {
  while (pendingFiles.length) {
    // biome-ignore lint/performance/noAwaitInLoops: Preserve Finder's open order while imports reserve their folders.
    await openFolderPath(pendingFiles.shift());
  }
}

async function runWebflowImport(session, selected, attempt) {
  const {
    ImportError,
    importProject,
    prepareExport,
  } = require("./import-webflow");
  const { signal } = attempt.controller;
  const active = () => !(quitting || session.closing || signal.aborted);
  let prepared;
  try {
    send(session, "site:event", {
      step: "Reading the Webflow export…",
      type: "progress",
    });
    const conversion = prepareExport(selected, { signal });
    pendingStops.add(conversion);
    prepared = await conversion.finally(() => pendingStops.delete(conversion));
    attempt.dispose = prepared.dispose;
    if (!active()) {
      return { ok: false };
    }
    send(session, "site:event", {
      step: "Choose where to create the site.",
      type: "progress",
    });
    const destination = await dialog.showOpenDialog(session.win, {
      buttonLabel: "Create site here",
      properties: ["openDirectory", "createDirectory"],
      title: `Choose where to create ${prepared.name}`,
    });
    if (destination.canceled || !destination.filePaths[0] || !active()) {
      return { ok: false };
    }
    attempt.dispose = null;
    const startup = importProject(
      { ...prepared, parent: destination.filePaths[0] },
      async (project) => {
        if (!active()) {
          throw new ImportError("The import was cancelled.");
        }
        const pending = sites.beginWebflowImport(project);
        let committed = false;
        try {
          sites.initGit(project.path, "Imported Webflow");
          session.openSiteId = pending.site.id;
          await session.runner.open(pending.site, {
            async beforeReady(current) {
              await pending.commit(() => current() && active());
              committed = true;
            },
          });
          if (!committed) {
            throw new ImportError(
              attempt.message || "Studio couldn’t start the imported site."
            );
          }
          broadcast("sites:changed");
          return { ok: true, report: prepared.report, site: pending.site };
        } finally {
          pending.dispose();
          if (!committed) {
            await session.runner.stop();
            session.openSiteId = null;
          }
        }
      }
    );
    pendingStops.add(startup);
    try {
      return await startup;
    } finally {
      pendingStops.delete(startup);
    }
  } catch (error) {
    if (signal.aborted) {
      return { ok: false };
    }
    return {
      message:
        error instanceof ImportError
          ? error.message
          : "Studio couldn’t import this site.",
      ok: false,
    };
  } finally {
    await prepared?.dispose();
  }
}

function buildMenu() {
  const template = [
    {
      label: productName,
      submenu: [
        { label: `About ${productName}`, role: "about" },
        {
          click: () => {
            checkForUpdates(true);
          },
          label: "Check for Updates…",
          visible: !studio,
        },
        { type: "separator" },
        {
          click: () => {
            github.signOut();
            buildMenu();
            broadcast("github:changed");
          },
          enabled: Boolean(github.account()),
          label: "Sign out of GitHub",
        },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { label: `Quit ${productName}`, role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [
        {
          accelerator: "CmdOrCtrl+N",
          click: () => send(focusedSession(), "nav:new"),
          label: "New website…",
        },
        {
          accelerator: "CmdOrCtrl+O",
          click: () => send(focusedSession(), "nav:open"),
          label: "Open file or folder…",
        },
        { type: "separator" },
        { role: "close" },
      ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        {
          accelerator: "CmdOrCtrl+R",
          click: () => {
            const session = focusedSession();
            if (contentIpc?.hasPending(session)) {
              dialog.showMessageBox(session.win, {
                buttons: ["Keep editing"],
                message: "Save or discard the page text before reloading.",
                type: "info",
              });
              return;
            }
            session?.editorView?.webContents.reload();
          },
          label: "Reload editor",
        },
        { role: "togglefullscreen" },
        ...(app.isPackaged ? [] : [{ role: "toggleDevTools" }]),
      ],
    },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

let publishIpc = null;
let contentIpc = null;

function registerIpc() {
  ipcMain.handle("updates:status", () => availableUpdate?.version || null);
  ipcMain.handle("updates:download", (event) => {
    if (event.sender === sessionFor(event)?.win.webContents) {
      return downloadUpdate();
    }
  });
  publishIpc = publish.register({
    send,
    sessionFor,
  });
  contentIpc = content.register({
    inlineSettled: (session) => {
      if (!session.inlineRunnerError) {
        return;
      }
      setTimeout(() => {
        const event = session.inlineRunnerError;
        session.inlineRunnerError = null;
        if (event && !session.win.isDestroyed()) {
          onRunnerEvent(session, event);
        }
      }, 0);
    },
    send,
    sessionFor,
  });
  ipcMain.handle("nav:ready", (event) => {
    const session = sessionFor(event);
    if (!session || event.sender !== session.win.webContents) {
      return;
    }
    session.ready = true;
    if (session.pendingSiteId) {
      const site = sites.get(session.pendingSiteId);
      session.pendingSiteId = null;
      if (site) {
        send(session, "nav:site", site);
      }
    }
  });
  ipcMain.handle("auth:state", () => auth.state());
  ipcMain.handle("auth:login", (event) => {
    const session = sessionFor(event);
    auth.startLogin((payload) => {
      if (payload.type === "done" && payload.ok) {
        broadcast("auth:event", payload);
      } else {
        send(session, "auth:event", payload);
      }
    });
  });
  ipcMain.handle("auth:code", (_e, code) => auth.submitCode(code));
  ipcMain.handle("auth:cancel", () => auth.cancelLogin());
  ipcMain.handle("auth:apiKey", (event, key) => {
    try {
      auth.saveApiKey(key);
      const source = sessionFor(event);
      for (const session of windows.values()) {
        if (session !== source) {
          send(session, "auth:event", { ok: true, type: "done" });
        }
      }
      return { ok: true };
    } catch (err) {
      return { message: err.message, ok: false };
    }
  });
  ipcMain.handle("auth:openLink", (_e, url) => {
    if (typeof url === "string" && url.startsWith("https://")) {
      shell.openExternal(url);
    }
  });

  ipcMain.handle("sites:list", async () =>
    Promise.all(
      (await sites.list()).map(async (site) => {
        let icon = null;
        if (!site.missing) {
          try {
            icon = await favicon.read((await sites.verified(site.id)).path);
          } catch {
            /* No reads from an unresolved folder. */
          }
        }
        return {
          ...site,
          favicon: icon,
          preview: await previews.read(site.id),
        };
      })
    )
  );
  ipcMain.handle("sites:create", async (_e, name) => {
    try {
      return { ok: true, site: await sites.create(name) };
    } catch (err) {
      return { message: err.message, ok: false };
    }
  });
  const fromDashboard = (event) => {
    const session = sessionFor(event);
    return event.sender === session?.win.webContents ? session : null;
  };
  if (studio) {
    ipcMain.handle("sites:importWebflow", async (event) => {
      const session = fromDashboard(event);
      if (
        !session ||
        session.openSiteId ||
        session.closePromise ||
        session.webflowImport
      ) {
        return { ok: false };
      }
      const attempt = { controller: new AbortController() };
      session.webflowImport = attempt;
      try {
        const result = await dialog.showOpenDialog(session.win, {
          buttonLabel: "Import",
          filters: [{ extensions: ["zip"], name: "Webflow code export" }],
          properties: ["openFile"],
          title: "Choose a Webflow code export",
        });
        if (result.canceled || !result.filePaths[0] || session.closing) {
          return { ok: false };
        }
        return await runWebflowImport(session, result.filePaths[0], attempt);
      } finally {
        session.webflowImport = null;
      }
    });
    ipcMain.handle("sites:finishWebflowImport", (event) => {
      const session = fromDashboard(event);
      const url = session?.webflowEditorUrl;
      if (!url || session.closePromise) {
        return { ok: false };
      }
      session.webflowEditorUrl = null;
      const editor = new URL(url);
      editor.searchParams.set("__airship", "shell");
      showEditor(session, editor.href, () =>
        send(session, "site:event", { type: "ready" })
      );
      return { ok: true };
    });
  }
  const organizationChange = (operation) => {
    try {
      const folder = operation();
      broadcast("sites:changed");
      return { ok: true, ...(folder ? { folder } : {}) };
    } catch (error) {
      return { message: error.message, ok: false };
    }
  };
  ipcMain.handle("folders:list", (event) =>
    fromDashboard(event) ? sites.folderList() : []
  );
  ipcMain.handle("folders:create", (event, name) =>
    fromDashboard(event)
      ? organizationChange(() => sites.folderCreate(name))
      : { ok: false }
  );
  ipcMain.handle("folders:rename", (event, id, name) =>
    fromDashboard(event)
      ? organizationChange(() => sites.folderRename(id, name))
      : { ok: false }
  );
  ipcMain.handle("folders:remove", (event, id) =>
    fromDashboard(event)
      ? organizationChange(() => sites.folderRemove(id))
      : { ok: false }
  );
  ipcMain.handle("folders:menu", (event, id) => {
    const session = fromDashboard(event);
    if (!(session && sites.folderList().some((folder) => folder.id === id))) {
      return null;
    }
    return new Promise((resolve) => {
      Menu.buildFromTemplate([
        { click: () => resolve("rename"), label: "Rename folder…" },
        {
          click: () => {
            const result = organizationChange(() => sites.folderRemove(id));
            resolve(result.ok ? "removed" : null);
          },
          label: "Remove folder",
        },
      ]).popup({
        callback: () => setTimeout(() => resolve(null), 50),
        window: session.win,
      });
    });
  });
  ipcMain.handle("sites:details", async (event, id) => {
    if (!fromDashboard(event)) {
      return null;
    }
    try {
      return await sites.details(id);
    } catch {
      return { error: "Couldn’t read site details. Try again." };
    }
  });
  ipcMain.handle("sites:locate", async (event, id) => {
    const session = fromDashboard(event);
    if (!(session && sites.get(id))) {
      return { error: "This site is no longer in your list." };
    }
    if (
      [...windows.values()].some(
        (window) =>
          window.openSiteId === id ||
          window.openingSiteId === id ||
          window.pendingSiteId === id
      )
    ) {
      return {
        error: "Close this site in every window before choosing a folder.",
      };
    }
    const result = await dialog.showOpenDialog(session.win, {
      buttonLabel: "Choose folder",
      properties: ["openDirectory"],
      title: "Locate this site’s folder",
    });
    if (result.canceled || !result.filePaths[0]) {
      return { canceled: true };
    }
    try {
      return {
        candidate: await sites.prepareLocation(id, result.filePaths[0]),
      };
    } catch (error) {
      return {
        error: error.code
          ? "This folder could not be verified. Choose the site’s website folder."
          : error.message,
      };
    }
  });
  ipcMain.handle("sites:confirmLocation", async (event, id, token) => {
    if (!fromDashboard(event)) {
      return { ok: false };
    }
    try {
      const site = await sites.confirmLocation(id, token);
      broadcast("sites:changed");
      return { ok: true, site };
    } catch (error) {
      return {
        error: error.code
          ? "The folder changed or this confirmation expired. Choose it again."
          : error.message,
        ok: false,
      };
    }
  });
  ipcMain.handle("sites:reveal", async (event, id) => {
    if (!fromDashboard(event)) {
      return { ok: false };
    }
    try {
      const site = await sites.verified(id, { resolve: true });
      shell.showItemInFolder(
        site.entry ? join(site.path, site.entry) : site.path
      );
      return { ok: true };
    } catch {
      return {
        error: "Locate the site’s folder before showing it in Finder.",
        ok: false,
      };
    }
  });
  ipcMain.handle("sites:copyPath", async (event, id) => {
    if (!fromDashboard(event)) {
      return { ok: false };
    }
    try {
      const site = await sites.verified(id, { resolve: true });
      clipboard.writeText(site.path);
      return { ok: true };
    } catch {
      return {
        error: "Locate the site’s folder before copying its current path.",
        ok: false,
      };
    }
  });
  ipcMain.handle("sites:pickFolder", async (event) => {
    const session = sessionFor(event);
    if (!session || event.sender !== session.win.webContents) {
      return { ok: false };
    }
    const result = await dialog.showOpenDialog(session.win, {
      buttonLabel: "Open",
      properties: ["openFile", "openDirectory"],
      title: "Open a website folder or HTML file",
    });
    if (result.canceled || !result.filePaths[0]) {
      return { ok: false };
    }
    const [path] = result.filePaths;
    try {
      return {
        ok: true,
        site: await (sites.looksLikeHtml(path)
          ? sites.addHtml(path)
          : sites.add(path)),
      };
    } catch (error) {
      return {
        message: `Couldn’t open this site: ${error.message}`,
        ok: false,
      };
    }
  });
  ipcMain.handle("sites:dropFolder", (event, path) => {
    const session = sessionFor(event);
    if (!session) {
      return { ok: false };
    }
    return openFolderPath(path, session);
  });
  ipcMain.handle("sites:openNewWindow", async (event, id) => {
    if (!fromDashboard(event)) {
      return { ok: false };
    }
    try {
      const site = await sites.verified(id, { resolve: true });
      openInNewWindow(site);
      return { ok: true };
    } catch (error) {
      return { code: "source-unavailable", message: error.message, ok: false };
    }
  });
  ipcMain.handle("sites:menu", async (event, id) => {
    const session = fromDashboard(event);
    const site = sites.get(id);
    if (!(session && site)) {
      return null;
    }
    let available = null;
    try {
      available = await sites.verified(id);
    } catch {
      /* Recovery stays available. */
    }
    return new Promise((resolve) => {
      const folders = sites.folderList();
      const move = (folderId) => {
        try {
          sites.moveToFolder(id, folderId);
          broadcast("sites:changed");
          resolve("organization-changed");
        } catch {
          resolve(null);
        }
      };
      const menu = Menu.buildFromTemplate([
        { click: () => resolve("open"), label: "Open" },
        { click: () => resolve("new-window"), label: "Open in New Window" },
        { click: () => resolve("details"), label: "Show details" },
        ...(available &&
        !site.entry &&
        envSettings.describe(available.path).length > 0
          ? [{ click: () => resolve("settings"), label: "Site settings" }]
          : []),
        {
          label: "Move to folder",
          submenu: [
            {
              checked: !site.folderId,
              click: () => move(null),
              label: "All sites",
              type: "checkbox",
            },
            ...folders.map((folder) => ({
              checked: site.folderId === folder.id,
              click: () => move(folder.id),
              label: folder.name,
              type: "checkbox",
            })),
          ],
        },
        {
          click: async () => {
            try {
              const current = await sites.verified(id, { resolve: true });
              shell.showItemInFolder(
                current.entry ? join(current.path, current.entry) : current.path
              );
            } catch {
              resolve("details");
            }
          },
          enabled: Boolean(available),
          label: "Show in Finder",
        },
        { type: "separator" },
        {
          click: () => {
            try {
              sites.remove(id);
              previews.remove(id);
              broadcast("sites:changed");
              resolve("removed");
            } catch (error) {
              dialog.showMessageBox(session.win, {
                buttons: ["OK"],
                message: error.message,
                type: "info",
              });
              resolve(null);
            }
          },
          label: "Remove from list",
        },
      ]);
      menu.popup({
        callback: () => setTimeout(() => resolve(null), 50),
        window: session.win,
      });
    });
  });

  ipcMain.handle("site:open", async (event, id, options) => {
    const session = sessionFor(event);
    if (
      !session ||
      event.sender !== session.win.webContents ||
      session.webflowImport ||
      !sites.get(id)
    ) {
      return { ok: false };
    }
    let site;
    try {
      site = await sites.verified(id, { resolve: true });
    } catch (error) {
      session.openingSiteId = null;
      return { code: "source-unavailable", message: error.message, ok: false };
    }
    session.openingSiteId = id;
    const closing = [...windows.values()].find(
      (candidate) =>
        candidate !== session &&
        candidate.openSiteId === id &&
        candidate.closePromise
    );
    if (closing) {
      await closing.closePromise;
    }
    const other = [...windows.values()].find(
      (candidate) =>
        candidate !== session &&
        !candidate.closePromise &&
        candidate.openSiteId === id
    );
    if (other) {
      other.win.show();
      other.win.focus();
      session.openingSiteId = null;
      return { code: "already-open", ok: false };
    }
    if (session.openSiteId || session.closePromise) {
      await closeSite(session);
    }
    try {
      await sites.assertVerified(site);
    } catch (error) {
      session.openingSiteId = null;
      return { code: "source-unavailable", message: error.message, ok: false };
    }
    sites.touch(id);
    session.openSiteId = id;
    session.openingSiteId = null;
    session.openSiteUrl = null;
    session.runner.open(site, { fresh: Boolean(options?.fresh) });
    return { ok: true, site };
  });
  ipcMain.handle("site:close", (event) => {
    const session = sessionFor(event);
    return session && event.sender === session.win.webContents
      ? closeSite(session)
      : undefined;
  });

  ipcMain.handle("clone:parse", (_e, link) => cloner.parseRepo(link));
  ipcMain.handle("clone:start", async (_e, link, name) => {
    try {
      const site = await cloner.clone(link, name, (text) =>
        broadcast("clone:progress", text)
      );
      return { ok: true, site };
    } catch (err) {
      return { message: err.message, ok: false };
    }
  });
  ipcMain.handle("clone:cancel", () => cloner.cancel());

  ipcMain.handle("github:account", () => github.account());
  ipcMain.handle("github:repos", () => github.listRepos());
  ipcMain.handle("github:signIn", () => {
    github.startSignIn((payload) => {
      if (payload.type === "code") {
        // Copy the code so the user can paste it on GitHub's page.
        clipboard.writeText(payload.userCode);
      }
      if (payload.type === "done" && payload.ok) {
        buildMenu();
      }
      broadcast("github:event", payload);
    });
  });
  ipcMain.handle("github:cancel", () => github.cancelSignIn());
  ipcMain.handle("github:signOut", () => {
    github.signOut();
    buildMenu();
  });
  ipcMain.handle("github:copy", (_e, text) => {
    if (typeof text === "string" && text.length < 64) {
      clipboard.writeText(text);
    }
  });

  // Every settings operation uses the same checked source as opening/publishing.
  if (studio) {
    const fs = require("node:fs");
    const pref = join(app.getPath("userData"), "save-through-agent");
    ipcMain.handle("studio:agent-save", (event, enabled) => {
      if (!fromDashboard(event)) {
        throw new Error("Open Settings in Studio.");
      }
      if (enabled === true) {
        fs.writeFileSync(pref, "", { mode: 0o600 });
      }
      if (enabled === false) {
        fs.rmSync(pref, { force: true });
      }
      return fs.existsSync(pref);
    });
  }
  ipcMain.handle("settings:get", async (event, id) => {
    if (!fromDashboard(event)) {
      return [];
    }
    try {
      const site = await sites.verified(id);
      return site.entry ? [] : envSettings.describe(site.path);
    } catch {
      return [];
    }
  });
  ipcMain.handle("settings:needed", async (event, id) => {
    if (!fromDashboard(event)) {
      return false;
    }
    try {
      const site = await sites.verified(id);
      if (site.entry) {
        return false;
      }
      const skipped = new Set(site.skippedSettings || []);
      return envSettings
        .missingKeys(site.path)
        .some((key) => !skipped.has(key));
    } catch {
      return false;
    }
  });
  ipcMain.handle("settings:save", async (event, id, answers) => {
    if (!fromDashboard(event)) {
      return { ok: false };
    }
    try {
      const site = await sites.verified(id);
      envSettings.save(site.path, answers);
      return { ok: true };
    } catch {
      return {
        message: "Locate the site’s folder before saving its settings.",
        ok: false,
      };
    }
  });
  ipcMain.handle("settings:skip", async (event, id) => {
    if (!fromDashboard(event)) {
      return { ok: false };
    }
    try {
      const site = await sites.verified(id);
      sites.setSkipped(id, envSettings.missingKeys(site.path));
      return { ok: true };
    } catch {
      return {
        message: "Locate the site’s folder before changing its settings.",
        ok: false,
      };
    }
  });
  // The editor is a native view on top of the page; hide it while a screen
  // such as Site settings is showing.
  ipcMain.handle("editor:visible", (event, visible) => {
    const session = sessionFor(event);
    if (event.sender === session?.win.webContents) {
      session.editorView?.setVisible(Boolean(visible));
    }
  });
  // Edit and Preview: the top bar picks, the editor reports back. Only the
  // editor view may report, and only these two words pass.
  ipcMain.handle("editor:setMode", (event, mode) => {
    const session = sessionFor(event);
    if (
      event.sender === session?.win.webContents &&
      (mode === "edit" || mode === "view")
    ) {
      session.editorView?.webContents.send("editor:setMode", mode);
    }
  });
  // Top-bar buttons for surfaces the editor owns. Only these names pass.
  // Weblab Studio's editor bar stands in for the window's bar: its buttons
  // press the window bar's own (All sites, Publish, Upload…), and the window
  // bar tells it which of them exist right now.
  ipcMain.handle("editor:hostAction", (e, name) => {
    const session = sessionFor(e);
    if (
      studio &&
      session &&
      e.sender === session.editorView?.webContents &&
      STUDIO_HOST_ACTIONS.has(name)
    ) {
      send(session, "host:action", name);
    }
  });
  ipcMain.on("host:state", (e, state) => {
    const session = sessionFor(e);
    if (studio && session && e.sender === session.win.webContents) {
      session.editorView?.webContents.send("host:state", state);
    }
  });
  ipcMain.handle("editor:command", (e, name) => {
    const session = sessionFor(e);
    if (
      e.sender === session?.win.webContents &&
      (name === "palette" || name === "shortcuts")
    ) {
      session.editorView?.webContents.focus();
      session.editorView?.webContents.send("editor:command", name);
    }
  });
  ipcMain.on("editor:modeChanged", (e, mode) => {
    const session = sessionFor(e);
    if (
      e.sender === session?.editorView?.webContents &&
      (mode === "edit" || mode === "view")
    ) {
      send(session, "editor:mode", mode);
    }
  });
}

app.whenReady().then(() => {
  if (process.platform === "darwin" && !app.isPackaged) {
    app.dock?.setIcon(
      nativeImage.createFromPath(join(__dirname, "../assets/icon.png"))
    );
  }
  app.setAboutPanelOptions({
    applicationName: productName,
    copyright: "Made by Ludvig Hedin",
  });
  buildMenu();
  registerIpc();
  if (windows.size === 0) {
    createWindow();
  }
  flushFiles();
  if (app.isPackaged) {
    checkForUpdates();
  }
});

app.on("second-instance", () => {
  const win = focusedSession()?.win;
  if (win?.isMinimized()) {
    win.restore();
  }
  win?.show();
  win?.focus();
});

app.on("activate", () => {
  if (windows.size === 0) {
    createWindow();
  }
});

app.on("window-all-closed", () => app.quit());

// Never leave a site running behind a closed app.
let inlineQuitPrompt = false;
app.on("before-quit", (event) => {
  if (quitting) {
    return;
  }
  const unsaved = [...windows.values()].filter((session) =>
    contentIpc?.hasPending(session)
  );
  if (unsaved.length) {
    event.preventDefault();
    if (!inlineQuitPrompt) {
      inlineQuitPrompt = true;
      dialog
        .showMessageBox(unsaved[0].win, {
          buttons: ["Keep editing", "Discard and quit"],
          cancelId: 0,
          defaultId: 0,
          detail: "Keep editing to save it, or discard the text and quit.",
          message: "Some page text has not been saved.",
          type: "question",
        })
        .then(({ response }) => {
          if (response === 1) {
            for (const session of unsaved) {
              contentIpc?.reset(session);
            }
            app.quit();
          }
        })
        .finally(() => {
          inlineQuitPrompt = false;
        });
    }
    return;
  }
  quitting = true;
  auth.cancelLogin();
  const stops = [...windows.values()].flatMap((session) => {
    const cleanup = cancelWebflowImport(session);
    const pending = cleanup ? [cleanup] : [];
    if (session.closePromise) {
      return [...pending, session.closePromise];
    }
    if (session.runner.running) {
      session.closing = true;
      hideEditor(session);
      return [...pending, session.runner.stop()];
    }
    return pending;
  });
  if (stops.length || pendingStops.size) {
    event.preventDefault();
    Promise.allSettled([...stops, ...pendingStops]).finally(() => app.quit());
  }
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    quitting = true;
    Promise.allSettled([
      ...pendingStops,
      ...[...windows.values()].flatMap((session) => [
        cancelWebflowImport(session),
        session.closePromise || session.runner.stop(),
      ]),
    ]).finally(() => app.exit(0));
  });
}
