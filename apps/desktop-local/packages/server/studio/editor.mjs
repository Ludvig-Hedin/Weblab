import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { indexStylesheet } from "studio:stylesheet";
import { createPatch } from "diff";
import postcss from "postcss";
import { quiet, RevisionChanged, readSource, replace } from "./files.mjs";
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

// biome-ignore lint/performance/noBarrelFile: These exports are the packaged server API.
export {
  findRecoveryDirectory,
  projectRecoveryDirectory,
  recoveryDirectory,
} from "./checkpoints.mjs";
export { planClass, planDisplay } from "./planner.mjs";

const jsxFile = /\.(?:jsx|tsx)$/;

// For a compiled or injected sheet, bind back to local CSS only when every
// rule and declaration matches a unique source. At-rules and transformed
// values deliberately fall through to the agent.
function signature(css) {
  const root = postcss.parse(css);
  const rules = [];
  for (const rule of root.nodes) {
    if (rule.type === "comment") {
      continue;
    }
    if (rule.type !== "rule") {
      return null;
    }
    const decls = [];
    for (const d of rule.nodes) {
      if (d.type === "comment") {
        continue;
      }
      if (d.type !== "decl") {
        return null;
      }
      decls.push([d.prop, d.value, !!d.important]);
    }
    rules.push([rule.selector, decls]);
  }
  return JSON.stringify(rules);
}

function bindSheet(root, sheets) {
  if (sheets?.length !== 1) {
    return;
  }
  const [sheet] = sheets;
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
    return { file, source };
  }
}

export function capture(project, file, line, msg) {
  const root = realpathSync(project);
  if (!(line && jsxFile.test(file))) {
    throw new Error("No static JSX source location.");
  }
  const source = readSource(root, file);
  let sheet;
  try {
    sheet = bindSheet(root, msg.sheets);
  } catch {
    /* Unknown sheet uses agent saving. */
  }
  return {
    element: msg.element,
    elementContext: msg.elementContext,
    file,
    line,
    sheet,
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

function changedTarget() {
  const error = new Error(
    "The original style target changed. Review the current file before saving again."
  );
  error.conflict = true;
  return error;
}

function prepare(root, preview, target) {
  if (!preview || target.changes.length !== 1 || target.state) {
    throw new Error("This selection needs an agent.");
  }
  const { element, source, file, sheet } = preview;
  if (JSON.stringify(element) !== JSON.stringify(target.element)) {
    throw new Error("Selection changed.");
  }
  const [change] = target.changes;
  if (change.token || change.hardcode) {
    throw new Error("Token bindings require an agent.");
  }
  const current = readSource(root, file);
  const line = rebasedLine(source, current, preview.line, element);
  // A queued agent can change the component's surroundings after the
  // browser sent its edit-time key. Keep the patch, discard those matches.
  const selection = runtimeSelection(
    preview,
    current === source ? target.studioSnapshot : undefined
  );
  if (target.scope) {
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
      selection.evidence &&
      signature(before) === signature(browserSheet.source);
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
  return displayEdit(root, preview, change, current, line, selection);
}

function displayEdit(root, preview, change, current, line, selection) {
  const { element, file } = preview;
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (
    !(
      manifest.dependencies?.tailwindcss ||
      manifest.devDependencies?.tailwindcss
    )
  ) {
    throw new Error("The project does not declare Tailwind CSS.");
  }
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
  historyDir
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
  if (
    request.prompt.trim() ||
    arrays.some((k) => request[k]?.length) ||
    request.visualChanges?.length !== 1
  ) {
    throw new Error("This batch includes instructions or multiple edits.");
  }
  const root = realpathSync(project);
  const [target] = request.visualChanges;
  const first = prepare(root, preview, target);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: A retry must observe a new quiet window.
    await quiet(root, first.file, signal);
    verifyRoot();
    const { file, before, after, effect } = prepare(root, preview, target);
    if (existsSync(join(profile, "save-through-agent"))) {
      throw new Error("Save through agent is on.");
    }
    const patch = createPatch(file, before, after);
    let ref;
    try {
      ref = replace(
        root,
        profile,
        file,
        before,
        after,
        verifyRoot,
        jobId,
        historyDir
      );
    } catch (err) {
      if (err instanceof RevisionChanged && attempt === 0) {
        continue;
      }
      throw err;
    }
    const lines = patch.split("\n").slice(4);
    const styleWarning = cascadeNotice(effect);
    return {
      checkpointId: ref,
      diffs: [
        {
          additions: lines.filter((l) => l.startsWith("+")).length,
          after,
          before,
          deletions: lines.filter((l) => l.startsWith("-")).length,
          file,
          isDeleted: false,
          isNew: false,
          patch,
        },
      ],
      followUps: [],
      ok: true,
      sessionId: null,
      styleWarning,
      summary: [`Saved ${file} directly.`, styleWarning]
        .filter(Boolean)
        .join(" "),
      timeline: [],
    };
  }
}

export async function undo(
  project,
  profile,
  diff,
  verifyRoot,
  signal,
  historyDir
) {
  const root = realpathSync(project);
  await quiet(root, diff.file, signal);
  if (readSource(root, diff.file) !== diff.after) {
    throw new Error(
      "The file changed after Save. Its current contents have been kept."
    );
  }
  replace(
    root,
    profile,
    diff.file,
    diff.after,
    diff.before,
    verifyRoot,
    undefined,
    historyDir
  );
}
