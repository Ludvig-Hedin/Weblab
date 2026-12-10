// Studio's structural source edits: add a block next to or inside the
// selection, set an attribute (alt text, an image address), change a code
// embed, turn a selection into a component, expose a text or image as a
// component property, set a property on one instance, detach an instance,
// and create the site's 404 page. Each one is a verified, minimal patch of
// static JSX; anything dynamic is refused with a reason, never guessed at
// and never handed to an agent. Model: Claude Opus 5.5.
import { existsSync, readdirSync } from "node:fs";
import { dirname, join, posix, relative } from "node:path";
import { parse } from "@babel/parser";
import { readSource } from "./files.mjs";
import {
  assertComponentName,
  assertWritableAttribute,
  attributeValue,
  blockLines,
  jsxAttributeName,
  utilities,
} from "./jsx.mjs";

export class SourceRefused extends Error {}

const selfClosingEnd = /\s*\/>$/;
const whitespaceChar = /\s/;
const jsxSpecial = /[{}<>]/;
const scriptExtension = /\.[jt]sx?$/;
const listSeparatorEnd = /[;,]$/;
const runOfSpace = /\s+/g;
const refuse = (message) => {
  throw new SourceRefused(message);
};

export function program(source) {
  return parse(source, {
    plugins: ["jsx", "typescript"],
    sourceType: "module",
  });
}

/** A node's AST children, whether held one by one or in lists. */
function childNodes(node) {
  return Object.entries(node)
    .filter(([key]) => key !== "loc" && key !== "extra")
    .flatMap(([, child]) => (Array.isArray(child) ? child : [child]))
    .filter((child) => child?.type);
}

/** Every node with its parent, depth first. */
function* nodes(root) {
  const pending = [[root, null]];
  while (pending.length) {
    const [node, parent] = pending.pop();
    yield [node, parent];
    for (const child of childNodes(node)) {
      pending.push([child, node]);
    }
  }
}

const word = /\S+/g;
function staticWords(opening) {
  const names = opening.attributes.filter((a) => a.name?.name === "className");
  if (names.length > 1) {
    return null;
  }
  if (!names.length) {
    return [];
  }
  const [{ value }] = names;
  return value?.type === "StringLiteral"
    ? [...value.value.matchAll(word)].map(([w]) => w)
    : null;
}

const plainHtmlClass = /^[a-z][\w-]*$/i;
function selectorPart(part) {
  const [tag, ...classes] = (part ?? "").split(".");
  return tag &&
    classes.length &&
    [tag, ...classes].every((name) => plainHtmlClass.test(name))
    ? { classes, tag }
    : null;
}

const nextModuleClass = /^([\w-]+)-module__[\w-]+__([\w-]+)$/;
const moduleStylesheet = /\.module\.css$/;

function matchesLiteral(opening, spec, imports) {
  if (opening?.name?.name !== spec.tag) {
    return false;
  }
  const attr = opening.attributes.find((a) => a.name?.name === "className");
  if (attr?.value?.type === "StringLiteral") {
    const words = attr.value.value.split(runOfSpace);
    return spec.classes.every((name) => words.includes(name));
  }
  const member = attr?.value?.expression;
  if (
    member?.type !== "MemberExpression" ||
    member.computed ||
    spec.classes.length !== 1
  ) {
    return false;
  }
  const symbol = nextModuleClass.exec(spec.classes[0]);
  const sheet = symbol && imports.get(member.object?.name);
  return Boolean(
    sheet &&
      posix.basename(sheet, ".module.css") === symbol[1] &&
      member.property?.name === symbol[2]
  );
}

// Recovery has no React source frame. Accept only the markup directly
// returned by one static component in each route entry. All other JavaScript
// could render another instance or prevent the apparent match from rendering.
function simpleRender(declaration) {
  const fn =
    declaration?.type === "VariableDeclaration" &&
    declaration.declarations.length === 1
      ? declaration.declarations[0].init
      : declaration;
  if (!["FunctionDeclaration", "ArrowFunctionExpression"].includes(fn?.type)) {
    return null;
  }
  let { body } = fn;
  if (body.type === "BlockStatement") {
    const [statement] = body.body;
    if (body.body.length !== 1 || statement.type !== "ReturnStatement") {
      return null;
    }
    body = statement.argument;
  }
  const [props] = fn.params;
  const takesChildren =
    props?.type === "ObjectPattern" &&
    props.properties.some(
      (prop) =>
        prop.type === "ObjectProperty" &&
        !prop.computed &&
        prop.key.name === "children" &&
        prop.value.type === "Identifier" &&
        prop.value.name === "children"
    );
  return { body, takesChildren };
}

function staticRender(source) {
  const imports = new Map();
  const statements = program(source).program.body;
  const exports = statements.filter((s) => s.type !== "ImportDeclaration");
  const [entry] = exports;
  if (
    exports.length !== 1 ||
    !["ExportDefaultDeclaration", "ExportNamedDeclaration"].includes(entry.type)
  ) {
    return null;
  }
  for (const statement of statements) {
    if (statement === entry || statement.importKind === "type") {
      continue;
    }
    if (!statement.source.value.endsWith(".css")) {
      return null;
    }
    for (const spec of statement.specifiers) {
      if (
        !moduleStylesheet.test(statement.source.value) ||
        spec.type !== "ImportDefaultSpecifier"
      ) {
        return null;
      }
      imports.set(spec.local.name, statement.source.value);
    }
  }
  const render = simpleRender(entry.declaration);
  return render && { ...render, imports };
}

