import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { indexStylesheet } from "studio:stylesheet";
import { createPatch } from "diff";
import postcss from "postcss";
import { classChanges, inventory } from "./classes.mjs";
import {
  quiet,
  RevisionChanged,
  readMaybe,
  readSource,
  replaceBatch,
  sourceExists,
} from "./files.mjs";
import {
  displayEffect,
  elementTarget,
  literalImageSrc,
  planClass,
  planDisplay,
  rebasedLine,
  runtimeSelection,
  staticClasses,
  withFreshness,
} from "./planner.mjs";
import { scopedEdit } from "./scoped.mjs";
import { instanceProps } from "./source.mjs";
import { applySourceOps } from "./sourceops.mjs";
import { compiledUtilities } from "./utility.mjs";

// biome-ignore lint/performance/noBarrelFile: These exports are the packaged server API.
export {
  findRecoveryDirectory,
  projectRecoveryDirectory,
  recoveryDiffs,
  recoveryDirectory,
} from "./checkpoints.mjs";
export { listClasses } from "./classes.mjs";
export { touchSources } from "./files.mjs";
export { videoSource } from "./jsx.mjs";
export { planClass, planDisplay, planUtility } from "./planner.mjs";
export {
  listComponents,
  locateStudioElement,
  notFoundPage,
} from "./source.mjs";

/** One instance's call site and property values, for the panel. */
export function studioInstance(project, instance) {
  const root = realpathSync(project);
  return instanceProps(root, (file) => readSource(root, file), instance);
}

const jsxFile = /\.(?:js|jsx|tsx)$/;

// For a compiled or injected sheet, bind back to local CSS only when every
// rule and declaration matches a unique source. At-rules and transformed
// values deliberately fall through to the agent.
export function signature(css) {
  const root = postcss.parse(css);
  function nodes(parent) {
    return parent.nodes
      ?.filter((node) => node.type !== "comment")
      .map((node) => {
        if (node.type === "decl") {
          return [node.prop, node.value, !!node.important];
        }
        if (node.type === "rule") {
          return [node.selector, nodes(node)];
        }
        return [`@${node.name}`, node.params, nodes(node)];
      });
  }
  return JSON.stringify(nodes(root));
}

function bindSheet(root, sheet, index) {
  const sig = signature(sheet.css);
  if (!sig) {
    return;
  }
  // A matching selector in an unrelated local file is not provenance.
  // Next serves files in public/ at their root-relative URLs.
  if (!(sheet.path?.startsWith("/") && sheet.path.endsWith(".css"))) {
    return;
  }
  const file = `public${decodeURIComponent(sheet.path)}`;
  const source = readSource(root, file);
  if (signature(source) === sig) {
    return { file, index, source };
  }
}

export function capture(project, file, line, msg) {
  const root = realpathSync(project);
  if (!(line && jsxFile.test(file))) {
    throw new Error("No static JSX source location.");
  }
  const source = readSource(root, file);
  const bindings = (msg.sheets ?? []).flatMap((sheet, index) => {
    try {
      const binding = bindSheet(root, sheet, index);
      return binding ? [binding] : [];
    } catch {
      return [];
    }
  });
  let projectInventory;
  try {
    projectInventory = inventory(
      root,
      file,
      bindings.map((sheet) => sheet.file),
      true
    );
  } catch {
    /* Unknown sheet uses agent saving. */
  }
  return {
    bindings,
    element: msg.element,
    elementContext: msg.elementContext,
    file,
    inventory: projectInventory,
    line,
    sheet: msg.sheets?.length === 1 ? bindings[0] : undefined,
    sheets: msg.sheets,
    source,
    utility: msg.utility,
  };
}

function declaration(source, selector, property) {
  return indexStylesheet(source)
    .filter((r) => r.selector === selector && !r.state && r.width === undefined)
    .flatMap((r) =>
      r.declarations
        .filter((d) => d.property === property)
        .map((d) => [d.value, d.important])
    );
}

export function changedTarget() {
  const error = new Error(
    "The original style target changed. Review the current file before saving again."
  );
  error.conflict = true;
  return error;
}

