// Provider-independent review gate. The native window owns every invocation.
const fs = require("node:fs");
const { join } = require("node:path");
const { randomUUID } = require("node:crypto");
const { sourceHash, freezeSource } = require("./release-files");
const { compare, manifestStore, summary } = require("./release-review");

/** Publishes and restores kept in the site's publish list. */
const MAX_HISTORY = 50;

function createReleaseFlow({ root, link, provider, verify = () => undefined }) {
  const file = join(root, ".vercel/weblab-release.json");
  const manifests = manifestStore(root, verify);
  /** "Home, About · 3 files" between two built versions, or "". */
  function changeSummary(fromHash, toHash) {
    const after = manifests.read(toHash);
    if (!after) {
      return "";
    }
    return summary(compare(fromHash ? manifests.read(fromHash) : null, after));
  }
  function remember(record, entry) {
    const list = Array.isArray(record.history) ? record.history : [];
    record.history = [entry, ...list].slice(0, MAX_HISTORY);
  }
  async function checked(operation) {
    verify();
    try {
      return await operation();
    } finally {
      verify();
    }
  }
  function state() {
    verify();
    for (const path of [root, join(root, ".vercel"), file]) {
      if (fs.existsSync(path) && fs.lstatSync(path).isSymbolicLink()) {
        throw new Error("Release state must not be a link.");
      }
    }
    if (!fs.existsSync(file)) {
      return {
        candidate: null,
        live: null,
        pending: null,
        preview: null,
        projectId: link.projectId,
        version: 1,
      };
    }
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024) {
      throw new Error("Invalid release state file.");
    }
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    if (data.version !== 1 || data.projectId !== link.projectId) {
      throw new Error("The release connection changed.");
    }
    return data;
  }
  function save(value) {
    verify();
    const temp = `${file}.${randomUUID()}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, file);
  }
  function idle(value) {
    if (value.pending) {
      throw new Error(
        "A release was not confirmed. Check its status before another publish."
      );
    }
  }
  async function build(production) {
    const record = state();
    idle(record);
    verify();
    const snapshot = freezeSource(root, link);
    try {
      manifests.write(snapshot.sourceHash, snapshot.manifest);
      if (
        production &&
        (!record.preview?.reviewed ||
          record.preview.sourceHash !== snapshot.sourceHash)
      ) {
        throw new Error(
          "Make and review a test link for these exact changes first."
        );
      }
      const project = await checked(() => provider.project());
      const previousId = project.targets?.production?.id ?? null;
      record.pending = {
        id: randomUUID(),
        kind: "build",
        previousId,
        production,
        sourceHash: snapshot.sourceHash,
      };
      save(record);
      try {
        const result = await checked(() =>
          provider.build(snapshot, production, record.pending.id)
        );
        const deployment = await checked(() => provider.deployment(result.id));
        if (
          deployment.readyState !== "READY" ||
          deployment.projectId !== link.projectId ||
          (production
            ? deployment.target !== "production"
            : deployment.target === "production")
        ) {
          throw new Error(
            "Vercel has not confirmed the expected ready version."
          );
        }
        const entry = {
          at: Date.now(),
          id: deployment.id,
          previousId,
          reviewed: false,
          sourceHash: snapshot.sourceHash,
          url: `https://${deployment.url}`,
        };
        record[production ? "candidate" : "preview"] = entry;
        record.pending = null;
        save(record);
        return { ok: true, production, requiresReview: true, url: entry.url };
      } catch (error) {
        // Retain the intent: a timeout or failed response is not proof that no build exists.
        throw new Error(
          `${error.message} Check the pending release before retrying.`,
          { cause: error }
        );
      }
    } finally {
      snapshot.cleanup();
    }
  }
  async function review(id) {
    const record = state();
    idle(record);
    const entry = [record.candidate, record.preview].find(
      (value) => value?.id === id
    );
    verify();
    if (!entry || entry.sourceHash !== sourceHash(root)) {
      throw new Error("The site changed. Make a new test link.");
    }
    const remote = await checked(() => provider.deployment(entry.id));
    if (remote.readyState !== "READY" || remote.projectId !== link.projectId) {
      throw new Error("This version is no longer ready.");
    }
    entry.reviewed = true;
    save(record);
    return { ok: true };
  }
  async function publish() {
    const record = state();
    idle(record);
    const { candidate } = record;
    verify();
    if (!candidate?.reviewed || candidate.sourceHash !== sourceHash(root)) {
      throw new Error("Review the current live version before publishing it.");
    }
    const project = await checked(() => provider.project());
    if ((project.targets?.production?.id ?? null) !== candidate.previousId) {
      throw new Error("Someone else published. Make a new reviewed version.");
    }
    record.pending = {
      deploymentId: candidate.id,
      id: randomUUID(),
      kind: "promote",
    };
    save(record);
    await checked(() => provider.promote(candidate.id));
    if (
      (await checked(() => provider.project())).targets?.production?.id !==
      candidate.id
    ) {
      throw new Error(
        "The live switch is not confirmed. Check release status."
      );
    }
    finishPublish(record);
    save(record);
    return { ok: true, published: true, url: candidate.url };
  }
  function finishPublish(record) {
    const { candidate } = record;
    remember(record, {
      at: Date.now(),
      id: candidate.id,
      kind: "publish",
      sourceHash: candidate.sourceHash,
      summary: changeSummary(record.live?.sourceHash, candidate.sourceHash),
      url: candidate.url,
    });
    record.live = candidate;
    record.candidate = null;
    record.pending = null;
  }
  function finishRestore(record, remote, restoredHash) {
    const previous = record.live;
    const original = (record.history || []).find(
      (entry) => entry.id === remote.id && entry.kind === "publish"
    );
    record.live = {
      at: Date.now(),
      id: remote.id,
      previousId: previous?.id ?? null,
      sourceHash: restoredHash ?? null,
      url: `https://${remote.url}`,
    };
    remember(record, {
      at: record.live.at,
      id: remote.id,
      kind: "restore",
      restoredFrom: original?.at ?? null,
      sourceHash: restoredHash ?? null,
      summary: original?.summary || "",
      url: record.live.url,
    });
    record.pending = null;
  }
  /** Checks a restore request against the list and Vercel's live state. */
  async function restoreTarget(record, id) {
    const current = record.live;
    if (!current) {
      throw new Error("Nothing is live yet.");
    }
    if (typeof id !== "string" || !id) {
      throw new Error("Choose a version from the publish list.");
    }
    if (id === current.id) {
      throw new Error("That version is already live.");
    }
    const listed = (record.history || []).find((entry) => entry.id === id);
    const isPrevious = id === current.previousId;
    if (!(listed || isPrevious)) {
      throw new Error("Choose a version from this site’s publish list.");
    }
    const project = await checked(() => provider.project());
    if (project.targets?.production?.id !== current.id) {
      throw new Error("Someone else published. Refresh before restoring.");
    }
    const target = await checked(() => provider.deployment(id));
    const usable =
      target.projectId === link.projectId &&
      target.readyState === "READY" &&
      target.target === "production";
    if (!usable) {
      throw new Error(
        isPrevious
          ? "The previous version is not available."
          : "That earlier version is no longer available on Vercel."
      );
    }
    return { restoredHash: listed?.sourceHash ?? null, target };
  }
  /**
   * Makes an earlier publish of this site live again. The version must be in
   * this site's publish list (or be the one live right before the current
   * one), still be a ready production build of this project, and nobody else
   * may have published since.
   */
  async function restore(id) {
    const record = state();
    idle(record);
    const { restoredHash, target } = await restoreTarget(record, id);
    record.pending = {
      deploymentId: target.id,
      id: randomUUID(),
      kind: "rollback",
      sourceHash: restoredHash,
    };
    save(record);
    await checked(() => provider.rollback(target.id));
    if (
      (await checked(() => provider.project())).targets?.production?.id !==
      target.id
    ) {
      throw new Error("The restore is not confirmed. Check release status.");
    }
    finishRestore(record, target, restoredHash);
    save(record);
    return { ok: true, url: record.live.url };
  }
  async function rollback() {
    const record = state();
    idle(record);
    if (!record.live?.previousId) {
      throw new Error("There is no previous live version to restore.");
    }
    return await restore(record.live.previousId);
  }
  async function reconcileBuild(record, intent) {
    const matches = await checked(() => provider.findBuild(intent.id));
    if (matches.length !== 1) {
      throw new Error(
        "The build is not yet confirmed. Check again later; do not start another build."
      );
    }
    const remote = await checked(() =>
      provider.deployment(matches[0].uid || matches[0].id)
    );
    if (remote.projectId !== link.projectId) {
      throw new Error("The build belongs to another site.");
    }
    if (["ERROR", "CANCELED"].includes(remote.readyState)) {
      record.pending = null;
    } else if (
      remote.readyState === "READY" &&
      (remote.target === "production") === intent.production
    ) {
      record[intent.production ? "candidate" : "preview"] = {
        at: Date.now(),
        id: remote.id,
        previousId: intent.previousId,
        reviewed: false,
        sourceHash: intent.sourceHash,
        url: `https://${remote.url}`,
      };
      record.pending = null;
    } else {
      throw new Error(
        "Vercel is still building this version. Check again later."
      );
    }
  }
  async function reconcile() {
    const record = state();
    const intent = record.pending;
    if (!intent) {
      return { ok: true, release: record };
    }
    if (intent.kind === "build") {
      await reconcileBuild(record, intent);
    } else {
      const project = await checked(() => provider.project());
      if (project.targets?.production?.id !== intent.deploymentId) {
        throw new Error(
          "The live switch is not confirmed. Check Vercel before making another release."
        );
      }
      if (intent.kind === "promote") {
        finishPublish(record);
      } else {
        const remote = await checked(() =>
          provider.deployment(intent.deploymentId)
        );
        finishRestore(record, remote, intent.sourceHash);
      }
    }
    save(record);
    return { ok: true, release: record };
  }
  async function abandonBuild(intentId) {
    const record = state();
    const intent = record.pending;
    if (intent?.kind !== "build" || intent.id !== intentId) {
      throw new Error("Only this unconfirmed build attempt can be discarded.");
    }
    // A successful, empty provider read is required. Never discard a known
    // running build or a live switch. A late build has no domain promotion.
    const matches = await checked(() => provider.findBuild(intent.id));
    if (!Array.isArray(matches) || matches.length) {
      throw new Error("Vercel has this build. Check its status instead.");
    }
    const project = await checked(() => provider.project());
    if ((project.targets?.production?.id ?? null) !== intent.previousId) {
      throw new Error("The live site changed. Check Vercel before retrying.");
    }
    record.abandonedBuild = { ...intent, at: Date.now() };
    record.pending = null;
    save(record);
    return { ok: true, release: record };
  }
  /** What changed between the live version and the files on this Mac now. */
  function changes(currentManifest) {
    const record = state();
    const { live } = record;
    const before = live?.sourceHash ? manifests.read(live.sourceHash) : null;
    return {
      ...compare(before, currentManifest),
      knownLive: Boolean(!live || before),
      live: Boolean(live),
    };
  }
  return {
    abandonBuild,
    build,
    changes,
    publish,
    reconcile,
    restore,
    review,
    rollback,
    state,
  };
}

module.exports = { createReleaseFlow };
