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

export function scopedEdit(
  root,
  preview,
  target,
  change,
  state,
  current,
  line,
  selection
) {
  const { element, file, inventory, bindings } = preview;
  const choice =
    target.studioMode !== "only-this-one" && inventory
      ? classTarget(inventory, element.classes, target.scope)
      : undefined;
  if (!choice) {
    if (
      target.studioMode === "class" ||
      (target.scope && target.studioMode !== "only-this-one")
    ) {
      throw new Error("The active class rule could not be verified.");
    }
    requireTailwind(root);
    const rules = compiledUtilities(preview.sheets, element.classes);
    const authored = new Set(
      inventory
        ? [...inventory.graph.paths].flatMap((path) =>
            indexStylesheet(inventory.files[path]).flatMap((row) => row.classes)
          )
        : []
    );
    const edit = planUtility(
      current,
      {
        ...element,
        ...change,
        breakpoint: target.breakpoint,
        line,
        state,
      },
      rules,
      screensFor(inventory),
      authored
    );
    return {
      after: edit.after,
      before: current,
      effect: withFreshness({}, false),
      file,
    };
  }
  staticClasses(current, { ...element, line });
  const before = readSource(root, choice.file);
  if (before !== inventory.files[choice.file]) {
    throw changedTarget();
  }
  const key = {
    direction: target.breakpoint?.direction,
    selector: choice.selector,
    state,
    width: target.breakpoint?.width || undefined,
  };
  const plan = planClass(
    before,
    {
      ...elementTarget(element),
      ...key,
      stylesheets: [{ edited: true, path: choice.file }],
    },
    change.property,
    change.to,
    true
  );
  const binding = bindings.find((item) => item.file === choice.file);
  const { evidence } = selection;
  const viewport = evidence?.snapshotKey.viewportWidth;
  const fresh =
    binding &&
    evidence &&
    bindings.every((item) => readSource(root, item.file) === item.source) &&
    (key.width === undefined || key.width === viewport);
  const effect = fresh
    ? planClass(
        selection.sources[binding.index].source,
        {
          ...key,
          ...evidence,
          stylesheets: selection.sources.map((item, index) =>
            index === binding.index ? { edited: true, path: item.path } : item
          ),
        },
        change.property,
        change.to,
        true
      )
    : withFreshness(plan, false);
  return { after: plan.after, before, effect, file: choice.file };
}

const screenWidth = /^(\d+)px$/;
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
        screens.set(name, width ? Number(width[1]) : undefined);
      });
    });
  }
  // Unknown Tailwind config and non-pixel breakpoints use exact media variants.
  const custom = Object.keys(inventory.files).some((file) =>
    file.startsWith("tailwind.config.")
  );
  const defaults =
    custom || screens.has("*")
      ? {}
      : { "2xl": 1536, lg: 1024, md: 768, sm: 640, xl: 1280 };
  return { ...defaults, ...Object.fromEntries(screens) };
}