// Bind an explicitly chosen variable or an exact project colour. Detach always wins.
const colourProperty = /^(?:color|[a-z-]+-color|fill|stroke)$/;
const cssVariable = /^--[a-zA-Z0-9_-]+$/;
export function boundChange(change) {
  const { token, hardcode, ...rest } = change;
  const matchedColour =
    token?.exact &&
    token.kind === "css-var" &&
    colourProperty.test(change.property);
  if (hardcode || !(token?.via === "reference" || matchedColour)) {
    return rest;
  }
  if (token.kind !== "css-var" || !cssVariable.test(token.name)) {
    throw new Error(
      "Studio binds CSS variables. This one is a utility class; apply it in Code."
    );
  }
  return { ...rest, to: `var(${token.name})` };
}

const studioStates = new Set(["hover", "focus-visible", "active", "current"]);
const leadingColon = /^:/;

// Studio's class engine knows the project's stylesheets. With it, a base
// edit goes where the Style panel says: the element's class rule, or a
// Tailwind one-off when the element has no class. The legacy display swap
// keeps its exact utility replacement.
function studioRoute(preview, target, change) {
  return Boolean(
    target.breakpoint ||
      target.studioMode ||
      target.state ||
      (target.scope && !preview.sheet) ||
      (preview.inventory &&
        !target.scope &&
        !(change.property === "display" && preview.utility))
  );
}

// The checks every target passes before planning, and the context it plans
// against: the current source, the rebased line, the state, the evidence.
function targetContext(root, preview, target, direction) {
  const { element, source, file } = preview;
  if (JSON.stringify(element) !== JSON.stringify(target.element)) {
    throw new Error("Selection changed.");
  }
  target.changes = target.changes.map(boundChange);
  const current = readSource(root, file);
  const line = rebasedLine(source, current, preview.line, element);
  const state =
    target.state === "default"
      ? undefined
      : target.state?.replace(leadingColon, "");
  if (state && !studioStates.has(state)) {
    throw new Error("This interaction state requires an agent.");
  }
  if (target.breakpoint && target.breakpoint.direction !== direction) {
    throw changedTarget();
  }
  // A queued agent can change the component's surroundings after the
  // browser sent its edit-time key. Keep the patch, discard those matches.
  const currentState =
    target.studioSnapshot?.state === "current:webflow"
      ? "current:webflow"
      : "current:aria-page";
  const selection = runtimeSelection(
    preview,
    current === source ? target.studioSnapshot : undefined,
    state === "current" ? currentState : (state ?? "base"),
    target.studioElementContext
  );
  return { current, line, selection, state };
}

function legacyTarget(root, preview, target, context, files) {
  const { current, line, selection } = context;
  const [first] = target.changes;
  if (target.changes.length !== 1 || files.size) {
    throw new Error("This selection needs an agent.");
  }
  const edit = target.scope
    ? legacyClassEdit(root, preview, target, first, current, line, selection)
    : displayEdit(root, preview, first, current, line, selection);
  files.set(edit.file, { after: edit.after, before: edit.before });
  return [edit];
}

function prepareTarget(root, preview, target, direction, files, classesBy) {
  const context = targetContext(root, preview, target, direction);
  if (!studioRoute(preview, target, target.changes[0])) {
    return legacyTarget(root, preview, target, context, files);
  }
  const { current, line, selection, state } = context;
  const { element, file } = preview;
  const steps = [];
  // Earlier one-offs in this save changed this element's class list.
  const elementKey = `${file}:${line}:${element.tagName}:${element.classes.join(" ")}`;
  let classes = classesBy.get(elementKey) ?? element.classes;
  for (const change of target.changes) {
    // Each change validates against the classes the earlier ones left.
    const pending = new Map(
      [...files].map(([name, entry]) => [name, entry.after])
    );
    const step = scopedEdit(
      root,
      { ...preview, element: { ...element, classes } },
      target,
      change,
      state,
      current,
      line,
      selection,
      pending
    );
    const known = files.get(step.file)?.before ?? step.before;
    if (known !== step.before) {
      throw changedTarget();
    }
    classes = step.classes ?? classes;
    classesBy.set(elementKey, classes);
    files.set(step.file, { after: step.after, before: step.before });
    steps.push(step);
  }
  const last = steps.findLast((step) => step.classes);
  if (last && element.tagName === "img") {
    last.imageSrc = literalImageSrc(current, { ...element, line });
  }
  return steps;
}

