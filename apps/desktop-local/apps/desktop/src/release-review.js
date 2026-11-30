// "What changed" before a publish: the site's files now, compared with the
// files of the version that is live, grouped the way a designer thinks about
// them (pages, and parts every page shares).
//
// Manifests ({ path: sha256 }) are saved per built version in
// `.vercel/weblab-manifests/`, next to the release state. They hold hashes,
// never file contents.

const fs = require("node:fs");
const { join } = require("node:path");
const { randomUUID } = require("node:crypto");

const HASH = /^[a-f0-9]{64}$/;
const APP_PAGE = /^(?:src\/)?app\/(?:(.*)\/)?page\.(?:tsx|jsx|ts|js|mdx|md)$/;
const PAGES_PAGE = /^(?:src\/)?pages\/(.+)\.(?:tsx|jsx|ts|js|mdx|md)$/;
const HTML_PAGE = /^([^/]+)\.html$/;
const GROUP = /^\(.*\)$/;
const PRIVATE_SEGMENT = /^(?:_|@)/;
const MAX_KEPT = 60;
const SPECIAL_PAGE = /^_(?:app|document|error)$/;
const INDEX = /(?:^|\/)index$/;

/** The address a page file serves, or null when it is not a page. */
function routeOf(file) {
  const app = APP_PAGE.exec(file);
  if (app) {
    const segments = (app[1] || "")
      .split("/")
      .filter(Boolean)
      .filter((part) => !GROUP.test(part));
    if (segments.some((part) => PRIVATE_SEGMENT.test(part))) {
      return null;
    }
    return `/${segments.join("/")}`;
  }
  const pages = PAGES_PAGE.exec(file);
  if (pages) {
    const [, route] = pages;
    if (SPECIAL_PAGE.test(route) || route.startsWith("api/")) {
      return null;
    }
    return `/${route.replace(INDEX, "")}`;
  }
  const html = HTML_PAGE.exec(file);
  if (html) {
    return html[1] === "index" ? "/" : `/${html[1]}.html`;
  }
  return null;
}

/** "/" -> "Home", "/about-us" -> "About us", "/blog/[slug]" -> "Blog / [slug]". */
function pageName(route) {
  if (route === "/") {
    return "Home";
  }
  const words = route
    .slice(1)
    .split("/")
    .map((part) => part.replace(/[-_]+/g, " "))
    .join(" / ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Compares two manifests. `before` is null for a first publish. Returns the
 * changed files and the pages they touch; a change outside page files (a
 * layout, component, stylesheet or image) is reported as `shared`.
 */
function compare(before, after) {
  const files = [];
  const names = new Set([...Object.keys(before || {}), ...Object.keys(after)]);
  for (const name of [...names].sort()) {
    const was = before?.[name];
    const now = after[name];
    if (was === now) {
      continue;
    }
    let status = "changed";
    if (!was) {
      status = "added";
    } else if (!now) {
      status = "removed";
    }
    files.push({ name, status });
  }
  const pages = [];
  const shared = [];
  for (const file of files) {
    const route = routeOf(file.name);
    if (route) {
      pages.push({
        file: file.name,
        name: pageName(route),
        route,
        status: file.status,
      });
    } else {
      shared.push(file);
    }
  }
  return {
    files,
    first: !before,
    pages,
    shared,
  };
}

function homeFirst(a, b) {
  if (a === "/") {
    return -1;
  }
  if (b === "/") {
    return 1;
  }
  return a.localeCompare(b);
}

/** Every page route the site has now, for picking the before/after view. */
function routes(manifest) {
  return [...new Set(Object.keys(manifest).map(routeOf).filter(Boolean))].sort(
    homeFirst
  );
}

function manifestStore(root, verify = () => undefined) {
  const directory = join(root, ".vercel/weblab-manifests");
  const file = (hash) => {
    if (!HASH.test(hash || "")) {
      throw new Error("Invalid version fingerprint.");
    }
    return join(directory, `${hash}.json`);
  };
  return {
    read(hash) {
      verify();
      if (!HASH.test(hash || "")) {
        return null;
      }
      try {
        const stat = fs.lstatSync(file(hash));
        if (!stat.isFile() || stat.size > 8 * 1024 * 1024) {
          return null;
        }
        return JSON.parse(fs.readFileSync(file(hash), "utf8"));
      } catch {
        return null;
      }
    },
    write(hash, manifest) {
      verify();
      fs.mkdirSync(directory, { mode: 0o700, recursive: true });
      const path = file(hash);
      if (fs.existsSync(path)) {
        return;
      }
      const temp = `${path}.${randomUUID()}.tmp`;
      fs.writeFileSync(temp, JSON.stringify(manifest), {
        flag: "wx",
        mode: 0o600,
      });
      fs.renameSync(temp, path);
      // Keep the newest manifests; older versions lose only their file list.
      const kept = fs
        .readdirSync(directory)
        .filter((name) => name.endsWith(".json"))
        .map((name) => ({
          at: fs.statSync(join(directory, name)).mtimeMs,
          name,
        }))
        .sort((a, b) => b.at - a.at);
      for (const old of kept.slice(MAX_KEPT)) {
        fs.rmSync(join(directory, old.name), { force: true });
      }
    },
  };
}

/** A one-line summary for the publish list: "Home, About · 3 files". */
function summary(change) {
  const pageNames = [...new Set(change.pages.map((page) => page.name))];
  const parts = [];
  if (change.first) {
    parts.push("First publish");
  } else if (pageNames.length) {
    parts.push(
      pageNames.length > 3
        ? `${pageNames.slice(0, 3).join(", ")} +${pageNames.length - 3}`
        : pageNames.join(", ")
    );
  } else if (change.shared.length) {
    parts.push("Shared parts");
  }
  const count = change.files.length;
  parts.push(`${count} ${count === 1 ? "file" : "files"}`);
  return parts.join(" · ");
}

module.exports = {
  compare,
  manifestStore,
  pageName,
  routeOf,
  routes,
  summary,
};
