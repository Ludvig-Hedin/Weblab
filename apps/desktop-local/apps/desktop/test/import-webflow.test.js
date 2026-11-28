import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { afterEach, beforeEach, expect, test } from "vitest";
import importer from "../src/import-webflow.js";

const { ImportError, importProject, prepareExport } = importer;
const home = '<html data-wf-page="home" data-wf-site="agency"><h1>Home</h1>';
let root;

beforeEach(async () => {
  root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "studio-webflow-test-"))
  );
});
afterEach(async () => {
  await fs.rm(root, { force: true, recursive: true });
});

// A ZIP fixture with explicit POSIX modes and independently named entries.
async function archive(entries, deflated = false) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, content, mode = 0o10_0644] of entries) {
    const data = Buffer.from(content);
    const payload = deflated ? deflateRawSync(data) : data;
    const filename = Buffer.from(name);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04_03_4b_50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(deflated ? 8 : 0, 8);
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(payload.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(filename.length, 26);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02_01_4b_50);
    record.writeUInt16LE(0x03_14, 4);
    header.copy(record, 6, 4, 28);
    record.writeUInt32LE(mode * 65_536, 38);
    record.writeUInt32LE(offset, 42);
    local.push(header, filename, payload);
    central.push(record, filename);
    offset += header.length + filename.length + payload.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06_05_4b_50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(Buffer.concat(central).length, 12);
  end.writeUInt32LE(offset, 16);
  const file = path.join(root, "Agency.webflow.zip");
  await fs.writeFile(file, Buffer.concat([...local, ...central, end]));
  return file;
}

const prepare = (file, options) =>
  prepareExport(file, { tempParent: root, ...options });

test("imports wrapped Webflow pages with the report and suggested frames", async () => {
  const file = await archive(
    [
      [
        "Agency/index.html",
        `${home}<form name="Contact"></form><img src="missing.png">`,
      ],
      ["Agency/detail_work.html", home],
      ["Agency/css/webflow.css", "@media(max-width:991px){.hero{color:red}}"],
    ],
    true
  );
  const prepared = await prepare(file);
  expect(await fs.readdir(root)).toEqual(["Agency.webflow.zip"]);
  expect(prepared.widths).toEqual([1440, 991, 767, 479, 1280, 1920]);
  await importProject({ ...prepared, parent: root }, async (project) => {
    expect(
      await fs.readFile(path.join(project.path, "app/page.tsx"), "utf8")
    ).toContain("Home");
    const report = JSON.parse(
      await fs.readFile(
        path.join(project.path, "weblab-import-report.json"),
        "utf8"
      )
    );
    expect(report.pages).toContainEqual({
      kind: "cms-template",
      route: "/detail_work",
      source: "detail_work.html",
    });
    expect(report.forms[0].name).toBe("Contact");
    expect(report.missingAssets).toContainEqual({
      path: "missing.png",
      source: "index.html",
    });
  });
  expect(await fs.readdir(root)).toEqual(["Agency", "Agency.webflow.zip"]);
});

test.each([
  ["../outside.txt", 0o10_0644],
  ["/outside.txt", 0o10_0644],
  ["C:/outside.txt", 0o10_0644],
  ["link", 0o12_0777],
])("refuses unsafe ZIP entry %s", async (name, mode) => {
  const file = await archive([[name, "outside", mode]]);
  await expect(prepare(file)).rejects.toThrow("unsafe");
  expect(await fs.readdir(root)).toEqual(["Agency.webflow.zip"]);
});

test("refuses a non-Webflow archive with HTML", async () => {
  const file = await archive([["index.html", "<h1>Generic HTML</h1>"]]);
  await expect(prepare(file)).rejects.toThrow("doesn’t look like a Webflow");
  expect(await fs.readdir(root)).toEqual(["Agency.webflow.zip"]);
});

test("refuses Ecommerce without creating a project or keeping extracted files", async () => {
  const file = await archive([
    ["index.html", `${home}<div class="w-commerce-cart"></div>`],
  ]);
  await expect(prepare(file)).rejects.toThrow(
    "hosted catalog, cart and checkout"
  );
  expect(await fs.readdir(root)).toEqual(["Agency.webflow.zip"]);
});

test("rejects a corrupt archive and clears extraction files", async () => {
  const file = await archive([["index.html", home]]);
  const data = await fs.readFile(file);
  data[40] = 0;
  await fs.writeFile(file, data);
  await expect(prepare(file)).rejects.toThrow("damaged");
  expect(await fs.readdir(root)).toEqual(["Agency.webflow.zip"]);
});

test("refuses a ZIP over its uncompressed limit", async () => {
  const file = await archive([["index.html", home]]);
  await expect(prepare(file, { maxExpandedBytes: 1 })).rejects.toThrow(
    "too large"
  );
  expect(await fs.readdir(root)).toEqual(["Agency.webflow.zip"]);
});

test("preserves an existing destination", async () => {
  const target = path.join(root, "Agency");
  await fs.mkdir(target);
  const saved = path.join(target, "saved.txt");
  await fs.writeFile(saved, "keep me");
  const file = await archive([["index.html", home]]);
  const prepared = await prepare(file);
  await expect(
    importProject({ ...prepared, parent: root }, () => {
      throw new Error("Must not start");
    })
  ).rejects.toThrow("already exists");
  expect(await fs.readFile(saved, "utf8")).toBe("keep me");
});

test("cleans up the project after an install failure", async () => {
  const file = await archive([["index.html", home]]);
  const prepared = await prepare(file);
  await expect(
    importProject({ ...prepared, parent: root }, async (project) => {
      await fs.mkdir(path.join(project.path, "node_modules"));
      throw new ImportError(
        "Studio couldn’t install this site’s dependencies."
      );
    })
  ).rejects.toThrow("couldn’t install");
  expect(await fs.readdir(root)).toEqual(["Agency.webflow.zip"]);
});

test("cleans up after a write fails because the disk is full", async () => {
  const file = await archive([["index.html", home]]);
  const prepared = await prepare(file);
  const writeFile = () => {
    throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
  };
  await expect(
    importProject({ ...prepared, parent: root, writeFile }, () => {
      throw new Error("Must not start");
    })
  ).rejects.toThrow("disk is full");
  expect(await fs.readdir(root)).toEqual(["Agency.webflow.zip"]);
});
