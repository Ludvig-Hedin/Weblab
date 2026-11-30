// Apply Studio's structural source edits on top of a save's style edits.
// They run after the style edits so a one-off that changed an element's
// class list is seen; within a file they run bottom-up, so an added block
// never moves the line of an edit still to come. Model: Claude Opus 5.5.
import { readMaybe, readSource } from "./files.mjs";
import { needsScript } from "./jsx.mjs";
import {
  addDefaultImport,
  addImport,
  appDir,
  blockSource,
  componentImport,
  createComponent,
  detachInstance,
  insertLines,
  listComponents,
  makeProperty,
  notFoundPage,
  notFoundSource,
  resolveInstance,
  SourceRefused,
  setAttribute,
  setEmbed,
  setInstanceProp,
  setText,
} from "./source.mjs";

const jsxFile = /\.(?:jsx|tsx|js)$/;

function opFile(op) {
  if (op.op === "page") {
    return "";
  }
  return op.instance?.callSite?.file ?? op.target?.source.file ?? "";
}

function opLine(op) {
  return op.instance?.callSite?.line ?? op.target?.source.line ?? 0;
}

// Attribute edits never add lines, so they go before a block on the same line.
const rank = { attr: 0, embed: 0, "make-property": 1, prop: 0, text: 0 };

export function orderOps(ops) {
  return ops
    .map((op, index) => ({ index, op }))
    .sort(
      (a, b) =>
        (a.op.op === "page" ? -1 : 0) - (b.op.op === "page" ? -1 : 0) ||
        opFile(a.op).localeCompare(opFile(b.op)) ||
        opLine(b.op) - opLine(a.op) ||
        (rank[a.op.op] ?? 2) - (rank[b.op.op] ?? 2) ||
        a.index - b.index
    )
    .map(({ op }) => op);
}

function hasTailwind(root) {
  try {
    const manifest = JSON.parse(readSource(root, "package.json", true));
    return Boolean(
      manifest.dependencies?.tailwindcss ||
        manifest.devDependencies?.tailwindcss
    );
  } catch {
    return false;
  }
}

/**
 * The element an op is about: its receipt's verified line, the classes an
 * earlier one-off in this save may have changed, and its text to tell
 * same-line siblings apart. `findElement` checks all of it in the source.
 */
function locate(previews, op, classesBy) {
  const { element, source } = op.target;
  if (!(source.line && jsxFile.test(source.file))) {
    throw new SourceRefused(
      "This element has no static source. Select it again."
    );
  }
  const preview =
    previews instanceof Map ? previews.get(source.studioPreview) : previews;
  if (
    preview &&
    (preview.element.tagName !== element.tagName ||
      preview.element.classes.join(" ") !== element.classes.join(" "))
  ) {
    throw new SourceRefused("Selection changed. Select the element again.");
  }
  const { line } = source;
  const key = `${source.file}:${line}:${element.tagName}:${element.classes.join(" ")}`;
  return {
    classes: classesBy.get(key) ?? element.classes,
    line,
    tagName: element.tagName,
    text: element.textPreview,
  };
}

function describe(op) {
  switch (op.op) {
    case "insert":
      return {
        component: `Added ${op.block.name}`,
        embed: "Added a code embed",
        form: "Added a form",
        html: "Added an element",
        image: "Added an image",
        video: "Added a video",
      }[op.block.kind];
    case "attr":
      return op.name === "alt" ? "Saved the alt text" : `Saved ${op.name}`;
    case "embed":
      return "Saved the embed code";
    case "text":
      return "Saved the text";
    case "create-component":
      return `Created the ${op.name} component`;
    case "make-property":
      return `Made ${op.name} a property`;
    case "prop":
      return `Set ${op.prop} on this ${op.instance.name}`;
    case "detach":
      return `Detached this ${op.instance.name}`;
    case "page":
      return "Created the 404 page";
    default:
      return "Saved";
  }
}

