import { createHash } from "node:crypto";
import { declarationEffect } from "studio:cascade";
import { sameSnapshot, stylesheetRevision } from "studio:context";
import {
  applyPatch,
  editDeclaration,
  indexStylesheet,
} from "studio:stylesheet";
import { parse } from "@babel/parser";
import postcss from "postcss";
import {
  splitUtility,
  utilityFor,
  utilityMatches,
  utilityMaySet,
  variantPrefix,
} from "./utility.mjs";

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
export function planClass(
  source,
  requested,
  property,
  value,
  studioTarget = false
) {
  const target =
    studioTarget &&
    requested.state === "current" &&
    !requested.currentConvention
      ? { ...requested, currentConvention: "aria-page" }
      : requested;
  if (
    !(studioTarget ? classSequence : plainClass).test(target.selector) ||
    (!studioTarget && (target.state || target.width !== undefined))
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
    !studioTarget &&
    (rows.length !== 1 ||
      !rows[0].declarations.some((d) => d.property === property))
  ) {
    throw new Error("The declaration needs one existing base rule");
  }
  const edit = editDeclaration(source, target, property, value);
  return { ...plan(source, edit.patch), ...edit };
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
function program(source) {
  return parse(source, {
    plugins: ["jsx", "typescript"],
    sourceType: "module",
  }).program;
}

function componentName(statement) {
  const declared = statement.declaration ?? statement;
  if (
    declared.type === "VariableDeclaration" &&
    declared.declarations.length === 1
  ) {
    return declared.declarations[0].id.name;
  }
  return (
    declared.id?.name ??
    (statement.type === "ExportDefaultDeclaration"
      ? "default export"
      : undefined)
  );
}

// Match an unchanged, uniquely named top-level declaration and the same JSX
// offset within it. Identical markup moved across components is a different
// target. Changes within the declaration require a fresh selection.
export function rebasedLine(source, current, line, element) {
  if (source === current) {
    return line;
  }
  const previous = program(source).body;
  const original = staticClasses(source, { ...element, line }).literal;
  const owner = previous.find(
    (s) => s.start <= original.start && s.end >= original.end
  );
  const name = owner && componentName(owner);
  const reason = new Error(
    `Could not verify the original <${element.tagName}> in ${name ? `component ${name}` : "its original component"}. Re-select the element if it moved.`
  );
  reason.targetMoved = true;
  if (!name || previous.filter((s) => componentName(s) === name).length !== 1) {
    throw reason;
  }
  try {
    const candidates = program(current).body.filter(
      (s) => componentName(s) === name
    );
    if (candidates.length === 1) {
      const [candidate] = candidates;
      if (
        current.slice(candidate.start, candidate.end) ===
        source.slice(owner.start, owner.end)
      ) {
        const freshLine =
          candidate.loc.start.line + (line - owner.loc.start.line);
        const fresh = staticClasses(current, {
          ...element,
          line: freshLine,
        }).literal;
        if (fresh.start - candidate.start === original.start - owner.start) {
          return freshLine;
        }
      }
    }
  } catch {
    // Invalid or ambiguous fresh source takes the same guarded agent path.
  }
  throw reason;
}

const classWord = /\S+/g;

// The static class words on one opening element, or null when dynamic.
function literalWords(opening) {
  const names = opening.attributes.filter((a) => a.name?.name === "className");
  if (names.length > 1) {
    return null;
  }
  if (!names.length) {
    return [];
  }
  return names[0].value?.type === "StringLiteral"
    ? [...names[0].value.value.matchAll(classWord)].map(([word]) => word)
    : null;
}

function openingElement(source, line, tagName, classes) {
  const pending = [program(source)];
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
  // Two same-tag elements can share a line (`<div className="card"><div
  // className="title">`). Only the one whose static classes are exactly the
  // selection's can be it; anything less certain stays refused.
  const exact =
    matches.length > 1 && classes
      ? matches.filter(
          (opening) => literalWords(opening)?.join(" ") === classes.join(" ")
        )
      : matches;
  if (exact.length !== 1) {
    throw new Error("The source element is ambiguous");
  }
  return exact[0];
}

// The class words a planned source now carries on the same element, so a
// second change in one save validates against the first change's result.
export function literalClasses(source, { line, tagName, classes }) {
  const opening = openingElement(source, line, tagName, classes);
  const name = opening.attributes.find((a) => a.name?.name === "className");
  return name?.value?.type === "StringLiteral"
    ? [...name.value.value.matchAll(classWord)].map(([word]) => word)
    : [];
}

// Carry a static image identity only when JSX cannot override the src.
export function literalImageSrc(source, target) {
  const opening = openingElement(
    source,
    target.line,
    target.tagName,
    target.classes
  );
  if (opening.attributes.some((a) => a.type === "JSXSpreadAttribute")) {
    return;
  }
  const attrs = opening.attributes.filter((a) => a.name?.name === "src");
  if (attrs.length === 1 && attrs[0].value?.type === "StringLiteral") {
    return attrs[0].value.value;
  }
}

// A typed delay or mask variable can coexist with a class edit. Inline CSS
// declarations, computed keys and unknown spreads still require a human.
function objectContainsOnly(expression, accepts) {
  if (
    expression?.type === "TSAsExpression" ||
    expression?.type === "TSSatisfiesExpression"
  ) {
    return objectContainsOnly(expression.expression, accepts);
  }
  if (expression?.type === "ConditionalExpression") {
    return (
      objectContainsOnly(expression.consequent, accepts) &&
      objectContainsOnly(expression.alternate, accepts)
    );
  }
  return (
    expression?.type === "ObjectExpression" &&
    expression.properties.every(
      (p) =>
        p.type === "ObjectProperty" &&
        !p.computed &&
        accepts(p.key.name ?? p.key.value)
    )
  );
}

function canSetClass(attribute) {
  if (attribute.type === "JSXSpreadAttribute") {
    return objectContainsOnly(
      attribute.argument,
      (key) => key !== "style" && key !== "className"
    );
  }
  return (
    attribute.name?.name !== "style" ||
    objectContainsOnly(
      attribute.value?.expression,
      (key) => typeof key === "string" && key.startsWith("--")
    )
  );
}

export function staticClasses(source, { line, tagName, classes }) {
  const opening = openingElement(source, line, tagName, classes);
  const attrs = opening.attributes;
  const names = attrs.filter((a) => a.name?.name === "className");
  if (
    names.length > 1 ||
    (names.length === 1 && names[0].value?.type !== "StringLiteral") ||
    !attrs.every(canSetClass)
  ) {
    throw new Error("The element has dynamic classes or styles");
  }
  if (!(names.length || classes.length)) {
    const start = opening.name.end;
    return { literal: { end: start, start }, missing: true, words: [] };
  }
  if (!names.length) {
    throw new Error("The static classes differ from the selection.");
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

const leadingColon = /^:/;
export function changeClasses(source, element, remove, append = []) {
  const { literal, missing, words } = staticClasses(source, element);
  const names = new Set(words.map(([word]) => word));
  if (
    !words.some(([word]) => remove(word)) &&
    append.every((word) => names.has(word))
  ) {
    return plan(source, null);
  }
  if (missing) {
    return plan(source, {
      end: literal.end,
      start: literal.start,
      text: ` className="${append.join(" ")}"`,
    });
  }
  const raw = source.slice(literal.start + 1, literal.end - 1);
  let next = raw;
  for (const match of words.toReversed()) {
    const [word] = match;
    if (remove(word)) {
      const start = match.index;
      next = next.slice(0, start) + next.slice(start + word.length);
      names.delete(word);
    }
  }
  const additions = append.filter((word) => !names.has(word));
  return plan(source, {
    end: literal.end - 1,
    start: literal.start + 1,
    text: [next.trim(), ...additions].filter(Boolean).join(" "),
  });
}

const moduleClassSpace = /\s+/;
const moduleCss = /\.module\.css$/;

// A local CSS Module member is a static reference. Keep evaluating that
// exact expression and append literal Tailwind classes beside it. Subsequent
// saves may change only the literal list this writer produced.
function moduleParts(exp) {
  if (
    exp?.type === "MemberExpression" &&
    !exp.computed &&
    exp.object.type === "Identifier" &&
    exp.property.type === "Identifier"
  ) {
    return { member: exp, utilities: [] };
  }
  if (
    exp?.type !== "CallExpression" ||
    exp.arguments.length !== 1 ||
    exp.arguments[0]?.value !== " " ||
    exp.callee.type !== "MemberExpression" ||
    exp.callee.computed ||
    exp.callee.property.name !== "join"
  ) {
    return;
  }
  const array = exp.callee.object;
  if (array.type !== "ArrayExpression" || array.elements.length !== 2) {
    return;
  }
  const [member, literal] = array.elements;
  if (
    literal?.type !== "StringLiteral" ||
    member?.type !== "MemberExpression"
  ) {
    return;
  }
  const parts = moduleParts(member);
  if (parts) {
    return {
      member,
      utilities: literal.value.split(moduleClassSpace).filter(Boolean),
    };
  }
}

function moduleUtility(source, target, opening, remove, additions) {
  const names = opening.attributes.filter((a) => a.name?.name === "className");
  if (names.length !== 1 || !opening.attributes.every(canSetClass)) {
    return;
  }
  const exp = names[0].value?.expression;
  const parts = moduleParts(exp);
  if (!parts) {
    return;
  }
  const { member, utilities } = parts;
  const imported = program(source).body.some(
    (s) =>
      s.type === "ImportDeclaration" &&
      moduleCss.test(s.source.value) &&
      s.specifiers.some(
        (spec) =>
          spec.type === "ImportDefaultSpecifier" &&
          spec.local.name === member.object.name
      )
  );
  const [compiled, ...runtimeUtilities] = target.classes;
  if (
    !(imported && compiled?.endsWith(`__${member.property.name}`)) ||
    runtimeUtilities.join(" ") !== utilities.join(" ")
  ) {
    return;
  }
  const next = utilities.filter((word) => !remove(word));
  next.push(...additions.filter((word) => !next.includes(word)));
  const memberText = source.slice(member.start, member.end);
  const patch = {
    end: exp.end,
    start: exp.start,
    text: `[${memberText}, ${JSON.stringify(next.join(" "))}].join(" ")`,
  };
  return { ...plan(source, patch), classes: [compiled, ...next] };
}

function uncertainUtility(word) {
  return new Error(
    `Studio cannot safely replace ${word} at this breakpoint. Change it in Code.`
  );
}

// Keep each independent declaration and its original priority. A nested
// selector or a competing companion declaration cannot be split faithfully.
function companionUtilities(word, scope, rows, target, rules) {
  const utilities = [];
  for (const row of rows.filter(
    (entry) => entry.property !== target.property
  )) {
    const conflicting =
      rows.some(
        (other) =>
          other.property === row.property &&
          (other.value !== row.value || other.important !== row.important)
      ) ||
      target.classes.some(
        (other) =>
          other !== word && utilityMaySet(other, scope, row.property, rules)
      );
    if (
      !((row.bare || row.scoped) && row.value) ||
      row.property.startsWith("--") ||
      conflicting
    ) {
      throw uncertainUtility(word);
    }
    utilities.push(
      scope + utilityFor(row.property, row.value) + (row.important ? "!" : "")
    );
  }
  return utilities;
}

const importantEdges = /^!|!$/g;
const arbitraryProperty = /^\[(?:--)?[a-z][a-z0-9-]*:/i;

function utilityConflict(word, property, rules) {
  const [scope, bare] = splitUtility(word);
  const rows = rules?.get(word);
  const unmarked = bare.replace(importantEdges, "");
  const marked = unmarked !== bare;
  // A named important utility can be extended by a theme or plugin.
  if (marked && !rows?.length && !arbitraryProperty.test(unmarked)) {
    throw uncertainUtility(word);
  }
  if (!utilityMaySet(word, scope, property, rules)) {
    return null;
  }
  const important =
    marked || rows?.some((row) => row.property === property && row.important);
  return { important, rows, scope };
}

// A list replaces the old token; null keeps a normal combined utility.
function replacementParts(
  word,
  { important, rows, scope },
  target,
  rules,
  protectedNames
) {
  const protectedName = protectedNames?.has(word);
  if (rows?.some((row) => !(row.bare || row.scoped))) {
    throw uncertainUtility(word);
  }
  if (!protectedName && utilityMatches(word, scope, target.property, rules)) {
    return [];
  }
  if (!important) {
    return null;
  }
  if (protectedName || !rows?.length) {
    throw uncertainUtility(word);
  }
  return companionUtilities(word, scope, rows, target, rules);
}

function utilityChanges(target, prefix, support, rules, protectedNames) {
  const removals = new Set();
  const preserved = new Set();
  let retain = false;
  let otherBreakpoint = false;
  let importantReplacement = false;
  for (const word of target.classes) {
    const conflict = utilityConflict(word, target.property, rules);
    if (!conflict) {
      continue;
    }
    const { scope, important } = conflict;
    if (scope !== prefix && scope !== prefix + support) {
      // A different important scope can win even at this edit's breakpoint.
      // Conversely, forcing this edit important can hide a responsive rule.
      if (important || (target.studioUtilityPriority && scope)) {
        throw uncertainUtility(word);
      }
      otherBreakpoint ||= Boolean(scope);
      continue;
    }
    const companions = replacementParts(
      word,
      conflict,
      target,
      rules,
      protectedNames
    );
    if (!companions) {
      if (scope === prefix + support) {
        throw uncertainUtility(word);
      }
      retain = true;
      continue;
    }
    importantReplacement ||= Boolean(
      important &&
        (scope || !companions.length || target.property === "display")
    );
    removals.add(word);
    for (const companion of companions) {
      preserved.add(companion);
    }
  }
  return { importantReplacement, otherBreakpoint, preserved, removals, retain };
}

export function planUtility(source, target, rules, screens, protectedNames) {
  const state = target.state?.replace(leadingColon, "");
  const prefix = variantPrefix(
    target.breakpoint,
    state,
    screens,
    target.webflowCurrent
  );
  const support = `supports-[${target.property}]:`;
  const { importantReplacement, otherBreakpoint, preserved, removals, retain } =
    utilityChanges(target, prefix, support, rules, protectedNames);
  if (prefix && otherBreakpoint && (retain || prefix.startsWith("[@media"))) {
    throw uncertainUtility(target.property);
  }
  // A new important named class has no compiled evidence in the pre-save
  // sheet. Encode its property so later steps in this batch can verify it.
  const important = target.studioUtilityPriority || importantReplacement;
  const candidate = utilityFor(target.property, target.to, important);
  const utility =
    prefix +
    (retain && !important ? support : "") +
    candidate +
    (important ? "!" : "");
  removals.delete(utility);
  const remove = (word) => removals.has(word);
  const additions = [...preserved, utility];
  if (target.classes.some((name) => name.includes("__"))) {
    const opening = openingElement(
      source,
      target.line,
      target.tagName,
      target.classes
    );
    const module = moduleUtility(source, target, opening, remove, additions);
    if (module) {
      return module;
    }
  }
  return changeClasses(source, target, remove, additions);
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

// Model only selectors whose answer follows from the captured static literal.
// Structural selectors and ancestors are left unknown for the engine to flag.
const classSequence = /^(?:\.[a-zA-Z_][\w-]*)+$/;
const tagSelector = /^[a-zA-Z][\w-]*$/;
export function elementTarget(element) {
  return {
    matchesSelector(query) {
      if (classSequence.test(query)) {
        return query
          .slice(1)
          .split(".")
          .every((name) => element.classes.includes(name));
      }
      if (tagSelector.test(query)) {
        return query === element.tagName;
      }
    },
  };
}

export function runtimeSelection(preview, snapshotKey, state, context) {
  const sources = (preview.sheets ?? []).map((sheet, index) => ({
    path: sheet.path ?? `stylesheet ${index + 1}`,
    source: sheet.css,
  }));
  const elementContext = context ?? preview.elementContext;
  const fresh =
    sameSnapshot(snapshotKey, elementContext?.key) &&
    snapshotKey.state === state &&
    snapshotKey.treeScope === "document" &&
    snapshotKey.stylesheetRevision === stylesheetRevision(sources) &&
    snapshotKey.classes.length === preview.element.classes.length &&
    snapshotKey.classes.every((c, i) => c === preview.element.classes[i]);
  return {
    evidence: fresh ? { elementContext, snapshotKey } : undefined,
    sources,
  };
}

export function withFreshness(effect, fresh) {
  return fresh
    ? effect
    : {
        competingRule: effect.competingRule,
        effect: "unknown",
        reason:
          "The selection or its stylesheets changed, or fresh preview evidence is unavailable.",
      };
}

export function displayEffect(selection, element, utility, to) {
  const replacement = display.get(to);
  const selector = `.${replacement}`;
  const classes = element.classes.map((cls) =>
    cls === utility ? replacement : cls
  );
  const { sources, evidence } = selection;
  let expected;
  let competingRule;
  try {
    for (const [index, sheet] of sources.entries()) {
      const root = postcss.parse(sheet.source);
      root.walkRules(selector, (rule) => {
        rule.walkDecls("display", (decl) => {
          if (decl.parent !== rule) {
            return;
          }
          if (decl.value === to && !expected) {
            expected = { decl, index, root };
          } else if (decl.value !== to) {
            competingRule = {
              path: sheet.path,
              property: "display",
              selector,
              value: decl.value,
            };
          }
        });
      });
    }
    if (expected) {
      const target = {
        // The verified key describes the old class list. Only its viewport
        // can be reused for a hypothetical replacement. Match its static
        // classes directly and leave structural questions to the engine.
        ...elementTarget({ ...element, classes }),
        selector,
        stylesheets: sources.map((s, i) =>
          i === expected.index ? { edited: true, path: s.path } : s
        ),
        viewportWidth: evidence?.snapshotKey.viewportWidth,
      };
      return withFreshness(
        declarationEffect(
          expected.root,
          target,
          expected.decl,
          sources[expected.index].source
        ),
        evidence
      );
    }
  } catch {
    // CSSOM snapshots can contain syntax newer than the bundled parser.
  }
  return {
    competingRule,
    effect: "unknown",
    reason: `Could not verify the display rule for ${selector} after replacing .${utility}.`,
  };
}