const htmlTag = /^[a-z][a-z0-9]*$/;
function staticOpening(opening, imports) {
  if (!htmlTag.test(nameOf(opening) ?? "") || opening.name.name === "script") {
    return false;
  }
  return (
    opening.attributes.every((attr) => {
      if (
        attr.type !== "JSXAttribute" ||
        attr.name.name === "dangerouslySetInnerHTML"
      ) {
        return false;
      }
      if (attr.value === null || attr.value.type === "StringLiteral") {
        return true;
      }
      const expr = attr.value.expression;
      return (
        attr.name.name === "className" &&
        expr?.type === "MemberExpression" &&
        !expr.computed &&
        imports.has(expr.object.name) &&
        expr.property.type === "Identifier"
      );
    }) &&
    opening.attributes.filter((attr) => attr.name.name === "className")
      .length <= 1
  );
}

// Walk layouts and the page as one tree, substituting only a layout's plain
// children slot. An opaque expression anywhere invalidates the whole proof.
function visitStaticTree(node, parentMatches, inspect, children) {
  switch (node?.type) {
    case "JSXFragment":
      return node.children.every((child) =>
        visitStaticTree(child, parentMatches, inspect, children)
      );
    case "JSXText":
      return true;
    case "JSXExpressionContainer": {
      const expr = node.expression;
      if (expr.type === "StringLiteral" || expr.type === "JSXEmptyExpression") {
        return true;
      }
      return (
        expr.type === "Identifier" &&
        expr.name === "children" &&
        children(parentMatches)
      );
    }
    case "JSXElement": {
      const match = inspect(node, parentMatches);
      return (
        match !== null &&
        node.children.every((child) =>
          visitStaticTree(child, match, inspect, children)
        )
      );
    }
    default:
      return false;
  }
}

export function locateStudioElement(root, files, element) {
  const parent = selectorPart(element.selector?.split(" > ").at(-2));
  if (!(parent && element.classes?.length && files.length)) {
    return null;
  }
  const target = { classes: element.classes, tag: element.tagName };
  const matches = [];
  function visitFile(index, parentMatches) {
    const file = files[index];
    const render = staticRender(readSource(root, file));
    if (!render) {
      return false;
    }
    let usedSlot = false;
    function children(underParent) {
      if (!render.takesChildren || usedSlot || index + 1 >= files.length) {
        return false;
      }
      usedSlot = true;
      return visitFile(index + 1, underParent);
    }
    function inspect(node, underParent) {
      const opening = node.openingElement;
      if (!staticOpening(opening, render.imports)) {
        return null;
      }
      if (underParent && matchesLiteral(opening, target, render.imports)) {
        matches.push({
          file,
          line: opening.loc.start.line,
          text: textOf(node),
        });
      }
      return matchesLiteral(opening, parent, render.imports);
    }
    return (
      visitStaticTree(render.body, parentMatches, inspect, children) &&
      (index === files.length - 1 || usedSlot)
    );
  }
  try {
    if (!visitFile(0, false) || matches.length !== 1) {
      return null;
    }
    const [{ file, line, text }] = matches;
    return !element.textPreview || text.startsWith(element.textPreview)
      ? { file, line }
      : null;
  } catch {
    return null;
  }
}

function nameOf(opening) {
  return opening.name.type === "JSXIdentifier" ? opening.name.name : null;
}

/** The plain text an element writes, as the browser would show it. */
function textOf(node) {
  return node.children
    .map((child) => {
      if (child.type === "JSXText") {
        return child.value;
      }
      if (
        child.type === "JSXExpressionContainer" &&
        child.expression.type === "StringLiteral"
      ) {
        return child.expression.value;
      }
      return child.type === "JSXElement" ? textOf(child) : "";
    })
    .join("")
    .replace(runOfSpace, " ")
    .trim();
}

/** Narrow candidates by exact static classes, then by visible text. */
function narrow(matches, { classes, text }) {
  let found = matches;
  if (found.length > 1 && classes) {
    found = found.filter(
      ({ node }) =>
        staticWords(node.openingElement)?.join(" ") === classes.join(" ")
    );
  }
  const wanted = text?.replace(runOfSpace, " ").trim();
  if (found.length > 1 && wanted) {
    found = found.filter(({ node }) => {
      const own = textOf(node);
      return own === wanted || (wanted.length >= 20 && own.startsWith(wanted));
    });
  }
  return found;
}

/**
 * The one JSX element with this tag at `line`, told apart from same-line
 * siblings by its static classes and its text. When the line no longer
 * holds it (the file changed since the selection), the one element in the
 * file with exactly this tag, these classes and this text. Anything less
 * certain is refused.
 */
export function findElement(source, { line, tagName, classes, text }) {
  const ast = program(source);
  const all = [];
  for (const [node, parent] of nodes(ast.program)) {
    if (node.type === "JSXElement" && nameOf(node.openingElement) === tagName) {
      all.push({ node, parent });
    }
  }
  const onLine = narrow(
    all.filter(({ node }) => node.openingElement.loc.start.line === line),
    { classes, text }
  );
  if (onLine.length === 1) {
    return { ...onLine[0], ast };
  }
  const anywhere = classes
    ? narrow(
        all.filter(
          ({ node }) =>
            staticWords(node.openingElement)?.join(" ") === classes.join(" ")
        ),
        { classes: null, text }
      )
    : [];
  if (anywhere.length === 1) {
    return { ...anywhere[0], ast };
  }
  refuse(
    `Could not find the selected <${tagName}> in the source. Select it again.`
  );
}

