// Opening a site: install if needed, then start the Airship CLI (which starts
// the site's own dev command and the editor proxy) and hand back its URL.
// Each window owns one runner, and each runner opens one site at a time.

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const { join } = require("node:path");
const { cliEntry, bunBinary, childEnv } = require("./runtime");
const { ownsSitePort, snapshotTree, stopGroups, stopTree } = require("./procs");
const auth = require("./auth");
const { createStaticSite } = require("./static-site");
const sites = require("./sites");

const LOG_LIMIT = 400;
const studio = require("../package.json").weblabFlavor === "studio";
const portRangeStart = studio ? 4500 : 4100;
const START_TIMEOUT_MS = 120_000;
const reservedPorts = new Set();
let portQueue = Promise.resolve();
const LINE_BREAK = /\r?\n/;
// Built from a char code so no control character sits in a regex literal.
const CSI_SEQUENCE = new RegExp(
  `${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`,
  "g"
);

class SiteRunner {
  constructor(onEvent) {
    this.onEvent = onEvent;
    this.child = null;
    // Process groups seen under the running site, so nothing it started
    // (even a detached background job) outlives it.
    this.groups = new Set();
    this.watch = null;
    this.install = null;
    this.log = [];
    this.token = 0;
    this.portLease = null;
    this.staticServer = null;
    this.locationWatch = null;
    this.startup = null;
    this.boundSite = null;
  }

  appendLog(text) {
    for (const line of String(text).split(LINE_BREAK)) {
      if (line.trim()) {
        this.log.push(line.replace(CSI_SEQUENCE, ""));
      }
    }
    if (this.log.length > LOG_LIMIT) {
      this.log.splice(0, this.log.length - LOG_LIMIT);
    }
  }

  logTail(lines = 80) {
    return this.log.slice(-lines).join("\n");
  }

  get running() {
    return Boolean(this.child || this.install || this.staticServer);
  }

  /** `fresh` clears the site's build cache first, which a crashed start can leave broken. */
  async open(requestedSite, { beforeReady, fresh = false } = {}) {
    await this.stop();
    this.token += 1;
    const { token } = this;
    const current = () => token === this.token;
    this.log = [];
    this.appendLog(`Opening ${requestedSite.path}`);
    try {
      const site = await this.prepareRoot(requestedSite, fresh, current);
      if (!site) {
        return;
      }
      this.watchRoot(site, current);
      if (!fs.existsSync(site.path)) {
        throw new Friendly(
          "We can’t find this site’s folder. It may have been moved or deleted."
        );
      }
      if (site.entry && !fs.existsSync(join(site.path, site.entry))) {
        throw new Friendly(
          "We can’t find this HTML file. It may have been moved or deleted."
        );
      }
      if (!(site.entry || fs.existsSync(join(site.path, "node_modules")))) {
        this.onEvent({
          step: "Setting up for the first time. This can take a minute.",
          type: "progress",
        });
        await this.runInstall(site.path);
        if (!current()) {
          return;
        }
      }
      this.onEvent({ step: "Starting your site…", type: "progress" });
      await sites.assertVerified(site);
      if (!current()) {
        return;
      }
      const url = await this.startCli(site.path, current, site.entry, site);
      if (!current()) {
        return;
      }
      if (beforeReady) {
        await beforeReady(current);
        if (!current()) {
          return;
        }
      }
      this.onEvent({ step: "Opening the editor…", type: "progress" });
      this.onEvent({ siteUrl: this.siteUrl, type: "ready", url });
    } catch (err) {
      if (!current()) {
        return;
      }
      await this.failStartup(err);
    }
  }

  async failStartup(err) {
    if (!(err instanceof Friendly)) {
      this.appendLog(err?.stack ? err.stack : String(err));
    }
    const cleanup = this.stop();
    const cleanupToken = this.token;
    await cleanup;
    if (this.token !== cleanupToken) {
      return;
    }
    this.onEvent({
      details: this.logTail(),
      message: startupMessage(err),
      type: "error",
    });
  }

