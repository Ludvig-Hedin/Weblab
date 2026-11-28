import { createHash } from "node:crypto";
import {
  applyPatch,
  editDeclaration,
  indexStylesheet,
} from "studio:stylesheet";
import { parse } from "@babel/parser";

const plainClass = /^\.[a-zA-Z_][\w-]*$/;

function plan(source, patch) {
  return {
    after: applyPatch(source, patch),
    patch,
    revision: createHash("sha256").update(source).digest("hex"),
  };
}

// The caller supplies the complete, ordered set of active sheets. A missing
// linked sheet or an uncertain winning declaration belongs with the agent.
export function planClass(source, target, property, value) {
  if (
    !plainClass.test(target.selector) ||
    target.state ||
    target.width !== undefined
  ) {
    throw new Error("Select a base class rule");
  }
  if (target.stylesheets?.filter((s) => s.edited).length !== 1) {
    throw new Error("The active stylesheets are unknown");
  }
  const rows = indexStylesheet(source).filter(
    (row) =>
      row.selector === target.selector && !row.state && row.width === undefined
  );
  if (
    rows.length !== 1 ||
    !rows[0].declarations.some((d) => d.property === property)
  ) {
    throw new Error("The declaration needs one existing base rule");
  }
  const edit = editDeclaration(source, target, property, value);
  if (edit.effect !== "applies") {
    throw new Error("The winning declaration is uncertain");
  }
  return plan(source, edit.patch);
}

// Match the root parser's Babel TSX literal/range approach. The initial
// utility family is deliberately narrow: exactly one plain display utility.
const display = new Map([
  ["block", "block"],
  ["inline", "inline"],
  ["inline-block", "inline-block"],
  ["flex", "flex"],
  ["grid", "grid"],
  ["none", "hidden"],
]);
export function staticClasses(source, { line, tagName, classes }) {
  const ast = parse(source, {
    plugins: ["jsx", "typescript"],
    sourceType: "module",
  });
  const pending = [ast.program];
  const matches = [];
  while (pending.length) {
    const node = pending.pop();
    if (
      node.type === "JSXOpeningElement" &&
      node.name.name === tagName &&
      node.loc.start.line === line
    ) {
      matches.push(node);
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        pending.push(...child.filter((n) => n?.type));
      } else if (child?.type) {
        pending.push(child);
      }
    }
  }
  if (matches.length !== 1) {
    throw new Error("The source element is ambiguous");
  }
  const attrs = matches[0].attributes;
  const names = attrs.filter((a) => a.name?.name === "className");
  if (
    names.length !== 1 ||
    names[0].value?.type !== "StringLiteral" ||
    attrs.some(
      (a) => a.type === "JSXSpreadAttribute" || a.name?.name === "style"
    )
  ) {
    throw new Error("The element has dynamic classes or styles");
  }
  const literal = names[0].value;
  const raw = source.slice(literal.start + 1, literal.end - 1);
  const words = [...raw.matchAll(/\S+/g)];
  if (
    raw !== literal.value ||
    words.length !== classes.length ||
    words.some(([name], index) => classes[index] !== name)
  ) {
    throw new Error("The static classes differ from the selection.");
  }
  return { literal, words };
}
export function planDisplay(
  source,
  { line, tagName, classes, from, to, property, state, scope }
) {
  if (
    property !== "display" ||
    state ||
    scope ||
    !display.has(from) ||
    !display.has(to)
  ) {
    throw new Error("Only base display utilities are supported");
  }
  const { words, literal } = staticClasses(source, { classes, line, tagName });
  const displayWords = words.filter(([name]) =>
    [...display.values()].includes(name)
  );
  if (displayWords.length !== 1 || displayWords[0][0] !== display.get(from)) {
    throw new Error("The selected utility is ambiguous or has changed");
  }
  const start = literal.start + 1 + displayWords[0].index;
  return plan(source, {
    end: start + displayWords[0][0].length,
    start,
    text: display.get(to),
  });
}