function lineStart(source, pos) {
  return source.lastIndexOf("\n", pos - 1) + 1;
}

/** The leading whitespace of the line `pos` is on. */
function indentAt(source, pos) {
  const start = lineStart(source, pos);
  let end = start;
  while (source[end] === " " || source[end] === "\t") {
    end += 1;
  }
  return source.slice(start, end);
}

function unit(source) {
  return source.includes("\n\t") && !source.includes("\n  ") ? "\t" : "  ";
}

const indented = (lines, indent) =>
  lines.map((l, i) => (i === 0 || !l ? l : `${indent}${l}`)).join("\n");

const isJsxParent = (parent) =>
  parent?.type === "JSXElement" || parent?.type === "JSXFragment";

/**
 * Insert JSX lines before, after or at the end of the target element. A
 * sibling of the top element a component returns would need a wrapper, so
 * that is refused with the one useful alternative.
 */
export function insertLines(source, target, position, lines) {
  const { node, parent } = findElement(source, target);
  const indent = indentAt(source, node.start);
  const step = unit(source);
  if (position === "before" || position === "after") {
    if (!isJsxParent(parent)) {
      refuse(
        "This is the top element of its page or component. Add the block inside it instead."
      );
    }
    if (position === "before") {
      const text = `${indented(lines, indent)}\n${indent}`;
      return splice(source, node.start, node.start, text);
    }
    return splice(
      source,
      node.end,
      node.end,
      `\n${indent}${indented(lines, indent)}`
    );
  }
  if (position !== "inside") {
    refuse("Studio does not know where to add this block.");
  }
  const inner = `${indent}${step}`;
  if (!node.closingElement) {
    // `<div />` becomes `<div>` … `</div>`.
    const opening = node.openingElement;
    const head = source
      .slice(opening.start, opening.end)
      .replace(selfClosingEnd, ">");
    const tag = nameOf(opening);
    const text = `${head}\n${inner}${indented(lines, inner)}\n${indent}</${tag}>`;
    return splice(source, opening.start, opening.end, text);
  }
  const close = node.closingElement.start;
  const before = source.slice(lineStart(source, close), close);
  if (!before.trim()) {
    // The closing tag is on its own line: add the block above it.
    return splice(
      source,
      close,
      close,
      `${step}${indented(lines, inner)}\n${indent}`
    );
  }
  return splice(
    source,
    close,
    close,
    `\n${inner}${indented(lines, inner)}\n${indent}`
  );
}

function splice(source, start, end, text) {
  return source.slice(0, start) + text + source.slice(end);
}

function attributeOf(opening, name) {
  const found = opening.attributes.filter(
    (a) => a.type === "JSXAttribute" && a.name?.name === name
  );
  if (found.length > 1) {
    refuse(`The ${name} attribute is written twice here.`);
  }
  return found[0];
}

/** A literal attribute value as a string, or undefined when it is code. */
function literalValue(attr) {
  const { value } = attr;
  if (value === null) {
    return "";
  }
  if (value.type === "StringLiteral") {
    return value.value;
  }
  if (value.type === "JSXExpressionContainer") {
    const expr = value.expression;
    if (expr.type === "StringLiteral") {
      return expr.value;
    }
    if (expr.type === "TemplateLiteral" && !expr.expressions.length) {
      return expr.quasis[0].value.cooked;
    }
  }
}

/** Set, add or remove one static attribute on an opening element. */
export function setAttributeAt(source, opening, rawName, value, exact = false) {
  // A component property keeps its own spelling; an HTML attribute takes
  // React's (`srcset` → `srcSet`).
  const name = exact ? rawName : jsxAttributeName(rawName);
  assertWritableAttribute(name);
  if (opening.attributes.some((a) => a.type === "JSXSpreadAttribute")) {
    refuse("This element takes its attributes from code. Change it in Code.");
  }
  const existing = attributeOf(opening, name);
  if (existing && literalValue(existing) === undefined) {
    refuse(`This ${rawName} comes from code. Change it in Code.`);
  }
  if (value === null) {
    if (!existing) {
      return source;
    }
    let { start } = existing;
    while (start > 0 && whitespaceChar.test(source[start - 1])) {
      start -= 1;
    }
    return splice(source, start, existing.end, "");
  }
  const text = `${name}=${attributeValue(value)}`;
  if (existing) {
    return splice(source, existing.start, existing.end, text);
  }
  const last = opening.attributes.at(-1);
  const at = last ? last.end : opening.name.end;
  return splice(source, at, at, ` ${text}`);
}

export function setAttribute(source, target, name, value) {
  const { node } = findElement(source, target);
  return setAttributeAt(source, node.openingElement, name, value);
}

/** Replace the HTML of a code embed Studio wrote (or one written like it). */
export function setEmbed(source, target, code) {
  if (!code.trim()) {
    refuse("Paste the code to embed first.");
  }
  const { node } = findElement(source, target);
  const attr = attributeOf(node.openingElement, "dangerouslySetInnerHTML");
  const expr = attr?.value?.expression;
  const html =
    expr?.type === "ObjectExpression" && expr.properties.length === 1
      ? expr.properties[0]
      : null;
  const value = html?.value;
  if (
    !(
      html?.type === "ObjectProperty" &&
      (html.key.name === "__html" || html.key.value === "__html") &&
      (value.type === "StringLiteral" ||
        (value.type === "TemplateLiteral" && !value.expressions.length))
    )
  ) {
    refuse("This embed's code comes from somewhere else. Change it in Code.");
  }
  return splice(source, value.start, value.end, JSON.stringify(code));
}