// One handler per op. Each reads the pending text of the file it edits and
// writes its result back; `at(op)` is the element the op is about.
const handlers = {
  attr: (op, { at, edit }) =>
    edit(op.target.source.file, (text) =>
      setAttribute(text, at(op), op.name, op.value)
    ),
  "create-component": (op, { at, created, edit, existing, root }) => {
    const { file } = op.target.source;
    const changes = createComponent(root, existing, file, at(op), op.name);
    for (const change of changes) {
      if (change.before === null) {
        created(change.file, change.after, op.name);
      } else {
        edit(change.file, () => change.after);
      }
    }
  },
  detach: (op, { edit, existing, root }) => {
    const { name } = op.instance;
    const callSite = resolveInstance(root, existing, op.instance);
    const definition =
      op.instance.definition ??
      listComponents(root).find((c) => c.name === name)?.file;
    if (!definition) {
      throw new SourceRefused(`Could not find where ${name} is defined.`);
    }
    edit(callSite.file, (text) =>
      detachInstance(text, callSite, name, existing(definition))
    );
  },
  embed: (op, { at, edit }) =>
    edit(op.target.source.file, (text) => setEmbed(text, at(op), op.code)),
  insert: (op, { at, edit, existing, root, tailwind }) => {
    const callSite =
      op.instance && resolveInstance(root, existing, op.instance);
    const file = callSite?.file ?? op.target.source.file;
    const target = callSite
      ? { classes: null, line: callSite.line, tagName: op.instance.name }
      : at(op);
    edit(file, (text) => {
      const next = insertLines(
        text,
        target,
        op.position,
        blockSource(op.block, tailwind)
      );
      if (op.block.kind === "component") {
        return addImport(
          next,
          op.block.name,
          componentImport(root, op.block, file)
        );
      }
      return needsScript(op.block)
        ? addDefaultImport(next, "Script", "next/script")
        : next;
    });
  },
  "make-property": (op, { at, edit }) =>
    edit(op.target.source.file, (text) => makeProperty(text, at(op), op.name)),
  page: (op, { created, root, tailwind }) => {
    if (op.page !== "not-found") {
      throw new SourceRefused("Studio does not know this page.");
    }
    if (notFoundPage(root)) {
      throw new SourceRefused("This site already has a 404 page.");
    }
    created(
      `${appDir(root)}/not-found.tsx`,
      notFoundSource(tailwind),
      "404 page"
    );
  },
  prop: (op, { edit, existing, root }) => {
    const { name } = op.instance;
    const callSite = resolveInstance(root, existing, op.instance);
    edit(callSite.file, (text) =>
      setInstanceProp(text, callSite, name, op.prop, op.value)
    );
  },
  text: (op, { at, edit }) =>
    edit(op.target.source.file, (text) =>
      setText(text, at(op), op.from, op.to)
    ),
};

/**
 * Apply every op to the save's pending files. `files` maps a path to its
 * { before, after } (before is null for a new file). Returns what was done.
 */
/**
 * The op with its element's real file and line from its selection receipt.
 * A Next server component reports a compiled location (`/(rsc)/./app/…`);
 * the receipt holds the project file Studio verified at selection.
 */
function withReceipt(op, previews) {
  if (!op.target?.source) {
    return op;
  }
  const { source } = op.target;
  const preview =
    previews instanceof Map ? previews.get(source.studioPreview) : previews;
  if (!(preview?.file && preview.line)) {
    return op;
  }
  return {
    ...op,
    target: {
      ...op.target,
      source: { ...source, file: preview.file, line: preview.line },
    },
  };
}

export function applySourceOps(root, previews, rawOps, files, classesBy) {
  const ops = rawOps.map((op) => withReceipt(op, previews));
  const read = (file) =>
    files.has(file) ? files.get(file).after : readMaybe(root, file);
  const existing = (file) => {
    const text = read(file);
    if (text === null) {
      throw new SourceRefused(`${file} no longer exists.`);
    }
    return text;
  };
  const context = {
    at: (op) => locate(previews, op, classesBy),
    created: (file, after, what) => {
      if (read(file) !== null) {
        throw new SourceRefused(`A ${what} already exists at ${file}.`);
      }
      files.set(file, { after, before: null });
    },
    edit: (file, change) => {
      const after = change(existing(file));
      const entry = files.get(file);
      if (entry) {
        entry.after = after;
      } else {
        files.set(file, { after, before: readMaybe(root, file) });
      }
    },
    existing,
    root,
    tailwind: hasTailwind(root),
  };
  const notes = [];
  for (const op of orderOps(ops)) {
    const handler = handlers[op.op];
    if (!handler) {
      throw new SourceRefused("Studio does not know this edit.");
    }
    handler(op, context);
    notes.push(describe(op));
  }
  return notes;
}
