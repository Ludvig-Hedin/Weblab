// Only Studio invokes this build. Pin the root parser's Git objects, keeping
// the two workspaces independent and the web parser the sole engine source.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as bundle } from "bun";

const cascadeEntry = /^studio:cascade$/;
const contextEntry = /^studio:context$/;
const cssEntry = /^css-tree$/;
const parserEntry = /^studio:stylesheet$/;
const operationsEntry = /^studio:operations$/;
const responsiveEntry = /^studio:responsive$/;
const babelEntry = /^@babel\/(?:traverse|types)$/;
const here = path.dirname(fileURLToPath(import.meta.url));
const pin = "9f1417575688fa2c18b66297458a90a077282c8a";
const output = path.resolve(here, "../../../apps/desktop/.runtime/studio");
await mkdir(output, { recursive: true });
const stage = await mkdtemp(path.join(here, ".engine-"));
try {
  const classes = path.join(stage, "classes");
  await mkdir(classes);
  for (const name of [
    "stylesheet",
    "breakpoint-cascade",
    "css-syntax",
    "selector-inventory",
    "element-context",
    "references",
    "stylesheet-graph",
  ]) {
    const file = `${name}.ts`;
    const source = execFileSync(
      "git",
      ["show", `${pin}:packages/parser/src/classes/${file}`],
      { cwd: here }
    );
    writeFileSync(path.join(classes, file), source);
  }
  const responsive = path.join(stage, "responsive-rebase.ts");
  writeFileSync(
    responsive,
    execFileSync(
      "git",
      ["show", `${pin}:packages/parser/src/code-edit/responsive-rebase.ts`],
      { cwd: here }
    )
  );
  const plugins = [
    {
      name: "pinned-weblab-parser",
      setup(build) {
        // The CommonJS entry exposes static JSON imports for bundlers.
        build.onResolve({ filter: cssEntry }, () => ({
          path: createRequire(import.meta.url).resolve("css-tree"),
        }));
        build.onResolve({ filter: cascadeEntry }, () => ({
          path: path.join(classes, "breakpoint-cascade.ts"),
        }));
        build.onResolve({ filter: contextEntry }, () => ({
          path: path.join(classes, "element-context.ts"),
        }));
        build.onResolve({ filter: parserEntry }, () => ({
          path: path.join(classes, "stylesheet.ts"),
        }));
        build.onResolve({ filter: responsiveEntry }, () => ({
          path: responsive,
        }));
        build.onResolve({ filter: operationsEntry }, () => ({
          path: path.join(stage, "operations.ts"),
        }));
        // The web parser uses Babel Standalone. The desktop lock already
        // supplies the matching Node APIs through the workspace's Babel tools.
        build.onResolve({ filter: babelEntry }, (args) => ({
          path: createRequire(import.meta.url).resolve(args.path, {
            paths: [path.resolve(here, "../../../node_modules/.bun")],
          }),
        }));
      },
    },
  ];
  writeFileSync(
    path.join(stage, "operations.ts"),
    [
      'export { classUsage, renameClass } from "./classes/references";',
      'export { resolveClassStylesheets } from "./classes/stylesheet-graph";',
    ].join("\n")
  );
  // Provide the desktop Babel modules at the parser's existing import seam.
  writeFileSync(
    path.join(stage, "packages.ts"),
    [
      'import babel from "@babel/traverse";',
      "export const traverse = babel.default ?? babel;",
      'export * as t from "@babel/types";',
    ].join("\n")
  );
  writeFileSync(
    path.join(stage, "parse.ts"),
    [
      'import { parse } from "@babel/parser";',
      "export function getAstFromContent(source: string) {",
      '  try { return parse(source, {sourceType:"module", plugins:["typescript", "jsx", ["decorators", {decoratorsBeforeExport: true}]]}); }',
      "  catch { return null; }",
      "}",
    ].join("\n")
  );
  const result = await bundle({
    entrypoints: [path.join(here, "editor.mjs")],
    naming: "planner.mjs",
    outdir: output,
    plugins,
    target: "node",
  });
  if (!result.success) {
    throw new AggregateError(result.logs, "Studio parser bundle failed");
  }
  const bridge = path.join(stage, "context.ts");
  writeFileSync(
    bridge,
    [
      'export { prepareElementContext } from "./classes/breakpoint-cascade";',
      'export { buildElementContext, stylesheetRevision, verifyRuntimeId } from "./classes/element-context";',
    ].join("\n")
  );
  const browser = await bundle({
    entrypoints: [bridge],
    naming: "context.mjs",
    outdir: output,
    plugins,
    target: "browser",
  });
  if (!browser.success) {
    throw new AggregateError(
      browser.logs,
      "Studio selection context bundle failed"
    );
  }
} finally {
  await rm(stage, { force: true, recursive: true });
}