const normal = (text) => text.replace(runOfSpace, " ").trim();

/** Replace the plain text of an element whose only content is that text. */
export function setText(source, target, from, to) {
  const { node } = findElement(source, target);
  const content = node.children.filter(
    (c) => !(c.type === "JSXText" && !c.value.trim())
  );
  const [only] = content;
  let current;
  if (content.length === 1 && only.type === "JSXText") {
    current = only.value;
  } else if (
    content.length === 1 &&
    only.type === "JSXExpressionContainer" &&
    only.expression.type === "StringLiteral"
  ) {
    current = only.expression.value;
  } else {
    refuse(
      "This text is mixed with other content or comes from code. Change it in Code."
    );
  }
  if (normal(current) !== normal(from)) {
    refuse("The text changed in the source. Select it again.");
  }
  const text = jsxSpecial.test(to) ? `{${JSON.stringify(to)}}` : to;
  if (only.type === "JSXText") {
    const offset = only.value.indexOf(only.value.trim());
    const start = only.start + offset;
    return splice(source, start, start + only.value.trim().length, text);
  }
  return splice(source, only.start, only.end, text);
}

// ---------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------

const directive = /^\s*["']use (?:client|server)["'];?\s*$/;

/** The module path from one project file to another, as an import writes it. */
export function importPath(fromFile, toFile) {
  const path = posix.relative(
    posix.dirname(fromFile),
    toFile.replace(scriptExtension, "")
  );
  return path.startsWith(".") ? path : `./${path}`;
}

/**
 * Add `import { Name } from "…"` unless the file already imports that name
 * from there. A different binding of the same name is refused.
 */
export function addImport(source, name, from) {
  const ast = program(source);
  for (const statement of ast.program.body) {
    if (statement.type !== "ImportDeclaration") {
      continue;
    }
    for (const spec of statement.specifiers) {
      if (spec.local.name === name) {
        if (statement.source.value === from) {
          return source;
        }
        refuse(`This file already uses the name ${name} for something else.`);
      }
    }
  }
  if (declaresName(ast, name)) {
    refuse(`This file already uses the name ${name} for something else.`);
  }
  const line = `import { ${name} } from "${from}";`;
  const imports = ast.program.body.filter(
    (s) => s.type === "ImportDeclaration"
  );
  if (imports.length) {
    const { end } = imports.at(-1);
    return splice(source, end, end, `\n${line}`);
  }
  // After a leading "use client" directive, else at the very top.
  const first = ast.program.directives?.[0];
  if (first && directive.test(source.slice(first.start, first.end))) {
    return splice(source, first.end, first.end, `\n\n${line}`);
  }
  return `${line}\n\n${source}`;
}

function declaresName(ast, name) {
  return ast.program.body.some((s) => {
    const d = s.declaration ?? s;
    if (d.type === "FunctionDeclaration" || d.type === "ClassDeclaration") {
      return d.id?.name === name;
    }
    if (d.type === "VariableDeclaration") {
      return d.declarations.some((v) => v.id.name === name);
    }
    return false;
  });
}

/** Add `import Name from "…"` (a default import) unless it is there. */
export function addDefaultImport(source, name, from) {
  const ast = program(source);
  for (const statement of ast.program.body) {
    if (statement.type !== "ImportDeclaration") {
      continue;
    }
    const own = statement.specifiers.find((s) => s.local.name === name);
    if (own) {
      if (
        statement.source.value === from &&
        own.type === "ImportDefaultSpecifier"
      ) {
        return source;
      }
      refuse(`This file already uses the name ${name} for something else.`);
    }
  }
  if (declaresName(ast, name)) {
    refuse(`This file already uses the name ${name} for something else.`);
  }
  const line = `import ${name} from "${from}";`;
  const imports = ast.program.body.filter(
    (s) => s.type === "ImportDeclaration"
  );
  if (imports.length) {
    const { end } = imports.at(-1);
    return splice(source, end, end, `\n${line}`);
  }
  const first = ast.program.directives?.[0];
  if (first && directive.test(source.slice(first.start, first.end))) {
    return splice(source, first.end, first.end, `\n\n${line}`);
  }
  return `${line}\n\n${source}`;
}

/** Remove `import { Name }` when nothing in the file uses `<Name` any more. */
export function dropUnusedImport(source, name) {
  const ast = program(source);
  for (const [node] of nodes(ast.program)) {
    if (
      (node.type === "JSXOpeningElement" && nameOf(node) === name) ||
      (node.type === "Identifier" &&
        node.name === name &&
        !isImportLocal(ast, node))
    ) {
      return source;
    }
  }
  for (const statement of ast.program.body) {
    if (statement.type !== "ImportDeclaration") {
      continue;
    }
    const spec = statement.specifiers.find((s) => s.local.name === name);
    if (!spec) {
      continue;
    }
    if (statement.specifiers.length === 1) {
      let { end } = statement;
      if (source[end] === "\n") {
        end += 1;
      }
      return splice(source, statement.start, end, "");
    }
    // Leave a shared import line alone: rewriting it is not worth the risk.
    return source;
  }
  return source;
}

function isImportLocal(ast, identifier) {
  return ast.program.body.some(
    (s) =>
      s.type === "ImportDeclaration" &&
      s.specifiers.some((spec) => spec.local === identifier)
  );
}

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------

const scriptFile = /\.[jt]sx$/;
const skipDirs = new Set(["node_modules", ".next", "dist", "build"]);

/** Where the project keeps components: next to `src/app` or `app`. */
export function componentsDir(root) {
  return existsSync(join(root, "src", "app")) ? "src/components" : "components";
}

export function appDir(root) {
  if (existsSync(join(root, "src", "app"))) {
    return "src/app";
  }
  if (existsSync(join(root, "app"))) {
    return "app";
  }
  refuse("Studio adds pages to sites that use the Next.js app folder.");
}

/** Static markup only: no values from the surrounding page or component. */
function assertSelfContained(node) {
  for (const [child] of nodes(node)) {
    if (child.type === "JSXExpressionContainer") {
      const expr = child.expression;
      const literal =
        expr.type === "StringLiteral" ||
        expr.type === "NumericLiteral" ||
        expr.type === "JSXEmptyExpression" ||
        (expr.type === "TemplateLiteral" && !expr.expressions.length) ||
        expr.type === "ObjectExpression";
      if (!literal) {
        refuse(
          "This part uses values from its page. Studio turns plain markup into a component; move the values first, or ask the agent."
        );
      }
    }
    if (
      child.type === "JSXSpreadAttribute" ||
      child.type === "JSXSpreadChild"
    ) {
      refuse(
        "This part takes its values from code, so it cannot become a component here."
      );
    }
  }
}

/** The element's source text, with the anchor line's indentation removed. */
function dedented(source, node) {
  const indent = indentAt(source, node.start);
  return source
    .slice(node.start, node.end)
    .split("\n")
    .map((l, i) => (i && l.startsWith(indent) ? l.slice(indent.length) : l));
}

export function componentFile(name, lines, step = "  ") {
  const body = lines.map((l) => (l ? `${step}${step}${l}` : l)).join("\n");
  return [
    `export function ${name}() {`,
    `${step}return (`,
    body,
    `${step});`,
    "}",
    "",
  ].join("\n");
}

/** The opening element of the JSX a new component file returns. */
function findRootOpening(source) {
  for (const [node] of nodes(program(source).program)) {
    if (node.type === "ReturnStatement") {
      let arg = node.argument;
      while (arg?.type === "ParenthesizedExpression") {
        arg = arg.expression;
      }
      if (arg?.type === "JSXElement") {
        return arg.openingElement;
      }
    }
  }
  refuse("Studio could not read the new component.");
}

/**
 * Turn the selected markup into `components/<Name>.tsx` and put `<Name />`
 * in its place. Returns the file edits.
 */
export function createComponent(root, read, file, target, name) {
  assertComponentName(name);
  const source = read(file);
  const { node } = findElement(source, target);
  assertSelfContained(node);
  const dir = componentsDir(root);
  const created = `${dir}/${name}.tsx`;
  if (
    existsSync(join(root, created)) ||
    existsSync(join(root, dir, `${name}.jsx`))
  ) {
    refuse(`A component named ${name} already exists.`);
  }
  if (listComponents(root).some((c) => c.name === name)) {
    refuse(`A component named ${name} already exists.`);
  }
  const step = unit(source);
  const next = addImport(
    splice(source, node.start, node.end, `<${name} />`),
    name,
    importPath(file, created)
  );
  const body = componentFile(name, dedented(source, node), step);
  const rootOpening = findRootOpening(body);
  const marked = setAttributeAt(body, rootOpening, INSTANCE_MARK, name);
  return [
    { after: marked, before: null, file: created },
    { after: next, before: source, file },
  ];
}

function componentFunction(ast, node) {
  return ast.program.body
    .map((s) => (s.type.startsWith("Export") ? (s.declaration ?? s) : s))
    .find(
      (d) =>
        d &&
        d.start <= node.start &&
        d.end >= node.end &&
        (d.type === "FunctionDeclaration" ||
          (d.type === "VariableDeclaration" &&
            d.declarations.length === 1 &&
            d.declarations[0].init?.type === "ArrowFunctionExpression"))
    );
}

function fnOf(declaration) {
  return declaration.type === "FunctionDeclaration"
    ? declaration
    : declaration.declarations[0].init;
}

const propName = /^[a-z][A-Za-z0-9]*$/;
const reserved = new Set([
  "children",
  "class",
  "className",
  "key",
  "ref",
  "style",
]);

/** Add `{ name = "default" }: { name?: string }` to the component's props. */
function addPropParam(source, fn, name, defaultValue) {
  const value = JSON.stringify(defaultValue);
  if (!fn.params.length) {
    // `function Card()` → `function Card({ title = "…" }: { title?: string })`
    const open = source.indexOf("(", fn.id ? fn.id.end : fn.start);
    if (open < 0 || source[open + 1] !== ")") {
      refuse("Studio could not read this component's properties.");
    }
    return splice(
      source,
      open + 1,
      open + 1,
      `{ ${name} = ${value} }: { ${name}?: string }`
    );
  }
  const [param] = fn.params;
  if (fn.params.length !== 1 || param.type !== "ObjectPattern") {
    refuse(
      "This component's properties are written in a way Studio cannot extend."
    );
  }
  if (param.properties.some((p) => p.key?.name === name)) {
    refuse(`This component already has a property called ${name}.`);
  }
  const annotation = param.typeAnnotation?.typeAnnotation;
  if (annotation && annotation.type !== "TSTypeLiteral") {
    refuse(
      "This component's property types live elsewhere. Add the property in Code."
    );
  }
  const edits = [];
  const patternClose = source.lastIndexOf(
    "}",
    param.typeAnnotation?.start ?? param.end
  );
  const inner = source.slice(param.start + 1, patternClose).trimEnd();
  const sep = !inner.trim() || inner.endsWith(",") ? " " : ", ";
  edits.push({
    end: patternClose,
    start: param.start + 1 + inner.length,
    text: `${sep}${name} = ${value} `,
  });
  if (annotation) {
    const typeClose = annotation.end - 1;
    const types = source.slice(annotation.start + 1, typeClose).trimEnd();
    const typeSep = !types.trim() || listSeparatorEnd.test(types) ? " " : "; ";
    edits.push({
      end: typeClose,
      start: annotation.start + 1 + types.length,
      text: `${typeSep}${name}?: string `,
    });
  }
  let next = source;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    next = splice(next, edit.start, edit.end, edit.text);
  }
  return next;
}

