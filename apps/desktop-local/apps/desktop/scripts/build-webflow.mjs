// Build only for Studio, using the converter's reviewed Git snapshot.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "bun";

const desktop = fileURLToPath(new URL("../", import.meta.url));
const root = resolve(desktop, "../../../..");
const pin = "7779e58351ba04b5e16594faaf72f3aa6f9ad547";
const source = "packages/webflow-import";
const git = (args) => execFileSync("git", args, { cwd: root });
const desktopRequire = createRequire(join(desktop, "package.json"));
const zipRequire = createRequire(
  createRequire(desktopRequire.resolve("electron")).resolve("extract-zip")
);
const zipModule = /^yauzl$/;
const runtime = join(desktop, ".runtime/studio");
await mkdir(runtime, { recursive: true });
const staging = await mkdtemp(join(root, source, ".studio-build-"));
try {
  const entry = join(staging, "webflow-import.mjs");
  await writeFile(
    entry,
    [
      'export { importWebflowExport } from "./index.ts";',
      'export { parse } from "parse5";',
      'export { fromBuffer } from "yauzl";',
    ].join("\n")
  );
  const files = git(["ls-tree", "--name-only", "-r", pin, `${source}/src`])
    .toString()
    .trim()
    .split("\n");
  await Promise.all(
    files.map((file) =>
      writeFile(join(staging, basename(file)), git(["show", `${pin}:${file}`]))
    )
  );
  const result = await build({
    entrypoints: [entry],
    naming: "webflow-import.mjs",
    outdir: runtime,
    plugins: [
      {
        name: "pinned-weblab-webflow",
        setup(builder) {
          builder.onResolve({ filter: zipModule }, () => ({
            path: zipRequire.resolve("yauzl"),
          }));
        },
      },
    ],
    target: "node",
  });
  if (!result.success) {
    throw new AggregateError(result.logs, "Studio Webflow bundle failed");
  }
} finally {
  await rm(staging, { force: true, recursive: true });
}
