// Before/after pictures for the publish review: one page of the live site
// next to the same page on this Mac's running copy. Pictures are taken in a
// hidden, sandboxed window with its own in-memory session (no "persist:"
// prefix, so nothing is written to disk), so they never see the editor, the
// person's cookies or Studio's own pages. That session refuses every
// permission prompt and download.

const { BrowserWindow, session } = require("electron");

const ROUTE = /^\/[A-Za-z0-9._~\-/%]*$/;
const LOCAL = /^http:\/\/(?:localhost|127\.0\.0\.1):\d{2,5}\/?$/;
const LIVE = /^https:\/\/[a-z0-9.-]+\/?$/;
const WIDTH = 1280;
const TRAILING_SLASHES = /\/+$/;
const HEIGHT = 800;
const SETTLE_MS = 1500;
const LOAD_TIMEOUT_MS = 25_000;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Joins a checked base address and page route. */
function pageUrl(base, route, pattern) {
  if (!(pattern.test(base) && ROUTE.test(route)) || route.includes("..")) {
    return null;
  }
  return `${base.replace(TRAILING_SLASHES, "")}${route}`;
}

let locked = false;
function shotSession() {
  const shots = session.fromPartition("weblab-release-shots");
  if (!locked) {
    locked = true;
    shots.setPermissionRequestHandler((_contents, _permission, done) =>
      done(false)
    );
    shots.setPermissionCheckHandler(() => false);
    shots.on("will-download", (event) => event.preventDefault());
  }
  return shots;
}

async function capture(url) {
  const win = new BrowserWindow({
    height: HEIGHT,
    paintWhenInitiallyHidden: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      offscreen: true,
      sandbox: true,
      session: shotSession(),
    },
    width: WIDTH,
  });
  try {
    win.webContents.setAudioMuted(true);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event, next) => {
      if (new URL(next).origin !== new URL(url).origin) {
        event.preventDefault();
      }
    });
    const loaded = win.loadURL(url).then(
      () => true,
      () => false
    );
    const ok = await Promise.race([
      loaded,
      wait(LOAD_TIMEOUT_MS).then(() => false),
    ]);
    if (!ok) {
      return null;
    }
    await wait(SETTLE_MS);
    const image = await win.webContents.capturePage();
    return image.isEmpty() ? null : image.resize({ width: 640 }).toDataURL();
  } catch {
    return null;
  } finally {
    win.destroy();
  }
}

/**
 * `live` is the public address (or "" before the first publish), `local` the
 * running copy on this Mac. Resolves { before, after } as image data URLs;
 * a side is null when it could not be shown.
 */
async function beforeAfter({ live, local, route }) {
  const beforeUrl = live ? pageUrl(live, route, LIVE) : null;
  const afterUrl = local ? pageUrl(local, route, LOCAL) : null;
  if (!afterUrl) {
    throw new Error("Open the site in Studio to see the new version.");
  }
  const [before, after] = await Promise.all([
    beforeUrl ? capture(beforeUrl) : Promise.resolve(null),
    capture(afterUrl),
  ]);
  return { after, before, ok: true, route };
}

module.exports = { beforeAfter, pageUrl };