// Every target of one save shares the selection receipt, so all of them
// address the same element: Default and Hover edits, for example.
// A save can cover several selected elements; each target carries the
// receipt id of its own selection. A single receipt serves every target.
function previewFor(previews, target) {
  return previews instanceof Map
    ? previews.get(target.source?.studioPreview)
    : previews;
}

function prepare(root, previews, targets, direction, ops = []) {
  if (
    !(
      (targets.length || ops.length) &&
      targets.every((t) => t.changes.length && previewFor(previews, t))
    )
  ) {
    throw new Error(
      "Studio could not verify the source for this selection. Select the element again, or open its component in Code."
    );
  }
  const files = new Map();
  const classesBy = new Map();
  const effects = [];
  const classUpdates = new Map();
  for (const target of targets) {
    const preview = previewFor(previews, target);
    for (const step of prepareTarget(
      root,
      preview,
      target,
      direction,
      files,
      classesBy
    )) {
      effects.push(step.effect);
      const id = target.source?.studioPreview;
      if (id && step.classes) {
        classUpdates.set(id, {
          ...(step.imageSrc && { imageSrc: step.imageSrc }),
          after: step.classes,
          before: target.element.classes,
          id,
        });
      }
    }
  }
  const notes = ops.length
    ? applySourceOps(root, previews, ops, files, classesBy)
    : [];
  const effect = effects.find((outcome) => outcome.effect === "loses") ??
    effects.find((outcome) => outcome.effect === "unknown") ??
    effects.at(-1) ?? { effect: "applies" };
  return {
    changes: [...files]
      .filter(([, entry]) => entry.before !== entry.after)
      .map(([file, { after, before }]) => ({ after, before, file })),
    classUpdates: [...classUpdates.values()],
    effect,
    notes,
  };
}

function legacyClassEdit(
  root,
  { element, sheet },
  target,
  change,
  current,
  line,
  selection
) {
  if (!(sheet && element.classes.includes(target.scope.slice(1)))) {
    throw new Error("The active class rule is uncertain.");
  }
  staticClasses(current, { ...element, line });
  const before = readSource(root, sheet.file);
  const sel = {
    ...elementTarget(element),
    selector: target.scope,
    stylesheets: [{ edited: true, path: sheet.file }],
  };
  if (
    JSON.stringify(declaration(before, target.scope, change.property)) !==
    JSON.stringify(declaration(sheet.source, target.scope, change.property))
  ) {
    throw changedTarget();
  }
  const plan = planClass(before, sel, change.property, change.to);
  // CSSOM serialization normalizes authored whitespace. Patch the original
  // bytes, but evaluate the browser matches at their own CSSOM offsets.
  // bindSheet established the rule/declaration identity at capture.
  const [browserSheet] = selection.sources;
  const fresh =
    selection.evidence && signature(before) === signature(browserSheet.source);
  const effect = fresh
    ? planClass(
        browserSheet.source,
        {
          ...selection.evidence,
          selector: target.scope,
          stylesheets: [{ edited: true, path: browserSheet.path }],
        },
        change.property,
        change.to
      )
    : withFreshness(plan, false);
  return { after: plan.after, before, effect, file: sheet.file };
}

export function requireTailwind(root) {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (
    !(
      manifest.dependencies?.tailwindcss ||
      manifest.devDependencies?.tailwindcss
    )
  ) {
    throw new Error("The project does not declare Tailwind CSS.");
  }
}