/**
 * Inside a component: make the selected text (or image address) a property
 * with its current value as the default. Every instance keeps showing it.
 */
export function makeProperty(source, target, name) {
  if (!propName.test(name) || reserved.has(name)) {
    refuse(
      "Name the property with a small letter and letters or numbers only."
    );
  }
  const { node, ast } = findElement(source, target);
  const declaration = componentFunction(ast, node);
  if (!declaration) {
    refuse("Open the component to make one of its parts a property.");
  }
  const fn = fnOf(declaration);
  let patched;
  let defaultValue;
  if (target.tagName === "img") {
    const src = attributeOf(node.openingElement, "src");
    defaultValue = src && literalValue(src);
    if (defaultValue === undefined) {
      refuse("This image's address comes from code already.");
    }
    patched = splice(source, src.start, src.end, `src={${name}}`);
  } else {
    const texts = node.children.filter(
      (c) => !(c.type === "JSXText" && !c.value.trim())
    );
    if (texts.length !== 1 || texts[0].type !== "JSXText") {
      refuse(
        "Select a text element, such as a heading or a paragraph, to make a property."
      );
    }
    const [text] = texts;
    defaultValue = text.value.trim().replace(runOfSpace, " ");
    const offset = text.value.indexOf(text.value.trim());
    const start = text.start + offset;
    patched = splice(
      source,
      start,
      start + text.value.trim().length,
      `{${name}}`
    );
  }
  // The parameter edit sits before the element, so patch it last.
  return addPropParam(patched, fn, name, defaultValue);
}

