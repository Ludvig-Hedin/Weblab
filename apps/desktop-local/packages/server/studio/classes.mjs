import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  classUsage,
  renameClass,
  resolveClassStylesheets,
} from "studio:operations";
import {
  applyPatch,
  assertClassName,
  createClass,
  detachStyles,
  indexStylesheet,
} from "studio:stylesheet";
import postcss from "postcss";
import selectorParser from "postcss-selector-parser";
import ts from "typescript";
import { readSource, sourceByteLimit } from "./files.mjs";
import { changeClasses } from "./planner.mjs";
import {
  extractOneOffs,
  utilityFor,
  utilityMatches,
  variantPrefix,
} from "./utility.mjs";

const skip = new Set(["node_modules", "dist", "build", "coverage"]);
const fileName =
  /(?:\.[cm]?[jt]sx?|\.(?:module\.)?css|(?:^|\/)(?:package|tsconfig|jsconfig)[^/]*\.json)$/i;
const nextEntry =
  /^(?:src\/)?(?:app\/(?:.*\/)?(?:page|layout|template|default|error|loading|not-found)|pages\/(?!api\/).+)\.[jt]sx?$/;
const script = /\.[cm]?[jt]sx?$/i;
const moduleSheet = /\.module\.css$/i;
const defaultStylesheet =
  /^(?:src\/)?(?:app\/globals\.css|styles\/globals?\.css)$/;
const ownedClass = /^-?[a-zA-Z_][\w-]*$/;
const leadingDotPath = /^\.\//;

function sourceFiles(root, preview) {
  let total = 0;
  let entries = 0;
  const files = Object.create(null);
  function read(path) {
    // A style preview only follows stylesheet imports. Large generated scripts
    // are opaque import boundaries. Project-wide rename still reads strictly.
    if (
      preview &&
      script.test(path) &&
      lstatSync(join(root, path)).size > sourceByteLimit
    ) {
      return;
    }
    const contents = readSource(root, path, true);
    total += Buffer.byteLength(contents);
    if (total > 8_000_000) {
      throw new Error("Studio class inventory exceeds the source size limit.");
    }
    files[path] = contents;
  }
  function walk(dir) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (entry.name.startsWith(".") || skip.has(entry.name)) {
        continue;
      }
      entries += 1;
      if (entries > 5000) {
        throw new Error(
          "Studio class inventory exceeds the project size limit."
        );
      }
      const path = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(path);
      } else if (fileName.test(path)) {
        read(path);
      }
    }
  }
  walk("");
  return files;
}

// These imports don't own any user-defined JSX class references. Tailwind's
// generated rules still participate in cascade checks via the preview CSSOM.
const runtimeImports = Object.fromEntries(
  [
    "react",
    "react-dom",
    "next",
    "next/link",
    "next/image",
    "next/navigation",
    "next/font/google",
    "next/font/local",
    "tailwindcss",
    "tailwindcss/theme.css",
    "tailwindcss/preflight.css",
    "tailwindcss/utilities.css",
  ].map((name) => [name, "class-free"])
);

// Selecting a section and drilling into its text often requests the same graph.
// Reuse only the last preview, after comparing every source byte and input.
let lastPreview;
export function inventory(root, selectedFile, linked = [], preview = false) {
  const files = sourceFiles(root, preview);
  const input = JSON.stringify([root, selectedFile, linked]);
  if (preview && lastPreview?.input === input) {
    const previous = lastPreview.project.files;
    const paths = Object.keys(files);
    if (
      paths.length === Object.keys(previous).length &&
      paths.every((path) => previous[path] === files[path])
    ) {
      return lastPreview.project;
    }
  }
  const configPath = files["tsconfig.json"] ? "tsconfig.json" : "jsconfig.json";
  let config;
  if (files[configPath]) {
    const parsed = ts.parseJsonConfigFileContent(
      ts.parseConfigFileTextToJson(configPath, files[configPath]).config ?? {},
      {
        fileExists: (path) =>
          Object.hasOwn(files, path.replace(leadingDotPath, "")),
        readDirectory: () => [],
        readFile: (path) => files[path.replace(leadingDotPath, "")],
        useCaseSensitiveFileNames: true,
      },
      ".",
      undefined,
      configPath
    );
    const incomplete = parsed.errors.find((error) => error.code !== 18_003);
    if (incomplete) {
      throw new Error(
        "Studio could not resolve the project's TypeScript configuration."
      );
    }
    config = {
      baseUrl: parsed.options.baseUrl,
      configPath,
      // The pinned resolver spreads `paths`; a tsconfig without it (Studio's
      // own new-site template) must still resolve plain relative imports.
      paths: parsed.options.paths ?? {},
    };
  }
  const entries = Object.keys(files).filter((file) => nextEntry.test(file));
  if (selectedFile && !entries.includes(selectedFile)) {
    entries.push(selectedFile);
  }
  const graph = resolveClassStylesheets(
    files,
    [...entries, ...linked],
    runtimeImports,
    config
  );
  const project = { files, graph };
  if (preview) {
    lastPreview = { input, project };
  }
  return project;
}

function requireComplete(graph) {
  if (graph.status !== "complete") {
    throw new Error(
      "Could not verify all project imports: " +
        graph.unresolved
          .map(({ importer, specifier }) => `${importer} → ${specifier}`)
          .slice(0, 8)
          .join(", ")
    );
  }
}

function usage(project) {
  const { files, graph } = project;
  // Project-wide counts include reusable components which are currently
  // off-canvas. CSS Modules have local names and do not own global classes.
  const sources = Object.fromEntries(
    Object.entries(files).filter(
      ([file]) =>
        script.test(file) || (graph.paths.has(file) && !moduleSheet.test(file))
    )
  );
  return classUsage("", sources);
}

