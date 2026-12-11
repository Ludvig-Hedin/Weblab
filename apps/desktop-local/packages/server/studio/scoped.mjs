import { indexStylesheet } from "studio:stylesheet";
import postcss from "postcss";
import { classTarget } from "./classes.mjs";
import { changedTarget, requireTailwind } from "./editor.mjs";
import { readSource } from "./files.mjs";
import {
  elementTarget,
  planClass,
  planUtility,
  staticClasses,
  withFreshness,
} from "./planner.mjs";
import { compiledUtilities } from "./utility.mjs";

const nextCss = /^\/_next\/static\/(?:chunks|css)\/.+\.css$/;

// A compiled URL cannot prove ownership by itself. Bind the edited selector
// only when its authored rules have exactly one matching CSSOM projection.
function compiledBinding(sources, before, selector) {
  const projection = (css) =>
    indexStylesheet(css)
      .filter((row) => row.selector === selector)
      .map(
        ({
          state,
          currentConvention,
          width,
          direction,
          layer,
          declarations,
        }) => [
          state,
          currentConvention,
          width,
          direction,
          layer,
          declarations.map(({ property, value, important }) => [
            property,
            value,
            important,
          ]),
        ]
      );
  const authored = projection(before);
  if (!authored.length) {
    return;
  }
  const signature = JSON.stringify(authored);
  const matches = sources.flatMap((sheet, index) =>
    nextCss.test(sheet.path) &&
    JSON.stringify(projection(sheet.source)) === signature
      ? [{ index }]
      : []
  );
  return matches.length === 1 ? matches[0] : undefined;
}

function hasWebflowCurrent(inventory) {
  return (
    inventory &&
    [...inventory.graph.paths].some((path) =>
      indexStylesheet(inventory.files[path]).some(
        (row) => row.currentConvention === "webflow"
      )
    )
  );
}

const missingAttribute = /^ className="(.*)"$/;
const classWord = /\S+/g;

function patchedClasses(text) {
  const inner = missingAttribute.exec(text)?.[1] ?? text;
  return [...inner.matchAll(classWord)].map(([word]) => word);
}

// A Tailwind one-off on the element itself, for "Only this one" and for an
// element no class rule covers.
const utilityMetadata = new WeakMap();
function utilityContext(inventory) {
  if (!inventory) {
    return { authored: new Set(), screens: {} };
  }
  const existing = utilityMetadata.get(inventory);
  if (existing) {
    return existing;
  }
  const authored = new Set(
    [...inventory.graph.paths].flatMap((path) =>
      indexStylesheet(inventory.files[path]).flatMap((row) => row.classes)
    )
  );
  const metadata = { authored, screens: screensFor(inventory) };
  utilityMetadata.set(inventory, metadata);
  return metadata;
}

function oneOffEdit(root, preview, target, change, context) {
  const { element, file, inventory } = preview;
  if (
    target.studioMode === "class" ||
    (target.scope && target.studioMode !== "only-this-one")
  ) {
    throw new Error("The active class rule could not be verified.");
  }
  requireTailwind(root);
  const { authored, screens } = utilityContext(inventory);
  const rules = compiledUtilities(preview.sheets, element.classes, screens);
  const edit = planUtility(
    context.current,
    {
      ...element,
      ...change,
      breakpoint: target.breakpoint,
      line: context.line,
      state: context.state,
      webflowCurrent: context.webflowCurrent,
    },
    rules,
    screens,
    authored
  );
  return {
    after: edit.after,
    before: context.original,
    // The element's classes after this one-off, so the next change in the
    // same save can find it again among same-tag siblings on its line.
    classes:
      edit.classes ??
      (edit.patch ? patchedClasses(edit.patch.text) : element.classes),
    effect: withFreshness({}, false),
    file,
  };
}

// `pending` carries earlier edits of the same save, keyed by file, so several
// changes chain onto one write. Freshness is still checked against disk.
export function scopedEdit(
  root,
  preview,
  target,
  change,
  state,
  current,
  line,
  selection,
  pending = new Map()
) {
  const { element, file, inventory, bindings } = preview;
  const webflowCurrent = state === "current" && hasWebflowCurrent(inventory);
  const choice =
    target.studioMode !== "only-this-one" && inventory
      ? classTarget(inventory, element.classes, target.scope)
      : undefined;
  if (!choice) {
    return oneOffEdit(root, preview, target, change, {
      current: pending.get(file) ?? current,
      line,
      original: current,
      state,
      webflowCurrent,
    });
  }
  // An earlier one-off in this save already changed the element's classes:
  // check them against that planned source, not the file on disk.
  staticClasses(pending.get(file) ?? current, { ...element, line });
  const before = readSource(root, choice.file);
  if (before !== inventory.files[choice.file]) {
    throw changedTarget();
  }
  const draft = pending.get(choice.file) ?? before;
  const key = {
    currentConvention:
      webflowCurrent &&
      selection.evidence?.snapshotKey.state === "current:webflow"
        ? "webflow"
        : undefined,
    direction: target.breakpoint?.direction,
    selector: choice.selector,
    state,
    width: target.breakpoint?.width || undefined,
  };
  const plan = planClass(
    draft,
    {
      ...elementTarget(element),
      ...key,
      stylesheets: [{ edited: true, path: choice.file }],
    },
    change.property,
    change.to,
    true
  );
  const binding =
    bindings.find((item) => item.file === choice.file) ??
    compiledBinding(selection.sources, before, choice.selector);
  const { evidence } = selection;
  const viewport = evidence?.snapshotKey.viewportWidth;
  const fresh =
    binding &&
    evidence &&
    bindings.every((item) => readSource(root, item.file) === item.source);
  const effect = fresh
    ? planClass(
        selection.sources[binding.index].source,
        {
          ...key,
          ...evidence,
          stylesheets: selection.sources.map((item, index) =>
            index === binding.index ? { edited: true, path: item.path } : item
          ),
          viewportWidth: viewport,
        },
        change.property,
        change.to,
        true
      )
    : withFreshness(plan, false);
  if (webflowCurrent) {
    const other = key.currentConvention === "webflow" ? "aria-page" : "webflow";
    const both = planClass(
      plan.after,
      {
        ...key,
        currentConvention: other,
        stylesheets: [{ edited: true, path: choice.file }],
      },
      change.property,
      change.to,
      true
    );
    return { after: both.after, before, effect, file: choice.file };
  }
  return { after: plan.after, before, effect, file: choice.file };
}

const screenWidth = /^(\d+(?:\.\d+)?)(px|rem)$/;
const breakpointVariable = /^--breakpoint-/;
function screensFor(inventory) {
  if (!inventory) {
    return {};
  }
  const screens = new Map();
  for (const file of inventory.graph.paths) {
    postcss.parse(inventory.files[file]).walkAtRules("theme", (rule) => {
      rule.walkDecls(breakpointVariable, (decl) => {
        const name = decl.prop.slice("--breakpoint-".length);
        const width = screenWidth.exec(decl.value);
        screens.set(
          name,
          width ? Number(width[1]) * (width[2] === "rem" ? 16 : 1) : undefined
        );
      });
    });
  }
  // Unknown Tailwind config and unresolved breakpoints use exact media variants.
  const custom = Object.keys(inventory.files).some((file) =>
    file.startsWith("tailwind.config.")
  );
  const defaults =
    custom || screens.has("*")
      ? {}
      : { "2xl": 1536, lg: 1024, md: 768, sm: 640, xl: 1280 };
  return { ...defaults, ...Object.fromEntries(screens) };
}
