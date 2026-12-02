const { contextBridge, ipcRenderer, webUtils } = require("electron");
const studio = process.argv.includes("--weblab-studio");

// Weblab Studio's window takes its own light or dark look (styles.css keys
// it on this attribute). Set here, before the page paints, so it never shows
// the public flavor's dark window first.
if (studio) {
  const mark = () => {
    const root = document.documentElement;
    if (root) {
      root.dataset.flavor = "studio";
    }
    return Boolean(root);
  };
  if (!mark()) {
    new MutationObserver((_records, observer) => {
      if (mark()) {
        observer.disconnect();
      }
    }).observe(document, { childList: true });
  }
}

// Finder files enter here. Only local folder paths reach main, where Weblab
// checks that the folder is a website before opening it.
document.addEventListener(
  "dragover",
  (event) => {
    if (
      [...(event.dataTransfer?.items || [])].some(
        (item) => item.kind === "file" && item.type === ""
      )
    ) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    }
  },
  true
);
document.addEventListener(
  "drop",
  (event) => {
    const item = [...(event.dataTransfer?.items || [])].find(
      (candidate) =>
        candidate.kind === "file" &&
        (candidate.webkitGetAsEntry?.()?.isDirectory ||
          (!candidate.webkitGetAsEntry?.() && candidate.type === ""))
    );
    const file = item?.getAsFile();
    const path = file && webUtils.getPathForFile(file);
    if (path) {
      event.preventDefault();
      event.stopImmediatePropagation();
      ipcRenderer.invoke("sites:dropFolder", path);
    }
  },
  true
);

