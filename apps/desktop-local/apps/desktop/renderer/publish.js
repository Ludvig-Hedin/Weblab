// biome-ignore-all lint/correctness/noUndeclaredVariables: app.js declares currentSite, show and startGitHubSignIn; both files are classic scripts sharing one global scope.
// Upload, Deploy and the branch chip in the top bar.
//
// Upload saves picked files to GitHub. Deploy puts the folder as it is on
// Vercel and never touches git. The chip shows and switches the branch.
// Each opens a panel under the top bar; while one is open the live editor
// steps aside for a still picture of itself, because the editor is a native
// view drawn above this page.
//
// Loaded after app.js and uses its `show`, `currentSite` and
// `startGitHubSignIn`. Wrapped so its names never meet app.js's.

const PUB_EMAIL_LIKE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PUB_DOMAIN_LIKE = /^[^\s/]+\.[^\s/]{2,}$/;

(() => {
  const host = window.weblab;
  const STUDIO = Boolean(host.studio);
  const byId = (id) => document.getElementById(id);

  const ICON = {
    branch:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M15.2 5.7c.2-.1.5-.1.7.1l2.1 2.1c.2.2.2.5 0 .7-.2.2-.5.2-.7 0l-1.2-1.2V11c0 4.1-3.3 7.5-7.5 7.5h-.5c-.3 0-.5-.2-.5-.5V7.4L6.4 8.6c-.2.2-.5.2-.7 0-.2-.2-.2-.5 0-.7l2.1-2.1c.2-.2.5-.2.7 0l2.1 2.1c.2.2.2.5 0 .7-.2.2-.5.2-.7 0L8.7 7.4v10c3.5-.1 6.3-3 6.3-6.5V7.4l-1.2 1.2c-.2.2-.5.2-.7 0-.2-.2-.2-.5 0-.7l2.1-2.2Z"/></svg>',
    check:
      '<svg viewBox="0 0 16 16" aria-hidden="true" class="sm"><path d="M3.5 8.2 6.6 11.2 12.5 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    chev: '<svg viewBox="0 0 16 16" aria-hidden="true" class="sm"><path d="M5 6.5 8 9.5 11 6.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    gh: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38v-1.49c-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.4 7.4 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 8 0Z"/></svg>',
    open: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9 3.5h3.5V7M12.5 3.5 7.5 8.5M11 9.5v3H3.5V5h3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    plus: '<svg viewBox="0 0 16 16" aria-hidden="true" class="sm"><path d="M8 3.5v9M3.5 8h9" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
    refresh:
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M12.5 8a4.5 4.5 0 1 1-1.3-3.2M12.5 3v2.4h-2.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    search:
      '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="m10 10 3 3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
    sliders:
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 5h5M11 5h2M3 11h2M8 11h5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><circle cx="9.5" cy="5" r="1.5" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="6.5" cy="11" r="1.5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
    warn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11.13 6.5a1 1 0 0 1 1.74 0l5.6 9.75a1 1 0 0 1-.87 1.5H6.4a1 1 0 0 1-.87-1.5l5.6-9.75z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M12 10.25v3M12 15.6v.05" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  };

  const ESCAPES = {
    "'": "&#39;",
    '"': "&quot;",
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
  };
  const esc = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  function ago(value) {
    const ms = Date.now() - new Date(value).getTime();
    if (!Number.isFinite(ms)) {
      return "";
    }
    const minutes = Math.round(ms / 60_000);
    if (minutes < 1) {
      return "just now";
    }
    if (minutes < 60) {
      return `${minutes} min ago`;
    }
    const hours = Math.round(minutes / 60);
    if (hours < 24) {
      return plural(hours, "hour", "hours").concat(" ago");
    }
    return plural(Math.round(hours / 24), "day", "days").concat(" ago");
  }

  // ---- State ---------------------------------------------------------------

  const state = {
    aiBusy: false,
    branch: { busy: "", error: "", filter: "", list: null },
    deploy: {
      code: "",
      error: null,
      keys: [],
      notice: "",
      opened: new Set(),
      operation: "",
      phase: "loading",
      result: null,
      siteId: null,
      status: null,
      step: "upload",
      target: "",
    },
    deployDot: "",
    open: "",
    status: null,
    upload: {
      error: null,
      newBranch: false,
      note: "",
      noteBy: "",
      noteLoading: false,
      noteTouched: false,
      phase: "review",
      picked: new Set(),
      repoName: "",
      result: null,
    },
  };

  // ---- Top bar -------------------------------------------------------------

  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "pub-chip";
  chip.hidden = true;
  chip.setAttribute("aria-haspopup", "dialog");
  chip.setAttribute("aria-label", "Branch");
  chip.dataset.panel = "branch";

  const tools = document.createElement("div");
  tools.className = "pub-tools";
  tools.hidden = true;
  tools.innerHTML = `<span class="pub-sep"></span>
    <button type="button" class="pub-btn solid" data-panel="upload" aria-haspopup="dialog">Upload<span class="pub-count" hidden></span></button>
    <button type="button" class="pub-btn primary" data-panel="deploy" aria-haspopup="dialog">Publish<span class="pub-dot" hidden></span></button>`;
  const uploadButton = tools.querySelector('[data-panel="upload"]');
  const deployButton = tools.querySelector('[data-panel="deploy"]');

  function mountTopBar() {
    const title = byId("title");
    const center = document.createElement("div");
    center.className = "pub-center";
    title.replaceWith(center);
    center.append(title, chip);
    document.querySelector(".topbar-right")?.append(tools);
    // "Site settings" as an icon, so the bar fits a small window.
    const settings = byId("topbar-settings");
    if (settings) {
      settings.classList.add("pub-btn", "icon");
      settings.setAttribute("aria-label", "Site settings");
      settings.title = "Site settings";
      settings.innerHTML = ICON.sliders;
    }
  }

  function inEditor() {
    const screen = document.querySelector('[data-screen="editor"]');
    return Boolean(screen && !screen.hidden && currentSite);
  }

  function paintTopBar() {
    const on = inEditor();
    tools.hidden = !on;
    const { status } = state;
    const hasBranch = on && status?.repo && status.branch;
    chip.hidden = !hasBranch;
    if (hasBranch) {
      chip.innerHTML = `${ICON.branch}<span>${esc(status.branch)}</span>${ICON.chev}`;
    }
    const count = uploadCount();
    const badge = uploadButton.querySelector(".pub-count");
    badge.hidden = count === 0;
    badge.textContent = String(count);
    const dot = deployButton.querySelector(".pub-dot");
    dot.hidden = !state.deployDot;
    dot.dataset.state = state.deployDot;
    for (const button of [chip, uploadButton, deployButton]) {
      button.setAttribute(
        "aria-expanded",
        String(state.open === button.dataset.panel)
      );
    }
    if (!on && state.open) {
      closePanel();
    }
  }

  function uploadCount() {
    const { status } = state;
    if (!status?.repo) {
      return 0;
    }
    return status.files.length || status.ahead || 0;
  }

  let refreshing = null;
  async function refresh() {
    if (!inEditor()) {
      return;
    }
    if (!refreshing) {
      refreshing = host.publish
        .status()
        .then((status) => {
          if (status && status.ok !== false) {
            state.status = status;
            state.aiBusy = Boolean(status.aiBusy);
          }
        })
        .finally(() => {
          refreshing = null;
        });
    }
    await refreshing;
    paintTopBar();
  }

  // ---- Panel frame ---------------------------------------------------------

  const layer = document.createElement("div");
  layer.className = "pub-layer";
  layer.hidden = true;
  layer.innerHTML =
    '<img class="pub-still" alt=""><div class="pub-scrim"></div>';
  const still = layer.querySelector(".pub-still");

  const panel = document.createElement("section");
  panel.className = "pub-panel";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");

  let frozen = false;

  async function openPanel(name) {
    if (state.open === name) {
      closePanel();
      return;
    }
    const wasOpen = Boolean(state.open);
    state.open = name;
    if (!wasOpen) {
      // Frozen before the await: a close during the capture then unfreezes.
      frozen = true;
      const picture = await host.publish.freeze(true);
      if (!state.open) {
        // Closed while the picture was being taken.
        unfreeze();
        return;
      }
      still.hidden = !picture;
      if (picture) {
        still.src = picture;
      }
      layer.hidden = false;
      if (state.open !== name) {
        // Another panel was picked meanwhile; its own call draws it.
        return;
      }
    }
    panel.hidden = false;
    panel.classList.toggle("narrow", name === "branch");
    panel.classList.toggle("wide", STUDIO && name === "deploy");
    panel.setAttribute(
      "aria-label",
      { branch: "Branches", deploy: "Publish", upload: "Upload" }[name]
    );
    placePanel();
    paintTopBar();
    OPENERS[name]();
  }

  function placePanel() {
    const anchor =
      { branch: chip, deploy: deployButton }[state.open] || uploadButton;
    const box = anchor.getBoundingClientRect();
    let width = state.open === "branch" ? 340 : 420;
    if (STUDIO && state.open === "deploy") {
      width = 440;
    }
    const left = Math.min(
      Math.max(8, state.open === "branch" ? box.left : box.right - width),
      window.innerWidth - width - 8
    );
    panel.style.left = `${left}px`;
  }

  function closePanel() {
    if (!state.open) {
      return;
    }
    state.open = "";
    panel.hidden = true;
    panel.innerHTML = "";
    layer.hidden = true;
    still.removeAttribute("src");
    if (!byIdVisible("gh-dialog")) {
      unfreeze();
    }
    paintTopBar();
  }

  /** Brings the live editor back, unless another screen (settings) hid it. */
  function unfreeze() {
    if (!frozen) {
      return;
    }
    frozen = false;
    if (inEditor()) {
      host.publish.freeze(false);
    }
  }

  function byIdVisible(id) {
    const el = byId(id);
    return Boolean(el && !el.hidden);
  }

  function render(html) {
    if (!state.open) {
      return;
    }
    const focused = document.activeElement?.dataset?.focusKey;
    panel.innerHTML = html;
    placePanel();
    const again = focused
      ? panel.querySelector(`[data-focus-key="${CSS.escape(focused)}"]`)
      : null;
    (again || panel.querySelector("[autofocus]"))?.focus();
  }

  const button = (act, label, kind = "", extra = "") =>
    `<button type="button" class="pub-btn ${kind}" data-act="${act}" ${extra}>${label}</button>`;
  const callout = (html, danger = false, actions = "") =>
    `<div class="pub-callout${danger ? " danger" : ""}">${ICON.warn}<div><p>${html}</p>${actions ? `<div class="pub-actions">${actions}</div>` : ""}</div></div>`;
  /** Studio: a finished step reads as done, not as a warning. */
  const doneNote = (html) =>
    STUDIO
      ? `<div class="pub-callout ok" role="status">${ICON.check}<div><p>${html}</p></div></div>`
      : callout(html);
  const head = (title, sub = "") =>
    `<div class="pub-head"><h2>${title}</h2>${sub ? `<span class="pub-muted">${sub}</span>` : ""}</div>`;
  const steps = (list, now) => {
    const at = list.findIndex(([key]) => key === now);
    return `<div class="pub-steps">${list
      .map(([, label], i) => {
        let cls = "";
        if (i < at) {
          cls = "done";
        } else if (i === at) {
          cls = "now";
        }
        return `<div class="pub-step ${cls}"><span class="pub-mark">${i < at ? ICON.check : ""}</span>${label}</div>`;
      })
      .join("")}</div>`;
  };

  // ---- Upload --------------------------------------------------------------

  function openUpload({ keepError = false } = {}) {
    const up = state.upload;
    if (up.phase !== "busy") {
      up.phase = "review";
      up.result = null;
      if (!keepError) {
        up.error = null;
      }
    }
    render(
      `<div class="pub-body first"><span class="pub-faint">Looking at your changes…</span></div>`
    );
    refresh().then(() => {
      const files = state.status?.files || [];
      // Secret files (.env, keys) are listed but left unticked.
      up.picked = new Set(
        files.filter((file) => !file.secret).map((file) => file.path)
      );
      up.newBranch = false;
      up.noteTouched = false;
      paintUpload();
      if (files.length > 0) {
        writeNote();
      }
    });
  }

  async function writeNote() {
    const up = state.upload;
    up.noteLoading = true;
    paintUpload();
    const paths = [...up.picked];
    const result = await host.publish.note(paths);
    up.noteLoading = false;
    if (!up.noteTouched) {
      up.note = result?.text || "";
      up.noteBy = result?.byAi ? "ai" : "plain";
    }
    paintUpload();
  }

  function paintUpload() {
    if (state.open !== "upload") {
      return;
    }
    render(uploadHtml());
    const note = panel.querySelector("textarea");
    if (note) {
      note.value = state.upload.note;
    }
  }

  const LOOKING = `<div class="pub-body first"><span class="pub-faint">Looking at your changes…</span></div>`;
  const okOnly = (title, sub) =>
    `${head(title, sub)}<div class="pub-foot">${button("close", "OK", "solid")}</div>`;

  /** The first screen that applies, in order. Review is the fallback. */
  const UPLOAD_SCREENS = [
    [(s) => !s, () => LOOKING],
    [
      (s) => !s.git,
      () =>
        okOnly(
          "Uploading needs Apple’s developer tools",
          "Install Apple’s free Command Line Tools, then open Weblab again. They let Weblab keep versions of your site."
        ),
    ],
    [
      (s) => !s.repo,
      () =>
        okOnly(
          "This folder has no version history",
          "Weblab can only upload sites that keep versions with git."
        ),
    ],
    [(_s, up) => up.phase === "busy", (_s, up) => uploadBusyHtml(up)],
    [(_s, up) => up.phase === "done", () => uploadDoneHtml()],
    [(_s, up) => up.phase === "error", () => uploadErrorHtml()],
    [
      (s) => !s.signedIn && (!s.remote || s.remote.github),
      () =>
        `${head("Sign in to GitHub to upload", "Weblab saves a copy of your work to your GitHub account.")}<div class="pub-foot">${button("close", "Not now")}${button("gh-signin", `${ICON.gh}Sign in to GitHub`, "primary")}</div>`,
    ],
    [(s) => !s.remote, () => repoHtml()],
    [
      () => state.aiBusy,
      () =>
        okOnly(
          "The AI is still working",
          "Uploading now could save half-finished changes. Try again when it is done."
        ),
    ],
    [
      (s) => s.files.length === 0 && s.ahead === 0,
      (s) =>
        `${head("Everything is uploaded", `Nothing new since your last upload to ${esc(s.branch)}.`)}<div class="pub-foot">${s.remote.github ? button("view-branch", `${ICON.gh}View on GitHub`) : ""}${button("close", "Done", "solid")}</div>`,
    ],
  ];

  function uploadHtml() {
    const s = state.status;
    const up = state.upload;
    const screen = UPLOAD_SCREENS.find(([applies]) => applies(s, up));
    return screen ? screen[1](s, up) : reviewHtml();
  }

  function uploadBusyHtml(up) {
    return `${head("Uploading")}<div class="pub-body">${steps(
      [
        ["save", "Saving your changes on this Mac"],
        ["send", "Sending to GitHub"],
      ],
      up.step || "save"
    )}</div>`;
  }

  function repoHtml() {
    const up = state.upload;
    const name = up.repoName || slugFor(currentSite?.name);
    const error = up.error
      ? `<p class="pub-error">${esc(up.error.message)}</p>`
      : "";
    return `${head("This site is not on GitHub yet", "Put it on GitHub to keep a safe copy online and work on it with others.")}
      <div class="pub-body">
        <label class="pub-note"><span class="pub-label">Name on GitHub</span>
          <span class="pub-where">${ICON.gh}<span class="pub-faint">${esc(state.status.login)} /</span><input type="text" data-field="repo" data-focus-key="repo" value="${esc(name)}" spellcheck="false" autofocus></span>
        </label>
        <span class="pub-faint">Private. Only you and people you invite can see it.</span>
        ${error}
      </div>
      <div class="pub-foot">${button("close", "Not now")}${button("create-repo", `${ICON.gh}Put it on GitHub`, "primary")}</div>`;
  }

  function slugFor(name) {
    return (
      String(name || "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "website"
    );
  }

  const KIND_LABEL = {
    edited: "Edited",
    new: "New",
    removed: "Removed",
    renamed: "Moved",
  };

  function whereHtml(s, up) {
    const repo = s.remote.github
      ? `${ICON.gh}<span>${esc(`${s.remote.owner}/${s.remote.name}`)}</span><span class="pub-faint">·</span>`
      : "";
    const name = up.newBranch ? "a new branch" : esc(s.branch);
    const hint = up.newBranch
      ? '<span class="pub-faint">Named from your note</span>'
      : "";
    return `<div class="pub-where">${repo}${ICON.branch}<b>${name}</b>${hint}</div>`;
  }

  function fileTag(file) {
    if (file.secret) {
      return "Secret, left out";
    }
    if (file.image && file.kind === "new") {
      return "New image";
    }
    return KIND_LABEL[file.kind] || "Edited";
  }

  function fileListHtml(s, up, picked) {
    if (s.files.length === 0) {
      return "";
    }
    const selectable = s.files.filter((file) => !file.secret);
    let all = "mixed";
    if (selectable.length > 0 && picked === selectable.length) {
      all = "true";
    } else if (picked === 0) {
      all = "false";
    }
    const rows = s.files
      .map(
        (file) =>
          `<button type="button" class="pub-file" role="checkbox" aria-checked="${!file.secret && up.picked.has(file.path)}" ${file.secret ? "disabled" : ""} data-act="toggle" data-path="${esc(file.path)}" data-focus-key="f:${esc(file.path)}" title="${esc(file.path)}"><span class="pub-box">${ICON.check}</span><span class="pub-file-name">${esc(file.name)}</span><span class="pub-file-dir">${esc(file.dir)}</span><span class="pub-tag">${fileTag(file)}</span></button>`
      )
      .join("");
    return `<div class="pub-files"><button type="button" class="pub-files-all" role="checkbox" aria-checked="${all}" ${selectable.length === 0 ? "disabled" : ""} data-act="toggle-all" data-focus-key="all"><span class="pub-box">${ICON.check}</span><span class="pub-muted">${picked} of ${plural(selectable.length, "file", "files")}</span></button>${rows}</div>`;
  }

  function noteHint(up) {
    if (up.noteLoading) {
      return "Claude is writing a short note about your changes…";
    }
    if (up.noteBy === "ai" && !up.noteTouched) {
      return "Written by Claude. Change it if you like.";
    }
    return "A short note about what changed.";
  }

  function noteHtml(s, up) {
    if (s.files.length === 0) {
      return "";
    }
    return `<label class="pub-note"><span class="pub-label">Note</span>
          <span class="pub-note-box"><textarea data-field="note" data-focus-key="note" rows="2" maxlength="200" placeholder="What changed?"></textarea>
          <span class="pub-shimmer"${up.noteLoading ? "" : " hidden"}><i></i><i></i></span>
          ${button("rewrite", ICON.refresh, "icon", 'aria-label="Write again" title="Write again"')}</span>
          <span class="pub-faint">${noteHint(up)}</span>
        </label>`;
  }

  function uploadLabel(s, picked) {
    if (picked > 0) {
      return `Upload ${plural(picked, "file", "files")}`;
    }
    return s.files.length === 0 ? "Upload" : "Pick a file";
  }

  function reviewHtml() {
    const s = state.status;
    const up = state.upload;
    const onDefault = s.branch === s.defaultBranch && !up.newBranch;
    const warn = onDefault
      ? callout(
          `You are on <b>${esc(s.branch)}</b>, the main version of the site.`,
          false,
          button("new-branch", "Use a new branch", "solid")
        )
      : "";
    const picked = s.files.filter(
      (file) => !file.secret && up.picked.has(file.path)
    ).length;
    const earlier = s.ahead
      ? `<span class="pub-faint">Also sends ${plural(s.ahead, "earlier save", "earlier saves")} from this Mac.</span>`
      : "";
    const count = picked || (s.files.length === 0 ? s.ahead : 0);
    const ready = count > 0 && !(picked > 0 && !up.note.trim());
    return `${head("Upload changes", "Saves your work to GitHub for your team. GitHub may publish these changes if this repository is connected to hosting.")}
      <div class="pub-body">${whereHtml(s, up)}${warn}${fileListHtml(s, up, picked)}${earlier}${noteHtml(s, up)}</div>
      <div class="pub-foot">${button("close", "Cancel")}${button("upload", uploadLabel(s, picked), "primary", ready ? "" : "disabled")}</div>`;
  }

  function uploadDoneHtml() {
    const s = state.status;
    const { result } = state.upload;
    const branch = result?.branch || s?.branch || "";
    const onDefault = branch === s?.defaultBranch;
    const where = onDefault
      ? `Your changes are on GitHub, in ${esc(branch)}.`
      : `Your changes are on GitHub, in their own branch <b>${esc(branch)}</b>. ${esc(s?.defaultBranch || "main")} is untouched.`;
    const pr =
      !onDefault && s?.remote?.github
        ? button(
            "pull-request",
            `Ask to add to ${esc(s.defaultBranch)}`,
            "solid"
          )
        : "";
    const error = state.upload.error
      ? `<p class="pub-error">${esc(state.upload.error.message)}</p>`
      : "";
    const warning = result?.warning ? callout(esc(result.warning)) : "";
    return `<div class="pub-body first pub-result"><span class="pub-okmark">${ICON.check}</span><h2>Uploaded</h2><span class="pub-muted">${where}</span>${warning}${error}</div>
      <div class="pub-foot">${result?.url ? button("view", `${ICON.gh}View on GitHub`) : ""}${pr}${button("close", "Done", pr ? "" : "primary")}</div>`;
  }

  function uploadErrorHtml() {
    const error = state.upload.error || {};
    const details = error.details
      ? `<pre class="pub-details">${esc(error.details)}</pre>`
      : "";
    let actions = button("close", "Later");
    if (error.code === "clash") {
      actions = `${button("new-branch-push", "Use a new branch instead")}${button("retry", "Get theirs and try again", "primary")}`;
    } else if (error.code === "overlap") {
      actions = `${button("close", "Later")}${button("new-branch-push", "Use a new branch", "primary")}`;
    } else if (error.code === "offline" || error.code === "unknown") {
      actions = `${button("close", "Later")}${button("push-again", "Try again", "primary")}`;
    } else if (error.code === "auth") {
      actions = `${button("close", "Later")}${button("gh-signin", `${ICON.gh}Sign in to GitHub`, "primary")}`;
    }
    const message =
      error.code === "clash"
        ? "Someone else uploaded to this branch while you worked. Your changes are safe on this Mac."
        : esc(error.message || "Something went wrong.");
    return `${head("Not uploaded yet")}<div class="pub-body">${callout(message, true)}${details}</div><div class="pub-foot">${actions}</div>`;
  }

  async function runUpload(options) {
    const up = state.upload;
    up.phase = "busy";
    up.step = "save";
    paintUpload();
    // The first step is local and quick; show it before GitHub answers.
    setTimeout(() => {
      if (up.phase === "busy") {
        up.step = "send";
        paintUpload();
      }
    }, 600);
    const result = await host.publish.upload(options);
    finishUpload(result);
  }

  async function finishUpload(result) {
    const up = state.upload;
    up.result = result?.ok ? result : null;
    up.error = result?.ok ? null : result;
    up.phase = result?.ok ? "done" : "error";
    if (!result?.ok && result?.code === "nothing") {
      up.phase = "review";
    }
    await refresh();
    paintUpload();
  }

  const UPLOAD_ACTIONS = {
    "create-repo": async () => {
      const up = state.upload;
      const field = panel.querySelector('[data-field="repo"]');
      up.repoName = field?.value.trim() || "";
      up.phase = "busy";
      up.step = "send";
      paintUpload();
      const result = await host.publish.createRepo(
        up.repoName || slugFor(currentSite?.name)
      );
      up.phase = "review";
      up.error = result?.ok ? null : result;
      await refresh();
      openUpload({ keepError: true });
    },
    "new-branch": () => {
      state.upload.newBranch = true;
      paintUpload();
    },
    "new-branch-push": () =>
      runUpload({ newBranch: true, note: "", paths: [] }),
    "pull-request": async () => {
      const result = await host.publish.pullRequest(state.upload.note);
      if (result?.ok) {
        host.publish.openLink(result.url);
      } else {
        state.upload.error = result;
        paintUpload();
      }
    },
    "push-again": () => runUpload({ newBranch: false, note: "", paths: [] }),
    retry: async () => {
      const up = state.upload;
      up.phase = "busy";
      up.step = "send";
      paintUpload();
      finishUpload(await host.publish.retry());
    },
    rewrite: () => {
      state.upload.noteTouched = false;
      writeNote();
    },
    toggle: (target) => {
      const { picked } = state.upload;
      const { path } = target.dataset;
      if (
        !state.status?.files?.some((file) => file.path === path && !file.secret)
      ) {
        return;
      }
      if (picked.has(path)) {
        picked.delete(path);
      } else {
        picked.add(path);
      }
      paintUpload();
    },
    "toggle-all": () => {
      const up = state.upload;
      const files = (state.status?.files || []).filter((file) => !file.secret);
      up.picked = files.every((file) => up.picked.has(file.path))
        ? new Set()
        : new Set(files.map((file) => file.path));
      paintUpload();
    },
    upload: () => {
      const up = state.upload;
      runUpload({
        newBranch: up.newBranch,
        note: up.note,
        paths: (state.status?.files || [])
          .filter((file) => !file.secret && up.picked.has(file.path))
          .map((file) => file.path),
      });
    },
    view: () => host.publish.openLink(state.upload.result?.url),
    "view-branch": () => {
      const s = state.status;
      if (s?.remote?.github) {
        host.publish.openLink(
          `https://github.com/${s.remote.owner}/${s.remote.name}/tree/${encodeURIComponent(s.branch)}`
        );
      }
    },
  };

  // ---- Deploy --------------------------------------------------------------

  async function openDeploy() {
    const d = state.deploy;
    const siteId = currentSite?.id;
    if (d.siteId !== siteId) {
      Object.assign(d, { notice: "", phase: "loading", siteId, status: null });
      d.opened.clear();
    }
    if (["busy", "preparing"].includes(d.phase)) {
      paintDeploy();
      return;
    }
    d.phase = "loading";
    d.error = null;
    paintDeploy();
    try {
      const status = await host.deploy.status();
      if (currentSite?.id !== siteId) {
        return;
      }
      d.status = status;
      if (!d.status || d.status.ok === false) {
        throw new Error(d.status?.message || "Could not check release status.");
      }
      d.phase = d.status.connected ? "pick" : "connect";
      refresh();
      if (STUDIO) {
        openTab(golive.tab);
      }
    } catch (error) {
      if (currentSite?.id !== siteId) {
        return;
      }
      d.error = { message: error.message };
      d.phase = "fail";
    }
    paintDeploy();
  }

  function paintDeploy() {
    if (state.open === "deploy") {
      render(deployHtml());
    }
  }
  const DEPLOY_STEPS = [
    ["upload", "Sending your site to Vercel"],
    ["build", "Building this version"],
    ["online", "Checking the built version"],
  ];

  /** Studio adds the Publish / Forms / Domain tabs around the publish steps. */
  function deployHtml() {
    if (!STUDIO) {
      return publishHtml();
    }
    let body = publishHtml();
    if (golive.tab === "forms") {
      body = formsHtml();
    } else if (golive.tab === "domain") {
      body = state.deploy.status?.connected
        ? domainHtml()
        : head("Custom domain", "Connect Vercel on the Publish tab first.");
    }
    return tabsHtml() + body;
  }

  function publishHtml() {
    const d = state.deploy;
    switch (d.phase) {
      case "loading":
        return `<div class="pub-body first"><span class="pub-faint">Checking Vercel…</span></div>`;
      case "connect":
        return `${head("Connect Vercel", "Make a test link, check it, then choose when to publish.")}<div class="pub-body">${button("login", "Connect Vercel", "primary")}<span class="pub-faint">Opens your browser to sign in.</span>${d.error ? `<p class="pub-error">${esc(d.error.message)}</p>` : ""}</div>`;
      case "waiting":
        return `${head("Finish signing in, in your browser")}<div class="pub-body">${d.code ? `<span class="pub-muted">Your code: <span class="pub-code">${esc(d.code)}</span></span>` : ""}${steps([["wait", "Waiting for Vercel"]], "wait")}</div><div class="pub-foot">${button("cancel-login", "Cancel")}</div>`;
      case "preparing":
        return `${head("Setting up")}<div class="pub-body">${steps([["link", "Finding this site on Vercel"]], "link")}</div>`;
      case "keys":
        return keysHtml();
      case "busy":
        return `${head(d.operation || "Checking release")}<div class="pub-body">${d.builds ? steps(DEPLOY_STEPS, d.step) : steps([["go", esc(d.stepLabel || "Waiting for Vercel")]], "go")}<span class="pub-faint">Keep this window open until the result is confirmed.</span></div>`;
      case "restore":
        return `${head("Restore the previous live version?", "Visitors will see the previous published version. Your local files stay as they are.")}<div class="pub-foot">${button("again", "Cancel")}${button("confirm-restore", "Restore previous live version", "primary")}</div>`;
      case "restore-version":
        return `${head("Make this version live again?", `Visitors will see the version published ${esc(when(golive.restoreAt, true))}. Your files on this Mac stay as they are.`)}<div class="pub-foot">${button("again", "Cancel")}${button("confirm-restore-version", "Restore this version", "primary")}</div>`;
      case "abandon-build":
        return `${head("Discard this build attempt?", "Weblab will check that Vercel has no matching build and the live site has not changed. A late build may still finish, but Weblab will not publish it. You can then try a new build.")}<div class="pub-foot">${button("again", "Cancel")}${button("confirm-abandon-build", "Check and discard attempt", "primary")}</div>`;
      case "fail":
        return deployFailHtml();
      default:
        return pickHtml();
    }
  }

  function releaseReview(entry, title) {
    if (!entry) {
      return "";
    }
    const opened = state.deploy.opened.has(entry.id);
    return `<div class="pub-head"><h2>${esc(title)}</h2><span class="pub-faint">${esc(entry.url)}</span></div><div class="pub-body">${entry.reviewed ? `<span class="pub-faint">You checked this version.</span>` : `<span class="pub-faint">Open the link. Check text, fonts, links and mobile layout.</span>`}<div class="pub-actions">${button("open-release", `${ICON.open}Open version`, "", `data-id="${esc(entry.id)}"`)}${entry.reviewed ? "" : button("review", "I checked this version", "solid", `data-id="${esc(entry.id)}" ${opened ? "" : "disabled"}`)}</div></div>`;
  }

  /** Public Weblab: one restore button. Studio: review and publish list. */
  function pickExtras(release) {
    if (STUDIO) {
      return {
        history: historyHtml(),
        live: "",
        review: `${liveHtml()}${changesHtml()}`,
      };
    }
    const restore = release.live?.previousId
      ? button("restore", "Restore previous live version")
      : "";
    const live = release.live?.url
      ? `<div class="pub-body"><span class="pub-faint">Current live version: ${esc(release.live.url)}</span>${restore}</div>`
      : "";
    return { history: "", live, review: "" };
  }

  function pickHtml() {
    const d = state.deploy;
    const release = d.status?.release || {};
    const notice = d.notice
      ? `<div class="pub-body">${doneNote(esc(d.notice))}</div>`
      : "";
    if (release.pending) {
      const recover =
        release.pending.kind === "build"
          ? button("abandon-build", "Build never started?")
          : "";
      return `${head("Check this release first", "A release step has not been confirmed. Check its status before you build, publish or restore again.")}${notice}<div class="pub-foot">${recover}${button("reconcile", "Check release status", "primary")}</div>`;
    }
    const test = button(
      "build-preview",
      release.preview ? "Make new test link" : "Make test link",
      "solid"
    );
    const prepare = button(
      "build-production",
      "Prepare live version",
      "solid",
      release.preview?.reviewed ? "" : "disabled"
    );
    const publish = button(
      "publish-live",
      "Publish live",
      "primary",
      release.candidate?.reviewed ? "" : "disabled"
    );
    const { history, live, review } = pickExtras(release);
    return `${head("Publish your site", "Build and review each version before changing the public site.")}${notice}${review}<div class="pub-body">${test}<span class="pub-faint">Builds saved design changes on this Mac. Publish text drafts first. GitHub is not changed.</span></div>${releaseReview(release.preview, "1. Check the test version")}<div class="pub-body">${prepare}<span class="pub-faint">Builds with live settings. Your public address does not change yet.</span></div>${releaseReview(release.candidate, "2. Check the prepared live version")}<div class="pub-foot">${publish}</div>${live}<div class="pub-body"><span class="pub-faint">Changed something after review? Make and check a new test link.</span></div>${history}`;
  }

  function keysHtml() {
    const { keys } = state.deploy;
    return `${head(`This site needs ${plural(keys.length, "secret key", "secret keys")}`, "They are on this Mac. Vercel needs them too, or the site may not start.")}<div class="pub-body"><span class="pub-faint">${keys.map(esc).join(", ")}</span><span class="pub-faint">Sent once and stored by Vercel. The key files themselves never leave this Mac.</span></div><div class="pub-foot">${button("skip-keys", "Skip")}${button("send-keys", "Copy keys to Vercel", "primary")}</div>`;
  }

  function deployFailHtml() {
    const d = state.deploy;
    const said = d.error?.message ? ` ${esc(d.error.message)}` : "";
    const log = d.error?.log
      ? `<pre class="pub-details">${esc(d.error.log.split("\n").slice(-12).join("\n"))}</pre>`
      : "";
    const canAsk = Boolean(d.error?.log) && inEditor();
    return `${head("Release step not confirmed")}<div class="pub-body">${callout(`Check release status before trying again.${said}`, true)}${log}</div><div class="pub-foot">${button("again", "Back")}${button("reconcile", "Check release status", "primary")}${canAsk ? button("ask-ai", "Ask AI to fix it") : ""}</div>`;
  }

  async function releaseAction(
    label,
    action,
    notice,
    builds = false,
    stepLabel = ""
  ) {
    const d = state.deploy;
    const siteId = currentSite?.id;
    Object.assign(d, {
      builds,
      error: null,
      notice: "",
      operation: label,
      phase: "busy",
      step: "upload",
      stepLabel,
    });
    state.deployDot = "busy";
    paintDeploy();
    paintTopBar();
    try {
      const result = await action();
      if (!result?.ok) {
        throw Object.assign(
          new Error(result?.message || "The release step failed."),
          { detail: result }
        );
      }
      if (currentSite?.id !== siteId) {
        return;
      }
      const status = await host.deploy.status();
      if (!status || status.ok === false) {
        throw new Error(status?.message || "Could not confirm release status.");
      }
      if (currentSite?.id !== siteId) {
        return;
      }
      Object.assign(d, { notice, phase: "pick", result, status });
      state.deployDot = "ok";
      if (STUDIO) {
        // The live side of the pictures changed; take them again on request.
        shotAsk += 1;
        Object.assign(golive.shot, { data: null, error: "", loading: false });
        loadChanges();
      }
    } catch (error) {
      if (currentSite?.id !== siteId) {
        return;
      }
      d.error = error.detail || { message: error.message };
      d.phase = "fail";
      state.deployDot = "fail";
    }
    paintDeploy();
    paintTopBar();
  }

  function startDeploy() {
    const live = state.deploy.target === "production";
    return releaseAction(
      live ? "Preparing the live version" : "Making your test link",
      () => host.deploy.start(live ? "production" : "preview"),
      live
        ? "Live version prepared. Check it before you publish. The public address has not changed."
        : "Test version ready. Open it and check it before the next step.",
      true
    );
  }

  async function prepareBuild(target) {
    const d = state.deploy;
    const siteId = currentSite?.id;
    d.target = target;
    d.phase = "preparing";
    d.notice = "";
    paintDeploy();
    try {
      const prepared = await host.deploy.prepare();
      if (currentSite?.id !== siteId) {
        return;
      }
      if (!prepared?.ok) {
        throw new Error(prepared?.message || "Could not prepare this site.");
      }
      if (prepared.missingKeys?.length) {
        d.keys = prepared.missingKeys;
        d.phase = "keys";
        paintDeploy();
        return;
      }
      await startDeploy();
    } catch (error) {
      if (currentSite?.id !== siteId) {
        return;
      }
      d.error = { message: error.message };
      d.phase = "fail";
      paintDeploy();
    }
  }

  function releaseEntry(id) {
    const release = state.deploy.status?.release;
    return [release?.preview, release?.candidate].find(
      (entry) => entry?.id === id
    );
  }

  const DEPLOY_ACTIONS = {
    "abandon-build": () => {
      state.deploy.phase = "abandon-build";
      paintDeploy();
    },
    again: () => openDeploy(),
    "ask-ai": () => {
      host.publish.ask(
        `A release build failed on Vercel. Find the cause in this build log and fix it:\n\n${state.deploy.error?.log || ""}`
      );
      state.deploy.phase = "pick";
      closePanel();
    },
    "build-preview": () => prepareBuild("preview"),
    "build-production": () => prepareBuild("production"),
    "cancel-login": () => {
      host.deploy.cancelLogin();
      state.deploy.phase = "connect";
      paintDeploy();
    },
    "confirm-abandon-build": () => {
      const intent = state.deploy.status?.release?.pending;
      if (intent?.kind !== "build") {
        return;
      }
      return releaseAction(
        "Checking the build attempt",
        () => host.deploy.abandonBuild(intent.id),
        "The unconfirmed attempt was discarded. You can make a new test link.",
        false,
        "Asking Vercel"
      );
    },
    "confirm-restore": () =>
      releaseAction(
        "Restoring the previous live version",
        () => host.deploy.rollback(),
        "The previous live version is restored.",
        false,
        "Switching the live site"
      ),
    "confirm-restore-version": () =>
      releaseAction(
        "Restoring that version",
        () => host.deploy.restore(golive.restoreId),
        "That version is live again.",
        false,
        "Switching the live site"
      ),
    login: async () => {
      const d = state.deploy;
      Object.assign(d, { code: "", error: null, phase: "waiting" });
      paintDeploy();
      try {
        const result = await host.deploy.login();
        if (d.phase !== "waiting") {
          return;
        }
        if (!result?.ok) {
          throw new Error(result?.message || "Sign-in failed.");
        }
        await openDeploy();
      } catch (error) {
        d.error = { message: error.message };
        d.phase = "connect";
        paintDeploy();
      }
    },
    "open-release": (target) => {
      const entry = releaseEntry(target.dataset.id);
      if (!entry) {
        return;
      }
      host.publish.openLink(entry.url);
      state.deploy.opened.add(entry.id);
      paintDeploy();
    },
    "publish-live": () =>
      releaseAction(
        "Publishing the reviewed version",
        () => host.deploy.publish(),
        "The reviewed version is now live.",
        false,
        "Switching the live site"
      ),
    reconcile: () =>
      releaseAction(
        "Checking release status",
        () => host.deploy.reconcile(),
        "Release status checked. Follow the next step below.",
        false,
        "Asking Vercel"
      ),
    restore: () => {
      state.deploy.phase = "restore";
      paintDeploy();
    },
    review: (target) => {
      const entry = releaseEntry(target.dataset.id);
      if (!(entry && state.deploy.opened.has(entry.id))) {
        return;
      }
      return releaseAction(
        "Recording your review",
        () => host.deploy.review(entry.id),
        "Your review is saved.",
        false,
        "Checking the version is still ready"
      );
    },
    "send-keys": async () => {
      const d = state.deploy;
      const siteId = currentSite?.id;
      d.phase = "preparing";
      paintDeploy();
      try {
        const sent = await host.deploy.sendKeys(d.keys);
        if (currentSite?.id !== siteId) {
          return;
        }
        if (!sent?.ok) {
          throw new Error(sent?.message || "Could not copy the keys.");
        }
        await startDeploy();
      } catch (error) {
        if (currentSite?.id !== siteId) {
          return;
        }
        d.error = { message: error.message };
        d.phase = "fail";
        paintDeploy();
      }
    },
    "skip-keys": async () => {
      const siteId = currentSite?.id;
      try {
        const skipped = await host.deploy.skipKeys();
        if (currentSite?.id !== siteId) {
          return;
        }
        if (skipped?.ok === false) {
          throw new Error(skipped.message || "Could not prepare this site.");
        }
        await startDeploy();
      } catch (error) {
        if (currentSite?.id !== siteId) {
          return;
        }
        state.deploy.error = { message: error.message };
        state.deploy.phase = "fail";
        paintDeploy();
      }
    },
  };

  host.deploy.onProgress((progress) => {
    const d = state.deploy;
    if (d.phase !== "busy" || !progress?.step) {
      return;
    }
    const order = DEPLOY_STEPS.map(([key]) => key);
    if (order.indexOf(progress.step) > order.indexOf(d.step)) {
      d.step = progress.step;
      paintDeploy();
    }
  });
  host.deploy.onLogin((event) => {
    if (event?.code) {
      state.deploy.code = event.code;
      paintDeploy();
    }
  });

  // ---- Go live (Weblab Studio): review, publish list, forms, domain --------
  //
  // Studio's Publish panel gets three tabs. Publish keeps the review steps
  // above and adds what changed since the live version (pages, files and a
  // before/after picture) and the list of earlier publishes with Restore.
  // Forms sends the site's Form blocks to an email address. Domain connects
  // the client's own domain. Public Weblab keeps the single Publish view.

  const golive = {
    changes: null,
    changesError: "",
    domain: { busy: "", error: "", input: "", removing: "", status: null },
    forms: {
      busy: "",
      editing: false,
      email: "",
      error: "",
      notice: "",
      status: null,
    },
    restoreId: "",
    shot: { data: null, error: "", loading: false, route: "/", side: "after" },
    showFiles: false,
    tab: "publish",
  };

  const TABS = [
    ["publish", "Publish"],
    ["forms", "Forms"],
    ["domain", "Domain"],
  ];

  function tabsHtml() {
    return `<div class="pub-tabs" role="tablist" aria-label="Publish">${TABS.map(
      ([key, label]) =>
        `<button type="button" role="tab" class="pub-tab" data-act="tab" data-tab="${key}" data-focus-key="tab:${key}" aria-selected="${golive.tab === key}">${label}</button>`
    ).join("")}</div>`;
  }

  const STATUS_WORD = { added: "New", changed: "Changed", removed: "Removed" };

  /** "Today 3:47 PM", or "today at 3:47 PM" inside a sentence. */
  function when(value, inline = false) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) {
      return "";
    }
    const today = new Date().toDateString() === date.toDateString();
    const time = date.toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    });
    const day = today
      ? "Today"
      : date.toLocaleDateString([], { day: "numeric", month: "short" });
    if (!inline) {
      return `${day} ${time}`;
    }
    return today ? `today at ${time}` : `${day} at ${time}`;
  }

  /** The heading and first line of the review, by how much is known. */
  function changesIntro(c) {
    if (!c.live) {
      return [
        "First publish",
        `<span class="pub-faint">Every page goes live for the first time.</span>`,
      ];
    }
    if (!c.knownLive) {
      return [
        "What changed",
        `<span class="pub-faint">The live version was published before Weblab kept file lists, so every file shows as new.</span>`,
      ];
    }
    return ["What changed since the live version", ""];
  }

  function pageRows(pages) {
    if (!pages.length) {
      return "";
    }
    const rows = pages
      .slice(0, 8)
      .map(
        (page) =>
          `<li><b>${esc(page.name)}</b><span class="pub-faint">${esc(page.route)}</span><span class="pub-tag" data-status="${esc(page.status)}">${STATUS_WORD[page.status] || ""}</span></li>`
      )
      .join("");
    const more =
      pages.length > 8
        ? `<li class="pub-faint">+${pages.length - 8} more pages</li>`
        : "";
    return `<ul class="pub-changes">${rows}${more}</ul>`;
  }

  function fileRows(files) {
    if (!golive.showFiles) {
      return "";
    }
    return `<ul class="pub-filelist">${files
      .slice(0, 200)
      .map(
        (file) =>
          `<li><span class="pub-tag" data-status="${esc(file.status)}">${STATUS_WORD[file.status]}</span><span>${esc(file.name)}</span></li>`
      )
      .join("")}</ul>`;
  }

  const showFilesLabel = (count) =>
    count === 1 ? "Show the file" : `Show all ${count} files`;

  /** "What changed since the live version", with the before/after view. */
  function changesHtml() {
    const c = golive.changes;
    if (golive.changesError) {
      return `<div class="pub-body"><p class="pub-error">${esc(golive.changesError)}</p></div>`;
    }
    if (!c) {
      return `<div class="pub-body"><span class="pub-faint">Comparing with the live version…</span></div>`;
    }
    const [title, intro] = changesIntro(c);
    if (c.live && c.knownLive && c.files.length === 0) {
      return `<div class="pub-head"><h2>${title}</h2><span class="pub-muted">Nothing. The live site already has these files.</span></div>`;
    }
    const shared = c.shared.length
      ? `<span class="pub-muted">${plural(c.shared.length, "shared file", "shared files")} changed (layout, components, styles or images). They can affect every page.</span>`
      : "";
    const toggle = button(
      "toggle-files",
      golive.showFiles ? "Hide files" : showFilesLabel(c.files.length),
      "",
      `aria-expanded="${golive.showFiles}"`
    );
    return `<div class="pub-head"><h2>${title}</h2>${intro}</div><div class="pub-body">${pageRows(c.pages)}${shared}<div>${toggle}</div>${fileRows(c.files)}${shotHtml()}</div>`;
  }

  /** Why one side of the before/after has no picture. */
  function missingShot(side) {
    if (side === "after") {
      return "This page didn’t load on this Mac.";
    }
    return golive.changes?.live
      ? "This page is not on the live site."
      : "Nothing is live yet.";
  }

  function shotPicture() {
    const s = golive.shot;
    const empty = (inner) =>
      `<div class="pub-shot pub-shot-empty">${inner}</div>`;
    if (s.loading) {
      return empty(`<span class="pub-faint">Taking pictures…</span>`);
    }
    if (s.error) {
      return empty(`<span class="pub-error">${esc(s.error)}</span>`);
    }
    if (!s.data) {
      return `<div class="pub-shot-start">${button("shot-load", "Show before and after", "solid")}<span class="pub-faint">Pictures of this page, live and on this Mac.</span></div>`;
    }
    const src = s.side === "before" ? s.data.before : s.data.after;
    if (!src) {
      return empty(`<span class="pub-faint">${missingShot(s.side)}</span>`);
    }
    const label = s.side === "before" ? "Live version" : "Version on this Mac";
    return `<img class="pub-shot" alt="${label} of ${esc(s.route)}" src="${src}">`;
  }

  // ---- Page picker: the app's own dropdown (a select-only combobox) --------

  const routeLabel = (route) => (route === "/" ? "Home" : route);
  let typed = "";
  let typedAt = 0;

  function routeParts() {
    const box = panel.querySelector(".pub-dd");
    if (!box) {
      return null;
    }
    return {
      box,
      button: box.querySelector(".pub-dd-btn"),
      list: box.querySelector(".pub-dd-list"),
      options: [...box.querySelectorAll('[role="option"]')],
    };
  }
  const routeIsOpen = (parts) =>
    parts?.button.getAttribute("aria-expanded") === "true";
  const routeActiveIndex = (parts) =>
    parts.options.findIndex((option) => option.hasAttribute("data-active"));

  function routeActive(parts, index, scroll = true) {
    const at = Math.max(0, Math.min(parts.options.length - 1, index));
    for (const [i, option] of parts.options.entries()) {
      option.toggleAttribute("data-active", i === at);
    }
    const option = parts.options[at];
    parts.button.setAttribute("aria-activedescendant", option.id);
    if (scroll) {
      option.scrollIntoView({ block: "nearest" });
    }
  }

  function routeOpen(parts) {
    parts.list.hidden = false;
    parts.button.setAttribute("aria-expanded", "true");
    // Opens upward when the panel has no room below the button.
    parts.box.classList.remove("up");
    const room =
      panel.getBoundingClientRect().bottom -
      parts.button.getBoundingClientRect().bottom;
    parts.box.classList.toggle("up", room < parts.list.offsetHeight + 12);
    routeActive(
      parts,
      parts.options.findIndex(
        (option) => option.getAttribute("aria-selected") === "true"
      )
    );
  }

  function routeClose(parts) {
    parts.list.hidden = true;
    parts.button.setAttribute("aria-expanded", "false");
    parts.button.removeAttribute("aria-activedescendant");
  }

  /** Same as picking a page in the old menu: a new page clears the pictures. */
  function pickRoute(route) {
    const s = golive.shot;
    if (route === s.route) {
      const parts = routeParts();
      if (parts) {
        routeClose(parts);
      }
      return;
    }
    const shown = Boolean(s.data || s.error || s.loading);
    Object.assign(s, { data: null, error: "", loading: false, route });
    if (shown) {
      loadShot();
    } else {
      paintDeploy();
    }
  }

  /** Jumps to the first page whose name starts with what was just typed. */
  function routeTypeAhead(parts, key) {
    const now = Date.now();
    typed = now - typedAt > 600 ? key : typed + key;
    typedAt = now;
    const want = typed.toLowerCase();
    const names = parts.options.map((option) =>
      option.textContent.trim().toLowerCase()
    );
    const from = routeActiveIndex(parts) + (typed.length === 1 ? 1 : 0);
    let hit = names.findIndex((name, i) => i >= from && name.startsWith(want));
    if (hit < 0) {
      hit = names.findIndex((name) => name.startsWith(want));
    }
    if (hit < 0) {
      return;
    }
    if (!routeIsOpen(parts)) {
      routeOpen(parts);
    }
    routeActive(parts, hit);
  }

  const isTypeAhead = (event) =>
    event.key.length === 1 &&
    event.key !== " " &&
    !(event.metaKey || event.ctrlKey || event.altKey);

  /** What each key does while the page menu is open. */
  const ROUTE_OPEN_KEYS = {
    " ": (parts) =>
      pickRoute(parts.options[routeActiveIndex(parts)].dataset.route),
    ArrowDown: (parts) => routeActive(parts, routeActiveIndex(parts) + 1),
    ArrowUp: (parts) => routeActive(parts, routeActiveIndex(parts) - 1),
    End: (parts) => routeActive(parts, parts.options.length - 1),
    Enter: (parts) =>
      pickRoute(parts.options[routeActiveIndex(parts)].dataset.route),
    Escape: (parts, event) => {
      routeClose(parts);
      // Only the menu closes, not the whole Publish panel.
      event.stopPropagation();
    },
    Home: (parts) => routeActive(parts, 0),
  };
  /** While it is closed, the arrows open it; Enter and Space click it. */
  const ROUTE_CLOSED_KEYS = { ArrowDown: routeOpen, ArrowUp: routeOpen };

  /** Keys on the page button. True when the key was used. */
  function routeKey(event) {
    const parts = routeParts();
    if (!parts) {
      return false;
    }
    const open = routeIsOpen(parts);
    const action = (open ? ROUTE_OPEN_KEYS : ROUTE_CLOSED_KEYS)[event.key];
    if (action) {
      action(parts, event);
    } else if (isTypeAhead(event)) {
      routeTypeAhead(parts, event.key);
    } else {
      if (event.key === "Tab" && open) {
        routeClose(parts);
      }
      return false;
    }
    event.preventDefault();
    return true;
  }

  function shotHtml() {
    const c = golive.changes;
    const s = golive.shot;
    const plain = (c?.routes || []).filter((route) => !route.includes("["));
    if (!plain.length) {
      return "";
    }
    const options = plain
      .map((route, i) => {
        const on = route === s.route;
        return `<div role="option" id="pub-route-${i}" class="pub-mi pub-dd-opt" data-act="route-pick" data-route="${esc(route)}" aria-selected="${on}"><span class="pub-mi-check">${on ? ICON.check : ""}</span><span class="pub-dd-text">${esc(routeLabel(route))}</span></div>`;
      })
      .join("");
    const seg = [
      ["before", c.live ? "Live now" : "Not live yet"],
      ["after", "This Mac"],
    ]
      .map(
        ([key, label]) =>
          `<button type="button" class="pub-seg-btn" data-act="shot-side" data-side="${key}" aria-pressed="${s.side === key}" ${key === "before" && !c.live ? "disabled" : ""}>${label}</button>`
      )
      .join("");
    return `<div class="pub-compare"><div class="pub-compare-bar"><div class="pub-select"><span class="pub-label" aria-hidden="true">Page</span><div class="pub-dd"><button type="button" class="pub-dd-btn" role="combobox" data-act="route-toggle" data-focus-key="shot-route" aria-label="Page to compare" aria-haspopup="listbox" aria-expanded="false" aria-controls="pub-route-list"><span class="pub-dd-text">${esc(routeLabel(s.route))}</span>${ICON.chev}</button><div class="pub-dd-list" id="pub-route-list" role="listbox" aria-label="Page to compare" hidden>${options}</div></div></div><div class="pub-seg" role="group" aria-label="Before or after">${seg}</div></div>${shotPicture()}</div>`;
  }

  function historyAction(entry, isLive, liveId) {
    if (isLive) {
      return `<span class="pub-live">Live</span>`;
    }
    if (entry.id === liveId) {
      return `<span class="pub-faint">Same as live</span>`;
    }
    return button(
      "restore-pick",
      "Restore",
      "",
      `data-id="${esc(entry.id)}" data-at="${esc(entry.at)}" aria-label="Restore the version from ${esc(when(entry.at))}"`
    );
  }

  /** The publish list: every publish and restore, newest first. */
  function historyHtml() {
    const release = state.deploy.status?.release;
    const list = Array.isArray(release?.history) ? release.history : [];
    if (!list.length) {
      return "";
    }
    const liveId = release.live?.id;
    let liveMarked = false;
    const rows = list
      .slice(0, 20)
      .map((entry) => {
        const isLive = !liveMarked && entry.id === liveId;
        liveMarked ||= isLive;
        const restoredFrom = entry.restoredFrom
          ? ` the version from ${esc(when(entry.restoredFrom, true))}`
          : "";
        const what =
          entry.kind === "restore"
            ? `Restored${restoredFrom}`
            : esc(entry.summary || "Published");
        return `<li class="pub-hist${isLive ? " live" : ""}"><span class="pub-hist-main"><b>${esc(when(entry.at))}</b><span class="pub-faint">${what}</span></span>${historyAction(entry, isLive, liveId)}</li>`;
      })
      .join("");
    return `<div class="pub-head"><h2>Publish history</h2><span class="pub-faint">Restore makes an earlier version live again. Your files on this Mac stay as they are.</span></div><div class="pub-body"><ul class="pub-history">${rows}</ul></div>`;
  }

  function liveHtml() {
    const url = state.deploy.status?.liveUrl;
    if (!url) {
      return "";
    }
    return `<div class="pub-body"><div class="pub-url"><span>${esc(url)}</span>${button("open-live", `${ICON.open}Open`, "", `aria-label="Open the live site"`)}</div></div>`;
  }

  let changesAsk = 0;
  async function loadChanges() {
    const siteId = currentSite?.id;
    // Only the newest answer counts: an older one can arrive after it.
    changesAsk += 1;
    const ask = changesAsk;
    golive.changesError = "";
    try {
      const result = await host.deploy.changes();
      if (currentSite?.id !== siteId || ask !== changesAsk) {
        return;
      }
      if (!result || result.ok === false) {
        throw new Error(result?.message || "Could not compare the versions.");
      }
      golive.changes = result;
      if (!result.routes.includes(golive.shot.route)) {
        golive.shot.route = result.routes[0] || "/";
        golive.shot.data = null;
      }
    } catch (error) {
      if (ask !== changesAsk) {
        return;
      }
      golive.changesError = error.message;
    }
    paintDeploy();
  }

  let shotAsk = 0;
  async function loadShot() {
    const s = golive.shot;
    const { route } = s;
    shotAsk += 1;
    const ask = shotAsk;
    Object.assign(s, { data: null, error: "", loading: true });
    paintDeploy();
    const result = await host.deploy.shots(route);
    if (ask !== shotAsk) {
      return;
    }
    s.loading = false;
    if (!result || result.ok === false) {
      s.error = result?.message || "The pictures couldn’t be taken.";
    } else {
      s.data = result;
    }
    paintDeploy();
  }

  // ---- Forms tab -----------------------------------------------------------

  const FORMS_SEND_HINT =
    "Every Form block on this site sends to this address. Spam protection is on: a hidden trap field and send limits.";

  function emailField(value, label = "Send form messages to") {
    return `<label class="pub-field"><span class="pub-label">${label}</span><input type="email" data-field="forms-email" data-focus-key="forms-email" value="${esc(value)}" placeholder="name@company.com" autocomplete="email" spellcheck="false" autofocus></label>`;
  }

  /** Turning forms on, changing the address, or setting up on this Mac. */
  function formsEditHtml(f, s, error) {
    let title = "Send form messages to email";
    let sub = FORMS_SEND_HINT;
    let act = "Turn on forms";
    if (s.state === "elsewhere") {
      title = "Forms were set up on another Mac";
      sub =
        "Set them up again here to manage them from this Mac. The site gets a new form connection.";
      act = "Set up on this Mac";
    } else if (f.editing) {
      title = "Change the address";
      sub = "Messages pause until the new address is confirmed.";
      act = "Save address";
    }
    const valid = PUB_EMAIL_LIKE.test(f.email.trim());
    const cancel = f.editing ? button("forms-cancel", "Cancel") : "";
    const firstNote =
      s.state === "off"
        ? `<span class="pub-faint">Weblab adds public/weblab-forms.js and one line to the site’s root layout. Visitors get it when you publish.</span>`
        : "";
    return `${head(title, sub)}<div class="pub-body">${emailField(f.email)}${firstNote}${error}</div><div class="pub-foot">${cancel}${button("forms-save", act, "primary", valid ? "" : "disabled")}</div>`;
  }

  function formsWarnings(s) {
    const failedLast =
      s.lastFailureAt &&
      (!s.lastSubmissionAt || s.lastFailureAt > s.lastSubmissionAt);
    const failed = failedLast
      ? callout(
          `The last message, ${esc(ago(s.lastFailureAt))}, couldn’t be emailed. The visitor saw the error message.`,
          true
        )
      : "";
    const install = s.layoutReady
      ? ""
      : callout(
          "The site’s layout no longer loads /weblab-forms.js, so forms don’t send.",
          true,
          button("forms-repair", "Add it again")
        );
    return { failed, install };
  }

  /** The last action's result; "Confirmation sent" repeats the waiting text. */
  function formsNotice(f) {
    const repeats =
      f.status?.state === "waiting" && f.notice.startsWith("Confirmation sent");
    return f.notice && !repeats ? doneNote(esc(f.notice)) : "";
  }

  function formsHtml() {
    const f = golive.forms;
    const s = f.status;
    const error = f.error ? `<p class="pub-error">${esc(f.error)}</p>` : "";
    const done = formsNotice(f);
    if (f.busy) {
      return `${head("Forms")}<div class="pub-body">${steps([["go", esc(f.busy)]], "go")}</div>`;
    }
    if (!s) {
      return `<div class="pub-body first">${error || `<span class="pub-faint">Checking forms…</span>`}</div>`;
    }
    if (s.state === "unsupported") {
      return head(
        "Forms",
        "Forms need a Next.js site with an app/layout file. This site has none."
      );
    }
    if (f.editing || s.state === "off" || s.state === "elsewhere") {
      return formsEditHtml(f, s, error);
    }
    const { failed, install } = formsWarnings(s);
    const where = `<div class="pub-where"><span class="pub-label">To</span><b>${esc(s.recipient)}</b></div>`;
    if (s.state === "waiting") {
      return `${head("Confirm the address", `We emailed a confirmation link to ${esc(s.recipient)}. Forms start sending once it is confirmed.`)}<div class="pub-body">${done}${install}${error}<span class="pub-faint">Sent ${esc(ago(s.verifySentAt))}. Not there? Check spam, or send it again.</span></div><div class="pub-foot">${button("forms-change", "Change address")}${button("forms-resend", "Send again")}${button("forms-refresh", "Check again", "primary")}</div>`;
    }
    if (s.state === "paused") {
      return `${head("Forms are paused", "Visitors who send a form see its error message. Nothing is emailed.")}<div class="pub-body">${where}${error}</div><div class="pub-foot">${button("forms-change", "Change address")}${button("forms-resume", "Resume forms", "primary")}</div>`;
    }
    const counts =
      s.submissionCount > 0
        ? `${plural(s.submissionCount, "message", "messages")} sent · last ${esc(ago(s.lastSubmissionAt))}`
        : "No messages yet";
    return `${head("Forms send to email", FORMS_SEND_HINT)}<div class="pub-body">${done}${install}${failed}${where}<span class="pub-faint">${counts}</span><span class="pub-faint">Changes to forms reach visitors when you publish.</span>${error}</div><div class="pub-foot">${button("forms-pause", "Pause forms")}${button("forms-change", "Change address")}${button("forms-refresh", "Refresh", "solid")}</div>`;
  }

  async function formsCall(label, call, notice = "") {
    const f = golive.forms;
    const siteId = currentSite?.id;
    Object.assign(f, { busy: label, error: "", notice: "" });
    paintDeploy();
    try {
      const result = await call();
      if (currentSite?.id !== siteId) {
        return;
      }
      if (!result || result.ok === false) {
        throw new Error(result?.message || "Forms didn’t answer. Try again.");
      }
      f.status = result;
      f.editing = false;
      f.notice = typeof notice === "function" ? notice(result) : notice;
      if (result.changed?.length) {
        refresh();
        loadChanges();
      }
    } catch (error) {
      f.error = error.message;
    }
    f.busy = "";
    paintDeploy();
  }

  async function loadForms() {
    const f = golive.forms;
    f.error = "";
    const siteId = currentSite?.id;
    try {
      const result = await host.forms.status();
      if (currentSite?.id !== siteId) {
        return;
      }
      if (!result || result.ok === false) {
        throw new Error(result?.message || "Forms didn’t answer. Try again.");
      }
      f.status = result;
      if (!f.editing) {
        f.email = result.recipient || f.email;
      }
    } catch (error) {
      f.error = error.message;
      f.status ||= null;
    }
    paintDeploy();
  }

  // ---- Domain tab ----------------------------------------------------------

  const DOMAIN_STATE = {
    pending: [
      "Pending",
      "Add these records at the company that manages the domain. Changes can take up to an hour to show.",
    ],
    ready: [
      "Certificate ready",
      "Visitors reach the site securely at this address.",
    ],
    verified: [
      "Verified",
      "Vercel sees the records. The secure certificate is being made; this takes a few minutes.",
    ],
  };

  function recordsHtml(records) {
    return `<table class="pub-records"><thead><tr><th>Type</th><th>Name</th><th>Value</th><th><span class="pub-sr">Copy</span></th></tr></thead><tbody>${records
      .map(
        (record) =>
          `<tr><td>${esc(record.type)}</td><td><code>${esc(record.host)}</code></td><td><code>${esc(record.value)}</code></td><td>${button("copy", "Copy", "", `data-copy="${esc(record.value)}" aria-label="Copy ${esc(record.type)} value"`)}</td></tr>`
      )
      .join("")}</tbody></table>`;
  }

  function domainHtml() {
    const d = golive.domain;
    const release = state.deploy.status?.release;
    if (!(state.deploy.status?.linked && release?.live)) {
      return `${head("Custom domain", "Publish the site once. Then connect the client’s domain here.")}`;
    }
    const error = d.error ? `<p class="pub-error">${esc(d.error)}</p>` : "";
    if (d.busy) {
      return `${head("Custom domain")}<div class="pub-body">${steps([["go", esc(d.busy)]], "go")}</div>`;
    }
    if (d.removing) {
      return `${head(`Remove ${esc(d.removing)}?`, "The site stops answering at this address. Its DNS records stay at the domain company until someone removes them.")}<div class="pub-foot">${button("domain-remove-cancel", "Cancel")}${button("domain-remove-confirm", "Remove domain", "primary")}</div>`;
    }
    const s = d.status;
    if (!s) {
      return `<div class="pub-body first">${error || `<span class="pub-faint">Checking domains…</span>`}</div>`;
    }
    const valid = PUB_DOMAIN_LIKE.test(d.input.trim());
    const add = `<div class="pub-body"><label class="pub-field"><span class="pub-label">${s.domains.length ? "Add another domain" : "Domain"}</span><span class="pub-inline"><input type="text" data-field="domain-input" data-focus-key="domain-input" value="${esc(d.input)}" placeholder="www.client.com" spellcheck="false" autocapitalize="off" ${s.domains.length ? "" : "autofocus"}>${button("domain-add", "Add domain", s.domains.length ? "solid" : "primary", valid ? "" : "disabled")}</span></label>${error}</div>`;
    const list = s.domains
      .map((domain) => {
        const [word, help] = DOMAIN_STATE[domain.state] || DOMAIN_STATE.pending;
        const records =
          domain.state === "pending" ? recordsHtml(domain.records) : "";
        return `<div class="pub-domain"><div class="pub-domain-head"><b>${esc(domain.name)}</b><span class="pub-state" data-state="${esc(domain.state)}">${word}</span></div><span class="pub-faint">${help}</span>${records}<div class="pub-actions">${domain.state === "ready" ? button("domain-open", `${ICON.open}Open`, "", `data-name="${esc(domain.name)}"`) : button("domain-check", "Check again", "solid", `data-name="${esc(domain.name)}"`)}${button("domain-remove", "Remove", "", `data-name="${esc(domain.name)}"`)}</div></div>`;
      })
      .join("");
    const flow = `<p class="pub-faint">Each domain goes from Pending (add the records) to Verified to Certificate ready.</p>`;
    return `${head("Custom domain", "Connect the client’s own domain to the live site.")}<div class="pub-body">${flow}${list}</div>${add}`;
  }

  async function domainCall(label, call) {
    const d = golive.domain;
    const siteId = currentSite?.id;
    Object.assign(d, { busy: label, error: "" });
    paintDeploy();
    try {
      const result = await call();
      if (currentSite?.id !== siteId) {
        return;
      }
      if (!result || result.ok === false) {
        throw new Error(result?.message || "Vercel didn’t answer. Try again.");
      }
      d.status = result;
      return true;
    } catch (error) {
      d.error = error.message;
      return false;
    } finally {
      d.busy = "";
      paintDeploy();
    }
  }

  function loadDomains() {
    const release = state.deploy.status?.release;
    if (!(state.deploy.status?.linked && release?.live)) {
      return;
    }
    return domainCall("Checking domains", () => host.domain.status());
  }

  function openTab(tab) {
    golive.tab = tab;
    golive.forms.error = "";
    golive.domain.error = "";
    paintDeploy();
    if (tab === "forms") {
      loadForms();
    } else if (tab === "domain") {
      loadDomains();
    } else {
      loadChanges();
    }
  }

  const GOLIVE_ACTIONS = {
    copy: (target) => {
      navigator.clipboard?.writeText(target.dataset.copy || "");
      target.textContent = "Copied";
    },
    "domain-add": async () => {
      const d = golive.domain;
      const name = d.input.trim();
      if (await domainCall(`Adding ${name}`, () => host.domain.add(name))) {
        d.input = "";
        paintDeploy();
      }
    },
    "domain-check": (target) =>
      domainCall(`Checking ${target.dataset.name}`, () =>
        host.domain.check(target.dataset.name)
      ),
    "domain-open": (target) =>
      host.publish.openLink(`https://${target.dataset.name}`),
    "domain-remove": (target) => {
      golive.domain.removing = target.dataset.name;
      paintDeploy();
    },
    "domain-remove-cancel": () => {
      golive.domain.removing = "";
      paintDeploy();
    },
    "domain-remove-confirm": async () => {
      const name = golive.domain.removing;
      golive.domain.removing = "";
      const removed = await domainCall(`Removing ${name}`, () =>
        host.domain.remove(name)
      );
      if (!removed) {
        // Show what Vercel has now, keeping the error above it.
        const now = await host.domain.status();
        if (now?.ok !== false && now?.domains) {
          golive.domain.status = now;
          paintDeploy();
        }
      }
    },
    "forms-cancel": () => {
      Object.assign(golive.forms, {
        editing: false,
        email: golive.forms.status?.recipient || "",
        error: "",
      });
      paintDeploy();
    },
    "forms-change": () => {
      Object.assign(golive.forms, { editing: true, error: "", notice: "" });
      paintDeploy();
    },
    "forms-pause": () =>
      formsCall("Pausing forms", () => host.forms.pause(true)),
    "forms-refresh": async () => {
      golive.forms.notice = "";
      await loadForms();
    },
    "forms-repair": () =>
      formsCall(
        "Adding the forms script",
        () => host.forms.repair(),
        "The script is back. Publish to send it to visitors."
      ),
    "forms-resend": () =>
      formsCall(
        "Sending the confirmation again",
        () => host.forms.resend(),
        (result) =>
          result.confirmationSent === false
            ? "The confirmation email couldn’t go out right now. Try again in a while."
            : "Sent. Open the email and press Confirm."
      ),
    "forms-resume": () =>
      formsCall("Resuming forms", () => host.forms.pause(false)),
    "forms-save": () => {
      const email = golive.forms.email.trim();
      return formsCall(
        golive.forms.status?.state === "off"
          ? "Turning on forms"
          : "Saving the address",
        () => host.forms.setRecipient(email),
        (result) => {
          if (result.unchanged) {
            return "That address is already confirmed. Nothing changed.";
          }
          return result.confirmationSent === false
            ? "Saved. The confirmation email couldn’t go out right now. Press Send again in a while."
            : `Confirmation sent to ${email}.`;
        }
      );
    },
    "open-live": () => host.publish.openLink(state.deploy.status?.liveUrl),
    "restore-pick": (target) => {
      golive.restoreId = target.dataset.id;
      golive.restoreAt = Number(target.dataset.at);
      state.deploy.phase = "restore-version";
      paintDeploy();
    },
    "route-pick": (target) => pickRoute(target.dataset.route),
    "route-toggle": () => {
      const parts = routeParts();
      if (routeIsOpen(parts)) {
        routeClose(parts);
      } else {
        routeOpen(parts);
      }
    },
    "shot-load": () => loadShot(),
    "shot-side": (target) => {
      golive.shot.side = target.dataset.side;
      paintDeploy();
    },
    tab: (target) => openTab(target.dataset.tab),
    "toggle-files": () => {
      golive.showFiles = !golive.showFiles;
      paintDeploy();
    },
  };

  // ---- Branches ------------------------------------------------------------

  async function openBranches() {
    const b = state.branch;
    b.filter = "";
    b.error = "";
    b.list = null;
    paintBranches();
    const found = await host.publish.branches();
    b.list = found?.list || [];
    b.defaultBranch = found?.defaultBranch || "";
    paintBranches();
  }

  function paintBranches() {
    if (state.open !== "branch") {
      return;
    }
    const input = panel.querySelector('[data-field="filter"]');
    const caret = input?.selectionStart;
    render(branchesHtml());
    const again = panel.querySelector('[data-field="filter"]');
    if (
      again &&
      document.activeElement === again &&
      caret !== null &&
      caret !== undefined
    ) {
      again.setSelectionRange(caret, caret);
    }
  }

  function branchesHtml() {
    const b = state.branch;
    const search = `<label class="pub-search">${ICON.search}<input type="text" data-field="filter" data-focus-key="filter" placeholder="Find or make a branch" value="${esc(b.filter)}" spellcheck="false" autofocus aria-label="Find or make a branch"></label>`;
    if (b.busy) {
      return `${search}<div class="pub-body">${steps([["go", esc(b.busy)]], "go")}</div>`;
    }
    if (!b.list) {
      return `${search}<div class="pub-body"><span class="pub-faint">Getting branches…</span></div>`;
    }
    const query = b.filter.trim().toLowerCase();
    const shown = b.list.filter((item) =>
      item.name.toLowerCase().includes(query)
    );
    const rows = shown
      .map((item) => {
        const who = [item.author, item.when ? ago(item.when) : ""]
          .filter(Boolean)
          .join(" · ");
        const sub = item.name === b.defaultBranch ? "Main version" : who;
        return `<button type="button" class="pub-mi" data-act="switch" data-name="${esc(item.name)}" data-focus-key="b:${esc(item.name)}"><span class="pub-mi-check">${item.current ? ICON.check : ""}</span><span class="pub-mi-main"><b>${esc(item.name)}</b><span class="pub-faint">${esc(sub)}</span></span></button>`;
      })
      .join("");
    const exact = b.list.some((item) => item.name === b.filter.trim());
    const create =
      b.filter.trim() && !exact
        ? `<div class="pub-menusep"></div><div class="pub-menu"><button type="button" class="pub-mi" data-act="create-branch" data-focus-key="create"><span class="pub-mi-check">${ICON.plus}</span><span class="pub-mi-main">Make branch “${esc(b.filter.trim())}”</span></button></div>`
        : "";
    const empty =
      shown.length === 0 && !create
        ? `<div class="pub-body"><span class="pub-faint">No branches yet.</span></div>`
        : "";
    const changes = state.status?.files?.length || 0;
    const foot = changes
      ? `Your ${plural(changes, "change", "changes")} come with you when you switch.`
      : "Type a name to make a new branch.";
    const error = b.error
      ? `<div class="pub-body"><p class="pub-error">${esc(b.error)}</p></div>`
      : "";
    return `${search}<div class="pub-menu">${rows}</div>${empty}${create}${error}<div class="pub-foot"><span class="pub-faint">${foot}</span></div>`;
  }

  async function afterBranchChange(result, name) {
    const b = state.branch;
    b.busy = "";
    if (!result?.ok) {
      b.error = result?.message || "Weblab couldn’t switch branch.";
      paintBranches();
      return;
    }
    closePanel();
    if (result.needsInstall) {
      // The site restarts with this branch's packages; app.js shows progress.
      show("loading");
    }
    state.status = { ...state.status, branch: name };
    await refresh();
  }

  const BRANCH_ACTIONS = {
    "create-branch": async () => {
      const b = state.branch;
      const name = b.filter.trim();
      b.busy = `Making ${name}`;
      paintBranches();
      afterBranchChange(await host.publish.createBranch(name), name);
    },
    switch: async (target) => {
      const b = state.branch;
      const { name } = target.dataset;
      if (name === state.status?.branch) {
        closePanel();
        return;
      }
      if (state.aiBusy) {
        b.error = "The AI is still working. Switch when it is done.";
        paintBranches();
        return;
      }
      b.busy = `Switching to ${name}`;
      paintBranches();
      afterBranchChange(await host.publish.switchBranch(name), name);
    },
  };

  // ---- Events --------------------------------------------------------------

  const OPENERS = {
    branch: openBranches,
    deploy: openDeploy,
    upload: openUpload,
  };

  const SHARED = {
    close: () => closePanel(),
    "gh-signin": () => {
      closePanel();
      // Keep the editor stepped aside while GitHub's dialog is up.
      frozen = true;
      host.publish.freeze(true);
      startGitHubSignIn();
    },
    noop: () => undefined,
  };

  panel.addEventListener("click", (event) => {
    const menu = routeParts();
    if (routeIsOpen(menu) && !menu.box.contains(event.target)) {
      routeClose(menu);
    }
    const target = event.target.closest("[data-act]");
    if (!(target && panel.contains(target)) || target.disabled) {
      return;
    }
    const { act } = target.dataset;
    const table = {
      branch: BRANCH_ACTIONS,
      deploy: DEPLOY_ACTIONS,
      upload: UPLOAD_ACTIONS,
    }[state.open];
    const golivePanel = STUDIO && state.open === "deploy";
    (
      table?.[act] ||
      (golivePanel ? GOLIVE_ACTIONS[act] : undefined) ||
      SHARED[act]
    )?.(target);
  });

  panel.addEventListener("input", (event) => {
    const field = event.target.dataset?.field;
    if (field === "note") {
      state.upload.note = event.target.value;
      state.upload.noteTouched = true;
      const go = panel.querySelector('[data-act="upload"]');
      if (go) {
        go.disabled = !(event.target.value.trim() && state.upload.picked.size);
      }
    } else if (field === "filter") {
      state.branch.filter = event.target.value;
      paintBranches();
    } else if (field === "repo") {
      state.upload.repoName = event.target.value;
    } else if (field === "forms-email") {
      golive.forms.email = event.target.value;
      const go = panel.querySelector('[data-act="forms-save"]');
      if (go) {
        go.disabled = !PUB_EMAIL_LIKE.test(event.target.value.trim());
      }
    } else if (field === "domain-input") {
      golive.domain.input = event.target.value;
      const go = panel.querySelector('[data-act="domain-add"]');
      if (go) {
        go.disabled = !PUB_DOMAIN_LIKE.test(event.target.value.trim());
      }
    }
  });

  // Clicking a page keeps focus on the page button.
  panel.addEventListener("mousedown", (event) => {
    if (event.target.closest(".pub-dd-list")) {
      event.preventDefault();
    }
  });
  panel.addEventListener("pointerover", (event) => {
    const option = event.target.closest(".pub-dd-opt");
    const parts = option && routeParts();
    if (parts) {
      routeActive(parts, parts.options.indexOf(option), false);
    }
  });

  panel.addEventListener("keydown", (event) => {
    if (event.target.dataset?.focusKey === "shot-route" && routeKey(event)) {
      return;
    }
    const enterAct = {
      "domain-input": "domain-add",
      "forms-email": "forms-save",
    }[event.target.dataset?.field];
    if (event.key === "Enter" && enterAct) {
      const go = panel.querySelector(`[data-act="${enterAct}"]`);
      if (go && !go.disabled) {
        event.preventDefault();
        GOLIVE_ACTIONS[enterAct]();
      }
      return;
    }
    if (
      event.key === "Enter" &&
      event.target.dataset?.field === "filter" &&
      state.branch.filter.trim()
    ) {
      const exact = state.branch.list?.find(
        (item) => item.name === state.branch.filter.trim()
      );
      if (exact) {
        BRANCH_ACTIONS.switch({ dataset: { name: exact.name } });
      } else {
        BRANCH_ACTIONS["create-branch"]();
      }
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.open) {
      closePanel();
    }
  });
  layer.addEventListener("click", () => closePanel());
  window.addEventListener("resize", () => state.open && placePanel());

  for (const trigger of [chip, uploadButton, deployButton]) {
    trigger.addEventListener("click", () => openPanel(trigger.dataset.panel));
  }

  // GitHub's sign-in dialog closes: bring the editor back, or reopen Upload.
  const ghDialog = byId("gh-dialog");
  if (ghDialog) {
    new MutationObserver(() => {
      if (ghDialog.hidden && frozen && !state.open) {
        frozen = false;
        host.publish.freeze(false);
        refresh().then(() => {
          if (state.status?.signedIn && inEditor()) {
            openPanel("upload");
          }
        });
      }
    }).observe(ghDialog, { attributeFilter: ["hidden"], attributes: true });
  }

  host.publish.onJob((running) => {
    state.aiBusy = Boolean(running);
    if (!running) {
      refresh();
    }
    if (state.open === "upload" && state.upload.phase === "review") {
      paintUpload();
    }
  });

  // Show the controls with the editor, and keep the count fresh.
  const editorScreen = document.querySelector('[data-screen="editor"]');
  if (editorScreen) {
    new MutationObserver(() => {
      if (inEditor()) {
        refresh();
      } else {
        state.status = null;
        state.deployDot = "";
        paintTopBar();
      }
    }).observe(editorScreen, { attributeFilter: ["hidden"], attributes: true });
  }
  window.addEventListener("focus", () => refresh());
  setInterval(() => {
    if (!state.open && document.visibilityState === "visible") {
      refresh();
    }
  }, 10_000);

  mountTopBar();
  document.body.append(layer, panel);
  paintTopBar();
})();