  async prepareRoot(requestedSite, fresh, current) {
    const site = await sites.verified(requestedSite.id, { resolve: true });
    if (!current()) {
      return null;
    }
    this.boundSite = site;
    if (fresh && !site.entry) {
      await sites.assertVerified(site);
      if (!current()) {
        return null;
      }
      sites.checkVerifiedSite(site);
      const cache = join(site.path, ".next");
      if (fs.existsSync(cache) && fs.lstatSync(cache).isSymbolicLink()) {
        throw new Friendly(
          "The site’s build cache needs checking before a fresh start."
        );
      }
      fs.rmSync(cache, { force: true, recursive: true });
    }
    return site;
  }

  watchRoot(site, current) {
    this.locationWatch = setInterval(() => {
      if (!current() || sites.currentRootMatches(site)) {
        return;
      }
      this.failStartup(
        new Friendly(
          "The site’s folder moved or changed. Close this site, then use Show details to reconnect it."
        )
      );
    }, 500);
  }

  runInstall(cwd) {
    if (this.boundSite?.path === cwd) {
      sites.checkVerifiedSite(this.boundSite);
    } else {
      sites.checkVerifiedPath(cwd);
    }
    return new Promise((resolve, reject) => {
      const child = spawn(bunBinary(), ["install", "--no-progress"], {
        cwd,
        detached: true,
        env: childEnv(),
        stdio: ["ignore", "pipe", "pipe"],
      });
      this.install = child;
      let packages = 0;
      let diskFull = false;
      const onData = (chunk) => {
        const text = chunk.toString();
        this.appendLog(text);
        diskFull ||= studio && installDiskError.test(text);
        const added = text.match(/^\s*\+ /gm);
        if (added) {
          packages += added.length;
          this.onEvent({
            step: `Setting up for the first time. ${packages} pieces added.`,
            type: "progress",
          });
        }
      };
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      child.on("error", (err) => {
        this.install = null;
        reject(err);
      });
      child.on("exit", (code) => {
        this.install = null;
        if (code === 0) {
          resolve();
        } else {
          reject(
            new Friendly(
              diskFull
                ? "The disk is full. Free up space and try again."
                : "Weblab couldn’t install what your site needs."
            )
          );
        }
      });
    });
  }