/** The `<Name …>` opening element at an instance's call site. */
function instanceAt(source, callSite, name) {
  const ast = program(source);
  const found = [];
  for (const [node] of nodes(ast.program)) {
    if (
      node.type === "JSXElement" &&
      nameOf(node.openingElement) === name &&
      node.openingElement.loc.start.line === callSite.line
    ) {
      found.push(node);
    }
  }
  if (found.length !== 1) {
    refuse(`Could not find this ${name} in ${callSite.file}. Select it again.`);
  }
  return { ast, node: found[0] };
}

/** One instance's property: `<Card title="…" />`, or the default (removed). */
export function setInstanceProp(source, callSite, name, prop, value) {
  if (!propName.test(prop)) {
    refuse("Studio cannot set this property.");
  }
  const { node } = instanceAt(source, callSite, name);
  return setAttributeAt(source, node.openingElement, prop, value, true);
}

/** The JSX a component returns, when it is one plain return of markup. */
function returnedJsx(declaration) {
  const fn = fnOf(declaration);
  if (fn.body.type === "JSXElement") {
    return fn.body;
  }
  const statements = fn.body.body ?? [];
  if (statements.length !== 1 || statements[0].type !== "ReturnStatement") {
    refuse(
      "This component runs code before its markup, so it cannot be detached here."
    );
  }
  let arg = statements[0].argument;
  while (arg?.type === "ParenthesizedExpression") {
    arg = arg.expression;
  }
  if (arg?.type !== "JSXElement") {
    refuse("This component does not return plain markup.");
  }
  return arg;
}

/** Default values from `{ a = "x", b }` → { a: "x", b: undefined }. */
function propDefaults(fn) {
  const [param] = fn.params;
  if (!param) {
    return {};
  }
  if (param.type !== "ObjectPattern") {
    refuse(
      "This component's properties are written in a way Studio cannot read."
    );
  }
  const out = {};
  for (const p of param.properties) {
    if (p.type !== "ObjectProperty" || p.key.type !== "Identifier") {
      refuse(
        "This component's properties are written in a way Studio cannot read."
      );
    }
    const { value } = p;
    out[p.key.name] =
      value.type === "AssignmentPattern" && value.right.type === "StringLiteral"
        ? value.right.value
        : undefined;
  }
  return out;
}

/** An instance's literal properties; code-valued ones are refused. */
function instanceValues(node) {
  const values = {};
  for (const attr of node.openingElement.attributes) {
    const value = attr.type === "JSXAttribute" ? literalValue(attr) : undefined;
    if (value === undefined) {
      refuse("This instance takes its properties from code.");
    }
    values[attr.name.name] = value;
  }
  return values;
}

function namedDeclaration(ast, name) {
  return ast.program.body
    .map((s) => (s.type.startsWith("Export") ? (s.declaration ?? s) : s))
    .find(
      (d) =>
        (d?.type === "FunctionDeclaration" && d.id?.name === name) ||
        (d?.type === "VariableDeclaration" &&
          d.declarations[0]?.id.name === name)
    );
}

