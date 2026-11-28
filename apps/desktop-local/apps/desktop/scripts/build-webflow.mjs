// Build only for Studio, using the converter's reviewed Git snapshot.
import { execFileSync } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "bun";

const desktop = fileURLToPath(new URL("../", import.meta.url));
const root = resolve(desktop, "../../../..");
// Source tree of ac2d4910c11f49ca366ee76bdae0676b20a3af89. A tree
// remains reachable even when the converter changes are squash-merged.
const pin = "28e37eef5737d406d1fcc1f010f49acf8ccfbb88";
const source = "packages/webflow-import";
const git = (args) => execFileSync("git", args, { cwd: root });
const studioManifest = join(desktop, "studio-runtime/package.json");
const zipRequire = createRequire(studioManifest);
const zipVersion = JSON.parse(await readFile(studioManifest, "utf8"))
  .dependencies.yauzl;
if (zipRequire("yauzl/package.json").version !== zipVersion) {
  throw new Error(
    "Install the pinned ZIP reader in studio-runtime before building Studio."
  );
}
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
      'export { fromBuffer } from "yauzl";',
    ].join("\n")
  );
  const files = git(["ls-tree", "--name-only", "-r", pin])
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
    minify: { identifiers: true, whitespace: true },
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
  await copyFile(
    join(desktop, "studio-runtime/import-webflow-worker.cjs"),
    join(runtime, "import-webflow-worker.cjs")
  );
} finally {
  await rm(staging, { force: true, recursive: true });
}
