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
const here = path.dirname(fileURLToPath(import.meta.url));
const pin = "77e4a9571900cb97217b2241f042d5297014f182";
const output = path.resolve(here, "../../../apps/desktop/.runtime/studio");
await mkdir(output, { recursive: true });
const stage = await mkdtemp(path.join(here, ".engine-"));
try {
  for (const name of [
    "stylesheet",
    "breakpoint-cascade",
    "css-syntax",
    "selector-inventory",
    "element-context",
  ]) {
    const file = `${name}.ts`;
    const source = execFileSync(
      "git",
      ["show", `${pin}:packages/parser/src/classes/${file}`],
      { cwd: here }
    );
    writeFileSync(path.join(stage, file), source);
  }
  const plugins = [
    {
      name: "pinned-weblab-parser",
      setup(build) {
        // The CommonJS entry exposes static JSON imports for bundlers.
        build.onResolve({ filter: cssEntry }, () => ({
          path: createRequire(import.meta.url).resolve("css-tree"),
        }));
        build.onResolve({ filter: cascadeEntry }, () => ({
          path: path.join(stage, "breakpoint-cascade.ts"),
        }));
        build.onResolve({ filter: contextEntry }, () => ({
          path: path.join(stage, "element-context.ts"),
        }));
        build.onResolve({ filter: parserEntry }, () => ({
          path: path.join(stage, "stylesheet.ts"),
        }));
      },
    },
  ];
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
      'export { prepareElementContext } from "./breakpoint-cascade";',
      'export { buildElementContext, stylesheetRevision, verifyRuntimeId } from "./element-context";',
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