/** `{prop}` children and `attr={prop}` values as their known text. */
function propEdits(jsx, known) {
  const edits = [];
  for (const [child, parent] of nodes(jsx)) {
    const expr =
      child.type === "JSXExpressionContainer" ? child.expression : null;
    if (!expr || expr.type === "JSXEmptyExpression") {
      continue;
    }
    if (expr.type !== "Identifier" || !(expr.name in known)) {
      refuse(
        "This component computes part of its markup, so it cannot be detached here."
      );
    }
    const value = known[expr.name] ?? "";
    let text = jsxSpecial.test(value) ? `{${JSON.stringify(value)}}` : value;
    if (parent?.type === "JSXAttribute") {
      text = attributeValue(value);
    }
    edits.push({ end: child.end, start: child.start, text });
  }
  return edits;
}

/**
 * Replace one instance with the component's own markup, its properties
 * written in as plain text. The component and its other instances stay.
 */
export function detachInstance(callSource, callSite, name, definitionSource) {
  const { node } = instanceAt(callSource, callSite, name);
  if (node.children.length) {
    refuse(
      "This instance has content inside it, so it cannot be detached here."
    );
  }
  const values = instanceValues(node);
  const declaration = namedDeclaration(program(definitionSource), name);
  if (!declaration) {
    refuse(`Could not find the ${name} component.`);
  }
  const jsx = returnedJsx(declaration);
  const known = { ...propDefaults(fnOf(declaration)), ...values };
  const edits = propEdits(jsx, known);
  // A detached copy is plain markup again, not an instance.
  const mark = attributeOf(jsx.openingElement, INSTANCE_MARK);
  if (mark) {
    let { start } = mark;
    while (whitespaceChar.test(definitionSource[start - 1])) {
      start -= 1;
    }
    edits.push({ end: mark.end, start, text: "" });
  }
  let markup = definitionSource.slice(jsx.start, jsx.end);
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    markup = splice(
      markup,
      edit.start - jsx.start,
      edit.end - jsx.start,
      edit.text
    );
  }
  // Re-indent from the definition's depth to the call site's.
  const from = indentAt(definitionSource, jsx.start);
  const to = indentAt(callSource, node.start);
  const lines = markup
    .split("\n")
    .map((l, i) => (i && l.startsWith(from) ? to + l.slice(from.length) : l));
  const next = splice(callSource, node.start, node.end, lines.join("\n"));
  return dropUnusedImport(next, name);
}

/** The marker Studio puts on a component's top element to find instances. */
export const INSTANCE_MARK = "data-weblab-component";

/** The page file a route is served from, or the 404 page for `/404`. */
export function routeFile(root, route = "/") {
  const app = appDir(root);
  const parts = route.split("/").filter(Boolean);
  if (parts.some((part) => part.startsWith(".") || part.includes("\\"))) {
    refuse("Studio could not read this page's address.");
  }
  for (const ext of ["tsx", "jsx", "js"]) {
    const file = [app, ...parts, `page.${ext}`].join("/");
    if (existsSync(join(root, file))) {
      return file;
    }
  }
  const notFound = notFoundPage(root);
  if (notFound) {
    return notFound;
  }
  refuse("Studio could not find this page's file. Open the page from Pages.");
}

/** Layout files that wrap a route, outermost first. */
function layoutsOf(root, route = "/") {
  const app = appDir(root);
  const parts = route.split("/").filter(Boolean);
  const out = [];
  for (let depth = 0; depth <= parts.length; depth += 1) {
    for (const ext of ["tsx", "jsx", "js"]) {
      const file = [app, ...parts.slice(0, depth), `layout.${ext}`].join("/");
      if (existsSync(join(root, file))) {
        out.push(file);
      }
    }
  }
  return out;
}

/** Every `<Name` element in a file, in source order, with its parents. */
function usesOf(source, name) {
  const found = [];
  for (const [node, parent] of nodes(program(source).program)) {
    if (node.type === "JSXElement" && nameOf(node.openingElement) === name) {
      found.push({ node, parent });
    }
  }
  return found.sort((a, b) => a.node.start - b.node.start);
}

/**
 * Where one instance is used: the n-th `<Name` in its page's file. Only
 * certain when the page lists its instances as plain markup, so a map, a
 * condition or a use in a layout is refused rather than guessed.
 */
export function resolveInstance(root, read, instance) {
  const { callSite, name, ordinal, route } = instance;
  if (callSite?.file && callSite.line && !callSite.file.startsWith("/")) {
    return callSite;
  }
  if (ordinal === undefined) {
    refuse(`Select this ${name} on the canvas again.`);
  }
  for (const layout of layoutsOf(root, route)) {
    if (usesOf(read(layout), name).length) {
      refuse(
        `${name} is also used in ${layout}. Edit that instance from its own file for now.`
      );
    }
  }
  const file = routeFile(root, route);
  const uses = usesOf(read(file), name);
  if (
    uses.some(
      ({ parent }) =>
        !isJsxParent(parent) &&
        parent?.type !== "ReturnStatement" &&
        parent?.type !== "ParenthesizedExpression"
    )
  ) {
    refuse(`This page builds its ${name} list in code. Edit it in Code.`);
  }
  const use = uses[ordinal];
  if (!use) {
    refuse(`Could not find this ${name} in ${file}. Select it again.`);
  }
  return { file, line: use.node.openingElement.loc.start.line };
}

/**
 * One instance's properties for the panel: each declared property with its
 * default and the value this instance sets, or null when it uses the default.
 */