const on = (channel) => (callback) => {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld("weblab", {
  auth: {
    cancel: () => ipcRenderer.invoke("auth:cancel"),
    login: () => ipcRenderer.invoke("auth:login"),
    onEvent: on("auth:event"),
    openLink: (url) => ipcRenderer.invoke("auth:openLink", url),
    saveApiKey: (key) => ipcRenderer.invoke("auth:apiKey", key),
    state: () => ipcRenderer.invoke("auth:state"),
    submitCode: (code) => ipcRenderer.invoke("auth:code", code),
  },
  clone: {
    cancel: () => ipcRenderer.invoke("clone:cancel"),
    onProgress: on("clone:progress"),
    parse: (link) => ipcRenderer.invoke("clone:parse", link),
    start: (link, name) => ipcRenderer.invoke("clone:start", link, name),
  },
  content: {
    cancelInline: (editId) =>
      ipcRenderer.invoke("content:cancelInline", editId),
    commitInline: (editId) =>
      ipcRenderer.invoke("content:commitInline", editId),
    connect: (token) => ipcRenderer.invoke("content:connect", token),
    onInline: on("content:inline"),
    onSelect: on("content:selected"),
    prepare: () => ipcRenderer.invoke("content:prepare"),
    publish: (reviewId) => ipcRenderer.invoke("content:publish", reviewId),
    read: (binding) => ipcRenderer.invoke("content:read", binding),
    reconcile: () => ipcRenderer.invoke("content:reconcile"),
    redo: (revision) => ipcRenderer.invoke("content:redo", { revision }),
    replaceConnection: (token) =>
      ipcRenderer.invoke("content:replaceConnection", token),
    restore: () => ipcRenderer.invoke("content:restore"),
    review: () => ipcRenderer.invoke("content:review"),
    save: (input) => ipcRenderer.invoke("content:save", input),
    status: () => ipcRenderer.invoke("content:status"),
    undo: (revision) => ipcRenderer.invoke("content:undo", { revision }),
  },
  deploy: {
    abandonBuild: (id) => ipcRenderer.invoke("deploy:abandonBuild", id),
    cancel: () => ipcRenderer.invoke("deploy:cancel"),
    cancelLogin: () => ipcRenderer.invoke("deploy:cancelLogin"),
    changes: () => ipcRenderer.invoke("deploy:changes"),
    login: () => ipcRenderer.invoke("deploy:login"),
    onLogin: on("deploy:login"),
    onProgress: on("deploy:progress"),
    prepare: () => ipcRenderer.invoke("deploy:prepare"),
    publish: () => ipcRenderer.invoke("deploy:publish"),
    reconcile: () => ipcRenderer.invoke("deploy:reconcile"),
    restore: (id) => ipcRenderer.invoke("deploy:restore", id),
    review: (id) => ipcRenderer.invoke("deploy:review", id),
    rollback: () => ipcRenderer.invoke("deploy:rollback"),
    sendKeys: (names) => ipcRenderer.invoke("deploy:sendKeys", names),
    shots: (route) => ipcRenderer.invoke("deploy:shots", route),
    skipKeys: () => ipcRenderer.invoke("deploy:skipKeys"),
    start: (target) => ipcRenderer.invoke("deploy:start", target),
    status: () => ipcRenderer.invoke("deploy:status"),
  },
  domain: {
    add: (name) => ipcRenderer.invoke("domain:add", name),
    check: (name) => ipcRenderer.invoke("domain:check", name),
    remove: (name) => ipcRenderer.invoke("domain:remove", name),
    status: () => ipcRenderer.invoke("domain:status"),
  },
  editor: {
    command: (name) => ipcRenderer.invoke("editor:command", name),
    onMode: on("editor:mode"),
    setMode: (mode) => ipcRenderer.invoke("editor:setMode", mode),
    setVisible: (visible) => ipcRenderer.invoke("editor:visible", visible),
  },
  folders: {
    create: (name) => ipcRenderer.invoke("folders:create", name),
    list: () => ipcRenderer.invoke("folders:list"),
    menu: (id) => ipcRenderer.invoke("folders:menu", id),
    remove: (id) => ipcRenderer.invoke("folders:remove", id),
    rename: (id, name) => ipcRenderer.invoke("folders:rename", id, name),
  },
  forms: {
    pause: (paused) => ipcRenderer.invoke("forms:pause", paused),
    repair: () => ipcRenderer.invoke("forms:repair"),
    resend: () => ipcRenderer.invoke("forms:resend"),
    setRecipient: (email) => ipcRenderer.invoke("forms:setRecipient", email),
    status: () => ipcRenderer.invoke("forms:status"),
  },
  github: {
    account: () => ipcRenderer.invoke("github:account"),
    cancel: () => ipcRenderer.invoke("github:cancel"),
    copy: (text) => ipcRenderer.invoke("github:copy", text),
    onChanged: on("github:changed"),
    onEvent: on("github:event"),
    repos: () => ipcRenderer.invoke("github:repos"),
    signIn: () => ipcRenderer.invoke("github:signIn"),
    signOut: () => ipcRenderer.invoke("github:signOut"),
  },
  nav: {
    onDashboard: on("nav:dashboard"),
    onNew: on("nav:new"),
    onOpen: on("nav:open"),
    onSite: on("nav:site"),
    onSiteError: on("nav:siteError"),
    ready: () => ipcRenderer.invoke("nav:ready"),
  },
  publish: {
    ask: (text) => ipcRenderer.invoke("editor:ask", text),
    branches: () => ipcRenderer.invoke("publish:branches"),
    createBranch: (name) => ipcRenderer.invoke("publish:createBranch", name),
    createRepo: (name) => ipcRenderer.invoke("publish:createRepo", name),
    freeze: (frozen) => ipcRenderer.invoke("editor:freeze", frozen),
    note: (paths) => ipcRenderer.invoke("publish:note", paths),
    onJob: on("editor:job"),
    openLink: (url) => ipcRenderer.invoke("publish:openLink", url),
    pullRequest: (title) => ipcRenderer.invoke("publish:pullRequest", title),
    retry: () => ipcRenderer.invoke("publish:retry"),
    status: () => ipcRenderer.invoke("publish:status"),
    switchBranch: (name) => ipcRenderer.invoke("publish:switch", name),
    upload: (options) => ipcRenderer.invoke("publish:upload", options),
  },
  settings: {
    agentSave: (enabled) => ipcRenderer.invoke("studio:agent-save", enabled),
    get: (id) => ipcRenderer.invoke("settings:get", id),
    needed: (id) => ipcRenderer.invoke("settings:needed", id),
    save: (id, answers) => ipcRenderer.invoke("settings:save", id, answers),
    skip: (id) => ipcRenderer.invoke("settings:skip", id),
  },
  site: {
    close: () => ipcRenderer.invoke("site:close"),
    onEvent: on("site:event"),
    open: (id, options) => ipcRenderer.invoke("site:open", id, options),
  },
  sites: {
    confirmLocation: (id, token) =>
      ipcRenderer.invoke("sites:confirmLocation", id, token),
    copyPath: (id) => ipcRenderer.invoke("sites:copyPath", id),
    create: (name) => ipcRenderer.invoke("sites:create", name),
    details: (id) => ipcRenderer.invoke("sites:details", id),
    ...(studio && {
      finishWebflowImport: () =>
        ipcRenderer.invoke("sites:finishWebflowImport"),
      importWebflow: () => ipcRenderer.invoke("sites:importWebflow"),
    }),
    list: () => ipcRenderer.invoke("sites:list"),
    locate: (id) => ipcRenderer.invoke("sites:locate", id),
    menu: (id) => ipcRenderer.invoke("sites:menu", id),
    onChanged: on("sites:changed"),
    openNewWindow: (id) => ipcRenderer.invoke("sites:openNewWindow", id),
    pickFolder: () => ipcRenderer.invoke("sites:pickFolder"),
    reveal: (id) => ipcRenderer.invoke("sites:reveal", id),
  },
  studio,
  // Weblab Studio: the editor's bar presses the window bar's buttons.
  ...(studio && {
    hostBar: {
      onAction: on("host:action"),
      state: (state) => ipcRenderer.send("host:state", state),
    },
  }),
  updates: {
    download: () => ipcRenderer.invoke("updates:download"),
    onAvailable: on("updates:available"),
    status: () => ipcRenderer.invoke("updates:status"),
  },
});
