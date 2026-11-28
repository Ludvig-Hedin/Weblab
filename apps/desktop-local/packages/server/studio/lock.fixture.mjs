import { test } from "bun:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { YAML } from "bun";

test("the frozen desktop lock resolves each pinned Studio build dependency", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8")
  );
  const lock = YAML.parse(
    readFileSync(new URL("../../../pnpm-lock.yaml", import.meta.url), "utf8")
  );
  const importer = lock.importers["packages/server"].devDependencies;
  for (const [name, version] of Object.entries(manifest.devDependencies)) {
    assert.equal(importer[name]?.specifier, version, name);
    const resolved = importer[name].version;
    assert.ok(lock.packages[`${name}@${resolved}`], name);
    assert.ok(lock.snapshots[`${name}@${resolved}`], name);
  }
});