export function instanceProps(root, read, instance) {
  const callSite = resolveInstance(root, read, instance);
  const { node } = instanceAt(read(callSite.file), callSite, instance.name);
  const component = listComponents(root).find((c) => c.name === instance.name);
  const values = {};
  for (const attr of node.openingElement.attributes) {
    if (attr.type === "JSXAttribute") {
      values[attr.name.name] = literalValue(attr) ?? null;
    }
  }
  return {
    callSite,
    file: component?.file ?? null,
    props: (component?.props ?? []).map((p) => ({
      default: p.default,
      name: p.name,
      value: values[p.name] ?? null,
    })),
  };
}

// ---------------------------------------------------------------------------
// Inventory: components and the 404 page
// ---------------------------------------------------------------------------

function walkFiles(root, dir, out, depth = 0) {
  if (depth > 3 || !existsSync(join(root, dir))) {
    return;
  }
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    if (entry.name.startsWith(".") || skipDirs.has(entry.name)) {
      continue;
    }
    const path = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      walkFiles(root, path, out, depth + 1);
    } else if (scriptFile.test(entry.name) && out.length < 400) {
      out.push(path);
    }
  }
}

const pascal = /^[A-Z][A-Za-z0-9]*$/;

/** An exported PascalCase function component, or null. */
function exportedComponent(statement) {
  if (!statement.type.startsWith("Export")) {
    return null;
  }
  const d = statement.declaration;
  let name;
  let fn;
  if (d?.type === "FunctionDeclaration") {
    name = d.id?.name;
    fn = d;
  } else if (d?.type === "VariableDeclaration") {
    name = d.declarations[0]?.id.name;
    fn = d.declarations[0]?.init;
  }
  const isFunction =
    fn?.type === "FunctionDeclaration" ||
    fn?.type === "ArrowFunctionExpression";
  return name && pascal.test(name) && isFunction ? { fn, name } : null;
}

/** A component's properties with their defaults, and whether one is required. */
function componentProps(fn) {
  try {
    const props = Object.entries(propDefaults(fn)).map(([prop, value]) => ({
      default: value ?? null,
      name: prop,
    }));
    return {
      props,
      required: props.some((p) => p.default === null && p.name !== "children"),
    };
  } catch {
    return { props: [], required: true };
  }
}

/** The project's own components: PascalCase functions under components/. */
export function listComponents(root) {
  const files = [];
  for (const dir of ["components", "src/components"]) {
    walkFiles(root, dir, files);
  }
  const usage = [];
  for (const dir of [
    "app",
    "src/app",
    "components",
    "src/components",
    "pages",
    "src/pages",
  ]) {
    walkFiles(root, dir, usage);
  }
  const texts = new Map();
  const text = (file) => {
    if (!texts.has(file)) {
      try {
        texts.set(file, readSource(root, file));
      } catch {
        texts.set(file, "");
      }
    }
    return texts.get(file);
  };
  const out = [];
  for (const file of files) {
    let ast;
    try {
      ast = program(text(file));
    } catch {
      continue;
    }
    for (const statement of ast.program.body) {
      const found = exportedComponent(statement);
      if (!found) {
        continue;
      }
      const tag = new RegExp(`<${found.name}[\\s/>]`, "g");
      const instances = usage.reduce(
        (n, f) => n + (f === file ? 0 : (text(f).match(tag)?.length ?? 0)),
        0
      );
      out.push({
        file,
        instances,
        name: found.name,
        ...componentProps(found.fn),
      });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** The site's 404 page, when it has one. */
export function notFoundPage(root) {
  for (const dir of ["src/app", "app"]) {
    for (const ext of ["tsx", "jsx", "js", "ts"]) {
      const file = `${dir}/not-found.${ext}`;
      if (existsSync(join(root, file))) {
        return file;
      }
    }
  }
  return null;
}

/** A plain, editable 404 page that sits inside the site's root layout. */
export function notFoundSource(tailwind) {
  const css = (declarations) =>
    tailwind ? ` className="${utilities(declarations).join(" ")}"` : "";
  const main = [
    ["display", "flex"],
    ["flex-direction", "column"],
    ["align-items", "flex-start"],
    ["gap", "20px"],
    ["padding-top", "128px"],
    ["padding-right", "64px"],
    ["padding-bottom", "128px"],
    ["padding-left", "64px"],
  ];
  const heading = [
    ["font-size", "48px"],
    ["line-height", "1.1"],
    ["font-weight", "700"],
  ];
  const text = [["max-width", "440px"]];
  const link = [["text-decoration", "underline"]];
  return [
    "export default function NotFound() {",
    "  return (",
    `    <main${css(main)}>`,
    `      <h1${css(heading)}>Page not found</h1>`,
    `      <p${css(text)}>The page you are looking for doesn’t exist or has been moved.</p>`,
    `      <a href="/"${css(link)}>Go to the home page</a>`,
    "    </main>",
    "  );",
    "}",
    "",
  ].join("\n");
}

export function blockSource(block, tailwind) {
  return blockLines(block, tailwind);
}

/** The component file for an instance block, relative to the target file. */
export function componentImport(root, block, file) {
  const known = listComponents(root).find(
    (c) => c.name === block.name && c.file === block.file
  );
  if (!known) {
    refuse(`Could not find the ${block.name} component.`);
  }
  if (known.required) {
    refuse(`${block.name} needs properties Studio cannot fill in yet.`);
  }
  return importPath(file, known.file);
}

export const projectRelative = (root, abs) => relative(root, abs);
export const parentDir = dirname;