  async startCli(cwd, current, entry, site) {
    const lease = await reservePort();
    const { port } = lease;
    if (!current()) {
      lease.release();
      return null;
    }
    this.portLease = lease;
    if (site) {
      await sites.assertVerified(site);
    }
    if (!current()) {
      lease.release();
      return null;
    }
    let staticServer = null;
    if (entry) {
      staticServer = createStaticSite(cwd, entry);
      this.staticServer = staticServer;
      await new Promise((resolve, reject) => {
        staticServer.once("error", reject);
        staticServer.listen(port, "127.0.0.1", resolve);
      });
    }
    if (!current()) {
      return null;
    }
    // The site's own dev server, without the editor on top.
    this.siteUrl = `http://${entry ? "127.0.0.1" : "localhost"}:${port}/`;
    const env = childEnv({
      ELECTRON_RUN_AS_NODE: "1",
      ...(studio
        ? {
            WEBLAB_STUDIO_BREAKPOINT_DIRECTION:
              site?.studioBreakpointDirection === "max" ? "max" : "min",
            WEBLAB_STUDIO_ENGINE: join(
              process.resourcesPath,
              "studio",
              "planner.mjs"
            ),
            WEBLAB_STUDIO_FRAME_PROJECT: site?.studioFrameWidths ? site.id : "",
            WEBLAB_STUDIO_FRAME_WIDTHS: Array.isArray(site?.studioFrameWidths)
              ? site.studioFrameWidths.join(",")
              : "",
            WEBLAB_STUDIO_HISTORY: join(
              require("electron").app.getPath("userData"),
              "history"
            ),
          }
        : {}),
      PORT: String(port),
      ...(fs.existsSync(join(cwd, ".weblab/content/manifest.json"))
        ? { WEBLAB_LOCAL_EDITING: "1" }
        : {}),
    });
    const key = auth.readApiKey();
    if (key) {
      env.ANTHROPIC_API_KEY = key;
      env.WEBLAB_PREVIEW_STRIP_ANTHROPIC_KEY = "1";
    }

    const args = [
      cliEntry(),
      "--cwd",
      cwd,
      ...(entry ? [] : ["--exec", "bun run dev"]),
      "--target",
      String(port),
      "--port",
      String(port + 1),
      "--agent",
      "claude",
      "--json",
    ];
    this.appendLog(`Starting editor on site port ${port}`);
    if (site) {
      sites.checkVerifiedSite(site);
    }
    const child = spawn(process.execPath, args, {
      cwd,
      detached: true,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.child = child;
    this.groups = new Set();
    const remember = () => {
      for (const group of snapshotTree(child.pid).groups) {
        this.groups.add(group);
      }
    };
    clearInterval(this.watch);
    this.watch = setInterval(remember, 1000);

    return new Promise((resolve, reject) => {
      let stdout = "";
      let settled = false;
      let checking = false;
      const startup = new AbortController();
      this.startup = startup;
      const timeout = setTimeout(() => {
        startup.abort(
          new Friendly(
            "Your site did not load within 2 minutes. Check the site log, fix the startup error, then try again."
          )
        );
      }, START_TIMEOUT_MS);
      const cancelled = () => finish(reject, startup.signal.reason);

      const finish = (fn, value) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timeout);
        startup.signal.removeEventListener("abort", cancelled);
        startup.abort();
        if (this.startup === startup) {
          this.startup = null;
        }
        fn(value);
      };
      startup.signal.addEventListener("abort", cancelled, { once: true });
      child.stdout.on("data", (chunk) => {
        this.appendLog(chunk.toString());
        if (checking || settled) {
          return;
        }
        stdout = (stdout + chunk.toString()).slice(-65_536);
        const start = stdout.indexOf("{");
        const end = stdout.lastIndexOf("}");
        if (start === -1 || end <= start) {
          return;
        }
        try {
          const info = JSON.parse(stdout.slice(start, end + 1));
          if (typeof info.url === "string" && info.url) {
            checking = true;
            this.appendLog(
              `Editor proxy started at ${info.url}; waiting for the site`
            );
            this.onEvent({
              step: "Waiting for your site to load…",
              type: "progress",
            });
            // Static HTML has a listener we bound ourselves. For dev
            // commands, confirm the listener belongs to the CLI's tree.
            const ownsTarget = () =>
              staticServer
                ? staticServer.listening
                : ownsSitePort(child.pid, port);
            waitForSite(this.siteUrl, startup.signal, ownsTarget, (line) =>
              this.appendLog(line)
            )
              .then(() => {
                if (current()) {
                  this.appendLog(`Site ready at ${this.siteUrl}`);
                  finish(resolve, info.url);
                }
              })
              .catch((err) => finish(reject, err));
          }
        } catch {
          // Not complete yet.
        }
      });
      child.stderr.on("data", (chunk) => this.appendLog(chunk.toString()));
      child.on("error", (err) => finish(reject, err));
      child.on("exit", (code, signal) => {
        if (this.staticServer === staticServer && staticServer) {
          staticServer.stopStaticSite();
          this.staticServer = null;
        }
        lease.release();
        if (this.portLease === lease) {
          this.portLease = null;
        }
        this.appendLog(`Editor stopped (${signal || `code ${code}`})`);
        if (this.child === child) {
          this.child = null;
        }
        if (!settled) {
          finish(
            reject,
            new Friendly(
              "Your site stopped before it loaded. Check the site log, fix the startup error, then try again."
            )
          );
        } else if (current()) {
          clearInterval(this.watch);
          clearInterval(this.locationWatch);
          this.locationWatch = null;
          stopGroups(this.groups);
          this.onEvent({
            details: this.logTail(),
            message: "Your site stopped unexpectedly.",
            type: "error",
          });
        }
      });
    });
  }