function displayEdit(root, preview, change, current, line, selection) {
  const { element, file } = preview;
  requireTailwind(root);
  if (
    !(preview.utility && element.classes.includes(preview.utility)) ||
    preview.utility !== (change.from === "none" ? "hidden" : change.from)
  ) {
    throw new Error("The winning display utility is uncertain.");
  }
  if (
    preview.sheet &&
    readSource(root, preview.sheet.file) !== preview.sheet.source
  ) {
    selection.evidence = undefined;
  }
  const input = { ...element, ...change, line };
  return {
    after: planDisplay(current, input).after,
    before: current,
    effect: displayEffect(selection, element, preview.utility, change.to),
    file,
  };
}

function cascadeNotice(outcome) {
  if (outcome.effect !== "loses") {
    return;
  }
  const rule = outcome.competingRule;
  const detail = [
    rule &&
      `${rule.selector} { ${rule.property}: ${rule.value} } in ${rule.path}`,
    outcome.reason,
  ]
    .filter(Boolean)
    .join(". ");
  return `May be overridden here. ${detail}`;
}

// What only an agent can do: free text and the edits Studio does not write.
const agentArrays = [
  "attrChanges",
  "comments",
  "componentActions",
  "images",
  "moveChanges",
  "propChanges",
  "structuralChanges",
  "textChanges",
];
function assertDirectBatch(request) {
  if (request.prompt.trim() || agentArrays.some((k) => request[k]?.length)) {
    throw new Error("This batch includes instructions or multiple edits.");
  }
}

function requireDirectMode(profile) {
  if (existsSync(join(profile, "save-through-agent"))) {
    throw new Error("Save through agent is on.");
  }
}

function singleTextUpdate(targets, ops) {
  const [op] = ops;
  if (targets.length || ops.length !== 1 || op.op !== "text") {
    return;
  }
  const { file, line, column } = op.target.source;
  return {
    after: op.to,
    before: op.from,
    classes: op.target.element.classes,
    source: { file, line, ...(column !== undefined && { column }) },
    tagName: op.target.element.tagName,
  };
}

export async function save(
  project,
  profile,
  preview,
  request,
  verifyRoot,
  signal,
  jobId,
  historyDir,
  direction = "min"
) {
  requireDirectMode(profile);
  assertDirectBatch(request);
  const ops = request.studioSource ?? [];
  if (request.studioClass && !request.visualChanges?.length && !ops.length) {
    return saveClass(
      project,
      profile,
      preview,
      request.studioClass,
      verifyRoot,
      signal,
      jobId,
      historyDir
    );
  }
  if (request.studioClass || !(request.visualChanges?.length || ops.length)) {
    throw new Error("This batch includes instructions or multiple edits.");
  }
  const root = realpathSync(project);
  const targets = request.visualChanges ?? [];
  const first = prepare(root, preview, targets, direction, ops);
  const primaryFile = targets.length
    ? previewFor(preview, targets[0]).file
    : first.changes[0]?.file;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: A retry must observe a new quiet window.
    await quietAll(root, first.changes, primaryFile, signal);
    verifyRoot();
    const { changes, effect, notes, classUpdates } = prepare(
      root,
      preview,
      targets,
      direction,
      ops
    );
    requireDirectMode(profile);
    let ref;
    try {
      signal?.throwIfAborted();
      ref = changes.length
        ? replaceBatch(root, profile, changes, verifyRoot, jobId, historyDir)
        : undefined;
    } catch (err) {
      if (err instanceof RevisionChanged && attempt === 0) {
        continue;
      }
      throw err;
    }
    return {
      ...savedResult(ref, changes, effect, primaryFile, notes),
      studioTextUpdate: singleTextUpdate(targets, ops),
      studioClassUpdates: ops.length ? undefined : classUpdates,
    };
  }
}

// Wait for each file the save writes to go quiet; with nothing to write,
// the element's own file still has to settle before a no-op result.
// A file Studio is about to create has nothing to wait for yet.
function quietAll(root, changes, fallback, signal) {
  const files = (
    changes.length ? changes.map(({ file }) => file) : [fallback]
  ).filter((file) => file && sourceExists(root, file));
  return Promise.all(files.map((file) => quiet(root, file, signal)));
}

