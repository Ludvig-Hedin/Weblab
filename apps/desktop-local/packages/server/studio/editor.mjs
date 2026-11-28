import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { indexStylesheet } from "studio:stylesheet";
import { createPatch } from "diff";
import postcss from "postcss";
import { classChanges, inventory } from "./classes.mjs";
import { quiet, RevisionChanged, readSource, replaceBatch } from "./files.mjs";
import {
  displayEffect,
  elementTarget,
  planClass,
  planDisplay,
  rebasedLine,
  runtimeSelection,
  staticClasses,
  withFreshness,
} from "./planner.mjs";
import { scopedEdit } from "./scoped.mjs";
import { compiledUtilities } from "./utility.mjs";

// biome-ignore lint/performance/noBarrelFile: These exports are the packaged server API.
export {
  findRecoveryDirectory,
  projectRecoveryDirectory,
  recoveryDiffs,
  recoveryDirectory,
} from "./checkpoints.mjs";
export { listClasses } from "./classes.mjs";
export { planClass, planDisplay, planUtility } from "./planner.mjs";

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
      bindings.map((sheet) => sheet.file)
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

const studioStates = new Set(["hover", "focus-visible", "active", "current"]);
const leadingColon = /^:/;
function prepare(root, preview, target, direction) {
  if (!preview || target.changes.length !== 1) {
    throw new Error("This selection needs an agent.");
  }
  const { element, source, file } = preview;
  if (JSON.stringify(element) !== JSON.stringify(target.element)) {
    throw new Error("Selection changed.");
  }
  const [change] = target.changes;
  if (change.token || change.hardcode) {
    throw new Error("Token bindings require an agent.");
  }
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
  if (
    target.breakpoint ||
    target.studioMode ||
    target.state ||
    (target.scope && !preview.sheet)
  ) {
    return scopedEdit(
      root,
      preview,
      target,
      change,
      state,
      current,
      line,
      selection
    );
  }
  return target.scope
    ? legacyClassEdit(root, preview, target, change, current, line, selection)
    : displayEdit(root, preview, change, current, line, selection);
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
  if (outcome.effect === "applies") {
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
  if (existsSync(join(profile, "save-through-agent"))) {
    throw new Error("Save through agent is on.");
  }
  const arrays = [
    "attrChanges",
    "comments",
    "componentActions",
    "images",
    "moveChanges",
    "propChanges",
    "structuralChanges",
    "textChanges",
  ];
  if (request.prompt.trim() || arrays.some((k) => request[k]?.length)) {
    throw new Error("This batch includes instructions or multiple edits.");
  }
  if (request.studioClass && !request.visualChanges?.length) {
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
  if (request.studioClass || request.visualChanges?.length !== 1) {
    throw new Error("This batch includes instructions or multiple edits.");
  }
  const root = realpathSync(project);
  const [target] = request.visualChanges;
  const first = prepare(root, preview, target, direction);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: A retry must observe a new quiet window.
    await quiet(root, first.file, signal);
    verifyRoot();
    const { file, before, after, effect } = prepare(
      root,
      preview,
      target,
      direction
    );
    if (existsSync(join(profile, "save-through-agent"))) {
      throw new Error("Save through agent is on.");
    }
    const changes = before === after ? [] : [{ after, before, file }];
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
    const styleWarning = cascadeNotice(effect);
    return {
      ...resultFor(ref, changes),
      studioEffect: effect.effect,
      styleWarning,
      summary: [`Saved ${file} directly.`, styleWarning]
        .filter(Boolean)
        .join(" "),
    };
  }
}

function resultFor(ref, changes) {
  return {
    checkpointId: ref,
    diffs: changes.map((change) => {
      const patch = createPatch(change.file, change.before, change.after);
      const lines = patch.split("\n").slice(4);
      return {
        ...change,
        additions: lines.filter((line) => line.startsWith("+")).length,
        deletions: lines.filter((line) => line.startsWith("-")).length,
        isDeleted: false,
        isNew: false,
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
  await Promise.all(batch.map(({ file }) => quiet(root, file, signal)));
  if (batch.some((diff) => readSource(root, diff.file) !== diff.after)) {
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
