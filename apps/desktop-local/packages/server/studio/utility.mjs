import { tailwindPrefixForWidth } from "studio:responsive";
import postcss from "postcss";
import selectorParser from "postcss-selector-parser";

const displays = new Map([
  ["block", "block"],
  ["inline", "inline"],
  ["inline-block", "inline-block"],
  ["flex", "flex"],
  ["inline-flex", "inline-flex"],
  ["grid", "grid"],
  ["inline-grid", "inline-grid"],
  ["contents", "contents"],
  ["none", "hidden"],
]);
const displayNames = new Set(displays.values());
const stateVariants = {
  active: "active:",
  current: "aria-[current=page]:",
  "focus-visible": "focus-visible:",
  hover: "hover:",
};

export function variantPrefix(breakpoint, state, screens, webflowCurrent) {
  const width = breakpoint?.width ?? 0;
  const responsive =
    width && breakpoint?.direction === "max"
      ? `max-[${width + 1}px]:`
      : tailwindPrefixForWidth(width, screens, true);
  return (
    responsive +
    (webflowCurrent
      ? "[&:is([aria-current=page],.w--current)]:"
      : (stateVariants[state] ?? ""))
  );
}

export function splitUtility(token) {
  let depth = 0;
  let prefixEnd = 0;
  let escaped = false;
  for (let index = 0; index < token.length; index += 1) {
    const ch = token[index];
    if (escaped) {
      escaped = false;
    } else if (ch === "\\") {
      escaped = true;
    } else if (ch === "[") {
      depth += 1;
    } else if (ch === "]") {
      depth -= 1;
    } else if (ch === ":" && depth === 0) {
      prefixEnd = index + 1;
    }
  }
  return [token.slice(0, prefixEnd), token.slice(prefixEnd)];
}

const propertyName = /^(?:--)?[a-z][a-z0-9-]*$/i;
const unsupportedValue = /[{};[\]"'<>\\&!]/;
const whitespace = /\s+/g;
const importantMarker = /^!|!$/g;
const quotedUrl = /url\((["'])([\w\-./:%?=#~+@,]+)\1\)/g;
export function utilityFor(property, value, explicit = false) {
  // A quoted url() is the image control's spelling; a plain address needs no
  // quotes, and Tailwind's arbitrary values cannot carry them.
  const clean = value.trim().replace(quotedUrl, "url($2)");
  if (!(propertyName.test(property) && clean) || unsupportedValue.test(clean)) {
    throw new Error(
      "This value cannot be written as a static Tailwind utility."
    );
  }
  if (!explicit && property === "display" && displays.has(clean)) {
    return displays.get(clean);
  }
  const encoded = clean.replaceAll("_", "\\_").replaceAll(whitespace, "_");
  return `[${property}:${encoded}]`;
}

// Names that may compete with a new declaration when compiled CSS is unavailable.
const standardUtilities = new Map([
  [
    "width",
    /^w-(?:px|auto|full|min|max|fit|screen|\d+(?:\.\d+)?(?:\/\d+)?|\[[^\]]+\])$/,
  ],
  [
    "height",
    /^h-(?:px|auto|full|min|max|fit|screen|\d+(?:\.\d+)?(?:\/\d+)?|\[[^\]]+\])$/,
  ],
  ["flex-direction", /^flex-(?:row|col)(?:-reverse)?$/],
  ["align-items", /^items-(?:start|end|center|baseline|stretch)$/],
  [
    "justify-content",
    /^justify-(?:normal|start|end|center|between|around|evenly|stretch)$/,
  ],
  ["gap", /^gap-(?:px|\d+(?:\.\d+)?|\[[^\]]+\])$/],
  ["row-gap", /^gap-y-(?:px|\d+(?:\.\d+)?|\[[^\]]+\])$/],
  ["column-gap", /^gap-x-(?:px|\d+(?:\.\d+)?|\[[^\]]+\])$/],
]);

export function utilityMaySet(token, prefix, property, rules) {
  const [scope, bare] = splitUtility(token);
  if (scope !== prefix) {
    return false;
  }
  const utility = bare.replace(importantMarker, "");
  const declarations = rules?.get(token);
  if (declarations) {
    return declarations.some((row) => row.property === property);
  }
  return (
    (property === "display" && displayNames.has(utility)) ||
    utility.startsWith(`[${property}:`) ||
    standardUtilities.get(property)?.test(utility)
  );
}

export function utilityMatches(token, prefix, property, rules) {
  const [scope, bare] = splitUtility(token);
  if (scope !== prefix) {
    return false;
  }
  const declarations = rules?.get(token);
  if (declarations) {
    return (
      declarations.length > 0 &&
      declarations.every((row) => row.property === property)
    );
  }
  // An arbitrary property encodes what it sets. Named utilities can be
  // extended by a project or plugin, including standard-looking names.
  return bare.replace(importantMarker, "").startsWith(`[${property}:`);
}

const variantWidths =
  /^media:\((width>=|min-width:|width<)(\d+(?:\.\d+)?)(px|rem)\)$/;