function savedResult(ref, changes, effect, fallback, notes = []) {
  const styleWarning = cascadeNotice(effect);
  const where = changes.map(({ file }) => file).join(" and ") || fallback;
  const done = notes.length ? `${[...new Set(notes)].join(". ")}.` : "";
  const saved = changes.length
    ? `Saved ${where} directly.`
    : "Nothing changed; the file already says this.";
  return {
    ...resultFor(ref, changes),
    studioEffect: effect.effect,
    styleWarning,
    summary: [changes.length ? done : "", saved, styleWarning]
      .filter(Boolean)
      .join(" "),
  };
}

function resultFor(ref, changes) {
  return {
    checkpointId: ref,
    diffs: changes.map((change) => {
      const patch = createPatch(
        change.file,
        change.before ?? "",
        change.after ?? ""
      );
      const lines = patch.split("\n").slice(4);
      return {
        ...change,
        additions: lines.filter((line) => line.startsWith("+")).length,
        deletions: lines.filter((line) => line.startsWith("-")).length,
        isDeleted: change.after === null,
        isNew: change.before === null,
        patch,
      };
    }),
    followUps: [],
    ok: true,
    sessionId: null,
    timeline: [],
  };
}

export async function saveClass(
  project,
  profile,
  preview,
  operation,
  verifyRoot,
  signal,
  jobId,
  historyDir
) {
  const root = realpathSync(project);
  if (operation.action !== "rename" && !preview) {
    throw new Error("Select the element again before changing its classes.");
  }
  const linked = preview?.bindings.map(({ file }) => file) ?? [];
  const initial = inventory(root, preview?.file, linked);
  let element;
  let rules;
  if (preview) {
    const line = rebasedLine(
      preview.source,
      initial.files[preview.file],
      preview.line,
      preview.element
    );
    element = { ...preview.element, line };
    rules = compiledUtilities(preview.sheets, element.classes);
    if (operation.action === "create" || operation.action === "detach") {
      if (
        !(
          preview.inventory && sameFiles(initial.files, preview.inventory.files)
        )
      ) {
        throw changedTarget();
      }
      requireTailwind(root);
    }
  }
  const { next, unsafe } = classChanges(
    initial,
    operation,
    preview,
    element,
    rules
  );
  const changes = Object.keys(next)
    .filter((file) => next[file] !== initial.files[file])
    .map((file) => ({
      after: next[file],
      before: initial.files[file],
      file,
    }));
  if (!changes.length) {
    return {
      ...resultFor(undefined, []),
      studioUnsafe: unsafe,
      summary: "The classes already match.",
    };
  }
  await Promise.all(changes.map(({ file }) => quiet(root, file, signal)));
  const verifyPlan = () => {
    signal.throwIfAborted();
    if (existsSync(join(profile, "save-through-agent"))) {
      throw new Error("Save through agent is on.");
    }
    if (
      !sameFiles(initial.files, inventory(root, preview?.file, linked).files)
    ) {
      throw changedTarget();
    }
  };
  const ref = replaceBatch(
    root,
    profile,
    changes,
    verifyRoot,
    jobId,
    historyDir,
    verifyPlan
  );
  return {
    ...resultFor(ref, changes),
    studioUnsafe: unsafe,
    summary: "Saved the class changes directly.",
  };
}

function sameFiles(left, right) {
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => left[key] === right[key])
  );
}

export async function undo(
  project,
  profile,
  diffs,
  verifyRoot,
  signal,
  historyDir
) {
  const root = realpathSync(project);
  const batch = Array.isArray(diffs) ? diffs : [diffs];
  await Promise.all(
    batch
      .filter(({ file }) => sourceExists(root, file))
      .map(({ file }) => quiet(root, file, signal))
  );
  if (batch.some((diff) => readMaybe(root, diff.file) !== diff.after)) {
    throw new Error(
      "The file changed after Save. Its current contents have been kept."
    );
  }
  signal?.throwIfAborted();
  replaceBatch(
    root,
    profile,
    batch.map(({ file, before, after }) => ({
      after: before,
      before: after,
      file,
    })),
    verifyRoot,
    undefined,
    historyDir
  );
}