  async stop() {
    this.token += 1;
    this.startup?.abort(new Friendly("Opening the site was cancelled."));
    const { install, child, groups, staticServer, portLease } = this;
    this.portLease = null;
    this.staticServer = null;
    this.boundSite = null;
    clearInterval(this.watch);
    clearInterval(this.locationWatch);
    this.locationWatch = null;
    if (child?.pid && child.exitCode === null) {
      for (const group of snapshotTree(child.pid).groups) {
        groups.add(group);
      }
    }
    this.install = null;
    this.child = null;
    this.groups = new Set();
    await Promise.all([stopTree(install, 3000), stopTree(child, 6000)]);
    if (staticServer) {
      await staticServer.stopStaticSite();
    }
    await stopGroups(groups);
    portLease?.release();
  }
}

// Probe the actual page, not the proxy's listening socket. Next can accept TCP
// connections before compilation succeeds, and can die while the proxy lives.
function probeSite(url, signal) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, { signal }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.setTimeout(5000, () =>
      request.destroy(new Error("Site request timed out"))
    );
    request.on("error", reject);
  });
}

function waitForRetry(signal) {
  return new Promise((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, 500);
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) {
      signal.removeEventListener("abort", cancel);
      cancel();
    }
  });
}

async function waitForSite(url, signal, ownsTarget, appendLog) {
  let lastFailure = "";
  while (!signal.aborted) {
    let failure;
    try {
      // biome-ignore lint/performance/noAwaitInLoops: sequential readiness polling
      const status = await probeSite(url, signal);
      if (status >= 200 && status < 400) {
        if (await ownsTarget()) {
          return;
        }
        failure = "Waiting for the site's own process to listen on its port";
      } else {
        failure = `Site returned HTTP ${status}`;
      }
    } catch (err) {
      failure = `Site request failed: ${err.message}`;
    }
    if (signal.aborted) {
      throw signal.reason;
    }
    if (failure !== lastFailure) {
      appendLog(failure);
      lastFailure = failure;
    }
    await waitForRetry(signal);
  }
  throw signal.reason;
}

function reservePort() {
  const next = portQueue.then(async () => {
    const port = await freePort(portRangeStart);
    reservedPorts.add(port);
    reservedPorts.add(port + 1);
    let released = false;
    return {
      port,
      release() {
        if (!released) {
          released = true;
          reservedPorts.delete(port);
          reservedPorts.delete(port + 1);
        }
      },
    };
  });
  portQueue = next.catch(() => undefined);
  return next;
}

class Friendly extends Error {}
const installDiskError = /ENOSPC|EDQUOT|no space left on device/i;

function startupMessage(error) {
  if (studio && (error.code === "ENOSPC" || error.code === "EDQUOT")) {
    return "The disk is full. Free up space and try again.";
  }
  return error instanceof Friendly || error.code === "source-unavailable"
    ? error.message
    : "Something went wrong while starting your site.";
}

function portFree(port, host) {
  return new Promise((resolve) => {
    const server = net.createServer();
    // Only "taken" counts as taken; a missing IPv6 stack is not a clash.
    server.once("error", (err) =>
      resolve(!["EADDRINUSE", "EACCES"].includes(err.code))
    );
    server.listen({ exclusive: true, host, port }, () =>
      server.close(() => resolve(true))
    );
  });
}

/** First port from `start` that is free on IPv4 and IPv6, with the next one free too for the editor. */
async function freePort(start) {
  for (let port = start; port + 1 < start + 400; port += 1) {
    if (reservedPorts.has(port) || reservedPorts.has(port + 1)) {
      continue;
    }
    // Ports are probed one at a time on purpose: stop at the first free one.
    const free =
      // biome-ignore lint/performance/noAwaitInLoops: sequential probe by design
      (await portFree(port, "127.0.0.1")) &&
      (await portFree(port, "::1")) &&
      (await portFree(port, "::")) &&
      (await portFree(port + 1, "127.0.0.1"));
    if (free) {
      return port;
    }
  }
  throw new Friendly(
    "Your Mac has no free room to run the site. Restart it and try again."
  );
}

module.exports = { SiteRunner };