const supportVariant = /^supports-\[([a-z-]+)\]:$/;
const commaSpaces = /,\s+/g;
const compactSpaces = /\s+/g;
const selectorVariants = new Map([
  ["", ""],
  [":hover", "hover:"],
  [":active", "active:"],
  [":focus-visible", "focus-visible:"],
  ['[aria-current="page"]', "aria-[current=page]:"],
  [
    ":is([aria-current=page],.w--current)",
    "[&:is([aria-current=page],.w--current)]:",
  ],
]);

// Keep combinators (including whitespace). A descendant's hover is different
// from the selected element's own hover, even in a flattened stylesheet.
function declarationScope(selector, rule, declaration, layer) {
  const conditions = [];
  let suffix = "";
  for (let { parent } = declaration; parent !== layer; parent = parent.parent) {
    if (parent.type === "atrule") {
      conditions.push(
        `${parent.name}:${parent.params.replace(compactSpaces, "")}`
      );
      continue;
    }
    const ast =
      parent === rule ? selector : selectorParser().astSync(parent.selector);
    if (
      ast.nodes.length !== 1 ||
      (parent !== rule && ast.first.first?.type !== "nesting")
    ) {
      return null;
    }
    suffix = ast.first.nodes.slice(1).map(String).join("") + suffix;
  }
  const state = selectorVariants.get(suffix.replace(commaSpaces, ","));
  return state === undefined ? null : { conditions, state };
}

function widthPrefixes(match, screens) {
  const px = Number(match[2]) * (match[3] === "rem" ? 16 : 1);
  if (match[1] === "width<") {
    return [`max-[${px}px]:`];
  }
  return [
    `[@media(min-width:${px}px)]:`,
    ...Object.keys(screens)
      .filter((key) => screens[key] === px)
      .map((key) => `${key}:`),
  ];
}

// Only consume wrappers that the saved prefix actually re-emits.
function matchesVariant(prefixes, { conditions, state }, screens) {
  let scope = prefixes;
  const remaining = [...conditions];
  const widthIndex = remaining.findIndex((value) => variantWidths.test(value));
  if (widthIndex !== -1) {
    const [width] = remaining.splice(widthIndex, 1);
    const prefix = widthPrefixes(variantWidths.exec(width), screens).find(
      (candidate) => scope.startsWith(candidate)
    );
    if (!prefix) {
      return false;
    }
    scope = scope.slice(prefix.length);
  }
  if (!scope.startsWith(state)) {
    return false;
  }
  const hoverIndex = remaining.indexOf("media:(hover:hover)");
  if (state === "hover:" && hoverIndex !== -1) {
    remaining.splice(hoverIndex, 1);
  }
  const rest = scope.slice(state.length);
  const support = supportVariant.exec(rest);
  if (support) {
    return (
      remaining.length === 1 &&
      remaining[0] === `supports:(${support[1]}:var(--tw))`
    );
  }
  return !(rest || remaining.length);
}

// Read utility declarations from the compiled utility layer. Only a simple,
// unconditioned utility is eligible for conversion to a named class.
export function compiledUtilities(sheets, names, screens = {}) {
  const rules = new Map();
  for (const sheet of sheets ?? []) {
    postcss.parse(sheet.css).walkRules((rule) => {
      let owner = rule.parent;
      while (
        owner?.type === "atrule" &&
        !(owner.name === "layer" && owner.params === "utilities")
      ) {
        owner = owner.parent;
      }
      if (owner?.type !== "atrule") {
        return;
      }
      const ast = selectorParser().astSync(rule.selector);
      const tokens = new Set();
      ast.walkClasses((node) => {
        if (names.includes(node.value)) {
          tokens.add(node.value);
        }
      });
      const bare =
        owner.parent?.type === "root" &&
        rule.parent === owner &&
        ast.nodes.length === 1 &&
        ast.first.nodes.length === 1 &&
        ast.first.first.type === "class" &&
        rule.nodes.every(
          (node) => node.type === "decl" || node.type === "comment"
        );
      for (const token of tokens) {
        const classOwner =
          ast.first.first?.type === "class" && ast.first.first.value === token;
        const [scope] = splitUtility(token);
        const decls = rules.get(token) ?? [];
        rule.walkDecls((decl) => {
          const context =
            scope &&
            classOwner &&
            owner.parent?.type === "root" &&
            declarationScope(ast, rule, decl, owner);
          decls.push({
            bare,
            important: !!decl.important,
            property: decl.prop,
            scoped: Boolean(context && matchesVariant(scope, context, screens)),
            value: decl.value,
          });
        });
        rules.set(token, decls);
      }
    });
  }
  return rules;
}

export function extractOneOffs(classes, rules, named) {
  const styles = new Map();
  const extracted = [];
  for (const name of classes) {
    if (named.has(name)) {
      continue;
    }
    const declarations =
      rules.get(name) ??
      [...displays]
        .filter(([, token]) => token === name)
        .map(([value]) => ({ bare: true, property: "display", value }));
    if (!declarations.length) {
      throw new Error(`Could not verify the one-off styles for ${name}`);
    }
    for (const { bare, important, property, value } of declarations) {
      if (
        !bare ||
        important ||
        property.startsWith("--") ||
        (styles.has(property) && styles.get(property) !== value)
      ) {
        throw new Error(
          "Cannot move the one-off " +
            name +
            " into a plain class without changing its cascade."
        );
      }
      styles.set(property, value);
    }
    extracted.push(name);
  }
  return { extracted, styles: Object.fromEntries(styles) };
}