export function listClasses(root) {
  const project = inventory(root);
  requireComplete(project.graph);
  return usage(project);
}

function sheetsContaining(project, predicate) {
  return [...project.graph.paths].filter((file) =>
    indexStylesheet(project.files[file]).some(predicate)
  );
}

export function classTarget(project, classes, scope) {
  if (scope) {
    const names = scope.slice(1).split(".");
    if (
      !(
        scope.startsWith(".") &&
        names.every((name) => ownedClass.test(name) && classes.includes(name))
      )
    ) {
      throw new Error("The element does not carry the selected class.");
    }
    const matches = sheetsContaining(project, (row) => row.selector === scope);
    if (matches.length === 1) {
      return { file: matches[0], selector: scope };
    }
    if (!matches.length && names.length > 1) {
      const base = classTarget(project, classes, `.${names[0]}`);
      return base && { ...base, selector: scope };
    }
    throw new Error("The selected class stylesheet is ambiguous.");
  }
  const candidates = [...project.graph.paths].flatMap((file) =>
    indexStylesheet(project.files[file])
      .filter(
        (row) =>
          row.classes.length &&
          row.classes.every((name) => classes.includes(name))
      )
      .map(({ selector, classes: names }) => ({
        file,
        selector,
        specificity: names.length,
      }))
  );
  const largest = Math.max(...candidates.map((item) => item.specificity));
  const strongest = candidates.filter((item) => item.specificity === largest);
  const [target] = strongest;
  if (
    target &&
    strongest.some(
      (item) => item.selector !== target.selector || item.file !== target.file
    )
  ) {
    throw new Error("Select which class to edit.");
  }
  return target;
}

function primarySheet(project) {
  const owned = [...project.graph.paths].filter(
    (file) => !file.startsWith("public/")
  );
  const globals = owned.filter((file) => defaultStylesheet.test(file));
  const fallback = owned.length ? owned : [...project.graph.paths];
  const candidates = globals.length ? globals : fallback;
  if (candidates.length !== 1) {
    throw new Error("Studio needs one identifiable main stylesheet.");
  }
  return candidates[0];
}

function detach(project, element, name) {
  const tokens = new Set(element.classes);
  const styles = new Map();
  for (const file of project.graph.paths) {
    const css = project.files[file];
    const rows = indexStylesheet(css).filter((row) =>
      row.classes.includes(name)
    );
    const covered = new Set(rows.map((row) => row.start));
    postcss.parse(css).walkRules((rule) => {
      let references = false;
      selectorParser()
        .astSync(rule.selector)
        .walkClasses((node) => {
          references ||= node.value === name;
        });
      if (
        references &&
        !covered.has(
          rule.source.start.offset + Number(rule.source.input.hasBOM)
        )
      ) {
        throw new Error(
          "The class has contextual rules that Studio cannot detach."
        );
      }
    });
    for (const row of rows.filter((entry) =>
      entry.classes.every((cls) => tokens.has(cls))
    )) {
      for (const [property, value] of Object.entries(detachStyles(css, row))) {
        if (
          row.state ||
          row.width !== undefined ||
          value.endsWith("!important")
        ) {
          throw new Error(
            "The class has state, breakpoint or priority rules that Studio cannot detach."
          );
        }
        if (styles.has(property) && styles.get(property) !== value) {
          throw new Error(`Multiple class rules disagree on ${property}`);
        }
        styles.set(property, value);
      }
    }
  }
  return [...styles];
}

export function classChanges(project, operation, preview, element, rules) {
  const { files, graph } = project;
  const { action, name } = operation;
  assertClassName(name);
  requireComplete(graph);
  if (action === "rename") {
    return renameProjectClass(project, name, operation.to);
  }
  const { counts } = usage(project);
  if (action !== "create" && !Object.hasOwn(counts, name)) {
    throw new Error("This class is not defined in the project stylesheets.");
  }
  const next = { ...files };
  const source = files[preview.file];
  const remove = new Set();
  let add = [];
  if (action === "create") {
    if (Object.hasOwn(counts, name) || element.classes.includes(name)) {
      throw new Error("This class name is already in use.");
    }
    const file = primarySheet(project);
    const { extracted, styles } = extractOneOffs(
      element.classes,
      rules,
      new Set(Object.keys(counts))
    );
    for (const utility of extracted) {
      remove.add(utility);
    }
    next[file] = applyPatch(
      files[file],
      createClass(files[file], name, styles)
    );
    add = [name];
  } else if (action === "add") {
    add = [name];
  } else {
    remove.add(name);
    if (action === "detach" && element.classes.includes(name)) {
      add = detach(project, element, name)
        .filter(
          ([property]) =>
            !element.classes.some((word) =>
              utilityMatches(word, variantPrefix(), property, rules)
            )
        )
        .map(([property, value]) => utilityFor(property, value));
    }
  }
  next[preview.file] = changeClasses(
    source,
    element,
    (word) => remove.has(word),
    add
  ).after;
  return { next };
}

function renameProjectClass({ files, graph }, name, to) {
  const [file] = graph.paths;
  if (!file) {
    throw new Error("No project stylesheet was found.");
  }
  // Explicitly include off-canvas source references in the project rename.
  const sources = new Map(graph.sources);
  for (const [path, text] of Object.entries(files)) {
    if (script.test(path)) {
      sources.set(path, text);
    }
  }
  const result = renameClass(files[file], files, name, to, file, {
    ...graph,
    sources,
  });
  return { next: result.files, unsafe: result.unsafe };
}
