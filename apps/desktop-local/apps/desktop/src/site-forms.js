// Weblab Forms in Studio: makes a site's Form blocks send to email.
//
// Turning forms on registers the site with Weblab's form endpoint (Convex
// HTTP routes, F-856) and writes two things into the site's own code:
// `public/weblab-forms.js`, which sends every Form block on the page, and one
// `<Script>` line in the root layout that loads it. The script holds only the
// public form id. The management token stays in Studio's profile, encrypted
// with the Mac's keychain, and never enters the site's folder.

const fs = require("node:fs");
const { createHash, randomUUID } = require("node:crypto");
const { join } = require("node:path");

const API = "/forms/v1";
const SCRIPT_PATH = "public/weblab-forms.js";
const SCRIPT_URL = "/weblab-forms.js";
/** Weblab's production endpoint. A test build sets WEBLAB_FORMS_ENDPOINT. */
const DEFAULT_ENDPOINT = "https://rapid-crab-113.convex.site";
const ENDPOINT = /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
const SITE_ID = /^fs_[a-z0-9]{20}$/;
const SCRIPT_SITE = /const SITE = "(fs_[a-z0-9]{20})";/;
const SCRIPT_ENDPOINT =
  /const ENDPOINT = "(https:\/\/[^"]+)\/forms\/v1\/submit";/;
const LAYOUTS = [
  "app/layout.tsx",
  "app/layout.jsx",
  "app/layout.js",
  "src/app/layout.tsx",
  "src/app/layout.jsx",
  "src/app/layout.js",
];
const TRAILING_SLASHES = /\/+$/;
const SCRIPT_NAME = /\bScript\b/;
const BODY_CLOSE = /<\/body>/g;
const LINE_INDENT = /(?:^|\n)([ \t]*)$/;
const SCRIPT_IMPORT =
  /^import\s+([A-Za-z_$][\w$]*)\s+from\s+["']next\/script["'];?\s*$/m;
const DIRECTIVE =
  /^(?:\s*(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*)*(["'])use (?:client|server)\1;?[^\n]*\n/;

function endpointBase() {
  const value = (process.env.WEBLAB_FORMS_ENDPOINT || DEFAULT_ENDPOINT).replace(
    TRAILING_SLASHES,
    ""
  );
  if (!ENDPOINT.test(value)) {
    throw new Error("The form endpoint address is not valid.");
  }
  return value;
}

/** The script a site loads. Public: no secret ever goes in here. */
function formsScript({ endpoint, siteId }) {
  if (!(ENDPOINT.test(endpoint) && SITE_ID.test(siteId))) {
    throw new Error("Invalid form connection.");
  }
  return `/* Weblab Forms: sends this site's Form blocks to email.
 * Written by Weblab Studio. Holds only the site's public form id. */
(() => {
  const ENDPOINT = "${endpoint}${API}/submit";
  const SITE = "${siteId}";
  const TRAP = "_wl_hp";
  const loaded = Date.now();
  const show = (el, on) => {
    if (el) {
      el.style.display = on ? "block" : "none";
    }
  };
  function bind(form) {
    if (form.dataset.weblabForm === "bound") {
      return;
    }
    form.dataset.weblabForm = "bound";
    if (!form.querySelector(\`[name="\${TRAP}"]\`)) {
      const trap = document.createElement("input");
      trap.type = "text";
      trap.name = TRAP;
      trap.tabIndex = -1;
      trap.autocomplete = "off";
      trap.setAttribute("aria-hidden", "true");
      trap.style.cssText = "position:absolute;left:-10000px;width:1px;height:1px;opacity:0";
      form.append(trap);
    }
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const done = form.querySelector("[data-form-success]");
      const failed = form.querySelector("[data-form-error]");
      const button = form.querySelector('[type="submit"]');
      show(done, false);
      show(failed, false);
      if (button) {
        button.disabled = true;
        button.setAttribute("aria-busy", "true");
      }
      const fields = {};
      for (const [name, value] of new FormData(form)) {
        if (typeof value === "string") {
          fields[name] = value;
        }
      }
      let sent = false;
      try {
        const response = await fetch(ENDPOINT, {
          body: JSON.stringify({
            elapsed: Date.now() - loaded,
            fields,
            form: form.getAttribute("name") || "Form",
            page: location.pathname,
            site: SITE,
          }),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        });
        sent = response.ok;
      } catch {
        sent = false;
      }
      if (button) {
        button.disabled = false;
        button.removeAttribute("aria-busy");
      }
      if (sent) {
        form.reset();
      }
      show(sent ? done : failed, true);
    });
  }
  const scan = () => {
    for (const form of document.querySelectorAll("form")) {
      if (form.querySelector("[data-form-success]")) {
        bind(form);
      }
    }
  };
  scan();
  new MutationObserver(scan).observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
})();
`;
}

/** The connection the site's own script names, or null. */
function readInstalled(root) {
  let text = "";
  try {
    text = fs.readFileSync(join(root, SCRIPT_PATH), "utf8");
  } catch {
    return null;
  }
  const siteId = SCRIPT_SITE.exec(text)?.[1];
  const endpoint = SCRIPT_ENDPOINT.exec(text)?.[1];
  return siteId && endpoint ? { endpoint, siteId } : null;
}

function findLayout(root) {
  return LAYOUTS.find((path) => fs.existsSync(join(root, path))) || null;
}

/**
 * The root layout with the forms script loaded once. Returns the new text,
 * the same text when it is already there, or throws with a reason a designer
 * can act on.
 */
function layoutWithScript(text) {
  if (text.includes(SCRIPT_URL)) {
    return text;
  }
  const closes = [...text.matchAll(BODY_CLOSE)];
  if (closes.length !== 1) {
    throw new Error(
      "Weblab couldn’t find one closing </body> in the site’s root layout. Ask the agent to add /weblab-forms.js with next/script."
    );
  }
  const imported = SCRIPT_IMPORT.exec(text)?.[1];
  const name = imported || "Script";
  if (!imported && SCRIPT_NAME.test(text)) {
    throw new Error(
      "The root layout already uses the name Script. Ask the agent to add /weblab-forms.js with next/script."
    );
  }
  const at = closes[0].index;
  const tag = `<${name} src="${SCRIPT_URL}" strategy="afterInteractive" />`;
  // `</body>` on its own line gets the tag on the line above it; an inline
  // `{children}</body>` gets it inline, right before `</body>`.
  const own = LINE_INDENT.exec(text.slice(0, at));
  const insert = own ? `${own[1]}  ${tag}\n${own[1]}` : tag;
  const start = own ? at - own[1].length : at;
  let next = `${text.slice(0, start)}${insert}${text.slice(at)}`;
  if (!imported) {
    const directive = DIRECTIVE.exec(next);
    const top = directive ? directive.index + directive[0].length : 0;
    next = `${next.slice(0, top)}import Script from "next/script";\n${next.slice(top)}`;
  }
  return next;
}

function atomicWrite(path, text) {
  const temp = `${path}.${randomUUID()}.tmp`;
  fs.writeFileSync(temp, text, { flag: "wx" });
  fs.renameSync(temp, path);
}

/** Writes the script and the layout line. Returns the files it changed. */
function install(root, connection) {
  const layout = findLayout(root);
  if (!layout) {
    throw new Error(
      "Forms need a Next.js site with an app/layout file. This site has none."
    );
  }
  const changed = [];
  const layoutPath = join(root, layout);
  const before = fs.readFileSync(layoutPath, "utf8");
  const after = layoutWithScript(before);
  const script = formsScript(connection);
  const scriptPath = join(root, SCRIPT_PATH);
  let current = "";
  try {
    current = fs.readFileSync(scriptPath, "utf8");
  } catch {
    // A new file.
  }
  if (current !== script) {
    fs.mkdirSync(join(root, "public"), { recursive: true });
    atomicWrite(scriptPath, script);
    changed.push(SCRIPT_PATH);
  }
  if (after !== before) {
    atomicWrite(layoutPath, after);
    changed.push(layout);
  }
  return changed;
}

// ---- Management token, in Studio's profile --------------------------------

function createVault({ directory, safeStorage }) {
  const file = (siteId) => {
    if (!SITE_ID.test(siteId)) {
      throw new Error("Invalid form id.");
    }
    return join(
      directory,
      `${createHash("sha256").update(siteId).digest("hex")}.json`
    );
  };
  return {
    read(siteId) {
      let raw;
      try {
        raw = fs.readFileSync(file(siteId), "utf8");
      } catch {
        return null;
      }
      const value = JSON.parse(raw);
      return {
        endpoint: value.endpoint,
        manageToken: safeStorage.decryptString(
          Buffer.from(value.token, "base64")
        ),
        siteId,
      };
    },
    write({ endpoint, manageToken, siteId }) {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error("This Mac can’t store the form key safely.");
      }
      fs.mkdirSync(directory, { mode: 0o700, recursive: true });
      const path = file(siteId);
      const temp = `${path}.${randomUUID()}.tmp`;
      fs.writeFileSync(
        temp,
        JSON.stringify({
          endpoint,
          token: safeStorage.encryptString(manageToken).toString("base64"),
        }),
        { flag: "wx", mode: 0o600 }
      );
      fs.renameSync(temp, path);
    },
  };
}

// ---- Endpoint calls --------------------------------------------------------

async function call(fetchImpl, endpoint, path, { body, token, method } = {}) {
  let response;
  try {
    response = await fetchImpl(`${endpoint}${API}${path}`, {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      method: method || (body === undefined ? "GET" : "POST"),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    throw new Error("Weblab Forms can’t be reached. Check the connection.", {
      cause: error,
    });
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!(response.ok && data?.ok)) {
    throw new Error(
      data?.reason ||
        (response.status === 429
          ? "Too many attempts. Try again later."
          : "Weblab Forms didn’t accept that.")
    );
  }
  return data;
}

/**
 * `vault` keeps the token; `fetch` is injectable for tests. Every function
 * takes the site's folder.
 */
function createSiteForms({
  vault,
  fetchImpl = fetch,
  endpoint = endpointBase,
}) {
  function connection(root) {
    const installed = readInstalled(root);
    if (!installed) {
      return { installed: null, saved: null };
    }
    return { installed, saved: vault.read(installed.siteId) };
  }

  async function status(root) {
    const layout = findLayout(root);
    const { installed, saved } = connection(root);
    if (!installed) {
      return {
        ok: true,
        state: layout ? "off" : "unsupported",
      };
    }
    const layoutReady = Boolean(
      layout && fs.readFileSync(join(root, layout), "utf8").includes(SCRIPT_URL)
    );
    if (!saved) {
      return {
        layoutReady,
        ok: true,
        siteId: installed.siteId,
        state: "elsewhere",
      };
    }
    const data = await call(fetchImpl, saved.endpoint, "/sites", {
      token: saved.manageToken,
    });
    const remote = data.status;
    let state = "waiting";
    if (remote.disabled) {
      state = "paused";
    } else if (remote.recipientVerified) {
      state = "on";
    }
    return {
      layoutReady,
      ok: true,
      siteId: installed.siteId,
      state,
      ...remote,
    };
  }

  /** First time: register and install. Later: change the address. */
  async function setRecipient(root, recipient) {
    const email = String(recipient || "").trim();
    const { installed, saved } = connection(root);
    if (installed && saved) {
      const sent = await call(fetchImpl, saved.endpoint, "/sites/recipient", {
        body: { recipient: email },
        token: saved.manageToken,
      });
      const changed = install(root, {
        endpoint: saved.endpoint,
        siteId: installed.siteId,
      });
      return {
        changed,
        confirmationSent: sent.confirmationSent !== false,
        ok: true,
        unchanged: Boolean(sent.unchanged),
        ...(await status(root)),
      };
    }
    if (!findLayout(root)) {
      throw new Error(
        "Forms need a Next.js site with an app/layout file. This site has none."
      );
    }
    // Check the layout can take the script before registering anything.
    const layout = findLayout(root);
    layoutWithScript(fs.readFileSync(join(root, layout), "utf8"));
    const base = endpoint();
    const data = await call(fetchImpl, base, "/sites", {
      body: { recipient: email },
    });
    const siteId = data.status?.siteId;
    if (!(SITE_ID.test(siteId || "") && data.manageToken)) {
      throw new Error("Weblab Forms gave an unexpected answer.");
    }
    vault.write({ endpoint: base, manageToken: data.manageToken, siteId });
    const changed = install(root, { endpoint: base, siteId });
    return {
      changed,
      confirmationSent: data.confirmationSent !== false,
      ok: true,
      ...(await status(root)),
    };
  }

  /** Puts the script and layout line back without touching the address. */
  async function repair(root) {
    const { installed, saved } = connection(root);
    if (!(installed && saved)) {
      throw new Error("Forms are not set up on this Mac.");
    }
    const changed = install(root, {
      endpoint: saved.endpoint,
      siteId: installed.siteId,
    });
    return { changed, ok: true, ...(await status(root)) };
  }

  async function resend(root) {
    const { saved } = connection(root);
    if (!saved) {
      throw new Error("Forms are not set up on this Mac.");
    }
    // Only asks for the email again; the site's files stay as they are.
    const current = await status(root);
    const sent = await call(fetchImpl, saved.endpoint, "/sites/recipient", {
      body: { recipient: current.recipient },
      token: saved.manageToken,
    });
    return {
      confirmationSent: sent.confirmationSent !== false,
      ok: true,
      unchanged: Boolean(sent.unchanged),
      ...(await status(root)),
    };
  }

  async function setPaused(root, paused) {
    const { saved } = connection(root);
    if (!saved) {
      throw new Error("Forms are not set up on this Mac.");
    }
    await call(fetchImpl, saved.endpoint, "/sites/disabled", {
      body: { disabled: Boolean(paused) },
      token: saved.manageToken,
    });
    return status(root);
  }

  return { repair, resend, setPaused, setRecipient, status };
}

module.exports = {
  createSiteForms,
  createVault,
  DEFAULT_ENDPOINT,
  formsScript,
  layoutWithScript,
  readInstalled,
  SCRIPT_PATH,
};
